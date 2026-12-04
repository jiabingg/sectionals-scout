// Search and scout pipelines + an in-memory job runner with progress and cancel.
const crypto = require("crypto");
const P = require("./parse");

const DAY = 864e5;
const enc = encodeURIComponent;
const teamPath = (name, year, s) => `/adult/teamprofile.aspx?year=${enc(year)}&teamname=${enc(name)}${s ? "&s=" + enc(s) : ""}`;
const matchPath = (mid, year) => `/adult/matchresults.aspx?year=${enc(year)}&mid=${enc(mid)}`;
const statsPath = (name, year, s) => `/adult/playerstats.aspx?playername=${enc(name)}${s ? "&s=" + enc(s) : ""}&year=${enc(year)}`;
const slug = (s) => String(s).replace(/[^A-Za-z0-9_\-.~:@+]/g, "_").slice(0, 180);

async function searchTeams(fetcher, { q, year, league, section }, job) {
  job.update(0.2, `Searching TennisRecord for “${q}” (${year}). Their team search usually takes 20–30 seconds…`);
  const html = await fetcher.postForm("/adult/teamsearch.aspx", { yearnum: year, leaguetypename: league || "", sectionname: section, teamname: q }, { cacheMs: 3600e3, signal: job.signal });
  return P.parseSearch(html);
}

async function scoutTeam(fetcher, { name, year, s, deep, level }, job) {
  job.update(0.03, `Loading team page · ${name}`);
  const team = P.parseTeam(await fetcher.get(teamPath(name, year, s), { cacheMs: 0, signal: job.signal }));
  if (!team.roster.length) throw Object.assign(new Error(`TennisRecord has no ${year} roster for “${name}”. Check the season, or search again.`), { code: "not_found" });
  team.name = team.name || name;
  team.year = String(year);
  team.matches = [];
  team.deep = {};
  const isMixed = /Mixed/i.test(team.league || team.header || "");
  const doDeep = deep || isMixed; // mixed needs genders for legal pairs
  let done = 1, total = 1;
  const tick = (msg) => { done++; job.update(done / (total + 1), msg); };

  // TennisRecord links a scorecard for every scheduled match, played or not ("0-0" until scores
  // are in). Skip unplayed ones, and only trust a cached scorecard once it has a result on every
  // court; otherwise fetch it again (scores are often entered a few days late).
  const played = team.schedule.filter((sc) => !/^0\s*-\s*0$/.test(sc.result || ""));
  total = played.length + (doDeep ? team.roster.length : 0) + 1;
  const cards = await Promise.all(played.map(async (sc) => {
    const path = matchPath(sc.mid, year);
    let m = P.parseMatch(await fetcher.get(path, { cacheMs: Infinity, signal: job.signal }));
    if (!P.matchComplete(m)) m = P.parseMatch(await fetcher.get(path, { cacheMs: 0, signal: job.signal }));
    tick(`Scorecards: ${sc.date || ""} vs ${sc.opp || ""}`);
    m.mid = sc.mid; m.section = sc.section; m.date = m.date || sc.date; m.type = m.type || sc.section + " Match";
    return m;
  }));
  team.matches = cards.filter((m) => m.lines.length);

  if (doDeep) {
    await Promise.all(team.roster.map(async (p) => {
      try {
        team.deep[p.name] = P.parseStats(await fetcher.get(statsPath(p.name, year, p.s), { cacheMs: 0.5 * DAY, signal: job.signal }));
      } catch (e) {
        if (e.code === "cancelled") throw e;
      }
      tick(`Player pages: ${p.name}`);
    }));
  }
  // Team level: the search result's level is authoritative. A Tri-Level team page shows the flight's top level
  // (a Tri-Level 4.0 team can read "4.5"), so without a search level use the roster's most common NTRP.
  team.headerLevel = team.level;
  if (level) { team.level = level; team.searchLevel = level; }
  else if (/tri-level/i.test(team.league || team.header || "")) team.level = rosterLevel(team.roster) || team.level;
  team.fetchedAt = Date.now();
  delete team.schedule;
  team.key = slug(year + "-" + team.name + (s ? "-s" + s : "")); // s keeps same-name teams apart
  team.s = s || null;
  return team;
}

// Most common roster NTRP ("4.0"); ties go to the higher level. Null when the roster has none.
function rosterLevel(roster) {
  const n = {};
  (roster || []).forEach((p) => { const m = String(p.ntrp || "").match(/\d\.\d/); if (m) n[m[0]] = (n[m[0]] || 0) + 1; });
  const ks = Object.keys(n).sort((a, b) => n[b] - n[a] || b.localeCompare(a));
  return ks[0] || null;
}

// ---------- jobs ----------
class Jobs {
  constructor() { this.map = new Map(); setInterval(() => this.gc(), 10 * 60e3).unref(); }
  start(kind, by, fn) {
    const id = crypto.randomBytes(9).toString("base64url");
    const ctrl = new AbortController();
    const job = { id, kind, by, status: "running", progress: 0, message: "Starting…", result: null, error: null, createdAt: Date.now(), updatedAt: Date.now(), ctrl };
    const handle = {
      signal: ctrl.signal,
      update: (p, msg) => { job.progress = Math.max(job.progress, Math.min(1, p)); if (msg) job.message = msg; job.updatedAt = Date.now(); },
    };
    this.map.set(id, job);
    Promise.resolve().then(() => fn(handle)).then(
      (r) => { job.status = "done"; job.progress = 1; job.result = r; job.updatedAt = Date.now(); },
      (e) => { job.status = e && e.code === "cancelled" ? "cancelled" : "error"; job.error = { code: (e && e.code) || "error", message: (e && e.message) || String(e) }; job.updatedAt = Date.now(); if (job.status === "error") console.error(`[job ${kind}]`, e); }
    );
    return job;
  }
  get(id) { return this.map.get(id); }
  view(j) { return j && { id: j.id, kind: j.kind, status: j.status, progress: j.progress, message: j.message, result: j.result, error: j.error }; }
  cancel(id) { const j = this.map.get(id); if (j && j.status === "running") j.ctrl.abort(); return j; }
  gc() { const cut = Date.now() - 3600e3; for (const [k, j] of this.map) if (j.status !== "running" && j.updatedAt < cut) this.map.delete(k); }
}

// Re-scouts every saved team, one after another. A team that fails is reported and skipped.
async function refreshAll(fetcher, teams, save, job) {
  const out = { ok: [], failed: [] };
  for (let i = 0; i < teams.length; i++) {
    const t = teams[i];
    if (job.signal.aborted) throw Object.assign(new Error("Stopped"), { code: "cancelled" });
    const sub = { signal: job.signal, update: (p, msg) => job.update((i + Math.min(1, p)) / teams.length, `Team ${i + 1} of ${teams.length} · ${t.name}${msg ? " · " + msg.replace(/^Loading team page · .*/, "team page") : ""}`) };
    try {
      const team = await scoutTeam(fetcher, { name: t.name, year: t.year, s: t.s, deep: t.deep, level: t.level || null }, sub);
      save(team);
      out.ok.push({ key: team.key, name: team.name, scorecards: team.matches.length });
    } catch (e) {
      if (e.code === "cancelled") throw e;
      out.failed.push({ name: t.name, error: e.message || String(e) });
    }
  }
  return out;
}

module.exports = { searchTeams, scoutTeam, refreshAll, rosterLevel, Jobs, slug, teamPath, matchPath, statsPath };
