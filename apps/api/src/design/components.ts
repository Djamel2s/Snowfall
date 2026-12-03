import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type { OrganizationKeyring } from "../crypto/keyring.js";
import { withTenant, type TenantContext } from "../db/tenant.js";

// Composants de maquette : la bibliothèque de l'organisation. Un membre enregistre un
// élément d'une maquette sous un nom ; toute l'organisation le voit et les maquettes le
// réutilisent (data-component="Nom"). Nom et HTML chiffrés avec la clé de l'organisation.

export type DesignComponent = { id: string; name: string; html: string; mine: boolean; createdAt: string };
export type DesignComponentInput = { name: string; html: string };

/** Bibliothèque pleine, ou nom déjà pris (comparé sans casse ni espaces de bord). */
export class DesignComponentConflict extends Error {
  constructor(readonly reason: "full" | "duplicate") {
    super(reason);
  }
}

export const DESIGN_COMPONENTS_MAX = 100;

export interface DesignComponentStore {
  list(tenant: TenantContext): Promise<DesignComponent[]>;
  /** Noms seulement (consigne du modèle) : pas de HTML déchiffré à chaque message. */
  names(tenant: TenantContext): Promise<string[]>;
  create(tenant: TenantContext, input: DesignComponentInput): Promise<DesignComponent>;
  /** L'auteur, ou un administrateur (RLS) ; faux sinon. */
  delete(tenant: TenantContext, id: string): Promise<boolean>;
}

export const designComponentAad = (organizationId: string, id: string, field: "name" | "html") => `design-component-${field}:${organizationId}:${id}`;

const sameName = (a: string, b: string) => a.trim().toLocaleLowerCase("fr") === b.trim().toLocaleLowerCase("fr");

type Row = { id: string; userId: string; name: string; html: string; createdAt: string };

export class PostgresDesignComponentStore implements DesignComponentStore {
  constructor(
    private readonly pool: Pool,
    private readonly keyring: OrganizationKeyring,
  ) {}

  private open(client: PoolClient, tenant: TenantContext, id: string, field: "name" | "html", value: string) {
    return this.keyring.decrypt(client, tenant.organizationId, value, designComponentAad(tenant.organizationId, id, field));
  }

  private async rows(client: PoolClient, tenant: TenantContext, columns: string) {
    return (
      await client.query<Row>(
        `SELECT id, user_id AS "userId", ${columns}, created_at AS "createdAt" FROM design_components WHERE organization_id = $1 ORDER BY created_at DESC LIMIT ${DESIGN_COMPONENTS_MAX}`,
        [tenant.organizationId],
      )
    ).rows;
  }

  list(tenant: TenantContext) {
    return withTenant(this.pool, tenant, async (client) => {
      const items: DesignComponent[] = [];
      for (const row of await this.rows(client, tenant, "name, html")) {
        items.push({
          id: row.id,
          name: await this.open(client, tenant, row.id, "name", row.name),
          html: await this.open(client, tenant, row.id, "html", row.html),
          mine: row.userId === tenant.userId,
          createdAt: new Date(row.createdAt).toISOString(),
        });
      }
      return items;
    });
  }

  names(tenant: TenantContext) {
    return withTenant(this.pool, tenant, async (client) => {
      const names: string[] = [];
      for (const row of await this.rows(client, tenant, "name")) names.push(await this.open(client, tenant, row.id, "name", row.name));
      return names;
    });
  }

  create(tenant: TenantContext, input: DesignComponentInput) {
    return withTenant(this.pool, tenant, async (client) => {
      // Verrou par organisation : deux enregistrements simultanés ne dépassent pas la limite
      // et ne prennent pas le même nom.
      await client.query("SELECT pg_advisory_xact_lock(hashtext('design_components:' || $1))", [tenant.organizationId]);
      const existing = await this.rows(client, tenant, "name");
      if (existing.length >= DESIGN_COMPONENTS_MAX) throw new DesignComponentConflict("full");
      for (const row of existing) {
        if (sameName(await this.open(client, tenant, row.id, "name", row.name), input.name)) throw new DesignComponentConflict("duplicate");
      }
      const id = randomUUID();
      const [name, html] = await Promise.all([
        this.keyring.encrypt(client, tenant.organizationId, input.name, designComponentAad(tenant.organizationId, id, "name")),
        this.keyring.encrypt(client, tenant.organizationId, input.html, designComponentAad(tenant.organizationId, id, "html")),
      ]);
      const row = (
        await client.query<{ createdAt: string }>(
          `INSERT INTO design_components (id, organization_id, user_id, name, html) VALUES ($1, $2, $3, $4, $5) RETURNING created_at AS "createdAt"`,
          [id, tenant.organizationId, tenant.userId, name, html],
        )
      ).rows[0]!;
      return { id, name: input.name, html: input.html, mine: true, createdAt: new Date(row.createdAt).toISOString() };
    });
  }

  delete(tenant: TenantContext, id: string) {
    return withTenant(this.pool, tenant, async (client) => {
      const result = await client.query("DELETE FROM design_components WHERE id = $1 AND organization_id = $2", [id, tenant.organizationId]);
      return (result.rowCount ?? 0) > 0;
    });
  }
}

/** En mémoire (tests, développement sans base) : mêmes règles. */
export class MemoryDesignComponentStore implements DesignComponentStore {
  private readonly items: (Omit<DesignComponent, "mine"> & { organizationId: string; userId: string })[] = [];

  // Administrateur : rôle porté par la personne connectée (en base, snowfall_is_admin()).
  constructor(
    private readonly isAdmin: (tenant: TenantContext) => boolean = (tenant) => ["owner", "admin"].includes((tenant as { role?: string }).role ?? ""),
  ) {}

  private of(tenant: TenantContext) {
    return this.items.filter((item) => item.organizationId === tenant.organizationId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async list(tenant: TenantContext) {
    return this.of(tenant).map(({ id, name, html, createdAt, userId }) => ({ id, name, html, createdAt, mine: userId === tenant.userId }));
  }

  async names(tenant: TenantContext) {
    return this.of(tenant).map((item) => item.name);
  }

  async create(tenant: TenantContext, input: DesignComponentInput) {
    const existing = this.of(tenant);
    if (existing.length >= DESIGN_COMPONENTS_MAX) throw new DesignComponentConflict("full");
    if (existing.some((item) => sameName(item.name, input.name))) throw new DesignComponentConflict("duplicate");
    const item = { id: randomUUID(), ...input, organizationId: tenant.organizationId, userId: tenant.userId, createdAt: new Date().toISOString() };
    this.items.push(item);
    return { id: item.id, name: item.name, html: item.html, createdAt: item.createdAt, mine: true };
  }

  async delete(tenant: TenantContext, id: string) {
    const index = this.items.findIndex(
      (item) => item.id === id && item.organizationId === tenant.organizationId && (item.userId === tenant.userId || this.isAdmin(tenant)),
    );
    if (index === -1) return false;
    this.items.splice(index, 1);
    return true;
  }
}
