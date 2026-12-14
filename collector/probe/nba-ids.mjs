// Probe: which NBA players in Dec 13's graded file have no ESPN id in the Wikidata map, and does Wikidata have them another way?
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { gunzipSync } from "node:zlib";
const UA = { "user-agent": "parlaybot-collector/1.0" };
import { nameKey } from "../lib/shared.js";
const map = JSON.parse(readFileSync("collector/state/ids/nba-espn.json", "utf8")).byName;
const buf = Buffer.from(await (await fetch("https://github.com/BucinAMAZIN/desk-dashboard/releases/download/linemate-2026-12/2026-12-13_graded-nba.json.gz", { headers: UA })).arrayBuffer());
const lines = JSON.parse(gunzipSync(buf)).lines;
const names = [...new Set(lines.map((x) => (typeof x.player === "object" ? x.player.name : x.player)))];
const missing = names.filter((n) => !map[nameKey(n)]);
const out = { players: names.length, missing, keyCheck: names.slice(0, 5).map((n) => [n, nameKey(n), map[nameKey(n)] ?? null]) };
const vals = missing.map((n) => JSON.stringify(n) + "@en").join(" ");
const q = `SELECT ?name ?p ?espn ?how WHERE { VALUES ?name { ${vals} } { ?p rdfs:label ?name BIND("label" AS ?how) } UNION { ?p skos:altLabel ?name BIND("alias" AS ?how) } ?p wdt:P106 wd:Q3665646 . OPTIONAL { ?p wdt:P3685 ?espn } }`;
const r = await fetch(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(q)}`, { headers: { ...UA, accept: "application/sparql-results+json" } });
out.wikidataStatus = r.status;
out.found = r.ok ? (await r.json()).results.bindings.map((b) => ({ name: b.name.value, item: b.p.value.split("/").pop(), espn: b.espn?.value ?? null, how: b.how.value })) : (await r.text()).slice(0, 300);
mkdirSync("collector/probe/out", { recursive: true });
writeFileSync("collector/probe/out/nba-ids.json", JSON.stringify(out, null, 1));
console.log(JSON.stringify(out).slice(0, 2000));
