import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { priceOf, pricesOf, responseEuros, spendOf, toolCost } from "./costs.js";
import { checkBudget, checkQuota, defaultSettings, memberBudgetOf, memberUsage, type UsageSummary } from "./settings.js";

const prices = { models: { "mistral:mistral-large-latest": { input: 2, output: 6 }, "mistral:*": { input: 0.1, output: 0.3 } }, tools: { image: 0.04 } };

describe("Consommation par membre (administrateur)", () => {
  it("jetons et euros de chaque membre ; outils seuls comptés ; modèle sans tarif signalé", () => {
    const rows = memberUsage(
      new Map([
        ["u1", [{ provider: "mistral" as const, model: "mistral-large-latest", inputTokens: 1_000_000, outputTokens: 500_000 }]],
        ["u2", [{ provider: "openai" as const, model: "gpt-x", inputTokens: 10, outputTokens: 0 }]],
      ]),
      new Map([
        ["u1", { image: 2 }],
        ["u3", { image: 1 }],
      ]),
      prices,
    );
    const byId = Object.fromEntries(rows.map((row) => [row.userId, row]));
    // 1 × 2 € + 0,5 × 6 € + 2 images à 0,04 €.
    assert.deepEqual(byId.u1, { userId: "u1", tokens: 1_500_000, euros: 5.08, unpriced: false });
    assert.deepEqual(byId.u2, { userId: "u2", tokens: 10, euros: 0, unpriced: true });
    assert.deepEqual(byId.u3, { userId: "u3", tokens: 0, euros: 0.04, unpriced: false });
  });
});

describe("Coût d'une réponse : ses outils", () => {
  it("appels au tarif de l'outil, comme la dépense du mois ; sans tarif : 0 € ; rien d'appelé : rien ; valeurs absurdes ignorées", () => {
    assert.deepEqual(toolCost({ image: 2, code: 1 }, prices), { calls: { image: 2, code: 1 }, euros: 0.08 });
    assert.equal(toolCost({ image: 2, code: 1 }, prices)!.euros, spendOf([], { image: 2, code: 1 }, prices).tools);
    assert.equal(toolCost({}, prices), undefined);
    assert.equal(toolCost(undefined, prices), undefined);
    assert.deepEqual(toolCost({ web: -3, image: 1.5, code: 2 } as never, prices), { calls: { code: 2 }, euros: 0 });
    // Ce que la réponse a coûté : jetons (sauf clé personnelle : absents) plus outils.
    assert.equal(responseEuros({ euros: 2, tools: { calls: { image: 1 }, euros: 0.04 } }), 2.04);
    assert.equal(responseEuros({ tools: { calls: { image: 1 }, euros: 0.04 } }), 0.04);
    assert.equal(responseEuros({}), 0);
  });
});

describe("Coûts en euros", () => {
  it("tarif du modèle, sinon du fournisseur ; local gratuit ; externe sans tarif : inconnu", () => {
    assert.deepEqual(priceOf(prices, "mistral", "mistral-large-latest"), { input: 2, output: 6 });
    assert.deepEqual(priceOf(prices, "mistral", "mistral-small-latest"), { input: 0.1, output: 0.3 });
    // Consommation d'avant le comptage par modèle (modèle inconnu) : tarif du fournisseur.
    assert.deepEqual(priceOf(prices, "mistral", ""), { input: 0.1, output: 0.3 });
    assert.deepEqual(priceOf(prices, "local", "qwen3:8b"), { input: 0, output: 0 });
    assert.equal(priceOf(prices, "openai", "gpt-x"), null);
  });

  it("dépense : jetons et outils ; les modèles sans tarif sont signalés, jamais comptés au hasard", () => {
    const spend = spendOf(
      [
        { provider: "mistral", model: "mistral-large-latest", inputTokens: 1_000_000, outputTokens: 500_000 },
        { provider: "openai", model: "gpt-x", inputTokens: 10, outputTokens: 0 },
        { provider: "anthropic", model: "c", inputTokens: 0, outputTokens: 0 },
      ],
      { image: 25, code: 3 },
      prices,
    );
    assert.equal(spend.tokens, 5);
    assert.equal(spend.tools, 1);
    assert.equal(spend.euros, 6);
    // Sans consommation : pas signalé.
    assert.deepEqual(spend.unpriced, ["openai:gpt-x"]);
  });

  it("tarifs lus en base : négatif, infini, trop grand ou clé inconnue ignorés", () => {
    const read = pricesOf({
      models: { "mistral:*": { input: -1, output: 1 }, "pirate:x": { input: 1, output: 1 }, "openai:gpt-x": { input: 1e9, output: 1 }, "google:*": { input: 0.5, output: 1 } },
      tools: { image: Infinity, code: 0.1, other: 1 },
    });
    assert.deepEqual(read, { models: { "google:*": { input: 0.5, output: 1 } }, tools: { code: 0.1 } });
    assert.deepEqual(pricesOf(null), { models: {}, tools: {} });
  });

  it("budgets : organisation puis membre ; sans dépenses calculées, rien n'est bloqué", () => {
    const usage = (organization: number, mine: number): Pick<UsageSummary, "spend"> => ({
      spend: { organization: { euros: organization, tokens: organization, tools: 0, unpriced: [] }, mine: { euros: mine, tokens: mine, tools: 0, unpriced: [] } },
    });
    const settings = { ...defaultSettings, monthlyBudget: 100, memberMonthlyBudget: 10 };
    assert.deepEqual(checkBudget(settings, usage(50, 5)), { allowed: true });
    assert.deepEqual(checkBudget(settings, usage(100, 5)), { allowed: false, reason: "budget_exceeded" });
    assert.deepEqual(checkBudget(settings, usage(50, 10)), { allowed: false, reason: "member_budget_exceeded" });
    assert.deepEqual(checkBudget(settings, {}), { allowed: true });
    assert.deepEqual(checkBudget(defaultSettings, usage(1e9, 1e9)), { allowed: true });
    // Avant chaque réponse : après les plafonds de jetons.
    const summary: UsageSummary = { period: "2026-11-01", total: { inputTokens: 0, outputTokens: 0 }, byProvider: {}, mine: { inputTokens: 0, outputTokens: 0 }, ...usage(0, 10) };
    assert.deepEqual(checkQuota(settings, summary, "mistral"), { allowed: false, reason: "member_budget_exceeded" });
  });

  it("budget propre à un membre : remplace le défaut, plus haut, plus bas, illimité ou 0 €", () => {
    const spent = (mine: number, memberBudget?: number | null): Pick<UsageSummary, "spend" | "memberBudget"> => ({
      spend: { organization: { euros: mine, tokens: mine, tools: 0, unpriced: [] }, mine: { euros: mine, tokens: mine, tools: 0, unpriced: [] } },
      ...(memberBudget !== undefined ? { memberBudget } : {}),
    });
    const settings = { ...defaultSettings, memberMonthlyBudget: 20 };
    assert.deepEqual(checkBudget(settings, spent(25)), { allowed: false, reason: "member_budget_exceeded" });
    // Exception plus haute (équipe data) : 25 € passent.
    assert.deepEqual(checkBudget(settings, spent(25, 50)), { allowed: true });
    // Plus basse : bloqué avant le défaut.
    assert.deepEqual(checkBudget(settings, spent(6, 5)), { allowed: false, reason: "member_budget_exceeded" });
    // Illimité pour cette personne, même au-delà du défaut.
    assert.deepEqual(checkBudget(settings, spent(1_000, null)), { allowed: true });
    // 0 € : plus rien aux frais de l'organisation, même sans défaut.
    assert.deepEqual(checkBudget(defaultSettings, spent(0, 0)), { allowed: false, reason: "member_budget_exceeded" });
    assert.equal(memberBudgetOf(settings, {}), 20);
    assert.equal(memberBudgetOf(settings, { memberBudget: null }), null);
  });
});
