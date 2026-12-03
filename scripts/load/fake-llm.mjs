// Faux modèle compatible OpenAI pour le banc de charge : répond en flux (SSE),
// après LLM_DELAY_MS (latence du fournisseur simulée). Mesure Snowfall, pas le fournisseur.
//   node scripts/load/fake-llm.mjs   (port LLM_PORT, défaut 4010)
import http from "node:http";

const port = Number(process.env.LLM_PORT ?? 4010);
const delay = Number(process.env.LLM_DELAY_MS ?? 200);
let served = 0;

http
  .createServer((request, response) => {
    if (request.method === "GET" && request.url?.endsWith("/models")) {
      response.writeHead(200, { "content-type": "application/json" });
      return response.end(JSON.stringify({ object: "list", data: [{ id: "fake", object: "model" }] }));
    }
    if (request.method === "POST" && request.url?.endsWith("/chat/completions")) {
      request.resume();
      request.on("end", () => {
        setTimeout(() => {
          served++;
          response.writeHead(200, { "content-type": "text/event-stream" });
          const chunk = (delta, finish = null) =>
            `data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
          response.write(chunk({ role: "assistant", content: "Réponse " }));
          response.write(chunk({ content: "du banc de charge." }));
          response.write(chunk({}, "stop"));
          response.write(`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", choices: [], usage: { prompt_tokens: 20, completion_tokens: 6, total_tokens: 26 } })}\n\n`);
          response.end("data: [DONE]\n\n");
        }, delay);
      });
      return;
    }
    response.writeHead(404).end();
  })
  .listen(port, "0.0.0.0", () => console.log(`faux modèle prêt sur :${port} (délai ${delay} ms)`));

process.on("SIGTERM", () => {
  console.log(`réponses servies : ${served}`);
  process.exit(0);
});
