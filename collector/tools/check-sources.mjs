// One-off check of the sources MLB and WNBA grading would use. Prints only; changes nothing.
import { gameLog } from "../lib/espn.mjs";

const UA = { "user-agent": "parlaybot-collector/1.0", accept: "application/sparql-results+json" };
const sparql = async (q) => (await (await fetch(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(q)}`, { headers: UA })).json()).results.bindings;

try {
  const props = await sparql('SELECT ?prop ?l WHERE { ?prop a wikibase:Property ; rdfs:label ?l . FILTER(lang(?l)="en" && CONTAINS(?l, "ESPN")) }');
  for (const b of props) console.log("prop", b.prop.value.split("/").pop(), b.l.value);
} catch (e) { console.log("wikidata props:", e.message); }

for (const [sport, id, who] of [["mlb", "33192", "Aaron Judge"], ["mlb", "39832", "Gerrit Cole"], ["wnba", "3149391", "A'ja Wilson"]]) {
  try {
    const rows = await gameLog(sport, id);
    console.log(sport, who, "games", rows.length, "latest", rows[0]?.date, JSON.stringify(rows[0]?.raw), JSON.stringify(rows[0]?.meta));
  } catch (e) { console.log(sport, who, e.message); }
}
