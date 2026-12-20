// Jasen, Dec 20, 2026: "Delete them". The 12 X cappers Grok used to follow are deleted for good, names and records.
// Their posts, notes and capper records go from data.json and data-before.json. ParlayBOT's own past Heist and
// Alt lines tickets stay (they are its own picks), and so does the Heist ticket record.
import { readFileSync, writeFileSync, existsSync } from "node:fs";

export const OLD_CAPPERS = ["actionnetworkhq", "the_oddsmaker", "colbymbets", "turveybets", "nickm_hockey", "tonestakes",
  "habibtings", "alexcaruso", "austinsprops", "panpotd", "showtimepicks2", "bigmikepickz"];

const DATA_KEYS = ["capper_notes", "capper_rule_held", "capper_fam_order", "capper_today_date", "heist_originals", "heist_pooled_originals",
  "personal_heist_alt", "heist_alt_personal", "heist_originals_meta", "heist_original_links"];

const read = (f) => (existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null);

export function dropOldCappers({ data: dataFile, before: beforeFile, write = (f, v) => writeFileSync(f, JSON.stringify(v)) }) {
  const out = [];
  const data = read(dataFile);
  if (data) {
    if (Array.isArray(data.cappers)) { out.push(`${dataFile}: ${data.cappers.length} cappers`); data.cappers = []; }
    for (const k of DATA_KEYS) if (k in data) { delete data[k]; out.push(`${dataFile}: ${k}`); }
    if (data.ncaaf_record && typeof data.ncaaf_record === "object" && "cappers" in data.ncaaf_record) { delete data.ncaaf_record.cappers; out.push(`${dataFile}: ncaaf_record.cappers`); }
    // The old Heist rule named the cappers it copied; it goes with them.
    if (data.rules && typeof data.rules === "object" && "heist" in data.rules) { delete data.rules.heist; out.push(`${dataFile}: rules.heist`); }
    write(dataFile, data);
  }
  const before = read(beforeFile);
  if (before) {
    if (Array.isArray(before.cappers)) { out.push(`${beforeFile}: ${before.cappers.length} cappers`); delete before.cappers; }
    if (before.results_cappers) { out.push(`${beforeFile}: results_cappers (${before.results_cappers.rows?.length ?? 0} rows)`); delete before.results_cappers; }
    const rows = before.results_v2?.rows;
    if (Array.isArray(rows)) {
      const keep = rows.filter((r) => !/^cappers?$/i.test(String(r?.cat ?? "").trim()));
      out.push(`${beforeFile}: ${rows.length - keep.length} capper result rows`);
      before.results_v2.rows = keep;
    }
    const plays = before.clv?.plays;
    if (Array.isArray(plays)) {
      const keep = plays.filter((p) => !/^cappers?$/i.test(String(p?.section ?? "").trim()));
      out.push(`${beforeFile}: ${plays.length - keep.length} capper CLV rows`);
      before.clv.plays = keep;
      if (before.clv.by_section && typeof before.clv.by_section === "object") for (const k of Object.keys(before.clv.by_section)) if (/^cappers?$/i.test(k)) delete before.clv.by_section[k];
    }
    write(beforeFile, before);
  }
  return out;
}
