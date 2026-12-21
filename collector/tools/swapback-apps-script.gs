/**
 * ParlayBOT swap-back relay (Google Apps Script web app on your own Google account).
 *
 * When Hard Rock lists a pulled pick again after ParlayBOT swapped it out, the card's Swap pill lets you put the
 * original back. Your Confirm is saved here, and the collector reads it on its next run (within 10 minutes) and
 * changes the ticket, as long as the ticket's first game hasn't started.
 *
 * Set your PIN below. ParlayBOT asks for it once and keeps it on your phone. It is never in the public app.
 * Deploy: Deploy > New deployment > Web app. Execute as: Me. Who has access: Anyone.
 */
const PIN = "CHANGE-ME";

function doPost(e) {
  let b = {};
  try {
    b = JSON.parse((e && e.postData && e.postData.contents) || "{}");
  } catch (err) {
    return out_({ ok: false, error: "That request couldn't be read." });
  }
  if (PIN === "CHANGE-ME") return out_({ ok: false, error: "Set the PIN in the Apps Script first." });
  if (String(b.pin || "") !== PIN) return out_({ ok: false, error: "pin" });
  const date = String(b.date || "");
  const cid = String(b.cid || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !cid || cid.length > 600 || b.choice !== "original") {
    return out_({ ok: false, error: "That request couldn't be read." });
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const props = PropertiesService.getScriptProperties();
    const key = "swaps:" + date;
    const list = JSON.parse(props.getProperty(key) || "[]").filter(function (x) { return x.cid !== cid; });
    list.push({ cid: cid, choice: "original", at: new Date().toISOString() });
    props.setProperty(key, JSON.stringify(list.slice(-10)));
    // Keep the last 3 days only.
    const cutoff = new Date(Date.now() - 3 * 24 * 3600e3).toISOString().slice(0, 10);
    props.getKeys().forEach(function (k) {
      if (k.indexOf("swaps:") === 0 && k.slice(6) < cutoff) props.deleteProperty(k);
    });
  } finally {
    lock.releaseLock();
  }
  return out_({ ok: true });
}

function doGet(e) {
  const date = String((e && e.parameter && e.parameter.date) || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return out_({ ok: true, swaps: [] });
  const raw = PropertiesService.getScriptProperties().getProperty("swaps:" + date);
  return out_({ ok: true, date: date, swaps: JSON.parse(raw || "[]") });
}

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
