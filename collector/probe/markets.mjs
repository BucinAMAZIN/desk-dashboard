// Read-only probe of Linemate's public feed for ParlayBOT's collector: markets, books, row fields.
import { mkdirSync, writeFileSync } from "node:fs";
const H = { "user-agent": "Mozilla/5.0", accept: "application/json", origin: "https://linemate.io", referer: "https://linemate.io/" };
const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
const get = async (u) => { const r = await fetch(u, { headers: H }); const t = await r.text(); try { return { s: r.status, j: JSON.parse(t) }; } catch { return { s: r.status, j: null, t: t.slice(0, 200) }; } };
const out = {};
for (const sport of ["nba", "nhl", "nfl", "ncaab", "ncaaf"]) {
  const types = {}; let total = 0; const samples = {};
  for (let p = 0; p < 80; p++) {
    const r = await get(`https://api.linemate.io/api/${sport}/v1/trends/straights?limit=50&offset=${p * 50}`);
    const rows = Array.isArray(r.j) ? r.j : [];
    total += rows.length;
    for (const row of rows) {
      const m = isObj(row.market) ? row.market : {};
      const k = `${row.type}:${m.name}`;
      const t = (types[k] ??= { n: 0, hr: 0, pin: 0, books: {} }); t.n++;
      const b = isObj(m.books) ? m.books : {};
      if (b.hardrock) t.hr++; if (b.pinnacle) t.pin++;
      for (const name of Object.keys(b)) t.books[name] = (t.books[name] || 0) + 1;
      if (!samples[k]) samples[k] = row;
    }
    if (rows.length < 50) { if (!rows.length && p === 0) out[`${sport}_err`] = r.s + " " + (r.t || ""); break; }
    await new Promise((z) => setTimeout(z, 150));
  }
  out[sport] = { total, types };
  mkdirSync("collector/probe/out", { recursive: true });
  writeFileSync(`collector/probe/out/${sport}-samples.json`, JSON.stringify(samples, null, 1));
}
writeFileSync("collector/probe/out/markets.json", JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1).slice(0, 6000));
