// One-off check of the sources MLB grading would use. Prints only; changes nothing.
import { gameLog } from "../lib/espn.mjs";

const UA = { "user-agent": "parlaybot-collector/1.0", accept: "application/sparql-results+json" };
const sparql = async (q) => (await (await fetch(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(q)}`, { headers: UA })).json()).results.bindings;

const q = 'SELECT ?espn ?name WHERE { VALUES ?name { "Tarik Skubal"@en "Shohei Ohtani"@en "Paul Skenes"@en "Aaron Judge"@en } ?p rdfs:label ?name ; wdt:P3571 ?espn . }';
const ids = await sparql(q);
const all = await sparql('SELECT (COUNT(?espn) AS ?n) WHERE { ?p wdt:P3571 ?espn . }');
console.log("P3571 count", all[0]?.n?.value);
for (const b of ids) {
  const name = b.name.value, id = b.espn.value;
  try {
    const rows = await gameLog("mlb", id);
    console.log("mlb", name, id, "games", rows.length, "latest", rows[0]?.date, JSON.stringify(rows[0]?.raw));
  } catch (e) { console.log("mlb", name, id, e.message); }
}
