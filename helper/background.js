// Sectionals Scout helper. When the Scout page asks for a TennisRecord page, this opens one ordinary TennisRecord
// tab in the background of the person's own browser and reads the page there, one at a time.
// It can read only TennisRecord's team search, team, scorecard and player pages, and only for the Scout site it was
// downloaded from. If TennisRecord wants to check the browser, the tab is brought forward for the person to deal with.
const HOME = "https://www.tennisrecord.com/adult/teamsearch.aspx";
const ALLOWED = /^\/adult\/(teamsearch|teamprofile|matchresults|playerstats)\.aspx(\?[^#]*)?$/;
const isCheck = (s) => /Browser Verification|Checking your browser/i.test(s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (code, message) => Object.assign(new Error(message), { code });

const run = async (tabId, func, args) => (await chrome.scripting.executeScript({ target: { tabId }, func, args: args || [], injectImmediately: true }))[0].result;
const peek = async (id) => { try { return await run(id, () => ({ title: document.title, host: location.hostname, ready: document.readyState !== "loading" })); } catch (e) { return null; } };
const usable = (p) => !!p && p.ready && /(^|\.)tennisrecord\.com$/.test(p.host) && !isCheck(p.title);
const showTab = async (id) => { try { await chrome.tabs.update(id, { active: true }); } catch (e) {} };

async function readyTab(near) {
  let { tab } = await chrome.storage.session.get("tab");
  let p = tab ? await peek(tab) : null;
  if (usable(p)) return tab;
  if (!p) {
    tab = (await chrome.tabs.create({ url: HOME, active: false, windowId: near.windowId, index: near.index + 1 })).id;
    await chrome.storage.session.set({ tab });
  }
  for (let i = 0; i < 50; i++) { // up to 25 s for the normal page to load
    await sleep(500);
    p = await peek(tab);
    if (usable(p)) return tab;
  }
  if (p && isCheck(p.title)) { await showTab(tab); throw fail("check", "TennisRecord wants to check your browser."); }
  throw fail("site", "TennisRecord didn't load. It may be down; try again in a minute.");
}

async function getPage({ path, form }, near) {
  if (!ALLOWED.test(String(path))) throw fail("bad", "That page isn't allowed.");
  const tab = await readyTab(near);
  let r;
  try {
    r = await run(tab, async (path, form) => {
      try {
        const res = await fetch(path, form ? { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form).toString() } : {});
        return { status: res.status, html: await res.text() };
      } catch (e) { return { status: 0 }; }
    }, [path, form || null]);
  } catch (e) { r = null; }
  chrome.alarms.create("idle", { delayInMinutes: 3 });
  if (!r || !r.status) throw fail("site", "TennisRecord didn't answer. Try again in a minute.");
  if (r.status !== 200) throw fail("site", `TennisRecord answered ${r.status}. Try again in a minute.`);
  if (r.html.length < 20000 && isCheck(r.html)) {
    await chrome.tabs.reload(tab).catch(() => {});
    await showTab(tab);
    throw fail("check", "TennisRecord wants to check your browser.");
  }
  return r.html;
}

let line = Promise.resolve(); // strictly one page at a time
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (!m || m.ss !== "get" || !sender.tab) return;
  const job = line.then(() => getPage(m, sender.tab));
  line = job.catch(() => {});
  job.then((html) => reply({ html }), (e) => reply({ error: e.message, code: e.code || "site" }));
  return true;
});

// Close the background tab a few minutes after the last read (not while the person is looking at it).
chrome.alarms.onAlarm.addListener(async () => {
  const { tab } = await chrome.storage.session.get("tab");
  if (!tab) return;
  try { const t = await chrome.tabs.get(tab); if (t.active) return; await chrome.tabs.remove(tab); } catch (e) {}
  chrome.storage.session.remove("tab");
});

// Turn on right away in Scout pages that were already open when the helper was added.
chrome.runtime.onInstalled.addListener(async () => {
  const matches = chrome.runtime.getManifest().content_scripts[0].matches;
  for (const t of await chrome.tabs.query({ url: matches })) chrome.scripting.executeScript({ target: { tabId: t.id }, files: ["bridge.js"] }).catch(() => {});
});
