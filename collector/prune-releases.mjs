// Deletes saved Linemate snapshots and graded files from seasons no longer kept (Jasen's call, Dec 15, 2026:
// this season and last season only, older ones deleted completely). Only monthly releases named linemate-YYYY-MM (and their overflow linemate-YYYY-MM-2, -3 ...) are touched.
// Each file goes by its own date and sport; a release left empty is deleted with its tag.
import { keepFrom, keeps, keepFromAll, SEASON_SPORTS } from "./lib/season.mjs";

const REPO = process.env.GITHUB_REPOSITORY ?? "BucinAMAZIN/desk-dashboard";
const token = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN;
const dry = process.argv.includes("--dry");
const today = (process.env.COLLECTOR_NOW ? new Date(process.env.COLLECTOR_NOW) : new Date()).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
const TAG = /^linemate-(\d{4})-(\d{2})(?:-\d+)?$/; // a full month continues in linemate-YYYY-MM-2, -3 ...
const ASSET = /^(\d{4}-\d{2}-\d{2})_.*-([a-z]+)\.json\.gz$/;

async function gh(path, method = "GET") {
  const r = await fetch(`https://api.github.com/repos/${REPO}${path}`, { method, headers: { accept: "application/vnd.github+json", authorization: `Bearer ${token}`, "user-agent": "parlaybot-collector/1.0" } });
  if (method === "DELETE") { if (!r.ok && r.status !== 404) throw new Error(`${method} ${path}: HTTP ${r.status}`); return null; }
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.json();
}

/** Should this saved file go? By its own date and sport; a file with no known sport goes once no sport keeps its date. */
export function goes(name, today) {
  const m = ASSET.exec(name);
  if (!m) return false;
  const [, date, sport] = m;
  if (SEASON_SPORTS.includes(sport)) return !keeps(sport, date, today);
  return date < keepFromAll(today);
}

async function main() {
  if (!token) { console.log("prune releases: no token, skipped"); return; }
  // A month that starts on or after every sport's first kept day has nothing to delete.
  const allKeep = SEASON_SPORTS.map((s) => keepFrom(s, today)).sort().at(-1);
  let deleted = 0, dropped = 0;
  for (let page = 1; page <= 10; page++) {
    const rels = await gh(`/releases?per_page=100&page=${page}`);
    for (const rel of rels) {
      const m = TAG.exec(rel.tag_name ?? "");
      if (!m) continue;
      if (`${m[1]}-${m[2]}-01` >= allKeep) continue;
      const assets = [];
      for (let p = 1; p <= 30; p++) {
        const got = await gh(`/releases/${rel.id}/assets?per_page=100&page=${p}`);
        assets.push(...got);
        if (got.length < 100) break;
      }
      const gone = assets.filter((a) => goes(a.name, today));
      if (!gone.length) continue;
      if (gone.length === assets.length) {
        console.log(`prune releases: ${rel.tag_name} holds only old seasons, deleting it (${assets.length} files)`);
        if (!dry) { await gh(`/releases/${rel.id}`, "DELETE"); await gh(`/git/refs/tags/${rel.tag_name}`, "DELETE"); }
        dropped++;
        continue;
      }
      console.log(`prune releases: ${rel.tag_name}: deleting ${gone.length} of ${assets.length} files from old seasons`);
      if (!dry) for (const a of gone) await gh(`/releases/assets/${a.id}`, "DELETE");
      deleted += gone.length;
    }
    if (rels.length < 100) break;
  }
  console.log(`prune releases: ${dropped} releases and ${deleted} files deleted${dry ? " (dry run)" : ""}`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.log(`prune releases: ${e.message}`); });
