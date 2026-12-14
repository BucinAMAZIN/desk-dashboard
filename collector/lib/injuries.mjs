// Injury status from Sleeper's free player lists (no key; its docs allow non-commercial use and ask for
// at most one pull of the full list a day). Pulled once per Eastern day, before the 7 AM picks, and kept slim.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { canon, nameKey } from "./shared.js";

const UA = { "user-agent": "parlaybot-collector/1.0" };
// Statuses that keep a player out of every pick. Questionable, GTD and day-to-day stay pickable with a note.
export const BLOCKING = new Set(["Out", "IR", "Sus", "PUP", "NA", "COV", "Doubtful", "NFI"]);

export async function loadInjuries(dir, sport, today, hour, log = () => {}, archiveDir = null) {
  const f = `${dir}/${sport}.json`;
  const old = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null;
  if (old && (old.date === today || hour < 6)) return old;
  try {
    const r = await fetch(`https://api.sleeper.app/v1/players/${sport}`, { headers: UA });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const all = await r.json();
    const players = {};
    for (const v of Object.values(all)) {
      if (!v || !v.team || !v.injury_status || !v.full_name) continue;
      (players[nameKey(v.full_name)] ??= []).push({
        name: v.full_name, team: canon(v.team, sport), status: v.injury_status, part: v.injury_body_part ?? null,
        notes: v.injury_notes ?? null, updated: v.news_updated ?? null,
      });
    }
    const out = { sport, date: today, at: new Date().toISOString(), src: "Sleeper player list", players };
    mkdirSync(dir, { recursive: true });
    writeFileSync(f, JSON.stringify(out));
    if (archiveDir) {
      // A dated copy for the graded-prop ledger: who was listed that morning, and for the NFL each team's depth chart.
      const depth = {};
      if (sport === "nfl") {
        for (const v of Object.values(all)) {
          if (!v?.team || !v.full_name || v.depth_chart_order == null || !v.depth_chart_position) continue;
          (depth[canon(v.team, sport)] ??= []).push([v.full_name, v.depth_chart_position, v.depth_chart_order, v.position ?? null]);
        }
      }
      mkdirSync(`${archiveDir}/${today}`, { recursive: true });
      writeFileSync(`${archiveDir}/${today}/injuries-${sport}.json.gz`, gzipSync(JSON.stringify({ ...out, ...(sport === "nfl" ? { depth } : {}) })));
    }
    log(`  ${sport} injuries: ${Object.keys(players).length} players listed by Sleeper`);
    return out;
  } catch (e) {
    log(`  ${sport} injuries: ${e.message}${old ? " (using the last list)" : ""}`);
    return old;
  }
}

/** This player's listing, matched by name and, when two share a name, by team. */
export function injuryOf(inj, sport, name, team) {
  const list = inj?.players?.[nameKey(name)];
  if (!list?.length) return null;
  const t = canon(team, sport);
  return list.find((x) => x.team === t) ?? (list.length === 1 ? list[0] : null);
}

/** The app's status labels: Out, Questionable, GTD. */
export function appLabel(status) {
  if (["Out", "IR", "Sus", "PUP", "NA", "COV", "NFI"].includes(status)) return status === "Out" ? "Out" : `Out (${status})`;
  if (status === "Questionable" || status === "Doubtful") return "Questionable";
  if (status === "GTD" || status === "DTD") return "GTD";
  return null;
}
