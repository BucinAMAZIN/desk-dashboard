// Linemate's public JSON feed (the one its own web pages read without a login). Adapted from Sharpside's lib/linemate.mjs.
const BASE = "https://api.linemate.io/api";
const H = { "user-agent": "Mozilla/5.0", accept: "application/json", origin: "https://linemate.io", referer: "https://linemate.io/" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, tries = 3) {
  for (let i = 0; ; i++) {
    try {
      const res = await fetch(url, { headers: H });
      if (res.ok) return await res.json();
      if (i >= tries - 1 || (res.status < 500 && res.status !== 429)) throw new Error(`Linemate ${res.status}`);
    } catch (e) {
      if (i >= tries - 1) throw e;
    }
    await sleep(1500 * (i + 1));
  }
}

/** Every row Linemate shows for a sport: every market, main and alternate lines, every book. */
export async function loadSport(sport, maxPages = 300) {
  const rows = [];
  for (let page = 0; page < maxPages; page++) {
    const got = await get(`${BASE}/${sport}/v1/trends/straights?limit=50&offset=${page * 50}`);
    const list = Array.isArray(got) ? got : [];
    rows.push(...list);
    if (list.length < 50) break;
    await sleep(150);
  }
  return rows;
}
