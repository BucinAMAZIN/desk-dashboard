// Jasen, Dec 21, 2026: "Can we remove NCAA basketball and football?", "Both.", "We can delete both NCAA".
// College basketball and college football leave ParlayBOT: no picks, no saved lines, and their saved data is deleted.
import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";

const NCAA = /ncaa|college/i;
const isNcaa = (v) => NCAA.test(String(v ?? ""));
const read = (f) => (existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null);

/** Remove rows whose sport is NCAA from an array, and keys named for NCAA from an object. Returns how many went. */
function scrub(node, path, out, depth = 0) {
  if (!node || typeof node !== "object" || depth > 8) return;
  if (Array.isArray(node)) {
    const lead = /^\s*(NCAA|ncaa)/;
    const keep = node.filter((x) => {
      if (typeof x === "string") return !lead.test(x);
      if (!x || typeof x !== "object" || Array.isArray(x)) return true;
      return !(isNcaa(x.sport) || isNcaa(x.league) || isNcaa(x.sp) || lead.test(String(x.name ?? "")) || lead.test(String(x.pick ?? "")) || lead.test(String(x.prop ?? "")));
    });
    if (keep.length !== node.length) { out.push(`${path}: ${node.length - keep.length} rows`); node.splice(0, node.length, ...keep); }
    for (const x of node) scrub(x, `${path}[]`, out, depth + 1);
    return;
  }
  for (const k of Object.keys(node)) {
    if (/^ncaa|^ncaam$|^ncaaf|^ncaab|^NCAA/i.test(k) || /\bNCAA/.test(k)) { delete node[k]; out.push(`${path}/${k}`); continue; }
    scrub(node[k], `${path}/${k}`, out, depth + 1);
  }
}

export function dropNcaa({ files, dayDir, write = (f, v) => writeFileSync(f, JSON.stringify(v)) }) {
  const out = [];
  for (const f of files) {
    const data = read(f);
    if (!data) continue;
    const before = out.length;
    scrub(data, f, out);
    if (out.length !== before) write(f, data);
  }
  // Saved day files: the NCAA snapshot sizes, start times and closing-line notes.
  if (dayDir && existsSync(dayDir)) {
    for (const name of readdirSync(dayDir).filter((n) => n.endsWith(".json"))) {
      const f = `${dayDir}/${name}`;
      const day = read(f);
      if (!day) continue;
      let changed = false;
      for (const k of ["starts", "linesUp", "slate"]) if (day[k]) for (const s of ["ncaab", "ncaaf"]) if (s in day[k]) { delete day[k][s]; changed = true; }
      for (const k of ["archive", "closes"]) if (day[k]) for (const stamp of Object.values(day[k])) for (const s of ["ncaab", "ncaaf"]) if (stamp && s in stamp) { delete stamp[s]; changed = true; }
      const items = Array.isArray(day.items) ? day.items.filter((i) => !["ncaab", "ncaaf"].includes(i.sport)) : null;
      if (items && items.length !== day.items.length) { day.items = items; changed = true; }
      if (changed) { write(f, day); out.push(`${f}: NCAA notes`); }
    }
  }
  return out;
}
