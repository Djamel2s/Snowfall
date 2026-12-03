// Banc de charge (k6) : des applications clientes posent des questions à un agent
// par l'API publique (clé d'API → RLS → chiffrement → exécution → audit chaîné).
// Le modèle est simulé (LLM_DELAY_MS) : on mesure ce que coûte Snowfall lui-même.
//   k6 run -e BASE_URL=… -e SEED=/seed/load-seed.json scenario.js
import http from "k6/http";
import { check } from "k6";
import exec from "k6/execution";
import { Trend } from "k6/metrics";

const seed = JSON.parse(open(__ENV.SEED || "/seed/load-seed.json"));
const base = __ENV.BASE_URL || "http://host.docker.internal:3001";
const answer = new Trend("question_reponse", true);
const conversations = {};
// Pic de questions par seconde (LOAD_PEAK, défaut 40) : montée par paliers 1/4, 1/2, 1.
const peak = Number(__ENV.LOAD_PEAK || 40);

export const options = {
  scenarios: {
    questions: {
      executor: "ramping-arrival-rate",
      startRate: Math.max(1, Math.round(peak / 8)),
      timeUnit: "1s",
      preAllocatedVUs: 60,
      maxVUs: 200,
      stages: [
        { target: Math.round(peak / 4), duration: "30s" },
        { target: Math.round(peak / 2), duration: "30s" },
        { target: peak, duration: "45s" },
        { target: peak, duration: "30s" },
      ],
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    question_reponse: ["p(95)<2000"],
  },
};

export default function () {
  // Un client = un membre (sa clé, son agent, sa limite de 20 messages/minute),
  // servis en tourniquet exact (150 membres à 40/s = 16 messages/min chacun) ;
  // une conversation suivie par client.
  const index = exec.scenario.iterationInTest % seed.clients.length;
  const { key, agentId } = seed.clients[index];
  const body = { content: `Question ${__ITER} du client ${index}` };
  if (conversations[index]) body.conversation_id = conversations[index];
  const response = http.post(`${base}/v1/agents/${agentId}/messages`, JSON.stringify(body), {
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    timeout: "30s",
  });
  answer.add(response.timings.duration);
  const ok = check(response, { "réponse complète": (r) => r.status === 200 && r.json("status") === "completed" });
  if (ok && !conversations[index]) conversations[index] = response.json("conversation_id");
  // Diagnostic : la première réponse en échec de chaque client virtuel.
  if (!ok && __ITER === 0) console.warn(`échec ${response.status} : ${String(response.body).slice(0, 300)}`);
}
