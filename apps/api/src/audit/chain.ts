import type { ClientBase } from "pg";

// Vérification de la chaîne d'intégrité du journal d'audit (voir la migration
// audit_chain). Lancée avec le compte de migration (propriétaire de la table) :
// le rôle applicatif ne lit que numéros et empreintes.

export type ChainProblem =
  /** Contenu modifié : l'empreinte ne correspond plus à l'événement. */
  | { kind: "tampered"; seq: number }
  /** Événement supprimé au milieu, ou chaînage réécrit : maillon rompu. */
  | { kind: "broken"; seq: number }
  /** Derniers événements supprimés : la tête de chaîne est plus loin que la dernière ligne. */
  | { kind: "truncated"; seq: number };

export type ChainReport = {
  ok: boolean;
  /** Premier numéro conservé (les plus anciens ont pu être purgés, selon la durée de conservation). */
  first: number | null;
  last: number | null;
  /** Empreinte de tête : à comparer à la copie externe (SIEM) pour détecter une réécriture complète. */
  head: string | null;
  checked: number;
  problems: ChainProblem[];
};

const BATCH = 5_000;

export async function verifyAuditChain(client: ClientBase, maxProblems = 20): Promise<ChainReport> {
  const problems: ChainProblem[] = [];
  let first: number | null = null;
  let previous = null as { seq: number; hash: string } | null;
  let checked = 0;
  for (;;) {
    type Row = { seq: string; prev_hash: string | null; hash: string; expected: string };
    const after: number = previous?.seq ?? 0;
    const rows: Row[] = (
      await client.query<Row>(
        `SELECT seq, prev_hash, hash, snowfall_audit_digest(prev_hash, seq, a) AS expected
         FROM audit_events a WHERE seq > $1 ORDER BY seq LIMIT ${BATCH}`,
        [after],
      )
    ).rows;
    for (const row of rows) {
      const seq: number = Number(row.seq);
      checked++;
      if (first === null) first = seq;
      if (row.expected !== row.hash) problems.push({ kind: "tampered", seq });
      // Le premier événement conservé peut pointer vers un événement purgé : seule la suite doit se tenir.
      if (previous && (seq !== previous.seq + 1 || row.prev_hash !== previous.hash)) problems.push({ kind: "broken", seq });
      previous = { seq, hash: row.hash };
      if (problems.length >= maxProblems) break;
    }
    if (rows.length < BATCH || problems.length >= maxProblems) break;
  }
  const head = (await client.query<{ seq: string; hash: string | null }>("SELECT seq, hash FROM audit_chain_head WHERE id = 1")).rows[0];
  if (head && Number(head.seq) > (previous?.seq ?? 0)) problems.push({ kind: "truncated", seq: Number(head.seq) });
  if (head && previous && Number(head.seq) === previous.seq && head.hash !== previous.hash) problems.push({ kind: "broken", seq: previous.seq });
  return { ok: problems.length === 0, first, last: previous?.seq ?? null, head: head?.hash ?? null, checked, problems };
}
