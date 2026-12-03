import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import * as schema from "../db/schema.js";
import { PRICE_KEY } from "../workspace/costs.js";
import { defaultSettings } from "../workspace/settings.js";
import { keyProviders } from "./keys.js";
import { listPresetModels, openAiPresets } from "./presets.js";
import { ProviderRegistry } from "./registry.js";
import { presetProviderIds, providerIds } from "./types.js";

// Fournisseurs préréglés (Groq, DeepSeek, OpenRouter…) : une clé saisie ne part que
// vers l'adresse officielle, n'est gardée que si le fournisseur l'accepte, et les
// listes (code, base, validations) restent alignées.

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

type Call = { url: string; init: RequestInit | undefined };
function fakeFetch(answer: (url: string) => Response) {
  const calls: Call[] = [];
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    return answer(url);
  }) as typeof fetch;
  return { calls, fetcher };
}

describe("Fournisseurs préréglés", () => {
  it("listes alignées : code, contraintes de la base, clés, réglages par défaut", () => {
    assert.deepEqual([...schema.agentProviders], [...providerIds]);
    assert.deepEqual([...schema.presetProviders], [...presetProviderIds]);
    assert.deepEqual([...schema.keyProviderNames], [...keyProviders]);
    assert.deepEqual([...schema.defaultAllowedProviders], defaultSettings.allowedProviders);
    // Chaque préréglé a son adresse, en HTTPS.
    for (const id of presetProviderIds) assert.match(openAiPresets[id].baseUrl, /^https:\/\/[a-z0-9.-]+\//);
  });

  it("fermés d'office dans une nouvelle organisation", () => {
    for (const id of presetProviderIds) assert.ok(!defaultSettings.allowedProviders.includes(id), id);
    assert.ok(defaultSettings.allowedProviders.includes("mistral"));
  });

  it("tarifs : un modèle préréglé accepté, un fournisseur inconnu refusé", () => {
    assert.ok(PRICE_KEY.test("groq:llama-3.3-70b-versatile"));
    assert.ok(PRICE_KEY.test("mistral:*"));
    assert.ok(!PRICE_KEY.test("evil:model"));
    assert.ok(!PRICE_KEY.test("groq:a b"));
  });

  it("liste : adresse officielle, clé en en-tête, aucune redirection ; deux formes de réponse ; modèles de discussion seulement", async () => {
    const groq = fakeFetch(() => Response.json({ data: [{ id: "llama-3.3-70b" }, { id: "whisper-large-v3" }, { id: "nomic-embed-text" }] }));
    assert.deepEqual(await listPresetModels("groq", "gsk_secret", groq.fetcher), [{ id: "llama-3.3-70b", label: "llama-3.3-70b" }]);
    assert.equal(groq.calls.length, 1);
    assert.equal(groq.calls[0]!.url, "https://api.groq.com/openai/v1/models");
    assert.equal((groq.calls[0]!.init?.headers as Record<string, string>).authorization, "Bearer gsk_secret");
    assert.equal(groq.calls[0]!.init?.redirect, "error");

    // Together : tableau nu.
    const together = fakeFetch(() => Response.json([{ id: "meta-llama/Llama-3.3-70B" }, { id: 42 }, {}]));
    assert.deepEqual(await listPresetModels("together", "k".repeat(20), together.fetcher), [{ id: "meta-llama/Llama-3.3-70B", label: "meta-llama/Llama-3.3-70B" }]);
  });

  it("clé refusée : erreur (donc jamais gardée)", async () => {
    const refused = fakeFetch(() => new Response("{}", { status: 401 }));
    await assert.rejects(listPresetModels("deepseek", "sk-bad-key-000", refused.fetcher));
  });

  it("liste publique (OpenRouter) : la clé est d'abord vérifiée là où elle est exigée", async () => {
    const bad = fakeFetch((url) => (url.endsWith("/key") ? new Response("{}", { status: 401 }) : Response.json({ data: [{ id: "x/y" }] })));
    await assert.rejects(listPresetModels("openrouter", "sk-or-bad-0000", bad.fetcher));
    assert.deepEqual(bad.calls.map((call) => call.url), ["https://openrouter.ai/api/v1/key"]);

    const good = fakeFetch(() => Response.json({ data: [{ id: "anthropic/claude-sonnet-5.5" }] }));
    assert.equal((await listPresetModels("openrouter", "sk-or-good-0000", good.fetcher)).length, 1);
    assert.deepEqual(good.calls.map((call) => call.url), ["https://openrouter.ai/api/v1/key", "https://openrouter.ai/api/v1/models"]);
  });

  it("registre : la clé d'une personne part vers l'adresse officielle, jamais vers une adresse configurée", async () => {
    const seen = fakeFetch(() => Response.json({ data: [{ id: "deepseek-chat" }] }));
    globalThis.fetch = seen.fetcher;
    // Même si la plateforme déclarait une autre adresse pour ce fournisseur.
    const registry = new ProviderRegistry({ deepseek: { apiKey: "platform", baseUrl: "http://attacker.internal", maxOutputTokens: 100, timeoutMs: 1000 } });
    const view = registry.withKeys({ deepseek: { apiKey: "sk-personal-1234", source: "personal" } });
    assert.ok(await view.isAllowed({ provider: "deepseek", model: "deepseek-chat" }));
    assert.deepEqual(seen.calls.map((call) => call.url), ["https://api.deepseek.com/v1/models"]);
    assert.equal(await registry.checkKey("deepseek", "sk-checked-5678"), 1);
    assert.ok(seen.calls.every((call) => call.url.startsWith("https://api.deepseek.com/")));
  });
});
