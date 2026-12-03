// Résume un profil CPU V8 (.cpuprofile) : temps propre par fonction et par paquet.
//   node scripts/load/analyse-profile.mjs <fichier.cpuprofile> [lignes]
import { readFileSync } from "node:fs";

const [file, limit = "25"] = process.argv.slice(2);
const profile = JSON.parse(readFileSync(file, "utf8"));
const byId = new Map(profile.nodes.map((node) => [node.id, node]));
const self = new Map();
const intervals = profile.timeDeltas ?? [];
profile.samples.forEach((id, index) => self.set(id, (self.get(id) ?? 0) + (intervals[index] ?? 0)));

const total = [...self.values()].reduce((sum, value) => sum + value, 0);
const functions = new Map();
const packages = new Map();
for (const [id, micros] of self) {
  const { callFrame } = byId.get(id);
  const url = callFrame.url || "(natif)";
  const where = url.match(/node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+)/)?.[1] ?? (url.includes("apps") ? "snowfall" : url.startsWith("node:") ? "node" : url);
  const name = `${callFrame.functionName || "(anonyme)"}  ${where}`;
  functions.set(name, (functions.get(name) ?? 0) + micros);
  packages.set(where, (packages.get(where) ?? 0) + micros);
}
const show = (title, map) => {
  console.log(`\n${title}`);
  for (const [name, micros] of [...map].sort((a, b) => b[1] - a[1]).slice(0, Number(limit))) {
    console.log(`${((micros / total) * 100).toFixed(1).padStart(5)} %  ${name}`);
  }
};
console.log(`Échantillonné : ${(total / 1e6).toFixed(1)} s`);
show("Par paquet (temps propre)", packages);
show("Par fonction (temps propre)", functions);
