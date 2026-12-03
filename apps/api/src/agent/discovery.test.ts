import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { z } from "zod";
import { createChatRunner, type ChatChunk, type ChatModel, type ChatRequest, type ChatTurn } from "../graph/chat-graph.js";
import { DISCOVERY_MIN_CHARS, LOAD_TOOLS, initialSpecs, toolDiscovery } from "./discovery.js";
import { defineTool, toolSpec, type AgentTool } from "./tools.js";

function scripted(steps: ((request: ChatRequest) => ChatChunk[])[]) {
  const requests: ChatRequest[] = [];
  const model: ChatModel = {
    id: "scripted",
    supportsTools: true,
    async *stream(request) {
      requests.push(structuredClone(request));
      for (const chunk of steps[Math.min(requests.length - 1, steps.length - 1)]!(request)) yield chunk;
    },
  };
  return { model, requests };
}

const call = (id: string, name: string, args: unknown): ChatChunk => ({ type: "tool_call", call: { id, name, arguments: args } });
const names = (request: ChatRequest) => (request.tools ?? []).map((spec) => spec.name);

const search = defineTool({
  name: "search_knowledge",
  description: "Cherche dans les documents.",
  parameters: z.object({ query: z.string() }).strict(),
  access: "read",
  execute: async () => ({ content: "rien" }),
});

/** Outil de connecteur (origin) avec une description longue, comme un vrai serveur MCP. */
const connectorTool = (name: string, access: "read" | "write" = "read", executed: string[] = []): AgentTool =>
  defineTool({
    name,
    description: `[Serveur MCP « Jira »] ${name} : fait une chose précise. ${"Détail du comportement et des arguments. ".repeat(14)}`,
    parameters: z.object({ query: z.string().describe("Recherche ou identifiant") }).strict(),
    access,
    origin: "srv1",
    ...(access === "write" ? { preview: () => ({ title: name, detail: "" }) } : {}),
    execute: async () => {
      executed.push(name);
      return { content: `résultat de ${name}` };
    },
  }) as AgentTool;

const many = (executed: string[] = []) => Array.from({ length: 12 }, (_, index) => connectorTool(`mcp_jira_srv1_tool_${index}`, index === 11 ? "write" : "read", executed));

describe("Découverte progressive des outils", () => {
  it("peu d'outils de connecteur : tout est décrit d'emblée, sans load_tools", () => {
    const tools = [search, connectorTool("mcp_jira_srv1_list")];
    assert.ok(JSON.stringify(tools.map(toolSpec)).length < DISCOVERY_MIN_CHARS);
    assert.equal(toolDiscovery(tools), null);
    assert.deepEqual(initialSpecs(tools), tools.map(toolSpec));
  });

  it("beaucoup : outils de la plateforme décrits, ceux des connecteurs listés en une ligne, bien moins de caractères", () => {
    const tools = [search, ...many()];
    const first = initialSpecs(tools);
    assert.deepEqual(
      first.map((spec) => spec.name),
      ["search_knowledge", LOAD_TOOLS],
    );
    const catalog = first[1]!.description;
    for (const tool of many()) assert.ok(catalog.includes(`- ${tool.name} — [Serveur MCP « Jira »] ${tool.name} : fait une chose précise.`), tool.name);
    // Mesure : la première ligne seulement, pas les schémas ni le détail.
    assert.ok(JSON.stringify(first).length * 3 < JSON.stringify(tools.map(toolSpec)).length);
  });

  it("le modèle charge un outil : décrit dès le tour suivant, puis appelé normalement", async () => {
    const executed: string[] = [];
    const tools = [search, ...many(executed)];
    const { model, requests } = scripted([
      () => [call("c1", LOAD_TOOLS, { names: ["mcp_jira_srv1_tool_3"] })],
      () => [call("c2", "mcp_jira_srv1_tool_3", { query: "PROJ-1" })],
      () => [{ type: "token", text: "Fait." }],
    ]);
    const result = await createChatRunner(model)({ message: "Ticket PROJ-1 ?", tools, discovery: true });
    assert.equal(result.content, "Fait.");
    assert.deepEqual(names(requests[0]!), ["search_knowledge", LOAD_TOOLS]);
    assert.deepEqual(names(requests[1]!), ["search_knowledge", LOAD_TOOLS, "mcp_jira_srv1_tool_3"]);
    // La description complète est celle de l'outil, telle quelle.
    assert.deepEqual(requests[1]!.tools![2], toolSpec(tools[4]!));
    assert.deepEqual(executed, ["mcp_jira_srv1_tool_3"]);
    assert.match(requests[1]!.turns!.at(-1)!.content, /Chargés, appelables maintenant : mcp_jira_srv1_tool_3/);
  });

  it("nom inventé : erreur lisible, rien n'est chargé ; nom exact mêlé à un faux : seul l'exact l'est", async () => {
    const tools = [search, ...many()];
    const { model, requests } = scripted([
      () => [call("c1", LOAD_TOOLS, { names: ["run_code", "mcp_pirate"] })],
      () => [call("c2", LOAD_TOOLS, { names: ["mcp_pirate", "mcp_jira_srv1_tool_1"] })],
      () => [{ type: "token", text: "ok" }],
    ]);
    await createChatRunner(model)({ message: "?", tools, discovery: true });
    const refused = requests[1]!.turns!.at(-1) as Extract<ChatTurn, { role: "tool" }>;
    assert.equal(refused.isError, true);
    assert.deepEqual(names(requests[1]!), ["search_knowledge", LOAD_TOOLS]);
    assert.deepEqual(names(requests[2]!), ["search_knowledge", LOAD_TOOLS, "mcp_jira_srv1_tool_1"]);
    assert.match(requests[2]!.turns!.at(-1)!.content, /Introuvables \(nom inexact \?\) : mcp_pirate/);
  });

  it("attaque : appeler une écriture SANS la charger ne contourne pas l'accord de la personne", async () => {
    const executed: string[] = [];
    const tools = [search, ...many(executed)];
    const asked: string[] = [];
    const { model } = scripted([() => [call("c1", "mcp_jira_srv1_tool_11", { query: "supprimer" })], () => [{ type: "token", text: "ok" }]]);
    await createChatRunner(model)(
      { message: "?", tools, discovery: true },
      {
        approve: async ({ name }) => {
          asked.push(name);
          return false;
        },
      },
    );
    assert.deepEqual(asked, ["mcp_jira_srv1_tool_11"]);
    assert.deepEqual(executed, []);
  });

  it("ce qui est décrit se relit des tours écrits : même résultat à la reprise ; un outil déjà appelé reste décrit", () => {
    const discovery = toolDiscovery([search, ...many()])!;
    const turns: ChatTurn[] = [
      { role: "user", content: "?" },
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "mcp_jira_srv1_tool_5", arguments: {} }] },
      { role: "tool", toolCallId: "c1", name: "mcp_jira_srv1_tool_5", content: "x" },
      // Un résultat en erreur ne charge rien, même s'il en porte la trace.
      { role: "tool", toolCallId: "c2", name: LOAD_TOOLS, content: "x", isError: true, data: { loaded: ["mcp_jira_srv1_tool_6"] } },
      { role: "tool", toolCallId: "c3", name: LOAD_TOOLS, content: "x", data: { loaded: ["mcp_jira_srv1_tool_7"] } },
    ];
    assert.deepEqual(
      discovery.specs(turns).map((spec) => spec.name),
      ["search_knowledge", LOAD_TOOLS, "mcp_jira_srv1_tool_5", "mcp_jira_srv1_tool_7"],
    );
    assert.deepEqual(discovery.specs(structuredClone(turns)), discovery.specs(turns));
  });

  it("pas demandée (par défaut) : tous les outils décrits d'emblée, liste identique à chaque tour (cache du fournisseur)", async () => {
    const tools = [search, ...many()];
    const { model, requests } = scripted([() => [call("c1", "mcp_jira_srv1_tool_2", { query: "x" })], () => [{ type: "token", text: "ok" }]]);
    await createChatRunner(model)({ message: "?", tools });
    assert.deepEqual(requests[1]!.tools, requests[0]!.tools);
    assert.deepEqual(requests[0]!.tools, tools.map(toolSpec));
  });
});
