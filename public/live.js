// ===== Adding teams: search, the queue, and reading TennisRecord through the person's own browser =====
// TennisRecord answers real browsers, not servers. Two ways in, same pages either way:
//   HELP  the Chrome/Edge helper (one-time install, nothing else to do)
//   TAB   a bookmark clicked on a TennisRecord tab (fallback when extensions can't be installed)
const HELP = { on: false };
const TAB = { on: false, win: null, origin: "" };
const NET = { wait: new Map(), n: 0, last: 0, line: Promise.resolve() };
const Q = { items: [], running: false, paused: "" };
const live = () => HELP.on || TAB.on;
const TR_ORIGIN = /^https:\/\/(www\.)?tennisrecord\.com$/;
const coded = (code, msg) => Object.assign(new Error(msg), { code });

// ---------- link state ----------
function linkChanged() {
  $("#setupBox").hidden = HELP.on;
  $("#tabState").textContent = TAB.on ? "✓ linked" : ""; $("#tabState").className = "impok";
  if (live() && Q.paused) resumeQueue();
  if (ME) renderReport();
}
window.addEventListener("message", (e) => {
  const d = e.data;
  if (!d) return;
  if (d.ssHelper && e.source === window) {
    if (d.ssHelper === "ready") { if (!HELP.on) { HELP.on = true; if (ME && isAdmin()) showMsg("This computer is set up. Type a team name and press <b>Find team</b>.", "ok"); linkChanged(); } }
    else if (d.ssHelper === "got" || d.ssHelper === "page") answer(d, d.ssHelper);
    return;
  }
  if (!TR_ORIGIN.test(e.origin) || !d.scout || !e.source) return;
  if (d.scout === "hello") {
    if (!isAdmin()) return; // not unlocked yet; the tab keeps saying hello
    TAB.win = e.source; TAB.origin = e.origin;
    e.source.postMessage({ scout: "linked" }, e.origin);
    if (!TAB.on) { TAB.on = true; $("#setupBox").open = false; showMsg("TennisRecord is linked. Keep that tab open while you add teams.", "ok"); linkChanged(); }
  } else if (e.source === TAB.win) answer(d, d.scout);
});
function answer(d, kind) {
  const w = NET.wait.get(d.id);
  if (!w) return;
  clearTimeout(w.ack);
  if (kind !== "page") return;
  NET.wait.delete(d.id); clearTimeout(w.t);
  d.error ? w.no(coded(d.code || "site", d.error)) : w.ok(String(d.html || ""));
}
function linkLost() {
  const was = HELP.on ? "The helper isn’t answering. Reload this page, then add the team again." : "The TennisRecord tab isn’t linked any more. Click the bookmark on it again.";
  HELP.on = false; TAB.on = false; linkChanged(); $("#setupBox").open = true;
  return coded("link", was);
}

// ---------- one page at a time, at least a second apart ----------
function getPage(path, form, ctl) {
  const job = NET.line.then(async () => {
    const stopped = () => { if (ctl && ctl.stop) throw coded("user_cancel", "Stopped"); };
    stopped();
    await sleep(Math.max(0, NET.last + 1000 - Date.now()));
    stopped();
    if (!HELP.on && (!TAB.win || TAB.win.closed)) throw linkLost();
    const html = await new Promise((ok, no) => {
      const id = ++NET.n, end = (mk) => () => { NET.wait.delete(id); no(mk()); };
      NET.wait.set(id, { ok, no, ack: setTimeout(end(linkLost), 5000), t: setTimeout(end(() => coded("site", "TennisRecord took too long to answer. Try again in a minute.")), 120000) });
      if (HELP.on) window.postMessage({ ssHelper: "get", id, path, form }, location.origin);
      else TAB.win.postMessage({ scout: "get", id, path, form }, TAB.origin);
    }).finally(() => { NET.last = Date.now(); });
    const page = slimPage(html, "");
    if (/Browser Verification/.test(page.html)) { TAB.on = false; linkChanged(); throw coded("check", "TennisRecord wants to check your browser."); }
    page.url = "https://www.tennisrecord.com" + path;
    return page;
  });
  NET.line = job.catch(() => {});
  return job;
}
const trPath = (page, q) => "/adult/" + page + ".aspx?" + Object.entries(q).filter((x) => x[1]).map(([k, v]) => k + "=" + encodeURIComponent(v)).join("&");
const CHECK_MSG = () => HELP.on
  ? "TennisRecord wants to check your browser. Look at the TennisRecord tab, wait until its normal page shows, then come back and press Continue."
  : "TennisRecord wants to check your browser. Reload the TennisRecord tab, wait for its normal page, then click the bookmark there.";

async function liveSearch(q, year, league) {
  const page = await getPage("/adult/teamsearch.aspx", { yearnum: year, leaguetypename: league || "", sectionname: ME.section, teamname: q });
  return api("/api/parse-search", { method: "POST", body: { html: page.html } });
}
// Reads one team: its page, new scorecards, then players whose record or rating changed. Every page is saved as it
// arrives, so the report opens after a few seconds and a stop keeps what was read.
async function liveScout(it, say, onTeam) {
  const { name, s, year } = it;
  const put = async (page) => (await api("/api/import", { method: "POST", body: { pages: [page] } })).results[0];
  say("Team page", 0.03);
  const first = await put(await getPage(trPath("teamprofile", { year, teamname: name, s }), null, it));
  if (first.status !== "ok") throw coded("site", `TennisRecord has no ${year} roster for this team.`);
  const team = () => api("/api/state").then((st) => st.teams.find((x) => x.key === first.key));
  await onTeam(first.key);
  const t = await team();
  const done = new Set((t.matches || []).filter((m) => m.lines.every((l) => (l.home.length || l.visit.length) && (l.winner || l.note))).map((m) => m.mid));
  const cards = t.schedule.filter((x) => !/^0\s*-\s*0$/.test(x.result || "") && !done.has(x.mid));
  const same = (p, d) => d && p.record && String(d.record || "").split(" ")[0] === p.record && (p.rating == null || (d.edr && Math.abs(d.edr - p.rating) < 0.0101));
  const players = t.roster.filter((p) => !same(p, (t.deep || {})[p.name]));
  const total = 1 + cards.length + players.length; let i = 1;
  for (const [k, c] of cards.entries()) {
    say(`Scorecard ${k + 1} of ${cards.length}`, i++ / total);
    await put(await getPage(trPath("matchresults", { year, mid: c.mid }), null, it));
  }
  if (cards.length) await softReload(first.key);
  for (const [k, p] of players.entries()) {
    say(`Player ratings ${k + 1} of ${players.length}`, i++ / total);
    await put(await getPage(trPath("playerstats", { playername: p.name, s: p.s, year }), null, it));
  }
  const f = await team();
  return { key: f.key, players: f.roster.length, scorecards: f.matches.length };
}

// ---------- the queue ----------
const sameTeam = (t, x) => TR.norm(t.name) === TR.norm(x.name) && String(t.year) === String(x.year) && String(t.s || "") === String(x.s || "");
const savedTeam = (x) => Object.values(S.teams).find((t) => !t.example && sameTeam(t, x));
const queued = (x) => Q.items.find((i) => sameTeam(i, x) && (i.state === "wait" || i.state === "run"));
function enqueue(list) {
  if (!Q.running && !Q.paused) Q.items = [];
  const fresh = list.filter((x) => !queued(x));
  Q.items = Q.items.filter((i) => !fresh.some((x) => sameTeam(i, x)));
  fresh.forEach((x) => Q.items.push(Object.assign({ state: "wait", text: "Waiting", frac: 0, open: list.length === 1 && !x.refreshKey && !Q.running }, x)));
  if (Q.paused && live()) Q.paused = "";
  renderQueue();
  if (!Q.paused) pump();
}
function resumeQueue() { Q.paused = ""; pump(); }
async function pump() {
  if (Q.running) return;
  Q.running = true; S.busy = true;
  try {
    let it;
    while (!Q.paused && (it = Q.items.find((x) => x.state === "wait"))) {
      it.state = "run"; it.stop = false;
      const say = (text, frac) => { it.text = text; it.frac = frac; renderQueue(); };
      say("Starting", 0.01);
      try {
        const r = await scoutOne(it, say);
        it.state = "ok"; it.text = `${r.players} players, ${r.scorecards} scorecards`;
        await softReload(r.key);
      } catch (e) {
        if (e.code === "user_cancel") { it.state = "stop"; it.text = "Stopped. What was read is saved"; await softReload(); }
        else if (e.code === "check" || e.code === "link" || e.code === "blocked") {
          it.state = "wait"; it.text = "Waiting";
          Q.paused = e.code === "check" ? CHECK_MSG() : e.code === "blocked" ? explain(e) : esc(e.message);
          await softReload();
        } else { it.state = "err"; it.text = e.message || "Something interrupted it"; await softReload(); }
      }
      renderQueue();
    }
  } finally { Q.running = false; S.busy = false; renderQueue(); }
}
async function scoutOne(it, say) {
  const onTeam = async (key) => {
    await softReload(key);
    if (it.open && key !== S.cfg.myKey) { S.tab = "overview"; S.custom = null; S.mine = null; await saveCfg({ oppKey: key }); }
  };
  if (live()) return liveScout(it, say, onTeam);
  const job = (path, body) => runJob(path, body, say);
  const r = it.refreshKey ? await job("/api/teams/" + encodeURIComponent(it.refreshKey) + "/refresh", {}) : await job("/api/scout", { name: it.name, s: it.s || null, level: it.level || null, year: it.year, deep: true });
  await onTeam(r.key);
  return r;
}
// Reload saved teams without wiping a box someone is typing in.
async function softReload(key) {
  const typing = () => { const a = document.activeElement; return a && a.matches("input:not([type=checkbox]),textarea,select") && a.closest("#report,.board"); };
  for (let i = 0; i < 20 && typing(); i++) await sleep(500);
  if (typing()) return;
  if (key && [S.cfg.myKey, S.cfg.oppKey, S.cfg.lastOppKey].includes(key)) S.mine = null;
  await loadState();
}
function renderQueue() {
  const el = $("#queue");
  const mark = { wait: "·", run: "…", ok: "✓", err: "✗", stop: "–" };
  const left = Q.items.filter((i) => i.state === "wait").length;
  el.innerHTML = (Q.paused ? `<div class="notice err">${Q.paused}${live() ? ` <button class="btn small primary" type="button" id="qGo">Continue</button>` : ""}</div>` : "") +
    Q.items.map((i, k) => `<div class="qrow ${i.state}"><b>${mark[i.state]}</b><span class="qname">${esc(i.label || i.name)}</span><span class="muted num">${esc(i.text)}</span>${i.state === "run" ? `<span class="qbar"><i style="width:${Math.round(i.frac * 100)}%"></i></span>` : ""}${i.state === "run" || i.state === "wait" ? `<button class="btn small" type="button" data-q="${k}">${i.state === "run" ? "Stop" : "Remove"}</button>` : ""}</div>`).join("") +
    (left > 1 ? `<button class="btn small" type="button" id="qClear">Remove all ${left} waiting</button>` : "");
  el.querySelectorAll("[data-q]").forEach((b) => (b.onclick = () => {
    const i = Q.items[+b.dataset.q];
    if (i.state === "wait") Q.items.splice(+b.dataset.q, 1);
    else { i.stop = true; i.text = "Stopping"; if (currentJob) api("/api/jobs/" + currentJob + "/cancel", { method: "POST", body: {} }).catch(() => {}); }
    if (!Q.items.some((x) => x.state === "wait")) Q.paused = "";
    renderQueue();
  }));
  const go = $("#qGo"); if (go) go.onclick = resumeQueue;
  const cl = $("#qClear"); if (cl) cl.onclick = () => { Q.items = Q.items.filter((i) => i.state !== "wait"); Q.paused = ""; renderQueue(); };
  renderHits();
}
function refreshTeam(t) { enqueue([{ name: t.name, s: t.s || null, year: t.year, label: dn(t), refreshKey: t.key }]); }
function refreshSeason() {
  const now = new Date().getFullYear(), all = teamList().filter((t) => !t.example), cur = all.filter((t) => +t.year >= now);
  enqueue((cur.length ? cur : all).map((t) => ({ name: t.name, s: t.s || null, year: t.year, label: dn(t), refreshKey: t.key })));
}

// ---------- search ----------
let HITS = null, searching = false;
async function findTeam(ev) {
  ev.preventDefault();
  const q = $("#teamInput").value.trim(), year = $("#yearSel").value, league = $("#leagueSel").value;
  if (!q || searching) return;
  const btn = $("#searchBtn");
  searching = true; btn.disabled = true; btn.textContent = "Finding…"; HITS = null; renderHits(); showMsg("");
  try {
    const r = live() ? await liveSearch(q, year, league) : await runJob("/api/search", { q, year, league });
    progress(null);
    const hits = (r.teams || []).slice(0, 100).map((h) => Object.assign({ year }, h, { year: h.year || year }));
    if (!hits.length) showMsg(`No ${esc(year)} ${esc(ME.section)} teams match “${esc(q)}”. Try a shorter piece of the name (a club or captain), another league type, or another season.`);
    else {
      HITS = { q, hits, truncated: r.truncated };
      if (hits.length === 1 && !savedTeam(hits[0])) enqueue([hits[0]]);
    }
  } catch (e) { progress(null); showMsg(e.code === "check" ? CHECK_MSG().replace("press Continue", "search again") : explain(e), "err"); }
  finally { searching = false; btn.disabled = false; btn.textContent = "Find team"; renderHits(); }
}
function renderHits() {
  const el = $("#results");
  if (!HITS) { el.innerHTML = ""; return; }
  const info = (h) => [h.type, h.gender && h.level ? h.gender + " " + h.level : h.level].filter(Boolean).join(" · ");
  const n = HITS.hits.length;
  el.innerHTML = `<span class="eyebrow">${n} team${n === 1 ? "" : "s"} · click as many as you want</span>` + HITS.hits.map((h, i) => {
    const st = queued(h) ? "adding" : savedTeam(h) ? "saved" : "";
    return `<button type="button" data-i="${i}" class="${st}" title="${st === "saved" ? "Open the report" : st ? "On its way" : "Add this team"}">${st === "saved" ? "✓ " : st ? "… " : "+ "}${esc(h.name)} <span class="muted">${esc(info(h))}</span></button>`;
  }).join("") + `<button type="button" class="clr" id="hitsX">Clear</button>` + (HITS.truncated ? `<span class="muted" style="flex-basis:100%">TennisRecord only lists the first ${n}. If yours isn’t here, type more of the name or pick a league.</span>` : "");
  el.querySelectorAll("[data-i]").forEach((b) => (b.onclick = () => {
    const h = HITS.hits[+b.dataset.i], t = savedTeam(h);
    if (queued(h)) return;
    if (t) { S.tab = "overview"; S.custom = null; S.mine = null; saveCfg({ oppKey: t.key }); return; }
    enqueue([h]);
  }));
  $("#hitsX").onclick = () => { HITS = null; renderHits(); };
}
// Teams on the open report's schedule that aren't on the board yet.
function schedulePeers(t) {
  const out = [];
  (t.schedule || []).forEach((x) => { const o = { name: x.opp, s: x.oppS || null, year: t.year }; if (x.opp && !out.some((y) => sameTeam(y, o))) out.push(o); });
  return out.filter((o) => !savedTeam(o));
}
function peersHtml(t) {
  if (t.example || !isAdmin()) return "";
  const ps = schedulePeers(t); if (!ps.length) return "";
  return `<div class="peers"><span class="eyebrow">Teams they play that you haven’t added</span>${ps.map((p, i) => `<button class="btn small" type="button" data-peer="${i}" ${queued(p) ? "disabled" : ""}>${queued(p) ? "…" : "+"} ${esc(p.name)}</button>`).join("")}${ps.length > 1 ? `<button class="btn small primary" type="button" data-peer="all">Add all ${ps.length}</button>` : ""}</div>`;
}
function wirePeers(t) {
  const ps = schedulePeers(t);
  document.querySelectorAll("[data-peer]").forEach((b) => (b.onclick = () => { enqueue((b.dataset.peer === "all" ? ps : [ps[+b.dataset.peer]]).map((p) => Object.assign({ open: false }, p, { open: false }))); renderReport(); }));
}

// ---------- setup ----------
function initLive() {
  $("#searchForm").addEventListener("submit", findTeam);
  const phone = matchMedia("(pointer:coarse) and (max-width:900px)").matches, chromium = /Chrome\/|Edg\//.test(navigator.userAgent);
  $("#setupPhone").hidden = !phone; $("#setupMain").hidden = phone;
  $("#setupOther").hidden = phone || chromium;
  const addr = /Edg\//.test(navigator.userAgent) ? "edge://extensions" : "chrome://extensions";
  $("#extAddr").textContent = addr;
  $("#extCopy").onclick = async () => { try { await navigator.clipboard.writeText(addr); $("#extCopy").textContent = "Copied"; } catch (e) { getSelection().selectAllChildren($("#extAddr")); } };
  const bm = $("#bmLink");
  bm.href = `javascript:(()=>{const s=document.createElement('script');s.src='${location.origin}/grab.js?'+Date.now();document.body.append(s)})()`;
  bm.onclick = (e) => { e.preventDefault(); showMsg("Drag that button up to your bookmarks bar. You click it later, on the TennisRecord tab."); };
  $("#tabOpen").onclick = () => { window.open("https://www.tennisrecord.com/adult/teamsearch.aspx", "tennisrecord"); };
  window.postMessage({ ssHelper: "ping" }, location.origin);
}
