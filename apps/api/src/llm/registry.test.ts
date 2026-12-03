import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";
import { ProviderRegistry, type ProviderAdapter } from "./registry.js";
import type { ProviderId, ProviderSettings } from "./types.js";

// Listes de modèles : un fournisseur en panne ne doit pas faire attendre chaque
// ouverture de page (échec mémorisé), et une page qui n'a besoin que d'un
// fournisseur n'interroge pas les autres.

function registry(failing: ProviderId[]) {
  const calls: ProviderId[] = [];
  const adapter = (id: ProviderId, _settings: ProviderSettings): ProviderAdapter => ({
    list: async () => {
      calls.push(id);
      if (failing.includes(id)) throw new Error("ECONNREFUSED");
      return [{ id: "m1", label: "M1" }];
    },
    create: () => {
      throw new Error("non utilisé");
    },
  });
  const settings = { apiKey: "k", maxOutputTokens: 100, timeoutMs: 1000 };
  return { calls, registry: new ProviderRegistry({ openai: settings, local: settings }, { adapter }) };
}

describe("Listes de modèles", () => {
  it("fournisseur injoignable : un seul essai par minute, pas un par ouverture", async () => {
    mock.timers.enable({ apis: ["Date"], now: 0 });
    try {
      const { calls, registry: models } = registry(["local"]);
      for (let index = 0; index < 5; index++) {
        const catalog = await models.catalog();
        assert.equal(catalog.find((item) => item.id === "local")?.available, false);
        assert.equal(catalog.find((item) => item.id === "openai")?.available, true);
      }
      assert.equal(calls.filter((id) => id === "local").length, 1);
      // La liste réussie reste en cache, elle aussi.
      assert.equal(calls.filter((id) => id === "openai").length, 1);

      // Une minute plus tard : nouvel essai (le serveur a pu redémarrer).
      mock.timers.tick(61_000);
      await models.catalog();
      assert.equal(calls.filter((id) => id === "local").length, 2);
    } finally {
      mock.timers.reset();
    }
  });

  it("un seul fournisseur demandé : les autres ne sont pas interrogés", async () => {
    const { calls, registry: models } = registry([]);
    assert.equal(await models.listModels("custom"), null);
    assert.deepEqual(await models.listModels("openai"), [{ id: "m1", label: "M1" }]);
    assert.deepEqual(calls, ["openai"]);
  });
});
