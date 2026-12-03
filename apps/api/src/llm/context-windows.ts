// Fenêtre de contexte d'un modèle (jetons qu'il peut lire en une fois), pour le
// cercle de contexte de l'interface. Valeurs publiées par les fournisseurs,
// arrondies vers le bas quand elles varient selon la version ; un modèle
// inconnu prend la valeur prudente de son fournisseur. Indicatif : ce n'est
// jamais une limite appliquée par Snowfall.

const BY_MODEL: [RegExp, number][] = [
  [/^claude-/, 200_000],
  [/^gemini-/, 1_000_000],
  [/^gpt-4\.1/, 1_000_000],
  [/^gpt-5/, 400_000],
  [/^(gpt-4o|o1|o3|o4)/, 128_000],
  [/^(mistral-large|mistral-medium|mistral-small|magistral|pixtral|ministral|codestral)/, 128_000],
];

const BY_PROVIDER: Record<string, number> = {
  anthropic: 200_000,
  google: 1_000_000,
  openai: 128_000,
  mistral: 128_000,
  // Modèle local ou fournisseur maison : souvent configurés plus court.
  local: 32_000,
  custom: 32_000,
  echo: 8_000,
};

export function contextWindowOf(provider: string, model: string): number {
  const name = model.toLowerCase().split("/").at(-1) ?? "";
  for (const [pattern, size] of BY_MODEL) if (pattern.test(name)) return size;
  return BY_PROVIDER[provider] ?? 128_000;
}
