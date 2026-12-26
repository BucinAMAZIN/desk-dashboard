// Player photos for the Data chip's player card, from Wikimedia Commons (free licenses), found through Wikidata (CC0).
// Each name is looked up once and kept in collector/state/ids/photos.json; a name with no photo is tried again after 30 days.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { nameKey } from "./shared.js";

const UA = { "user-agent": "parlaybot-collector/1.0" };
// Wikidata occupations: basketball player, ice hockey player, American football player.
const JOB = { nba: "Q3665646", nhl: "Q11774891", nfl: "Q19204627" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function sparql(q) {
  for (let i = 0; ; i++) {
    const r = await fetch("https://query.wikidata.org/sparql", {
      method: "POST",
      headers: { ...UA, accept: "application/sparql-results+json", "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ query: q, format: "json" }),
      signal: AbortSignal.timeout(60000),
    });
    if (r.ok) return r.json();
    if (i >= 2 || (r.status < 500 && r.status !== 429)) throw new Error(`Wikidata HTTP ${r.status}`);
    await sleep(3000 * (i + 1));
  }
}

const lit = (s) => `"${String(s).replace(/["\\]/g, "")}"@en`;

/**
 * Commons file names for these players ({ "TEAM|Name": "File.jpg" }), matched by English name or alias and the sport's occupation.
 * Two people with one name: the one born last, the active player in almost every case.
 */
export async function photosFor(sport, names, stateDir, now, log = () => {}) {
  const job = JOB[sport];
  const f = `${stateDir}/ids/photos.json`;
  const cache = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : {};
  const fresh = (c) => c && (c.f || now.getTime() - Date.parse(c.at) < 30 * 86400e3);
  const want = [...new Set(names.map(([n]) => n))].filter((n) => n && !fresh(cache[`${sport}|${nameKey(n)}`]));
  if (job && want.length) {
    let found = 0;
    try {
      for (let i = 0; i < want.length; i += 120) {
        const batch = want.slice(i, i + 120);
        const q = `SELECT ?name ?img ?born WHERE { VALUES ?name { ${batch.map(lit).join(" ")} } ?p rdfs:label|skos:altLabel ?name ; wdt:P106 wd:${job} ; wdt:P18 ?img . OPTIONAL { ?p wdt:P569 ?born } }`;
        const j = await sparql(q);
        const best = new Map();
        for (const b of j.results?.bindings ?? []) {
          const n = b.name?.value;
          const img = b.img?.value ?? "";
          const file = decodeURIComponent(img.split("/Special:FilePath/")[1] ?? "");
          if (!n || !file) continue;
          const born = b.born?.value ?? "";
          const old = best.get(n);
          if (!old || born > old.born) best.set(n, { file, born });
        }
        for (const n of batch) {
          const b = best.get(n);
          if (b) found++;
          cache[`${sport}|${nameKey(n)}`] = { f: b?.file ?? "", at: now.toISOString() };
        }
        await sleep(1000);
      }
      mkdirSync(`${stateDir}/ids`, { recursive: true });
      writeFileSync(f, JSON.stringify(cache));
      log(`  photos ${sport}: ${found} of ${want.length} new names found on Wikimedia Commons`);
    } catch (e) { log(`  photos ${sport}: ${e.message}`); }
  }
  const out = {};
  for (const [n, team] of names) { const c = cache[`${sport}|${nameKey(n)}`]; if (c?.f) out[`${team}|${n}`] = c.f; }
  return out;
}
