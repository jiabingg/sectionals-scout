// ===== Sectionals Scout website UI =====
const $ = (s, r) => (r || document).querySelector(s);
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const f2 = (v) => (v == null || isNaN(v) ? "–" : (+v).toFixed(2));
const pct = (p) => (p == null ? "–" : Math.round(p * 100) + "%");
const slug = (s) => String(s).replace(/[^A-Za-z0-9_\-.~:@+]/g, "_").slice(0, 180);
const short = (n) => { const p = String(n).trim().split(/\s+/); return p.length > 1 ? p[0] + " " + p[p.length - 1][0] + "." : n; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const S = { teams: {}, cfg: { myKey: null, oppKey: null, avail: {} }, notes: {}, plans: {}, tab: "overview", scen: "pred", custom: null, mine: null, example: false, busy: false };
let ME = null, currentJob = null, lastHits = null;
const isAdmin = () => !!ME && ME.admin;
const store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} },
};

// ---------- API ----------
async function api(path, opts) {
  opts = opts || {};
  const key = store.get("ss_admin");
  const res = await fetch(path, {
    method: opts.method || "GET",
    headers: Object.assign({ "X-Scout": "1" }, key ? { "X-Admin-Key": key } : {}, opts.body !== undefined ? { "Content-Type": "application/json" } : {}),
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  let data = {};
  try { data = await res.json(); } catch (e) {}
  if (!res.ok) {
    if (data.code === "admin" && ME && ME.admin) { store.set("ss_admin", null); ME.admin = false; applyRole(); }
    throw Object.assign(new Error(data.error || "Request failed (" + res.status + ")"), { status: res.status, data });
  }
  return data;
}

// Runs a server job (search or scout) and reports its progress until it finishes.
async function runJob(path, body) {
  let j = await api(path, { method: "POST", body });
  currentJob = j.id;
  try {
    while (j.status === "running") {
      progress(esc(j.message || "Working…"), j.progress);
      await sleep(1500);
      j = await api("/api/jobs/" + j.id);
    }
  } finally { currentJob = null; }
  if (j.status === "done") return j.result;
  throw Object.assign(new Error((j.error && j.error.message) || "The lookup failed."), { code: j.status === "cancelled" ? "user_cancel" : (j.error && j.error.code) || "error" });
}

// ---------- boot ----------
(function seasons() {
  const y = new Date().getFullYear(), sel = $("#yearSel");
  sel.innerHTML = [y + 1, y, y - 1, y - 2, y - 3].map((v) => `<option ${v === y ? "selected" : ""}>${v}</option>`).join("");
})();
TR.rules.allowIneligible = store.get("ss_allow_dq") === "1"; // per browser, off by default
function setAllowIneligible(on) {
  TR.rules.allowIneligible = !!on;
  store.set("ss_allow_dq", on ? "1" : null);
  S.mine = null; // re-optimize with the new pool
  render();
}
document.addEventListener("change", (e) => { if (e.target && e.target.matches && e.target.matches("[data-allowdq]")) setAllowIneligible(e.target.checked); });
async function boot() {
  try { ME = await api("/api/me"); } catch (e) { return fatal(e); }
  applyRole();
  render();
  await loadState();
}

// Shows or hides the scouting controls for this viewer.
function applyRole() {
  const admin = isAdmin();
  $("#controls").hidden = !admin;
  const b = $("#adminBtn");
  b.hidden = !ME.passwordSet;
  b.textContent = admin ? "Lock" : "Admin";
  b.title = admin ? "Forget the admin password on this device" : "Enter the admin password to scout teams";
  setLive(admin ? "Scouting on" : "View only", admin ? "You can search TennisRecord and scout teams." : "Reports are read-only. Player notes and line-up planning still work.");
  if (S.tab) render();
}

async function loadState() {
  let st;
  try { st = await api("/api/state"); } catch (e) { return fatal(e); }
  const teams = {};
  (st.teams || []).forEach((t) => (teams[t.key] = t));
  S.notes = {}; Object.entries(st.notes || {}).forEach(([player, n]) => (S.notes[slug(player)] = n));
  S.plans = st.plans || {};
  const nicks = st.nicknames || {}, cats = st.categories || {};
  (st.teams || []).forEach((t) => { if (nicks[t.key]) t.nick = nicks[t.key]; if (cats[t.key]) t.cat = cats[t.key]; });
  if (Object.keys(teams).length) {
    S.example = false; S.teams = teams;
    let saved = {};
    try { saved = JSON.parse(store.get("ss_cfg") || "{}") || {}; } catch (e) {}
    S.cfg = Object.assign({ myKey: null, oppKey: null, avail: {} }, saved);
    if (S.cfg.myKey && !teams[S.cfg.myKey]) S.cfg.myKey = null;
    if (S.cfg.oppKey && !teams[S.cfg.oppKey]) S.cfg.oppKey = null;
  } else { S.teams = {}; loadExample(); }
  render();
}

function fatal(e) { $("#report").innerHTML = `<div class="notice err">${esc(e.message || "Couldn't reach the server.")} <a href="/">Try again</a></div>`; }

// ---------- admin password ----------
function openAdmin() {
  if (isAdmin()) { store.set("ss_admin", null); ME.admin = false; applyRole(); showMsg("Locked. This device no longer has the admin password."); return; }
  const dlg = $("#adminDlg");
  $("#adminPw").value = ""; $("#adminErr").textContent = "";
  dlg.showModal();
  $("#adminForm").onsubmit = async (ev) => {
    ev.preventDefault();
    store.set("ss_admin", $("#adminPw").value);
    try { ME = await api("/api/me"); } catch (e) {}
    if (ME && ME.admin) { dlg.close(); applyRole(); showMsg("Scouting unlocked on this device.", "ok"); return; }
    store.set("ss_admin", null);
    $("#adminErr").textContent = "That password didn't work.";
  };
}

function setLive(t, title) { const el = $("#liveState"); el.textContent = t; el.title = title || ""; }
async function saveCfg(patch) {
  Object.assign(S.cfg, patch);
  if (S.cfg.oppKey && S.cfg.oppKey !== S.cfg.myKey) S.cfg.lastOppKey = S.cfg.oppKey; // remembered for the Matchup tab
  if (!S.example) store.set("ss_cfg", JSON.stringify({ myKey: S.cfg.myKey, oppKey: S.cfg.oppKey, lastOppKey: S.cfg.lastOppKey || null, avail: S.cfg.avail || {} }));
  render();
}

function explain(e) {
  const c = e && e.code;
  if (c === "user_cancel") return "Stopped. Anything already saved is still on the board.";
  if (c === "blocked") { $("#impBox").open = true; return esc(e.message) + " You can still add teams with <b>Add pages by hand</b> above."; }
  return esc((e && e.message) || "Something interrupted the lookup. Try again in a moment.");
}
function showMsg(html, kind) { $("#msg").innerHTML = html ? `<div class="notice ${kind || ""}" style="margin-top:10px">${html}</div>` : ""; }
function progress(text, frac) {
  const st = $("#status");
  if (text == null) { st.hidden = true; return; }
  st.hidden = false; $("#statusText").innerHTML = text + ` <button class="btn small" id="stopBtn" type="button" style="margin-left:8px">Stop</button>`;
  $("#statusBar").style.width = Math.round((frac || 0) * 100) + "%";
  $("#stopBtn").onclick = () => { if (currentJob) api("/api/jobs/" + currentJob + "/cancel", { method: "POST", body: {} }).catch(() => {}); };
}

// ---------- search ----------
$("#searchForm").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const q = $("#teamInput").value.trim(); const year = $("#yearSel").value; const league = $("#leagueSel").value;
  if (!q || S.busy) return;
  $("#results").innerHTML = ""; showMsg("");
  S.busy = true; $("#searchBtn").disabled = true;
  try {
    const r = await runJob("/api/search", { q, year, league });
    progress(null);
    const hits = r.teams || [];
    if (!hits.length) showMsg(`No ${esc(year)} ${esc(ME.section)} teams match “${esc(q)}”. Try a shorter piece of the name (a club or captain), another league type, or another season.`);
    else if (hits.length === 1) await scout(hits[0], year);
    else {
      showHits(hits, year);
      if (r.truncated) showMsg(`TennisRecord only lists the first ${hits.length} teams for “${esc(q)}”. If yours isn’t below, type more of the name or pick a league type.`);
    }
  } catch (e) { progress(null); showMsg(explain(e), "err"); }
  finally { S.busy = false; $("#searchBtn").disabled = false; }
});

function showHits(hits, year) {
  lastHits = { hits, year };
  const info = (h) => [h.type, h.gender && h.level ? h.gender + " " + h.level : h.level].filter(Boolean).join(" · ");
  $("#results").innerHTML = `<span class="eyebrow" style="align-self:center">${hits.length} teams · pick one</span>` + hits.slice(0, 100).map((h, i) => `<button type="button" data-i="${i}">${esc(h.name)} <span class="muted">${esc(info(h))}</span></button>`).join("");
  $("#results").querySelectorAll("button").forEach((b) => (b.onclick = async () => {
    if (S.busy) return;
    S.busy = true; showMsg("");
    try { await scout(hits[+b.dataset.i], year); $("#results").innerHTML = ""; }
    catch (e) { showMsg(explain(e), "err"); }
    finally { S.busy = false; progress(null); }
  }));
}

// ---------- add pages by hand (pasted or saved from the person's own browser) ----------
const TRSITE = "https://www.tennisrecord.com/adult/";
// Keep only what the parsers read; drops ads, scripts and styling before anything is sent.
function slimPage(raw, label) {
  const url = (raw.match(/saved from url=\(\d+\)(\S+)/) || raw.match(/^Snapshot-Content-Location:\s*(\S+)/m) || [])[1] || "";
  const d = new DOMParser().parseFromString(raw, "text/html"); // inert: scripts don't run, images don't load
  const verify = /Browser Verification/i.test(d.title);
  const root = d.querySelector("main") || d.body;
  root.querySelectorAll("script,style,noscript,iframe,svg,link,meta,form,ins").forEach((e) => e.remove());
  root.querySelectorAll("img").forEach((e) => { if (e.getAttribute("alt") !== "Winner") e.remove(); });
  root.querySelectorAll("*").forEach((e) => [...e.attributes].forEach((a) => { if (!["class", "href", "alt", "colspan"].includes(a.name)) e.removeAttribute(a.name); }));
  return { label, url, html: verify ? "<title>Browser Verification</title>" : `<main>${root.innerHTML}</main>` };
}
// Chrome's "Webpage, Single File" format: pull out the main HTML part.
function fromMhtml(txt) {
  const loc = (txt.match(/^Snapshot-Content-Location:\s*(\S+)/m) || [])[1] || "";
  const b = (txt.match(/boundary="?([^"\r\n;]+)/i) || [])[1];
  const part = b && txt.split("--" + b).find((p) => /^Content-Type:\s*text\/html/im.test(p));
  if (!part) return txt;
  const at = part.search(/\r?\n\r?\n/);
  let body = part.slice(at).trim();
  if (/quoted-printable/i.test(part.slice(0, at))) {
    body = body.replace(/=\r?\n/g, "");
    const bytes = []; const enc = new TextEncoder();
    for (let i = 0; i < body.length; i++) {
      if (body[i] === "=" && /^[0-9A-F]{2}$/i.test(body.substr(i + 1, 2))) { bytes.push(parseInt(body.substr(i + 1, 2), 16)); i += 2; }
      else { const c = body.charCodeAt(i); if (c < 128) bytes.push(c); else bytes.push(...enc.encode(body[i])); }
    }
    body = new TextDecoder().decode(new Uint8Array(bytes));
  }
  return `<!-- saved from url=(0)${loc} -->` + body;
}
async function importRaw(list) {
  if (!isAdmin() || !list.length) return;
  if (S.busy) return impSay([{ status: "error", detail: "Still working on the last one. Paste again in a moment." }]);
  S.busy = true; $("#impBox").open = true;
  try {
    const pages = list.map((x) => slimPage(x.raw, x.label)).sort((a, b) => /Schedule/.test(b.html) - /Schedule/.test(a.html)); // team pages go first
    const results = [];
    for (let i = 0; i < pages.length;) {
      const batch = []; let n = 0;
      while (i < pages.length && batch.length < 40 && (!batch.length || n + pages[i].html.length < 9e5)) { n += pages[i].html.length; batch.push(pages[i++]); }
      results.push(...(await api("/api/import", { method: "POST", body: { pages: batch } })).results);
    }
    const key = (results.find((r) => r.status === "ok" && /^Team page/.test(r.detail)) || {}).key;
    if (results.some((r) => r.status === "ok")) {
      S.mine = null; S.custom = null;
      if (S.example) S.example = false;
      await loadState();
      if (key && key !== S.cfg.oppKey) { S.tab = "overview"; await saveCfg({ oppKey: key }); }
    }
    impSay(results);
  } catch (e) { impSay([{ status: "error", detail: e.message || "That didn't go through. Try again." }]); }
  finally { S.busy = false; }
}
function impSay(results) {
  $("#impLog").innerHTML = results.map((r) => `<div class="${r.status === "ok" ? "impok" : "hot"}">${r.status === "ok" ? "✓ Added" : "✗"} ${esc(r.detail)}${r.status !== "ok" && r.label ? ` <span class="muted">(${esc(r.label)})</span>` : ""}</div>`).join("");
}
// What the open team still needs, as links to open in the person's own browser.
function renderImport(t) {
  const el = $("#impTodo");
  if (!t || t.example) { el.innerHTML = ""; return; }
  const link = (page, q, text) => `<a href="${esc(TRSITE + page + ".aspx?" + Object.entries(q).filter((x) => x[1]).map(([k, v]) => k + "=" + encodeURIComponent(v)).join("&"))}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>`;
  const page = link("teamprofile", { year: t.year, teamname: t.name, s: t.s }, "team page");
  if (!t.schedule) { el.innerHTML = `<div class="imptodo"><b>${esc(dn(t))}</b>: to update it by hand, start with its ${page}.</div>`; return; }
  const have = new Set((t.matches || []).map((m) => m.mid));
  const played = t.schedule.filter((x) => !/^0\s*-\s*0$/.test(x.result || ""));
  const need = played.filter((x) => !have.has(x.mid));
  const noStats = t.roster.filter((p) => !(t.deep || {})[p.name]);
  const mixed = /Mixed/i.test(t.league || "");
  el.innerHTML = `<div class="imptodo"><b>${esc(dn(t))}</b>: ${played.length - need.length} of ${played.length} scorecards added. For new matches, paste its ${page} again.
    ${need.length ? `<div class="eyebrow">Scorecards to add</div><ul>${need.map((x) => `<li>${link("matchresults", { year: t.year, mid: x.mid }, `${x.date || ""} vs ${x.opp || "?"}`)}</li>`).join("")}</ul>` : ""}
    ${noStats.length ? `<details ${mixed ? "open" : ""}><summary>Player pages (${mixed ? "needed for mixed: they say who is M or F" : "optional: more exact ratings"}) · ${noStats.length} left</summary><ul>${noStats.map((p) => `<li>${link("playerstats", { playername: p.name, s: p.s, year: t.year }, p.name)}</li>`).join("")}</ul></details>` : ""}</div>`;
}
(function wireImport() {
  const zone = $("#impZone"), file = $("#impFile");
  const files = async (fl) => {
    const ok = [...fl].filter((f) => /\.(html?|mhtml?|mht)$/i.test(f.name) && f.size < 2e7);
    if (!ok.length) return impSay([{ status: "error", detail: "Pick saved pages ending in .html or .mhtml." }]);
    importRaw(await Promise.all(ok.map(async (f) => { const txt = await f.text(); return { label: f.name, raw: /\.mht(ml)?$/i.test(f.name) ? fromMhtml(txt) : txt }; })));
  };
  $("#impPick").onclick = (e) => { e.stopPropagation(); file.click(); };
  zone.onclick = () => zone.focus();
  zone.onkeydown = (e) => { if (e.key === "Enter") file.click(); };
  file.onchange = () => { files(file.files); file.value = ""; };
  zone.ondragover = (e) => { e.preventDefault(); zone.classList.add("over"); };
  zone.ondragleave = () => zone.classList.remove("over");
  zone.ondrop = (e) => { e.preventDefault(); zone.classList.remove("over"); files(e.dataTransfer.files); };
  document.addEventListener("paste", (e) => {
    if (!isAdmin() || (e.target.closest && e.target.closest("input,textarea,dialog"))) return;
    const dt = e.clipboardData;
    if (dt.files.length) { e.preventDefault(); return void files(dt.files); }
    const raw = dt.getData("text/html");
    if (!raw && document.activeElement !== zone) return;
    e.preventDefault();
    if (!raw) { impSay([{ status: "error", detail: "That was plain text. On the TennisRecord page press Ctrl+A, Ctrl+C, then paste here." }]); return; }
    importRaw([{ raw, label: "" }]);
  });
})();

// ---------- scout ----------
async function scout(hit, year, opts) {
  opts = opts || {};
  const deep = opts.deep != null ? opts.deep : $("#deepChk").checked;
  progress(`Loading team page · ${esc(hit.name)}`, 0.02);
  const r = await runJob("/api/scout", { name: hit.name, s: hit.s || null, level: hit.level || null, year, deep });
  progress(null);
  if (S.example) { S.example = false; S.teams = {}; S.cfg = { avail: {}, myKey: null, oppKey: null }; }
  await loadState();
  const amMine = opts.asMine || S.cfg.myKey === r.key;
  await saveCfg(amMine ? { myKey: r.key } : { oppKey: r.key });
  if (!amMine) { S.tab = "overview"; S.custom = null; S.mine = null; }
  showMsg(`Scouted <b>${esc(r.name)}</b>: ${r.players} players, ${r.scorecards} scorecards${r.deep ? ", player deep scan" : ""}.`, "ok");
  render();
}


// Re-scouts every saved team in one server job, then reloads the board.
async function refreshAllTeams() {
  if (S.busy) return;
  S.busy = true;
  try {
    progress("Refreshing all teams from TennisRecord…", 0.01);
    const r = await runJob("/api/refresh-all", {});
    progress(null);
    S.mine = null; S.custom = null;
    await loadState();
    const fails = r.failed.length ? ` Couldn't refresh: ${r.failed.map((f) => `<b>${esc(f.name)}</b> (${esc(f.error)})`).join(", ")}.` : "";
    showMsg(`Refreshed ${r.ok.length} team${r.ok.length === 1 ? "" : "s"} from TennisRecord.${fails}`, r.failed.length ? "err" : "ok");
  } catch (e) { progress(null); showMsg(explain(e), "err"); }
  finally { S.busy = false; }
}

// Re-scouts just the open team.
async function refreshTeam(t) {
  if (S.busy) return;
  S.busy = true;
  try {
    progress(`Refreshing ${esc(dn(t))} from TennisRecord…`, 0.01);
    const r = await runJob("/api/teams/" + encodeURIComponent(t.key) + "/refresh", {});
    progress(null);
    S.mine = null; S.custom = null;
    await loadState();
    showMsg(`Refreshed <b>${esc(dn(t))}</b>: ${r.players} players, ${r.scorecards} scorecards${r.deep ? ", player deep scan" : ""}.`, "ok");
  } catch (e) { progress(null); showMsg(explain(e), "err"); }
  finally { S.busy = false; }
}

// Inline nickname editor in the report header.
function wireNickname(t) {
  const btn = $("#nickBtn"), form = $("#nickForm"), inp = $("#nickInput");
  if (!btn || !form) return;
  btn.onclick = () => { form.hidden = false; btn.hidden = true; inp.focus(); inp.select(); };
  $("#nickCancel").onclick = () => { form.hidden = true; btn.hidden = false; inp.value = t.nick || ""; };
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const nick = inp.value.replace(/\s+/g, " ").trim().slice(0, 40);
    if (!t.example) {
      try { await api("/api/teams/" + encodeURIComponent(t.key) + "/nickname", { method: "PUT", body: { nick } }); }
      catch (e) { showMsg(explain(e), "err"); return; }
    }
    if (nick) t.nick = nick; else delete t.nick;
    render();
  };
}

// Inline category editor in the report header (the board's Organize button does many teams at once).
function wireCategory(t) {
  const btn = $("#catBtn"), form = $("#catForm"), inp = $("#catInput");
  if (!btn || !form) return;
  btn.onclick = () => { form.hidden = false; btn.hidden = true; inp.focus(); inp.select(); };
  $("#catCancel").onclick = () => { form.hidden = true; btn.hidden = false; inp.value = t.cat || ""; };
  form.onsubmit = async (ev) => { ev.preventDefault(); if (await setCategory([t.key], inp.value)) render(); };
}

// ---------- example data (fictional) ----------
function loadExample() {
  const mk = (name, base, names, seed) => {
    let x = seed; const rnd = () => ((x = (x * 9301 + 49297) % 233280) / 233280);
    const roster = names.map((n, i) => ({ name: n, ntrp: i === names.length - 1 ? "3.5" : "4.0", rating: +(base - i * 0.035 + (rnd() - 0.5) * 0.04).toFixed(2), record: "", localS: i < 3 ? "3-1" : "0-0", localD: "2-1" }));
    const R = roster.map((r) => r.name);
    const matches = [];
    for (let k = 0; k < 9; k++) {
      const post = k >= 7;
      const d3 = [R[6 + (k % 3)], R[9 + (k % 2)]];
      const lines = [
        { line: "S1", home: [R[k % 4 === 3 ? 2 : 0]], visit: ["Opp A"] }, { line: "S2", home: [R[k % 4 === 3 ? 0 : 2]], visit: ["Opp B"] },
        { line: "D1", home: [R[1], R[3]], visit: ["Opp C", "Opp D"] }, { line: "D2", home: post ? [R[4], R[7]] : [R[4], R[5]], visit: ["Opp E", "Opp F"] }, { line: "D3", home: post ? [R[5], R[6]] : d3, visit: ["Opp G", "Opp H"] }];
      lines.forEach((l) => { l.winner = rnd() < 0.62 ? "home" : "visit"; l.score = rnd() < 0.3 ? "6-4 3-6 1-0" : "6-3 7-5"; });
      matches.push({ mid: name + k, date: (post ? "09/0" + (k - 4) : "0" + (k + 1) + "/1" + (k % 9)) + "/2026", type: post ? "Sectional Match" : "Local Match", section: post ? "Sectional" : "Local", home: name, visit: "Example Opp " + (k + 1), lines });
    }
    const deep = {}; roster.forEach((r, i) => (deep[r.name] = { edr: r.rating + 0.0012 * i, ntrpType: i === 8 ? "S" : "C", tb3: i % 3 ? "2-1 (66.7%)" : "1-3 (25.0%)", post: "2-1 (66.7%)", gender: "M" }));
    return { name, year: "2026", league: "Adult 40+", section: "So California", gender: "M", level: "4.0", header: "Adult 40+ So California M 4.0", flight: "Example flight (fictional)", roster, matches, deep, fetchedAt: Date.now(), example: true };
  };
  const opp = mk("Example: Harbor Racquet 4.0", 4.08, ["Dan Ortega", "Ken Mori", "Rob Velez", "Tom Haas", "Ali Navarro", "Sam Pike", "Joe Lund", "Ray Kim", "Ben Cho", "Max Ruiz", "Lee Park", "Jim Ford"], 7);
  const me = mk("Example: My Team 4.0", 4.03, ["Chris Lam", "Eric Wu", "Tony Reyes", "Mark Bell", "Paul Diaz", "Nick Tran", "Gary Holt", "Ian Shaw", "Will Ng", "Hugo Ramos", "Dave Ito", "Kyle Bates", "Sean Moss"], 3);
  opp.key = "ex-opp"; me.key = "ex-me";
  S.example = true; S.teams = { "ex-opp": opp, "ex-me": me }; S.cfg = { myKey: "ex-me", oppKey: "ex-opp", avail: {} };
}

// ---------- render ----------
// "Name (4.0, 2026)": the level tells same-name teams apart (e.g. a captain's two Tri-Level teams).
function teamLabel(t) { return `${dn(t)} (${t.level ? t.level + ", " : ""}${t.year})`; }
// Display name: the team's nickname if it has one, else its TennisRecord name.
function dn(t) { return (t && (t.nick || t.name)) || ""; }
function teamList() { return Object.values(S.teams).sort((a, b) => (b.fetchedAt || 0) - (a.fetchedAt || 0)); }
const AN = new Map();
function analysis(t) { const sig = t.key + ":" + t.fetchedAt; if (!AN.has(sig)) AN.set(sig, TR.analyze(t)); return AN.get(sig); }
// Team-match W-L; a match with no decided courts yet doesn't count either way.
function postRec(A) { return matchRec(A, true); }
function matchRec(A, post) { let w = 0, l = 0; A.matches.filter((m) => !!m.post === !!post).forEach((m) => { if (m.w > m.l) w++; else if (m.l > m.w) l++; }); return [w, l]; }

function render() {
  // my team select
  $("#mySel").innerHTML = `<option value="">— choose your team —</option>` + teamOptions(teamList(), S.cfg.myKey);
  $("#mySel").onchange = (e) => setMyTeam(e.target.value || null);
  renderBoard();
  renderReport();
}

// ---------- board: find, group, organize into categories ----------
// Group-by choice and collapsed groups are remembered per browser; categories themselves are shared (server).
const B = (() => { let s = {}; try { s = JSON.parse(store.get("ss_board") || "{}") || {}; } catch (e) {} return { group: s.group || null, closed: s.closed || {}, show: s.show || "", find: "", org: false, picked: new Set() }; })();
function saveBoard() { store.set("ss_board", JSON.stringify({ group: B.group, closed: B.closed, show: B.show })); }
// "Show" filter: "" = all teams, else one league & level label.
function shown(t) { return !B.show || leagueLabel(t) === B.show; }
const byName = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
// Default: by category once any team has one, else by league & level.
function groupMode() { return B.group || (teamList().some((t) => t.cat) ? "cat" : "league"); }
// Same league, gender and level: the teams you could actually meet.
function sameLevel(a, b) { return !!a && !!b && leagueLabel(a) === leagueLabel(b); }
function levelOpps(my) { return teamList().filter((t) => t.key !== my.key && sameLevel(t, my)); }
// "Adult 18+ · Women 4.0" (mixed leagues skip the gender).
function leagueLabel(t) {
  const g = /mixed/i.test(t.league || "") ? "" : ({ F: "Women", M: "Men" }[t.gender] || t.gender || "");
  return [t.league, [g, t.level].filter(Boolean).join(" ")].filter(Boolean).join(" · ");
}
function groupOf(t, mode) {
  if (mode === "cat") return t.cat || "";
  if (mode === "year") return String(t.year || "");
  if (mode === "league") return leagueLabel(t);
  return "";
}
const NONE_LABEL = { cat: "Uncategorized", year: "Unknown season", league: "Other" };
// Groups in display order: [{ label, key, teams }]. Blank group last; seasons newest first; the rest A→Z (4.0 before 4.5).
function groupTeams(list, mode) {
  if (mode === "none") return [{ key: "", label: "", teams: list }];
  const m = new Map();
  list.forEach((t) => { const k = groupOf(t, mode); if (!m.has(k)) m.set(k, []); m.get(k).push(t); });
  const keys = [...m.keys()].sort((a, b) => (!a) - (!b) || (mode === "year" ? b.localeCompare(a) : a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" })));
  return keys.map((k) => ({ key: k, label: k || NONE_LABEL[mode], teams: m.get(k) }));
}
// <option>s for team dropdowns, in <optgroup>s that follow the board's grouping.
function teamOptions(list, sel) {
  const opt = (t) => `<option value="${esc(t.key)}" ${t.key === sel ? "selected" : ""}>${esc(teamLabel(t))}</option>`;
  const mode = groupMode(), groups = groupTeams(list, mode);
  if (mode === "none" || groups.length < 2) return list.map(opt).join("");
  return groups.map((g) => `<optgroup label="${esc(g.label)}">${g.teams.map(opt).join("")}</optgroup>`).join("");
}
function findMatch(t, q) {
  if (!q) return true;
  const hay = [dn(t), t.name, t.cat, leagueLabel(t), t.flight, t.year].join(" ").toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}
function categories() { return [...new Set(teamList().map((t) => t.cat).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" })); }

function teamCard(t, my) {
  const A = analysis(t); const [lw, ll] = matchRec(A, false); const [pw, pl] = matchRec(A, true);
  let vs = "";
  if (!B.org && my && t.key !== my.key && sameLevel(t, my) && TR.slotsOf(A.fmt).length === analysis(my).slots.length) { const p = quickOdds(my, t); if (p != null) vs = `<span class="pill num" title="Projected team-match win chance with your best available lineup">You ${pct(p)}</span>`; }
  const mode = groupMode();
  const body = `<span class="meta">${t.key === S.cfg.myKey ? '<span class="tag mine">Mine</span>' : ""}${t.example ? '<span class="tag ex">Example</span>' : ""}${t.cat && mode !== "cat" ? `<span class="tag cat">${esc(t.cat)}</span>` : ""}<span>${esc(t.league || "")} ${esc(t.gender || "")} ${esc(t.level || "")} · ${esc(t.year)}</span></span>
      <span class="nm">${esc(dn(t))}${t.nick ? `<span class="realnm">${esc(t.name)}</span>` : ""}</span>
      <span class="meta num"><span>Core ${f2(A.coreAvg)}</span><span>Local ${lw}-${ll}</span>${pw + pl ? `<span>Post ${pw}-${pl}</span>` : ""}${vs}</span>`;
  if (B.org) { const on = B.picked.has(t.key); return `<label class="tcard org ${on ? "picked" : ""}"><input type="checkbox" class="tick" data-k="${esc(t.key)}" ${on ? "checked" : ""}><span class="tbody">${body}</span></label>`; }
  return `<button class="tcard ${S.cfg.oppKey === t.key ? "sel" : ""}" data-k="${esc(t.key)}">${body}</button>`;
}

function renderBoard() {
  const all = teamList(), my = S.teams[S.cfg.myKey], mode = groupMode();
  B.picked.forEach((k) => { if (!S.teams[k]) B.picked.delete(k); });
  if (B.org && (!isAdmin() || S.example)) B.org = false;
  $("#groupSel").value = mode;
  $("#boardTools").hidden = all.length < 2;
  const ob = $("#orgBtn"); ob.hidden = !isAdmin() || S.example || !all.length; ob.textContent = B.org ? "Done organizing" : "Organize";
  $("#orgBar").hidden = !B.org;
  $("#orgN").textContent = `${B.picked.size} selected`;
  $("#catList").innerHTML = categories().map((c) => `<option value="${esc(c)}">`).join("");
  const leagues = [...new Set(all.map(leagueLabel).filter(Boolean))].sort(byName);
  if (B.show && all.length && !S.example && !leagues.includes(B.show)) { B.show = ""; saveBoard(); } // that league's teams were all removed
  $("#showSel").innerHTML = `<option value="">All teams (${all.length})</option>` + leagues.map((l) => `<option value="${esc(l)}" ${l === B.show ? "selected" : ""}>${esc(l)} (${all.filter((t) => leagueLabel(t) === l).length})</option>`).join("");
  $("#showSel").classList.toggle("on", !!B.show);
  const list = all.filter((t) => shown(t) && findMatch(t, B.find));
  $("#boardCount").innerHTML = !all.length ? "" : B.find || B.show ? `${list.length} of ${all.length} teams${B.show ? ` · <a href="#" id="showAll">show all</a>` : ""}` : `${all.length} team${all.length === 1 ? "" : "s"}`;
  const sa = $("#showAll"); if (sa) sa.onclick = (e) => { e.preventDefault(); B.show = ""; saveBoard(); renderBoard(); };
  const el = $("#boardList");
  if (!all.length) { el.innerHTML = `<p class="muted">Teams you scout land here, so you can flip between sectionals opponents without reloading.</p>`; return; }
  if (!list.length) { el.innerHTML = `<p class="muted">No scouted team${B.show ? ` in ${esc(B.show)}` : ""}${B.find ? ` matches “${esc(B.find)}”` : ""}.</p>`; return; }
  const groups = groupTeams(list, mode);
  if (mode === "none") el.innerHTML = list.map((t) => teamCard(t, my)).join("");
  else el.innerHTML = groups.map((g) => {
    const ck = mode + "|" + g.key;
    const open = B.find || !B.closed[ck]; // searching opens every group with a match
    const hasSel = g.teams.some((t) => t.key === S.cfg.oppKey);
    return `<details class="grp" data-ck="${esc(ck)}" ${open ? "open" : ""}><summary><span class="gn">${esc(g.label)}</span>${!open && hasSel ? '<span class="tag cat" title="The open report is in this group">open</span>' : ""}${B.org ? `<button type="button" class="gsel" data-g="${esc(g.key)}">Select</button>` : ""}<span class="cnt">${g.teams.length}</span></summary><div class="grpbody">${g.teams.map((t) => teamCard(t, my)).join("")}</div></details>`;
  }).join("");
  el.querySelectorAll("button.tcard").forEach((b) => (b.onclick = () => setOpponent(b.dataset.k)));
  el.querySelectorAll("input.tick").forEach((c) => (c.onchange = () => { if (c.checked) B.picked.add(c.dataset.k); else B.picked.delete(c.dataset.k); renderBoard(); }));
  el.querySelectorAll("button.gsel").forEach((b) => (b.onclick = (ev) => {
    ev.preventDefault(); ev.stopPropagation();
    const g = groups.find((x) => x.key === b.dataset.g); if (!g) return;
    const allOn = g.teams.every((t) => B.picked.has(t.key));
    g.teams.forEach((t) => (allOn ? B.picked.delete(t.key) : B.picked.add(t.key)));
    renderBoard();
  }));
  el.querySelectorAll("details.grp").forEach((d) => d.addEventListener("toggle", () => {
    if (B.find) return; // don't remember groups opened by a search
    const ck = d.dataset.ck;
    if (d.open === !B.closed[ck]) return;
    if (d.open) delete B.closed[ck]; else B.closed[ck] = 1;
    saveBoard();
  }));
}

// Saves a category for some teams (blank = remove), shared with everyone.
async function setCategory(keys, cat) {
  cat = String(cat || "").replace(/\s+/g, " ").trim().slice(0, 40);
  if (!keys.length) return false;
  if (!S.example) {
    try { await api("/api/categories", { method: "PUT", body: { keys, cat } }); }
    catch (e) { showMsg(explain(e), "err"); return false; }
  }
  keys.forEach((k) => { const t = S.teams[k]; if (t) { if (cat) t.cat = cat; else delete t.cat; } });
  return true;
}

(function wireBoard() {
  const find = $("#boardFind");
  find.addEventListener("input", () => { B.find = find.value.trim(); renderBoard(); });
  find.addEventListener("keydown", (e) => { if (e.key === "Escape") { find.value = ""; B.find = ""; renderBoard(); } });
  $("#groupSel").onchange = (e) => { B.group = e.target.value; saveBoard(); render(); };
  $("#showSel").onchange = (e) => { B.show = e.target.value; saveBoard(); renderBoard(); };
  $("#orgBtn").onclick = () => { B.org = !B.org; if (!B.org) B.picked.clear(); renderBoard(); if (B.org) $("#orgCat").focus(); };
  $("#orgDone").onclick = () => { B.org = false; B.picked.clear(); renderBoard(); };
  $("#orgAll").onclick = () => { teamList().filter((t) => shown(t) && findMatch(t, B.find)).forEach((t) => B.picked.add(t.key)); renderBoard(); };
  $("#orgNone").onclick = () => { B.picked.clear(); renderBoard(); };
  const apply = async (cat) => {
    const keys = [...B.picked];
    if (!keys.length) { showMsg("Tick the teams to move first."); return; }
    if (!(await setCategory(keys, cat))) return;
    const n = `${keys.length} team${keys.length === 1 ? "" : "s"}`;
    showMsg(cat ? `Moved ${n} to <b>${esc(cat.replace(/\s+/g, " ").trim())}</b>.${groupMode() !== "cat" ? " Set <b>Group by</b> to Category to see them together." : ""}` : `Removed the category from ${n}.`, "ok");
    B.picked.clear(); $("#orgCat").value = "";
    render();
  };
  $("#orgBar").onsubmit = (ev) => { ev.preventDefault(); const c = $("#orgCat").value.trim(); if (!c) { $("#orgCat").focus(); showMsg("Type a category name (or pick one from the list)."); return; } apply(c); };
  $("#orgRemove").onclick = () => apply("");
})();

// Picking "My team" clears line-ups built for the old team, and moves the report off your own team.
function setMyTeam(key) {
  S.mine = null; S.custom = null;
  S.cfg.myKey = key;
  const patch = { myKey: key };
  const cur = S.teams[S.cfg.oppKey];
  if (key && (S.cfg.oppKey === key || (S.tab === "matchup" && cur && !sameLevel(cur, S.teams[key])))) { const o = matchupOpponent(); if (o) patch.oppKey = o.key; }
  saveCfg(patch);
}
function setOpponent(key) {
  S.mine = null; S.custom = null;
  // Opening your own team's report from the board: the Matchup tab can't show you vs yourself, so show its report.
  if (key && key === S.cfg.myKey && S.tab === "matchup") S.tab = "overview";
  saveCfg({ oppKey: key });
}
// Best opponent for the Matchup tab when the open report is your own team:
// the last opponent you looked at, else the newest team in your league, else any other team.
function matchupOpponent() {
  const my = S.teams[S.cfg.myKey];
  const others = teamList().filter((x) => x.key !== S.cfg.myKey);
  if (!others.length) return null;
  const last = S.teams[S.cfg.lastOppKey];
  if (!my) return last && last.key !== S.cfg.myKey ? last : others[0];
  // Matchup only compares teams at your league & level
  if (last && last.key !== my.key && sameLevel(last, my)) return last;
  return levelOpps(my)[0] || null;
}

const ODDS = new Map();
function quickOdds(my, opp) {
  const sig = my.key + my.fetchedAt + "|" + opp.key + opp.fetchedAt + "|" + JSON.stringify(S.cfg.avail || {}) + "|" + (TR.rules.allowIneligible ? 1 : 0);
  if (ODDS.has(sig)) return ODDS.get(sig);
  const mA = analysis(my), oA = analysis(opp);
  const sc = TR.scenarios(opp, oA);
  const o = TR.optimize(my, mA, availNames(my), opp, oA, sc, { restarts: 8 });
  let p = null; if (o && o.legal) { p = 0; sc.forEach((s) => (p += s.weight * TR.evalLineup(my, mA, o.lineup, opp, oA, s.lineup).team)); }
  ODDS.set(sig, p); return p;
}
// Available AND eligible (2+ local matches) players of my team.
function availNames(my) { const a = (S.cfg.avail || {})[my.key] || {}, A = analysis(my); return my.roster.map((p) => p.name).filter((n) => a[n] !== false && TR.eligible(A, n)); }
// "Allow not-eligible players" checkbox (Roster and Matchup tabs share one per-browser setting).
const allowBox = (id) => `<label class="allowdq" title="Off (default): players with fewer than ${TR.MIN_MATCHES} local matches never appear in a line-up. On: they can be picked and used by the optimizer and predictions, still tagged Not eligible."><input type="checkbox" id="${id}" data-allowdq ${TR.rules.allowIneligible ? "checked" : ""}> Allow not-eligible players in line-ups</label>`;
const dqTag = (p) => `<span class="tag dq" title="Played ${p.matches} local match${p.matches === 1 ? "" : "es"} for this team; ${TR.MIN_MATCHES} needed to play at sectionals">Not eligible · ${p.matches}</span>`;

function renderReport() {
  const el = $("#report");
  const t = S.teams[S.cfg.oppKey] || (teamList().find((x) => x.key !== S.cfg.myKey)) || teamList()[0];
  // Matchup never pits your team against itself: swap in an opponent instead of showing an empty tab.
  if (t && S.tab === "matchup" && t.key === S.cfg.myKey) {
    const o = matchupOpponent();
    if (o) { S.mine = null; S.custom = null; return saveCfg({ oppKey: o.key }); } // re-renders board + report with the opponent
  }
  renderImport(t);
  if (!t) { el.innerHTML = emptyState(); return; }
  const A = analysis(t);
  const isMine = t.key === S.cfg.myKey;
  const [lw, ll] = matchRec(A, false), [pw, pl] = matchRec(A, true);
  const tabs = [["overview", "Scouting report"], ["roster", "Roster & ratings"], ["matchup", "Matchup"], ["patterns", "Lineup patterns"], ["plan", "Game plan"]];
  el.innerHTML = `
    ${S.example ? `<div class="exbanner">Example data: two fictional teams so you can see the report. ${isAdmin() ? "Search for a real team above and these disappear." : "They'll be replaced once your admin scouts real teams."}</div>` : ""}
    <div class="hdr"><div style="min-width:0"><div class="eyebrow">${esc(t.flight || t.header || "")}</div><h2 id="teamTitle">${esc(dn(t))}</h2>${t.nick ? `<div class="realnm">${esc(t.name)}</div>` : ""}
      <form id="nickForm" class="nickform" hidden><input type="text" id="nickInput" maxlength="40" placeholder="${esc(t.name)}" aria-label="Team nickname" value="${esc(t.nick || "")}"><button class="btn small primary" type="submit">Save</button><button class="btn small" type="button" id="nickCancel">Cancel</button></form>
      <form id="catForm" class="nickform" hidden><input type="text" id="catInput" list="catList" maxlength="40" placeholder="Category, e.g. Sectionals 2026" aria-label="Team category" value="${esc(t.cat || "")}"><button class="btn small primary" type="submit">Save</button><button class="btn small" type="button" id="catCancel">Cancel</button></form>
      <div class="legend" style="margin-top:6px">${t.cat ? `<span class="tag cat" title="Category">${esc(t.cat)}</span>` : ""}<span class="pill">${esc(t.league || "")} ${esc(t.gender || "")} ${esc(t.level || "")}</span><span class="pill num">${t.roster.length} players</span><span class="pill num">${A.nMatches} scorecards</span><span class="muted">Updated ${new Date(t.fetchedAt).toLocaleDateString()}</span></div></div>
      <div class="acts">${!t.example && isAdmin() ? `<button class="btn small" id="refreshOneBtn" title="Re-load only this team from TennisRecord (about a minute)">Refresh this team</button><button class="btn small" id="refreshBtn" title="Re-load every scouted team from TennisRecord. Takes a few minutes per team; it keeps running if you close the page.">Refresh all teams</button>` : ""}
        ${isAdmin() || t.example ? `<button class="btn small" id="nickBtn" title="Give this team a short name everyone sees (leave blank to use the TennisRecord name)">${t.nick ? "Edit nickname" : "Add nickname"}</button>` : ""}
        ${!t.example && isAdmin() ? `<button class="btn small" id="catBtn" title="File this team under a category on the board (leave blank to remove)">${t.cat ? "Change category" : "Set category"}</button>` : ""}
        ${isMine ? "" : `<button class="btn small" id="mineBtn">This is my team</button>`}
        ${!t.example && isAdmin() ? `<button class="btn small" id="delBtn">Remove</button>` : ""}</div></div>
    <div class="tabs" role="tablist">${tabs.map(([k, l]) => `<button role="tab" aria-selected="${S.tab === k}" data-tab="${k}">${l}</button>`).join("")}</div>
    <div class="panel" id="panel"></div>`;
  el.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = () => { S.tab = b.dataset.tab; renderReport(); }));
  const rb = $("#refreshBtn"); if (rb) rb.onclick = refreshAllTeams;
  const r1 = $("#refreshOneBtn"); if (r1) r1.onclick = () => refreshTeam(t);
  const mb = $("#mineBtn"); if (mb) mb.onclick = () => setMyTeam(t.key);
  const dbt = $("#delBtn"); if (dbt) dbt.onclick = () => confirmDelete(t, dbt);
  wireNickname(t);
  wireCategory(t);
  const P = $("#panel");
  if (S.tab === "overview") P.innerHTML = overview(t, A, lw, ll, pw, pl);
  else if (S.tab === "roster") renderRoster(P, t, A);
  else if (S.tab === "patterns") P.innerHTML = patterns(t, A);
  else if (S.tab === "matchup") renderMatchup(P, t, A);
  else if (S.tab === "plan") renderPlan(P, t, A);
}
function confirmDelete(t, btn) {
  if (btn.dataset.armed) { (async () => { try { await api("/api/teams/" + encodeURIComponent(t.key), { method: "DELETE" }); } catch (e) { showMsg(explain(e), "err"); return; } delete S.teams[t.key]; if (S.cfg.oppKey === t.key) await saveCfg({ oppKey: null }); render(); })(); return; }
  btn.dataset.armed = "1"; btn.textContent = "Click again to remove"; setTimeout(() => { if (btn.isConnected) { btn.textContent = "Remove"; delete btn.dataset.armed; } }, 4000);
}

function emptyState() {
  if (!isAdmin()) return `<div class="empty"><div class="eyebrow">Nothing scouted yet</div><h2>No reports yet</h2><p class="muted" style="margin:0">Your team admin scouts opponents on TennisRecord. Reports show up here as soon as they do.</p></div>`;
  return `<div class="empty"><div class="eyebrow">Get started</div><h2>Scout your first opponent</h2>
  <ol><li>Type part of an opponent's team name above and press <b>Find team</b>. The server reads TennisRecord for you (its search takes 20–30 seconds).</li>
  <li>It pulls the roster, every scorecard (who played S1, S2, D1–D3), and each player's estimated dynamic rating.</li>
  <li>Scout your own team too and mark it <b>This is my team</b>. The Matchup tab then builds your best lineup against theirs.</li></ol></div>`;
}

// ---------- overview ----------
function lineupRows(t, lu, conf) {
  return Object.keys(lu || {}).length ? analysis(t).slots.map((s) => {
    const who = lu[s];
    const r = who ? (who.length === 2 ? TR.pairRating(t, who) : TR.ratingOf(t, who[0])) : null;
    return `<tr><td class="court">${s}</td><td class="who">${who ? who.map(esc).join(" &amp; ") : '<span class="muted">No history</span>'}<small class="num">${who ? (who.length === 2 ? "pair avg " : "rating ") + f2(r) : ""}</small></td>
      ${conf ? `<td class="conf"><div class="meter" title="How often this exact choice appears at this court (recent and postseason weighted)"><i style="width:${Math.round((conf[s] || 0) * 100)}%"></i></div><div class="muted num" style="font-size:11px;margin-top:2px">${pct(conf[s] || 0)} of history</div></td>` : ""}</tr>`;
  }).join("") : "";
}
function insights(t, A) {
  const out = [];
  const lv = +t.level;
  const lp = A.lineProf;
  const dsl = A.slots.filter((s) => s[0] === "D" && lp[s].avgR != null);
  if (dsl.length >= 2) out.push(["Shape", `${A.style}. Average pair rating runs ${dsl.map((s) => s + " " + f2(lp[s].avgR)).join(" · ")}.`]);
  const best = A.pairs.filter((p) => p.w + p.l >= 3).sort((a, b) => b.w / (b.w + b.l) - a.w / (a.w + a.l))[0];
  if (best) out.push(["Pair", `${esc(best.a.join(" & "))} are ${best.w}-${best.l} together, mostly at ${best.mainLine}${best.post ? ` (${best.post} postseason)` : ""}.`]);
  A.slots.filter((s) => s[0] === "S").forEach((s) => {
    const ps = Object.values(A.players).filter((p) => p.lines[s]).sort((a, b) => b.lines[s].n - a.lines[s].n);
    if (ps.length) out.push(["Singles", `${s} is ${esc(ps[0].name)} in ${ps[0].lines[s].n} of ${lp[s].n} matches (${ps[0].lines[s].w}-${ps[0].lines[s].l})${ps.length > 2 ? `; ${ps.length} different players have taken it` : ""}.`]);
  });
  const last = A.slots[A.slots.length - 1];
  const rot = new Set(A.lines.filter((x) => x.line === last).map((x) => x.us.slice().sort().join("+"))).size;
  if (rot >= 4) out.push(["Rotation", `${last} is their rotation court: ${rot} different line-ups in ${lp[last].n} matches.`]);
  const postL = A.lines.filter((x) => x.post);
  if (postL.length) {
    const changed = A.slots.filter((s) => { const a = postL.filter((x) => x.line === s).map((x) => x.us.join("+")); const b = A.lines.filter((x) => !x.post && x.line === s).map((x) => x.us.join("+")); return a.length && b.length && !a.some((v) => b.includes(v)); });
    out.push(["Playoffs", `${postL.length / A.slots.length >= 1 ? Math.round(postL.length / A.slots.length) : postL.length} postseason scorecards on record. ${changed.length ? "New faces at " + changed.join(", ") + " once the playoffs started." : "Mostly the same line-up they used in local play."}`]);
  }
  if (lv && lv < 6) {
    const hot = Object.values(A.players).filter((p) => p.rating != null && p.rating >= lv - 0.02 && TR.usable(p)).sort((a, b) => b.rating - a.rating);
    if (hot.length) out.push(["Ratings", `${hot.length} player${hot.length > 1 ? "s" : ""} at or above the ${t.level} line: ${hot.slice(0, 4).map((p) => esc(p.name) + " " + f2(p.rating)).join(", ")}. Expect them on the top courts.`]);
  }
  const selfR = Object.entries(t.deep || {}).filter(([, d]) => d.ntrpType === "S").map(([n]) => n);
  if (selfR.length) out.push(["Unknowns", `Self-rated (S): ${selfR.map(esc).join(", ")}. Their ratings have little match data behind them.`]);
  const dq = Object.values(A.players).filter((p) => !p.offRoster && !p.eligible).sort((a, b) => (b.rating || 0) - (a.rating || 0));
  if (dq.length) out.push(["Not eligible", `${dq.slice(0, 6).map((p) => esc(p.name) + (p.rating != null ? " (" + f2(p.rating) + ")" : "")).join(", ")}${dq.length > 6 ? ` and ${dq.length - 6} more` : ""}: fewer than ${TR.MIN_MATCHES} local matches, so they can't play at sectionals. ${TR.rules.allowIneligible ? "Still allowed in line-ups (setting is on)." : "Left out of the line-ups."}`]);
  const closeW = A.lines.filter((x) => x.close && x.won === true).length, closeL = A.lines.filter((x) => x.close && x.won === false).length;
  if (closeW + closeL >= 4) out.push(["Close sets", `They are ${closeW}-${closeL} in courts that went to a third set or a tight set (7-5, 7-6).`]);
  return out;
}
function overview(t, A, lw, ll, pw, pl) {
  const pred = TR.predict(t, A);
  const strongest = Object.values(A.players).filter((p) => TR.usable(p) && p.rating != null).sort((a, b) => b.rating - a.rating);
  const used = Object.values(A.players).filter((p) => TR.usable(p) && p.rating != null).sort((a, b) => a.rating - b.rating);
  return `<div class="tiles">
    <div class="tile"><span class="eyebrow">Core strength</span><span class="v">${f2(A.coreAvg)}</span><span class="s">Avg dynamic rating of top ${A.fmt.singles + A.fmt.doubles * 2}</span></div>
    <div class="tile"><span class="eyebrow">Local record</span><span class="v">${lw}-${ll}</span><span class="s">Team matches</span></div>
    <div class="tile"><span class="eyebrow">Postseason</span><span class="v">${pw + pl ? pw + "-" + pl : "–"}</span><span class="s">${pw + pl ? "Playoffs / sectionals" : "None on record"}</span></div>
    <div class="tile"><span class="eyebrow">Line-up shape</span><span class="v" style="font-size:22px">${esc(A.style)}</span><span class="s">From pair ratings by court</span></div></div>
  <div class="two">
    <div class="sec"><h3>Most likely line-up</h3><div class="card"><table class="lu">${lineupRows(t, pred.lineup, pred.conf)}</table></div>
      <p class="muted" style="margin:0;font-size:12.5px">Built from their scorecards, with recent matches and postseason matches counted more heavily. ${TR.rules.allowIneligible ? "Not-eligible players allowed (setting is on)." : `Only players with ${TR.MIN_MATCHES}+ local matches.`}</p></div>
    <div class="sec"><h3>What stands out</h3><ul class="insights">${insights(t, A).map(([k, v]) => `<li><b class="k">${k}</b><span>${v}</span></li>`).join("") || '<li><span class="muted">Not enough scorecards yet.</span></li>'}</ul></div>
  </div>
  <div class="two">
    <div class="sec"><h3>Biggest threats</h3><div class="tbl-wrap"><table class="t"><tr><th>Player</th><th>Dynamic</th><th>W-L here</th><th>Usual court</th></tr>
      ${strongest.slice(0, 5).map((p) => `<tr><td>${esc(p.name)}</td><td class="rt">${f2(p.rating)}</td><td>${p.w}-${p.l}</td><td>${topLines(p)}</td></tr>`).join("")}</table></div></div>
    <div class="sec"><h3>Courts to target</h3><div class="tbl-wrap"><table class="t"><tr><th>Player</th><th>Dynamic</th><th>W-L here</th><th>Usual court</th></tr>
      ${used.slice(0, 5).map((p) => `<tr><td>${esc(p.name)}</td><td class="rt">${f2(p.rating)}</td><td>${p.w}-${p.l}</td><td>${topLines(p)}</td></tr>`).join("")}</table></div></div>
  </div>`;
}
function topLines(p) { return Object.entries(p.lines).sort((a, b) => b[1].n - a[1].n).slice(0, 3).map(([l, v]) => `<span class="chip">${l}×${v.n}</span>`).join("") || '<span class="muted">–</span>'; }

// ---------- roster ----------
function renderRoster(P, t, A) {
  const lv = +t.level;
  const rows = t.roster.map((r) => ({ r, p: A.players[r.name], d: (t.deep || {})[r.name] || {} })).sort((a, b) => (b.p.rating || 0) - (a.p.rating || 0));
  const lo = Math.min(...rows.map((x) => x.p.rating || 9)) - 0.05, hi = Math.max(...rows.map((x) => x.p.rating || 0)) + 0.05;
  P.innerHTML = `<div class="sec"><h3>Roster & ratings</h3>
   ${(() => { const dq = rows.filter((x) => !x.p.eligible); return dq.length ? `<div class="notice">${dq.length} player${dq.length === 1 ? " has" : "s have"} fewer than ${TR.MIN_MATCHES} local matches and can't play at sectionals: ${dq.map((x) => esc(x.r.name)).join(", ")}. ${TR.rules.allowIneligible ? "They're still allowed in line-ups because the setting below is on." : "They're left out of every line-up."}</div>` : ""; })()}
   ${allowBox("allowDqR")}
   <p class="muted" style="margin:0;max-width:75ch">NTRP is the USTA year-end level (C computer, S self, A appeal). Dynamic is TennisRecord's estimate of the hidden USTA dynamic rating${Object.keys(t.deep || {}).length ? ", to four decimals from the player deep scan" : ""}. ${lv && lv < 6 ? `A dynamic rating above ${t.level} means the player is playing like the next level up.` : ""}</p>
   <div class="tbl-wrap"><table class="t"><tr><th>Player</th><th>NTRP</th><th>Dynamic</th><th></th><th title="Local matches for this team, defaults included (${TR.MIN_MATCHES} needed for sectionals)">Matches</th><th>Season W-L</th><th>Here S</th><th>Here D</th><th>Courts</th><th>3rd-set TB</th><th>Post</th><th>Your notes</th></tr>
   ${rows.map(({ r, p, d }) => {
     const x = p.rating == null ? 0 : (p.rating - lo) / (hi - lo);
     const note = S.notes[slug(r.name)];
     return `<tr class="${p.eligible ? "" : "dqrow"}"><td>${esc(r.name)} ${p.eligible ? "" : dqTag(p)}${r.loc ? `<div class="muted" style="font-size:11.5px">${esc(r.loc)}</div>` : ""}</td>
      <td>${esc(r.ntrp || "–")}<span class="ntype">${esc(d.ntrpType || "")}</span></td>
      <td class="rt ${lv && lv < 6 && p.rating >= lv ? "hot" : ""}">${d.edr ? d.edr.toFixed(4) : f2(p.rating)}</td>
      <td><svg width="70" height="10" aria-hidden="true"><rect x="0" y="4" width="70" height="2" rx="1" fill="var(--line)"/><circle cx="${4 + x * 62}" cy="5" r="4" fill="var(--them)"/></svg></td>
      <td class="num ${p.eligible ? "" : "hot"}">${p.matches}${p.defaults ? `<div class="muted" style="font-size:11px">${p.defaults} by default</div>` : ""}</td>
      <td>${esc(d.record ? d.record.replace(/\s*\(.*/, "") : r.record || "–")}</td>
      <td>${p.sw + p.sl ? `${p.sw}-${p.sl}` : "–"}</td><td>${p.dw + p.dl ? `${p.dw}-${p.dl}` : "–"}</td><td>${topLines(p)}</td>
      <td>${esc(d.tb3 ? d.tb3.replace(/\s*\(.*/, "") : "–")}</td><td>${esc(d.post ? d.post.replace(/\s*\(.*/, "") : r.postD || "–")}</td>
      <td class="wrapc"><span class="note">${note ? esc(note.text) : ""}</span> <button class="notebtn" data-n="${esc(r.name)}">${note ? "Edit" : "Add note"}</button></td></tr>`;
   }).join("")}</table></div></div>`;
  P.querySelectorAll(".notebtn").forEach((b) => (b.onclick = () => editNote(b, b.dataset.n)));
}
function editNote(btn, name) {
  const td = btn.parentElement; const cur = (S.notes[slug(name)] || {}).text || "";
  td.innerHTML = `<textarea id="note-${slug(name)}" placeholder="Lefty, big serve, lobs a lot…">${esc(cur)}</textarea><div style="display:flex;gap:6px;margin-top:4px"><button class="btn small primary">Save note</button><button class="btn small">Cancel</button></div>`;
  const [save, cancel] = td.querySelectorAll("button");
  cancel.onclick = () => renderReport();
  save.onclick = async () => {
    const text = td.querySelector("textarea").value.trim();
    S.notes[slug(name)] = { player: name, text, updatedAt: Date.now() };
    if (!S.example) { try { await api("/api/notes/" + encodeURIComponent(name), { method: "PUT", body: { text } }); } catch (e) { showMsg(explain(e), "err"); } }
    if (!text) delete S.notes[slug(name)];
    renderReport();
  };
}

// ---------- patterns ----------
function patterns(t, A) {
  const ps = Object.values(A.players).filter((p) => p.played).sort((a, b) => { const fa = A.slots.findIndex((s) => a.lines[s]), fb = A.slots.findIndex((s) => b.lines[s]); return fa - fb || b.played - a.played; });
  const maxN = Math.max(1, ...ps.flatMap((p) => Object.values(p.lines).map((l) => l.n)));
  const heat = `<div class="tbl-wrap"><table class="t heat"><tr><th>Player</th><th>Dyn.</th>${A.slots.map((s) => `<th style="text-align:center">${s}</th>`).join("")}<th>Total</th></tr>
    ${ps.map((p) => `<tr><td>${esc(p.name)}${p.offRoster ? ' <span class="muted">(off roster)</span>' : ""}</td><td class="rt">${f2(p.rating)}</td>${A.slots.map((s) => { const l = p.lines[s]; if (!l) return `<td class="c"></td>`; const a = 0.12 + 0.6 * (l.n / maxN); return `<td class="c"><div class="cell" style="background:rgba(var(--heat),${a.toFixed(2)})" title="${esc(p.name)} at ${s}: ${l.n} matches, ${l.w}-${l.l}">${l.w}-${l.l}</div></td>`; }).join("")}<td>${p.w}-${p.l}</td></tr>`).join("")}</table></div>`;
  const pairs = `<div class="tbl-wrap"><table class="t"><tr><th>Pair</th><th>Pair avg</th><th>Together</th><th>Courts</th><th>Postseason</th></tr>
    ${A.pairs.slice(0, 14).map((p) => `<tr><td>${esc(p.a.join(" & "))}</td><td class="rt">${f2(p.rating)}</td><td><span class="${p.w >= p.l ? "wl-w" : "wl-l"}">${p.w}-${p.l}</span></td><td>${Object.entries(p.lines).map(([l, n]) => `<span class="chip">${l}×${n}</span>`).join("")}</td><td>${p.post || ""}</td></tr>`).join("")}</table></div>`;
  const log = `<div class="tbl-wrap"><table class="t"><tr><th>Date</th><th>Opponent</th><th>Result</th>${A.slots.map((s) => `<th>${s}</th>`).join("")}</tr>
    ${A.matches.slice().reverse().map((m) => `<tr><td>${esc(m.date)}${m.post ? ' <span class="tag opp">Post</span>' : ""}</td><td>${esc(m.opp || "")}</td><td><span class="${m.w > m.l ? "wl-w" : "wl-l"}">${m.w > m.l ? "W" : "L"} ${m.w}-${m.l}</span></td>
      ${A.slots.map((s) => { const x = m.lines.find((y) => y.line === s); return `<td>${x ? `<span class="${x.won ? "wl-w" : "wl-l"}">${x.won ? "W" : "L"}</span> ${x.us.map(short).map(esc).join(" / ")}<div class="muted" style="font-size:11px">${esc(x.score || "")}</div>` : '<span class="muted">–</span>'}</td>`; }).join("")}</tr>`).join("")}</table></div>`;
  return `<div class="sec"><h3>Who plays where</h3><p class="muted" style="margin:0">Each cell is that player's win-loss at the court; darker means more appearances.</p>${heat}</div>
    <div class="sec"><h3>Doubles partnerships</h3>${pairs}</div>
    <div class="sec"><h3>Match-by-match line-ups</h3>${log}</div>`;
}

// ---------- matchup ----------
// "My team" and "Opponent" pickers shown at the top of the Matchup tab (handy on phones, where the team board is far above).
function matchupPickers(opp) {
  const ts = teamList();
  const my = S.teams[S.cfg.myKey];
  const opps = my ? levelOpps(my) : ts;
  const has = opps.some((t) => t.key === opp.key);
  const oppSel = !opps.length ? `<option value="">No other ${esc(leagueLabel(my))} teams scouted</option>`
    : (has ? "" : `<option value="" selected>— pick an opponent —</option>`) + opps.map((t) => `<option value="${esc(t.key)}" ${t.key === opp.key ? "selected" : ""}>${esc(teamLabel(t))}</option>`).join("");
  return `<div class="mupick">
    <div class="field"><label class="eyebrow" for="muMy">My team</label><select id="muMy"><option value="">— choose your team —</option>${teamOptions(ts, S.cfg.myKey)}</select></div>
    <div class="field"><label class="eyebrow" for="muOpp">Opponent${my ? ` <span class="muted" style="text-transform:none;letter-spacing:0;font-weight:500">· ${esc(leagueLabel(my))}</span>` : ""}</label><select id="muOpp" ${opps.length ? "" : "disabled"}>${oppSel}</select></div></div>`;
}
function wirePickers(P) {
  const a = P.querySelector("#muMy"); if (a) a.onchange = () => setMyTeam(a.value || null);
  const b = P.querySelector("#muOpp"); if (b) b.onchange = () => { if (b.value) setOpponent(b.value); };
}
function renderMatchup(P, opp, oA) {
  const my = S.teams[S.cfg.myKey];
  if (my && (my.key === opp.key || !sameLevel(my, opp))) {
    const n = levelOpps(my).length;
    const why = my.key === opp.key ? "" : `<b>${esc(dn(opp))}</b> plays ${esc(leagueLabel(opp))}. `;
    P.innerHTML = matchupPickers(opp) + `<div class="notice">${why}${n ? `Your team plays <b>${esc(leagueLabel(my))}</b>: pick one of the ${n} opponent${n === 1 ? "" : "s"} at your level above.` : `No other <b>${esc(leagueLabel(my))}</b> teams are scouted yet. Scout an opponent at your level to compare.`}</div>`;
    wirePickers(P); return;
  }
  if (!my) {
    P.innerHTML = matchupPickers(opp) + `<div class="empty"><h2>Pick your own team</h2><p class="muted" style="margin:0">Choose your team under <b>My team</b> above (scout it first if it isn't listed). The matchup then sets your best line-up against the opponent.</p></div>`; wirePickers(P); return;
  }
  const mA = analysis(my);
  if (mA.slots.join() !== oA.slots.join()) { P.innerHTML = matchupPickers(opp) + `<div class="notice">Your team plays ${mA.slots.join(", ")} and this team plays ${oA.slots.join(", ")}. Pick a team from the same league to compare.</div>`; wirePickers(P); return; }
  const sc = TR.scenarios(opp, oA);
  if (!S.custom) S.custom = JSON.parse(JSON.stringify(sc[0].lineup));
  const scenList = [{ key: "custom", label: "Manual Lineup", lineup: S.custom, weight: 0 }].concat(sc);
  const cur = scenList.find((s) => s.key === S.scen) || scenList[0];
  const avail = availNames(my);
  if (!S.mine) { const o = TR.optimize(my, mA, avail, opp, oA, sc); S.mine = o ? o.lineup : {}; }
  const ev = TR.evalLineup(my, mA, S.mine, opp, oA, cur.lineup);
  const weighted = sc.reduce((a, s) => a + s.weight * TR.evalLineup(my, mA, S.mine, opp, oA, s.lineup).team, 0);
  const used = new Set(Object.values(S.mine).flat());
  // Tri-Level: each court only offers players who may play its level (a current pick that can't is kept, flagged).
  const opt = (team, names, sel, usedSet, slot) => {
    const lv = TR.lineLevel(team, slot), tri = lv != null;
    const TA = analysis(team);
    return `<option value="">—</option>` + names.filter((n) => n === sel || (TR.eligible(TA, n) && TR.canPlay(team, n, slot))).map((n) => {
      const nt = TR.ntrpOf(team, n), dq = !TR.eligible(TA, n), bad = dq || !TR.canPlay(team, n, slot);
      const soft = !dq && TA.players[n] && !TA.players[n].eligible; // not eligible, but allowed by the setting
      return `<option value="${esc(n)}" ${n === sel ? "selected" : ""}>${bad ? "⚠ " : ""}${esc(n)}${tri && nt ? " · " + nt.toFixed(1) : ""} · ${f2(TR.ratingOf(team, n))}${dq ? " (not eligible)" : bad ? ` (can't play ${slot}: ${esc(TR.lineRule(team, slot))})` : ""}${soft && !bad ? " (not eligible)" : ""}${usedSet && usedSet.has(n) && n !== sel ? " (in line-up)" : ""}</option>`;
    }).join("");
  };
  const tri = TR.isTri(my) || TR.isTri(opp);
  // players in the wrong line for their level (old picks, or not enough eligible players available)
  const badLines = (team, lu) => oA.slots.map((s) => ({ s, lv: TR.lineLevel(team, s), who: (lu[s] || []).filter((n) => n && TR.eligible(analysis(team), n) && !TR.canPlay(team, n, s)) })).filter((x) => x.who.length);
  const myBad = badLines(my, S.mine);
  const myDq = Object.values(S.mine).flat().filter((n) => n && !TR.eligible(mA, n));
  const shortLv = tri ? oA.slots.filter((s) => { const lv = TR.lineLevel(my, s); return lv != null && avail.filter((n) => TR.canPlay(my, n, s)).length < 2; }).map((s) => `${s} (${TR.lineRule(my, s)})`) : [];
  const myNames = my.roster.map((r) => r.name).sort((a, b) => (TR.ratingOf(my, b) || 0) - (TR.ratingOf(my, a) || 0));
  const opNames = opp.roster.map((r) => r.name).sort((a, b) => (TR.ratingOf(opp, b) || 0) - (TR.ratingOf(opp, a) || 0));
  const editable = cur.key === "custom";
  const myAv = (S.cfg.avail || {})[my.key] || {};
  P.innerHTML = matchupPickers(opp) + `
   <div class="tiles">
     <div class="tile"><span class="eyebrow">Win chance vs ${esc(cur.label.toLowerCase())}</span><span class="v">${pct(ev.team)}</span><span class="s num">Expected courts ${ev.exp.toFixed(1)} of ${oA.slots.length}</span></div>
     <div class="tile"><span class="eyebrow">Across their options</span><span class="v">${pct(weighted)}</span><span class="s">${sc.map((x) => `${esc(x.short || x.label)} ${Math.round(x.weight * 100)}%`).join(" · ").replace(/^./, (c) => c.toUpperCase())}</span></div>
     <div class="tile"><span class="eyebrow">Core strength</span><span class="v num" style="font-size:24px"><span style="color:var(--us)">${f2(mA.coreAvg)}</span> <span class="muted" style="font-size:16px">vs</span> <span style="color:var(--them)">${f2(oA.coreAvg)}</span></span><span class="s">${esc(short2(dn(my)))} vs ${esc(short2(dn(opp)))}</span></div>
   </div>
   <div class="sec"><h3>Their line-up</h3><div class="scen" role="group" aria-label="Opponent line-up">${scenList.map((s) => `<button aria-pressed="${s.key === cur.key}" data-sc="${s.key}">${esc(s.label)}</button>`).join("")}</div></div>
   <div class="sec"><div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:space-between"><h3>Court by court</h3>
     <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">${allowBox("allowDqM")}<button class="btn small primary" id="optBtn">Optimize my line-up</button></div></div>
     ${tri ? `<p class="muted" style="margin:0;font-size:12.5px">Tri-Level: players play their own level or one level up (${oA.slots.map((s) => { const t = TR.lineLevel(my, s) != null ? my : opp; const r = TR.lineRule(t, s); return r ? `${s}: ${r}` : s; }).join(" · ")}).</p>` : ""}
     ${(() => { const need = oA.slots.reduce((a, x) => a + (x[0] === "S" ? 1 : 2), 0); return avail.length < need ? `<div class="notice err">Only ${avail.length} of your players are available${TR.rules.allowIneligible ? "" : ` and eligible (${TR.MIN_MATCHES}+ local matches)`}; a full line-up needs ${need}.</div>` : ""; })()}
     ${(() => { const soft = Object.values(S.mine).flat().filter((n) => n && mA.players[n] && !mA.players[n].eligible && TR.eligible(mA, n)); return soft.length ? `<div class="notice">In your line-up but not eligible for sectionals (fewer than ${TR.MIN_MATCHES} local matches): ${soft.map(esc).join(", ")}. Allowed because <b>Allow not-eligible players</b> is on.</div>` : ""; })()}
     ${myDq.length ? `<div class="notice err">Not eligible (fewer than ${TR.MIN_MATCHES} local matches): ${myDq.map(esc).join(", ")}. Click <b>Optimize my line-up</b> or pick another player.</div>` : ""}
     ${shortLv.length ? `<div class="notice err">Not enough available players for ${shortLv.join(", ")}. Check <b>Who's available</b>.</div>` : myBad.length ? `<div class="notice err">Can't play their line: ${myBad.map((x) => `${x.s} (${esc(TR.lineRule(my, x.s))}): ${x.who.map((n) => `${esc(n)} is ${(TR.ntrpOf(my, n) || 0).toFixed(1)}`).join(", ")}`).join("; ")}. Click <b>Optimize my line-up</b> or pick another player.</div>` : ""}
     <div class="legend"><span><i style="background:var(--us)"></i>${esc(dn(my))}</span><span><i style="background:var(--them)"></i>${esc(dn(opp))}</span></div>
     <div class="tbl-wrap"><table class="t mu"><tr class="hd"><th>Court</th><th>Your players</th><th></th><th style="text-align:center">Win</th><th>Their players</th></tr>
     ${oA.slots.map((s) => {
       const per = ev.per[s]; const n = s[0] === "S" ? 1 : 2; const mine = S.mine[s] || [], th = cur.lineup[s] || [];
       const mySel = Array.from({ length: n }, (_, i) => `<select data-my="${s}" data-i="${i}" aria-label="Your ${s} player ${i + 1}">${opt(my, myNames, mine[i], used, s)}</select>`).join("");
       const thSel = editable ? Array.from({ length: n }, (_, i) => `<select data-th="${s}" data-i="${i}" aria-label="Their ${s} player ${i + 1}">${opt(opp, opNames, th[i], null, s)}</select>`).join("") : `<div class="who">${th.length ? th.map((x) => (TR.canPlay(opp, x, s) && TR.eligible(oA, x) ? esc(x) : `⚠ ${esc(x)}`)).join(" &amp; ") : '<span class="muted">Unknown</span>'}</div>`;
       const lv = TR.lineLevel(my, s) != null ? TR.lineLevel(my, s) : TR.lineLevel(opp, s);
       return `<tr><td class="court">${s}${lv != null ? `<span class="lvl" title="Tri-Level: ${esc(TR.lineRule(TR.lineLevel(my, s) != null ? my : opp, s))} players">${esc(TR.lineRule(TR.lineLevel(my, s) != null ? my : opp, s))}</span>` : ""}</td><td class="side me" data-lab="You"><div class="sel2">${mySel}</div><div class="muted num" style="font-size:11.5px;margin-top:3px">${per.a != null ? "strength " + f2(per.a) : ""}</div></td>
        <td class="barc"><div class="pbar" title="${pct(per.p)} for you"><i class="u" style="width:${Math.round(per.p * 100)}%"></i><i class="t" style="width:${100 - Math.round(per.p * 100)}%"></i></div></td>
        <td class="prob" style="color:${per.p >= 0.55 ? "var(--good)" : per.p <= 0.45 ? "var(--bad)" : "var(--ink)"}">${pct(per.p)}</td>
        <td class="side them" data-lab="Them"><div class="sel2">${thSel}</div><div class="muted num" style="font-size:11.5px;margin-top:3px">${per.b != null ? "strength " + f2(per.b) : ""}</div></td></tr>`;
     }).join("")}</table></div>
     <p class="muted" style="margin:0;font-size:12.5px;max-width:80ch">Win chance per court comes from the rating gap (0.10 ≈ 68%, 0.20 ≈ 82%). Doubles strength is the pair average, nudged by how the pair has done together; a player with no singles on record gives up a little at singles. The optimizer maximizes the chance of winning the team match, so it will sometimes concede one court to win the others.</p></div>
   <div class="sec"><h3>Who's available</h3><div class="avail">${my.roster.map((r) => !TR.eligible(mA, r.name) ? `<label class="off dq" title="${mA.players[r.name].matches} local match${mA.players[r.name].matches === 1 ? "" : "es"}; ${TR.MIN_MATCHES} needed for sectionals"><input type="checkbox" disabled> ${esc(r.name)} <span class="muted">not eligible</span></label>` : `<label class="${myAv[r.name] === false ? "off" : ""}"><input type="checkbox" data-av="${esc(r.name)}" ${myAv[r.name] === false ? "" : "checked"}> ${esc(r.name)}${mA.players[r.name] && !mA.players[r.name].eligible ? ' <span class="tag dq" title="Fewer than ' + TR.MIN_MATCHES + ' local matches; allowed by the setting">not eligible</span>' : ""} <span class="muted num">${TR.isTri(my) && TR.ntrpOf(my, r.name) ? TR.ntrpOf(my, r.name).toFixed(1) + " · " : ""}${f2(TR.ratingOf(my, r.name))}</span></label>`).join("")}</div></div>
   <div class="sec"><h3>Strength ladder</h3><div class="legend"><span><i style="background:var(--us)"></i>${esc(dn(my))}</span><span><i style="background:var(--them)"></i>${esc(dn(opp))}</span></div><div class="chart" id="ladder"></div></div>`;
  wirePickers(P);
  P.querySelectorAll("[data-sc]").forEach((b) => (b.onclick = () => { S.scen = b.dataset.sc; renderReport(); }));
  P.querySelectorAll("[data-my]").forEach((sel) => (sel.onchange = () => { const s = sel.dataset.my, i = +sel.dataset.i; const v = sel.value; Object.keys(S.mine).forEach((k) => (S.mine[k] = (S.mine[k] || []).map((x) => (x === v && !(k === s) ? "" : x)))); S.mine[s] = S.mine[s] || []; S.mine[s][i] = v; renderReport(); }));
  P.querySelectorAll("[data-th]").forEach((sel) => (sel.onchange = () => { const s = sel.dataset.th, i = +sel.dataset.i; S.custom[s] = S.custom[s] || []; S.custom[s][i] = sel.value; renderReport(); }));
  $("#optBtn").onclick = () => { const o = TR.optimize(my, mA, availNames(my), opp, oA, cur.key === "custom" ? [{ lineup: S.custom, weight: 1 }] : sc); if (o) S.mine = o.lineup; renderReport(); };
  P.querySelectorAll("[data-av]").forEach((c) => (c.onchange = () => { const av = Object.assign({}, S.cfg.avail || {}); av[my.key] = Object.assign({}, av[my.key] || {}); if (c.checked) delete av[my.key][c.dataset.av]; else av[my.key][c.dataset.av] = false; S.mine = null; saveCfg({ avail: av }); }));
  drawLadder($("#ladder"), my, opp);
}
const short2 = (n) => (n.length > 26 ? n.slice(0, 25) + "…" : n);

function drawLadder(el, my, opp) {
  const pts = [];
  my.roster.forEach((r) => { const v = TR.ratingOf(my, r.name); if (v != null) pts.push({ side: 0, n: r.name, v }); });
  opp.roster.forEach((r) => { const v = TR.ratingOf(opp, r.name); if (v != null) pts.push({ side: 1, n: r.name, v }); });
  if (!pts.length) return;
  let lo = Math.min(...pts.map((p) => p.v)), hi = Math.max(...pts.map((p) => p.v));
  lo = Math.floor(lo * 10) / 10 - 0.05; hi = Math.ceil(hi * 10) / 10 + 0.05;
  const W = Math.max(560, el.clientWidth || 560), H = 150, L = 110, R = 16;
  const x = (v) => L + ((v - lo) / (hi - lo)) * (W - L - R);
  const ticks = []; for (let v = Math.ceil(lo * 10) / 10; v <= hi + 1e-9; v += 0.1) ticks.push(+v.toFixed(1));
  const rowY = [48, 102];
  const lvl = +opp.level;
  let s = `<svg width="${W}" height="${H}" role="img" aria-label="Dynamic ratings of both rosters on one scale">`;
  ticks.forEach((v) => (s += `<line x1="${x(v)}" x2="${x(v)}" y1="22" y2="${H - 22}" stroke="var(--line)" stroke-width="1"/><text x="${x(v)}" y="${H - 6}" text-anchor="middle" font-size="11" fill="var(--ink3)" class="num">${v.toFixed(1)}</text>`));
  if (lvl && lvl < 6 && lvl >= lo && lvl <= hi) s += `<line x1="${x(lvl)}" x2="${x(lvl)}" y1="14" y2="${H - 22}" stroke="var(--ink2)" stroke-dasharray="3 3"/><text x="${x(lvl) + 4}" y="14" font-size="11" fill="var(--ink2)">${opp.level} line</text>`;
  ["Your team", "Opponent"].forEach((lab, i) => (s += `<text x="0" y="${rowY[i] + 4}" font-size="12" fill="var(--ink2)" font-weight="600">${lab}</text>`));
  pts.forEach((p, i) => { const jitter = ((i * 7) % 5 - 2) * 3; s += `<circle cx="${x(p.v)}" cy="${rowY[p.side] + jitter}" r="5.5" fill="var(${p.side ? "--them" : "--us"})" stroke="var(--surface)" stroke-width="2" data-tip="${esc(p.n)} · ${p.v.toFixed(2)}"/>`; });
  s += `</svg>`;
  el.innerHTML = s;
  const tip = $("#tip");
  el.querySelectorAll("[data-tip]").forEach((c) => {
    c.addEventListener("pointerenter", (e) => { tip.hidden = false; tip.textContent = c.dataset.tip; });
    c.addEventListener("pointermove", (e) => { tip.style.left = e.clientX + 12 + "px"; tip.style.top = e.clientY + 12 + "px"; });
    c.addEventListener("pointerleave", () => (tip.hidden = true));
  });
}

// ---------- game plan ----------
function md(src) {
  const lines = esc(src).split(/\n/); let h = "", list = null;
  const inline = (s) => s.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/(^|\W)\*(?!\s)(.+?)\*(?=\W|$)/g, "$1<i>$2</i>");
  const close = () => { if (list) { h += `</${list}>`; list = null; } };
  lines.forEach((l) => {
    let m;
    if ((m = l.match(/^(#{1,3})\s+(.*)/))) { close(); const n = Math.min(3, m[1].length + 1); h += `<h${n}>${inline(m[2])}</h${n}>`; }
    else if ((m = l.match(/^\s*[-*]\s+(.*)/))) { if (list !== "ul") { close(); h += "<ul>"; list = "ul"; } h += `<li>${inline(m[1])}</li>`; }
    else if ((m = l.match(/^\s*\d+[.)]\s+(.*)/))) { if (list !== "ol") { close(); h += "<ol>"; list = "ol"; } h += `<li>${inline(m[1])}</li>`; }
    else if (!l.trim()) close();
    else { close(); h += `<p>${inline(l)}</p>`; }
  });
  close(); return h;
}
function planBrief(opp, oA) {
  const my = S.teams[S.cfg.myKey]; const mA = my && my.key !== opp.key ? analysis(my) : null;
  const sc = TR.scenarios(opp, oA);
  const pl = (t, A) => Object.values(A.players).filter((p) => TR.usable(p)).map((p) => { const d = (t.deep || {})[p.name] || {}; return { name: p.name, ntrp: p.ntrp + (d.ntrpType || ""), dyn: p.rating != null ? +p.rating.toFixed(3) : null, here: `${p.w}-${p.l}`, singles: `${p.sw}-${p.sl}`, courts: Object.fromEntries(Object.entries(p.lines).map(([k, v]) => [k, `${v.w}-${v.l}`])), tb3: d.tb3 || null, postseason: d.post || null, note: (S.notes[slug(p.name)] || {}).text || undefined }; });
  const brief = {
    league: `${opp.league} ${opp.gender} ${opp.level}`, format: oA.slots.join(", "),
    eligibility: TR.rules.allowIneligible ? `Sectionals rule: ${TR.MIN_MATCHES}+ local matches for their team. The captain chose to allow not-eligible players in line-ups anyway, so the player lists below include them (see opponentNotEligible).` : `Only players with ${TR.MIN_MATCHES}+ local matches for their team may play at sectionals; the player lists below are eligible players only.`,
    opponentNotEligible: Object.values(oA.players).filter((p) => !p.offRoster && !p.eligible).map((p) => p.name),
    lineLevels: TR.isTri(opp) ? Object.fromEntries(oA.slots.map((s) => [s, TR.lineLevel(opp, s)])) : undefined,
    lineRule: TR.isTri(opp) ? "Tri-Level: each doubles line has an NTRP level (D1 = team level, then half a level lower per line); players play their own level or one level up." : undefined,
    opponent: { name: opp.name, nickname: opp.nick || undefined, coreStrength: +oA.coreAvg.toFixed(3), style: oA.style, players: pl(opp, oA), pairs: oA.pairs.slice(0, 10).map((p) => ({ pair: p.a.join(" & "), wl: `${p.w}-${p.l}`, courts: p.lines, avg: p.rating && +p.rating.toFixed(3) })), scenarios: sc.map((s) => ({ label: s.label, weight: s.weight, lineup: s.lineup })), recentMatches: oA.matches.slice(-6).map((m) => ({ date: m.date, opp: m.opp, post: m.post, result: `${m.w}-${m.l}`, lines: m.lines.map((x) => `${x.line} ${x.us.join("/")} ${x.won ? "W" : "L"} ${x.score || ""}`) })) },
  };
  if (mA) {
    const mine = S.mine || (TR.optimize(my, mA, availNames(my), opp, oA, sc) || {}).lineup || {};
    brief.myTeam = { name: my.name, nickname: my.nick || undefined, coreStrength: +mA.coreAvg.toFixed(3), available: availNames(my), players: pl(my, mA), plannedLineup: mine,
      courtOdds: Object.fromEntries(sc.map((s) => [s.label, Object.fromEntries(Object.entries(TR.evalLineup(my, mA, mine, opp, oA, s.lineup).per).map(([k, v]) => [k, Math.round(v.p * 100) + "%"]))])) };
  }
  return brief;
}
function renderPlan(P, t, A) {
  const saved = S.plans[t.key];
  const my = S.teams[S.cfg.myKey];
  const can = ME && ME.features && ME.features.plans && !S.example && !t.example;
  const why = !(ME && ME.features && ME.features.plans) ? (isAdmin() ? "Writing plans needs an Anthropic API key on the server (see README → Game plans)." : "Plans are written by whoever has the admin password.") : (S.example || t.example) ? "Plans are written for real scouted teams." : "";
  P.innerHTML = `<div class="sec"><div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;justify-content:space-between"><h3>Game plan</h3>
    ${can ? `<button class="btn primary" id="genBtn">${saved ? "Rewrite game plan" : "Write game plan with Claude"}</button>` : ""}</div>
    <p class="muted" style="margin:0;max-width:80ch">Claude reads this scouting data${my && my.key !== t.key ? ", your roster, your availability and the line-up on the Matchup tab" : ""}, plus the team's player notes, and writes a captain's plan. Everyone with the link sees the saved plan. ${esc(why)}</p>
    <div id="planOut">${saved ? `<div class="plan">${md(saved.text)}</div><p class="muted" style="font-size:12px">Written ${new Date(saved.at).toLocaleString()}${saved.myName ? " for " + esc(saved.myName) : ""}${saved.by ? " by " + esc(saved.by) : ""}.</p>` : ""}</div></div>`;
  const gb = $("#genBtn");
  if (gb) gb.onclick = async () => {
    gb.disabled = true; const out = $("#planOut"); out.innerHTML = `<div class="plan"><p class="muted">Thinking through the matchup… (usually 20–40 seconds)</p></div>`;
    try {
      const rec = await api("/api/plans/" + encodeURIComponent(t.key), { method: "POST", body: { teamName: t.name, brief: planBrief(t, A) } });
      S.plans[t.key] = rec;
      renderReport();
    } catch (e) {
      out.innerHTML = `<div class="notice err">The plan couldn't be written: ${esc(e.message)}</div>`;
      gb.disabled = false;
    }
  };
}

$("#adminBtn").onclick = openAdmin;
$("#adminCancel").onclick = () => $("#adminDlg").close();
boot();
