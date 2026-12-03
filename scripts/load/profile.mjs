// Banc de charge : profil CPU de l'API (V8) pendant LOAD_PROFILE_SECONDS, écrit
// dans LOAD_PROFILE_OUT (.cpuprofile, lisible par Chrome DevTools ou analyse-profile.mjs).
// Chargé uniquement par scripts/load-test.sh (node --import), jamais en production.
import { writeFileSync } from "node:fs";
import { Session } from "node:inspector/promises";

const out = process.env.LOAD_PROFILE_OUT;
const seconds = Number(process.env.LOAD_PROFILE_SECONDS ?? 100);
if (out) {
  const session = new Session();
  session.connect();
  await session.post("Profiler.enable");
  await session.post("Profiler.setSamplingInterval", { interval: 1000 });
  await session.post("Profiler.start");
  setTimeout(async () => {
    const { profile } = await session.post("Profiler.stop");
    writeFileSync(out, JSON.stringify(profile));
    console.error(`profil CPU écrit : ${out}`);
  }, seconds * 1000).unref();
}
