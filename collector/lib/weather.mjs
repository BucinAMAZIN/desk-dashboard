// Game-time weather for outdoor games, from Open-Meteo (free, no key; data CC BY 4.0, credit Open-Meteo.com),
// with the roof type and the reported temperature and wind from nflverse's schedule file where it has them.
const UA = { "user-agent": "parlaybot-collector/1.0" };

// NFL home stadiums by team code: [latitude, longitude, roof]. Domes and fixed roofs get no outdoor weather.
export const NFL_PARKS = {
  ARI: [33.5276, -112.2626, "retractable"], ATL: [33.7554, -84.4008, "retractable"], BAL: [39.278, -76.6227, "outdoors"],
  BUF: [42.7738, -78.787, "outdoors"], CAR: [35.2258, -80.8528, "outdoors"], CHI: [41.8623, -87.6167, "outdoors"],
  CIN: [39.0955, -84.5161, "outdoors"], CLE: [41.5061, -81.6995, "outdoors"], DAL: [32.7473, -97.0945, "retractable"],
  DEN: [39.7439, -105.0201, "outdoors"], DET: [42.34, -83.0456, "dome"], GB: [44.5013, -88.0622, "outdoors"],
  HOU: [29.6847, -95.4107, "retractable"], IND: [39.7601, -86.1639, "retractable"], JAX: [30.3239, -81.6373, "outdoors"],
  KC: [39.0489, -94.4839, "outdoors"], LV: [36.0909, -115.1833, "dome"], LAC: [33.9535, -118.3392, "dome"], LAR: [33.9535, -118.3392, "dome"],
  MIA: [25.958, -80.2389, "outdoors"], MIN: [44.9737, -93.2581, "dome"], NE: [42.0909, -71.2643, "outdoors"], NO: [29.9511, -90.0812, "dome"],
  NYG: [40.8135, -74.0745, "outdoors"], NYJ: [40.8135, -74.0745, "outdoors"], PHI: [39.9008, -75.1675, "outdoors"],
  PIT: [40.4468, -80.0158, "outdoors"], SF: [37.403, -121.97, "outdoors"], SEA: [47.5952, -122.3316, "outdoors"],
  TB: [27.9759, -82.5033, "outdoors"], TEN: [36.1665, -86.7713, "outdoors"], WSH: [38.9077, -76.8645, "outdoors"],
};

const cache = new Map();
/** Hourly weather around a time: { t: °F, wind: mph, gust: mph, rain: inches over the 3 hours from the start }. */
export async function weatherAt(lat, lon, startIso) {
  const k = `${lat},${lon}`;
  if (!cache.has(k)) {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=temperature_2m,wind_speed_10m,wind_gusts_10m,precipitation`
      + "&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=UTC&past_days=7&forecast_days=3";
    const r = await fetch(url, { headers: UA });
    if (!r.ok) throw new Error(`Open-Meteo ${r.status}`);
    cache.set(k, (await r.json()).hourly);
  }
  const h = cache.get(k);
  const t0 = Date.parse(startIso);
  let i = -1, best = Infinity;
  (h?.time ?? []).forEach((x, n) => { const d = Math.abs(Date.parse(`${x}:00Z`) - t0); if (d < best) { best = d; i = n; } });
  if (i < 0 || best > 3600e3) return null;
  const rain = [0, 1, 2].reduce((s, n) => s + (h.precipitation[i + n] ?? 0), 0);
  const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);
  return { t: r1(h.temperature_2m[i]), wind: r1(h.wind_speed_10m[i]), gust: r1(h.wind_gusts_10m[i]), rain: Math.round(rain * 100) / 100 };
}
