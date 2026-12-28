// Sectionals Scout web server. No accounts: anyone with the link can view reports.
// If ADMIN_PASSWORD is set, scouting, removing teams and writing game plans need it.
// ADMIN_PASSWORD may hold several passwords separated by commas; any one of them works.
const path = require("path");
const crypto = require("crypto");
const express = require("express");
const cfg = require("./lib/config");
const { open } = require("./lib/db");
const { Fetcher } = require("./lib/fetcher");
const { searchTeams, scoutTeam, refreshAll, Jobs } = require("./lib/scout");
const { importPages } = require("./lib/import");
const { parseSearch } = require("./lib/parse");
const { helperZip } = require("./lib/helper");
const { writePlan } = require("./lib/plan");

function createApp(options = {}) {
  const c = { ...cfg, ...options, tr: { ...cfg.tr, ...(options.tr || {}) } };
  const db = open(c.dataDir);
  const fetcher = new Fetcher(db, c.tr);
  const jobs = new Jobs();
  const app = express();
  if (c.trustProxy) app.set("trust proxy", 1);
  app.disable("x-powered-by");

  const Q = {
    teams: db.prepare("SELECT key, json FROM teams ORDER BY updated_at DESC"),
    putTeam: db.prepare("INSERT INTO teams (key, name, year, league, json, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET name = excluded.name, year = excluded.year, league = excluded.league, json = excluded.json, updated_at = excluded.updated_at"),
    delTeam: db.prepare("DELETE FROM teams WHERE key = ?"),
    delPlan: db.prepare("DELETE FROM plans WHERE team_key = ?"),
    nicks: db.prepare("SELECT team_key, nick FROM nicknames"),
    putNick: db.prepare("INSERT INTO nicknames (team_key, nick, updated_at) VALUES (?, ?, ?) ON CONFLICT(team_key) DO UPDATE SET nick = excluded.nick, updated_at = excluded.updated_at"),
    delNick: db.prepare("DELETE FROM nicknames WHERE team_key = ?"),
    cats: db.prepare("SELECT team_key, cat FROM categories"),
    putCat: db.prepare("INSERT INTO categories (team_key, cat, updated_at) VALUES (?, ?, ?) ON CONFLICT(team_key) DO UPDATE SET cat = excluded.cat, updated_at = excluded.updated_at"),
    delCat: db.prepare("DELETE FROM categories WHERE team_key = ?"),
    notes: db.prepare("SELECT player, text, updated_at FROM notes"),
    putNote: db.prepare("INSERT INTO notes (player, text, updated_at) VALUES (?, ?, ?) ON CONFLICT(player) DO UPDATE SET text = excluded.text, updated_at = excluded.updated_at"),
    delNote: db.prepare("DELETE FROM notes WHERE player = ?"),
    plans: db.prepare("SELECT team_key, text, my_name, at FROM plans"),
    putPlan: db.prepare("INSERT INTO plans (team_key, text, my_name, at) VALUES (?, ?, ?, ?) ON CONFLICT(team_key) DO UPDATE SET text = excluded.text, my_name = excluded.my_name, at = excluded.at"),
  };

  app.use((req, res, next) => {
    res.set({
      "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    });
    next();
  });
  app.use(express.json({ limit: "2mb" }));

  // Other sites can't make a visitor's browser change data here: writes need a custom header.
  app.use("/api", (req, res, next) => {
    if (req.method !== "GET" && req.get("X-Scout") !== "1") return res.status(403).json({ error: "Missing request header." });
    next();
  });

  // Compare SHA-256 digests so every check takes the same time whatever the password lengths.
  const digest = (s) => crypto.createHash("sha256").update(String(s)).digest();
  const pwList = (Array.isArray(c.adminPassword) ? c.adminPassword : String(c.adminPassword || "").split(","))
    .map((p) => String(p).trim()).filter(Boolean).map(digest);
  const pw = { length: pwList.length };
  const isAdmin = (req) => {
    if (!pwList.length) return true;
    const key = String(req.get("X-Admin-Key") || "");
    if (!key) return false;
    const got = digest(key);
    let ok = false;
    for (const d of pwList) ok = crypto.timingSafeEqual(got, d) || ok; // check all, no early exit
    return ok;
  };
  // slow down password guessing
  const fails = new Map();
  const adminOnly = (req, res, next) => {
    if (isAdmin(req)) return next();
    const k = req.ip, now = Date.now();
    const arr = (fails.get(k) || []).filter((t) => now - t < 15 * 60e3);
    arr.push(now); fails.set(k, arr);
    setTimeout(() => res.status(403).json({ error: arr.length > 10 ? "Too many wrong passwords. Try again later." : "Admin password needed for that.", code: "admin" }), Math.min(arr.length, 10) * 300);
  };
  const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => { console.error(e); res.status(e.status || 500).json({ error: e.message || "Server error" }); });

  app.get("/api/me", (req, res) => {
    const admin = isAdmin(req);
    res.json({ admin, passwordSet: pw.length > 0, appName: c.appName, section: c.section, features: { plans: !!c.anthropicKey && admin } });
  });

  // ---------- data (open to everyone with the link) ----------
  app.get("/api/state", (req, res) => {
    const teams = Q.teams.all().map((r) => { try { const t = JSON.parse(r.json); t.key = r.key; return t; } catch (e) { return null; } }).filter(Boolean);
    const notes = Object.fromEntries(Q.notes.all().map((n) => [n.player, { player: n.player, text: n.text, updatedAt: n.updated_at }]));
    const plans = Object.fromEntries(Q.plans.all().map((p) => [p.team_key, { text: p.text, myName: p.my_name, at: p.at }]));
    const nicknames = Object.fromEntries(Q.nicks.all().map((n) => [n.team_key, n.nick]));
    const categories = Object.fromEntries(Q.cats.all().map((n) => [n.team_key, n.cat]));
    res.json({ teams, notes, plans, nicknames, categories });
  });
  app.put("/api/notes/:player", (req, res) => {
    const player = String(req.params.player).slice(0, 120);
    const text = String((req.body && req.body.text) || "").trim().slice(0, 2000);
    if (text) Q.putNote.run(player, text, Date.now()); else Q.delNote.run(player);
    res.json({ ok: true });
  });

  // ---------- admin ----------
  app.delete("/api/teams/:key", adminOnly, (req, res) => { Q.delTeam.run(req.params.key); Q.delPlan.run(req.params.key); Q.delNick.run(req.params.key); Q.delCat.run(req.params.key); res.json({ ok: true }); });
  // Team nickname: shown instead of the TennisRecord name everywhere. Kept apart from the team data so refreshes keep it.
  app.put("/api/teams/:key/nickname", adminOnly, (req, res) => {
    const key = String(req.params.key).slice(0, 200);
    const nick = String((req.body && req.body.nick) || "").replace(/\s+/g, " ").trim().slice(0, 40);
    if (nick) Q.putNick.run(key, nick, Date.now()); else Q.delNick.run(key);
    res.json({ ok: true, nick });
  });

  // Team categories (e.g. "Sectionals", "Local flight"): one or many teams at once; blank removes. Kept apart from team data so refreshes keep them.
  app.put("/api/categories", adminOnly, (req, res) => {
    const b = req.body || {};
    const keys = (Array.isArray(b.keys) ? b.keys : []).map((k) => String(k).slice(0, 200)).filter(Boolean).slice(0, 500);
    if (!keys.length) return res.status(400).json({ error: "Pick at least one team." });
    const cat = String(b.cat || "").replace(/\s+/g, " ").trim().slice(0, 40);
    const now = Date.now();
    db.exec("BEGIN");
    try { keys.forEach((k) => (cat ? Q.putCat.run(k, cat, now) : Q.delCat.run(k))); db.exec("COMMIT"); }
    catch (e) { db.exec("ROLLBACK"); throw e; }
    res.json({ ok: true, cat, n: keys.length });
  });

  const busy = () => [...jobs.map.values()].filter((j) => j.status === "running").length >= 3;
  app.post("/api/search", adminOnly, (req, res) => {
    const q = String((req.body && req.body.q) || "").trim().slice(0, 80);
    const year = String((req.body && req.body.year) || "").replace(/\D/g, "").slice(0, 4);
    const league = String((req.body && req.body.league) || "").slice(0, 40);
    if (!q || !year) return res.status(400).json({ error: "Enter a team name and season." });
    if (busy()) return res.status(429).json({ error: "Other lookups are still running. Try again in a minute." });
    res.json(jobs.view(jobs.start("search", req.ip, (h) => searchTeams(fetcher, { q, year, league, section: c.section }, h))));
  });
  app.post("/api/scout", adminOnly, (req, res) => {
    const b = req.body || {};
    const name = String(b.name || "").trim().slice(0, 160);
    const year = String(b.year || "").replace(/\D/g, "").slice(0, 4);
    if (!name || !year) return res.status(400).json({ error: "Missing team or season." });
    if (busy()) return res.status(429).json({ error: "Other lookups are still running. Try again in a minute." });
    const job = jobs.start("scout", req.ip, async (h) => {
      const level = /^\d\.\d$/.test(String(b.level || "")) ? String(b.level) : null; // from the search result
      const team = await scoutTeam(fetcher, { name, year, s: b.s ? String(b.s).slice(0, 8) : null, deep: b.deep !== false, level }, h);
      Q.putTeam.run(team.key, team.name, team.year, team.league || "", JSON.stringify(team), team.fetchedAt);
      return { key: team.key, name: team.name, players: team.roster.length, scorecards: team.matches.length, deep: Object.keys(team.deep).length > 0 };
    });
    res.json(jobs.view(job));
  });
  // Reads a team-search page that came through the person's own TennisRecord tab.
  app.post("/api/parse-search", adminOnly, (req, res) => {
    try { res.json(parseSearch(String((req.body && req.body.html) || ""))); }
    catch (e) { res.status(422).json({ error: e.message }); }
  });
  // Pages a person opened in their own browser and pasted or saved here. Nothing is fetched from TennisRecord.
  app.post("/api/import", adminOnly, (req, res) => {
    const pages = Array.isArray(req.body && req.body.pages) ? req.body.pages.slice(0, 100) : [];
    if (!pages.length) return res.status(400).json({ error: "No pages to add." });
    const saved = Q.teams.all().map((r) => { try { return Object.assign(JSON.parse(r.json), { key: r.key }); } catch (e) { return null; } }).filter(Boolean);
    const { changed, results } = importPages(saved, pages);
    db.exec("BEGIN");
    try { changed.forEach((t) => Q.putTeam.run(t.key, t.name, t.year, t.league || "", JSON.stringify(t), t.fetchedAt)); db.exec("COMMIT"); }
    catch (e) { db.exec("ROLLBACK"); throw e; }
    res.json({ results });
  });
  // Refresh one saved team (same season, s tag, search level and deep-scan setting as when it was scouted).
  app.post("/api/teams/:key/refresh", adminOnly, (req, res) => {
    const row = Q.teams.all().find((r) => r.key === req.params.key);
    let t = null; try { t = row && JSON.parse(row.json); } catch (e) {}
    if (!t || t.example) return res.status(404).json({ error: "That team isn't saved any more. Search for it again." });
    if (busy()) return res.status(429).json({ error: "Other lookups are still running. Try again in a minute." });
    const job = jobs.start("refresh", req.ip, async (h) => {
      const team = await scoutTeam(fetcher, { name: t.name, year: t.year, s: t.s || null, deep: !!(t.deep && Object.keys(t.deep).length), level: t.searchLevel || null }, h);
      Q.putTeam.run(team.key, team.name, team.year, team.league || "", JSON.stringify(team), team.fetchedAt);
      if (team.key !== row.key) { Q.delTeam.run(row.key); } // key unchanged in practice; never leave a stale twin
      return { key: team.key, name: team.name, players: team.roster.length, scorecards: team.matches.length, deep: Object.keys(team.deep).length > 0 };
    });
    res.json(jobs.view(job));
  });
  // Refresh every saved team from TennisRecord in one background job (keeps running if the page is closed).
  app.post("/api/refresh-all", adminOnly, (req, res) => {
    const running = [...jobs.map.values()].find((j) => j.kind === "refresh-all" && j.status === "running");
    if (running) return res.json(jobs.view(running));
    if (busy()) return res.status(429).json({ error: "Other lookups are still running. Try again in a minute." });
    const teams = Q.teams.all().map((r) => { try { const t = JSON.parse(r.json); return t.example ? null : { name: t.name, year: t.year, s: t.s || null, level: t.searchLevel || null, deep: !!(t.deep && Object.keys(t.deep).length) }; } catch (e) { return null; } }).filter(Boolean);
    if (!teams.length) return res.status(400).json({ error: "No saved teams to refresh." });
    const save = (team) => Q.putTeam.run(team.key, team.name, team.year, team.league || "", JSON.stringify(team), team.fetchedAt);
    res.json(jobs.view(jobs.start("refresh-all", req.ip, (h) => refreshAll(fetcher, teams, save, h))));
  });
  app.get("/api/jobs/:id", (req, res) => {
    const j = jobs.get(req.params.id);
    if (!j) return res.status(404).json({ error: "That lookup is gone. Start again." });
    res.json(jobs.view(j));
  });
  app.post("/api/jobs/:id/cancel", adminOnly, (req, res) => res.json(jobs.view(jobs.cancel(req.params.id)) || {}));

  app.post("/api/plans/:key", adminOnly, wrap(async (req, res) => {
    if (!c.anthropicKey) return res.status(400).json({ error: "Game plans need ANTHROPIC_API_KEY on the server." });
    const brief = req.body && req.body.brief;
    const teamName = String((req.body && req.body.teamName) || "").slice(0, 160);
    if (!brief || JSON.stringify(brief).length > 150000) return res.status(400).json({ error: "Missing or oversized scouting data." });
    const text = await writePlan(c, teamName, brief);
    const rec = { text, myName: brief.myTeam ? String(brief.myTeam.name).slice(0, 160) : null, at: Date.now() };
    Q.putPlan.run(req.params.key, rec.text, rec.myName, rec.at);
    res.json(rec);
  }));

  // The browser helper, locked to this site's own address.
  app.get("/sectionals-scout-helper.zip", (req, res) => {
    const host = String(req.get("host") || "");
    if (!/^[a-z0-9.-]+(:\d+)?$/i.test(host)) return res.status(400).end();
    res.set({ "Content-Type": "application/zip", "Content-Disposition": 'attachment; filename="sectionals-scout-helper.zip"', "Cache-Control": "no-cache" });
    res.send(helperZip(`${req.protocol}://${host}`));
  });
  app.get("/healthz", (req, res) => res.json({ ok: true }));
  // no-cache = browsers re-check (cheap 304s), so a redeploy shows up right away instead of mixing old and new files
  app.use(express.static(path.join(__dirname, "public"), { index: "index.html", setHeaders: (res) => res.set("Cache-Control", "no-cache") }));
  app.use("/api", (req, res) => res.status(404).json({ error: "Not found" }));

  return { app, db, close: () => db.close() };
}

if (require.main === module) {
  if (!cfg.adminPassword) console.warn("Note: ADMIN_PASSWORD is not set, so anyone with the link can scout and remove teams.");
  const { app } = createApp();
  app.listen(cfg.port, () => console.log(`${cfg.appName} running on port ${cfg.port}`));
}

module.exports = { createApp };
