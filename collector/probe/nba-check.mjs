// Why did NBA's CDN fail? One call each, same name, log the error cause.
import { writeFileSync } from "node:fs";
const out = [];
for (const url of ["https://cdn.nba.com/static/json/staticData/scheduleLeagueV2_1.json", "https://cdn.nba.com/static/json/liveData/boxscore/boxscore_0022000181.json"]) {
  const t = Date.now();
  try { const r = await fetch(url, { headers: { "user-agent": "parlaybot-collector" }, signal: AbortSignal.timeout(30000) }); const b = await r.text(); out.push({ url, status: r.status, server: r.headers.get("server"), ms: Date.now() - t, head: b.slice(0, 200) }); }
  catch (e) { out.push({ url, error: String(e), cause: String(e.cause ?? ""), code: e.cause?.code, ms: Date.now() - t }); }
  await new Promise((r) => setTimeout(r, 3000));
}
writeFileSync("collector/probe/out/nba-check.json", JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
