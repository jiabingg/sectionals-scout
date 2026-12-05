// End-to-end: a mock TennisRecord (fixture pages) + the real app server, driven over HTTP.
const test = require("node:test");
const assert = require("node:assert");
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const F = require("./fixtures/pages");
const L = F.league;

function mockTR(opts = {}) {
  const hits = [];
  const st = { late: !!opts.late }; // late: match 9002 not played yet (0-0) and 9001's scores not entered yet
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    hits.push(req.method + " " + u.pathname);
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.setHeader("Content-Type", "text/html");
      if (u.pathname === "/adult/teamsearch.aspx" && req.method === "POST") {
        const q = new URLSearchParams(body).get("teamname");
        return res.end(F.searchPage(q, L.search(q)));
      }
      if (u.pathname === "/adult/teamprofile.aspx") {
        if (!st.late) return res.end(F.teamPage(L.team));
        const t = JSON.parse(JSON.stringify(L.team));
        t.sections[0].matches[1].result = "0-0";
        return res.end(F.teamPage(t));
      }
      if (u.pathname === "/adult/matchresults.aspx") {
        const m = L.matches.find((x) => x.mid === u.searchParams.get("mid"));
        const blank = st.late && (m.mid === "9001" || m.mid === "9002");
        return m ? res.end(F.matchPage({ header: "2026 Adult 18+ So California Test M 4.0", ...m, ...(blank ? { lines: [] } : {}) })) : (res.statusCode = 404, res.end("nope"));
      }
      if (u.pathname === "/adult/playerstats.aspx") {
        const p = L.stats[u.searchParams.get("playername")];
        return res.end(F.statsPage(p || { name: "x", gender: "Male", ntrp: "4.0", type: "C", edr: "3.9000", record: "1-1", tb3: "0-0" }));
      }
      res.statusCode = 404; res.end("not found");
    });
  });
  return new Promise((r) => srv.listen(0, () => r({ srv, hits, st, base: `http://127.0.0.1:${srv.address().port}` })));
}

async function startApp(tr, adminPassword) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "scout-"));
  const { createApp } = require("../server");
  const { app, close } = createApp({ dataDir, adminPassword, tr: { base: tr.base, gapMs: 0, concurrency: 2 } });
  const srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  const base = `http://127.0.0.1:${srv.address().port}`;
  const call = async (p, opts = {}, key) => {
    const res = await fetch(base + p, { method: opts.method || "GET", headers: { "X-Scout": "1", ...(opts.body ? { "Content-Type": "application/json" } : {}), ...(key ? { "X-Admin-Key": key } : {}) }, body: opts.body ? JSON.stringify(opts.body) : undefined });
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch (e) {}
    return { status: res.status, json, text, headers: res.headers };
  };
  const wait = async (job) => { while (job.status === "running") { await new Promise((r) => setTimeout(r, 100)); job = (await call("/api/jobs/" + job.id)).json; } return job; };
  return { call, wait, stop: () => { srv.close(); close(); } };
}

test("no password: anyone can view and scout", async () => {
  const tr = await mockTR();
  const { call, wait, stop } = await startApp(tr, "");
  try {
    const me = (await call("/api/me")).json;
    assert.deepStrictEqual([me.admin, me.passwordSet], [true, false]);
    let job = await wait((await call("/api/search", { method: "POST", body: { q: "Test", year: "2026" } })).json);
    assert.strictEqual(job.status, "done", JSON.stringify(job.error));
    assert.strictEqual(job.result.teams.length, 2);
    job = await wait((await call("/api/scout", { method: "POST", body: { name: L.OUR, year: "2026", deep: true } })).json);
    assert.strictEqual(job.status, "done", JSON.stringify(job.error));
    assert.deepStrictEqual([job.result.players, job.result.scorecards, job.result.deep], [8, 3, true]);

    const t = (await call("/api/state")).json.teams[0];
    assert.strictEqual(t.level, "4.0");
    assert.strictEqual(t.matches.filter((m) => !/local/i.test(m.type)).length, 1);
    assert.strictEqual(t.deep["Harper Quinn"].ntrpType, "S");

    // the browser analytics run on this exact JSON
    const core = fs.readFileSync(path.join(__dirname, "..", "public", "core.js"), "utf8");
    const TR = new Function(core + "; return TR;")();
    const A = TR.analyze(t);
    assert.deepStrictEqual(A.slots, ["S1", "S2", "D1", "D2", "D3"]);
    const pred = TR.predict(t, A);
    assert.deepStrictEqual(pred.lineup.S1, ["Avery Stone"]);
    assert.deepStrictEqual([...pred.lineup.D1].sort(), ["Casey Moore", "Drew Patel"]);

    // scorecards are cached: a refresh refetches profile + players only
    const before = tr.hits.filter((h) => h.includes("matchresults")).length;
    job = await wait((await call("/api/scout", { method: "POST", body: { name: L.OUR, year: "2026" } })).json);
    assert.strictEqual(job.status, "done");
    assert.strictEqual(tr.hits.filter((h) => h.includes("matchresults")).length, before);

    // notes are shared; a write without the custom header is refused
    assert.strictEqual((await call("/api/notes/Avery%20Stone", { method: "PUT", body: { text: "Big lefty serve" } })).status, 200);
    assert.strictEqual((await call("/api/state")).json.notes["Avery Stone"].text, "Big lefty serve");
    assert.strictEqual((await call("/api/plans/" + t.key, { method: "POST", body: { teamName: "x", brief: {} } })).status, 400); // no API key
  } finally { stop(); tr.srv.close(); }
});

test("ADMIN_PASSWORD can list several passwords", async () => {
  const tr = await mockTR();
  const { call, stop } = await startApp(tr, "alpha-1, Bravo2 ,charlie3");
  try {
    for (const k of ["alpha-1", "Bravo2", "charlie3"]) assert.strictEqual((await call("/api/me", {}, k)).json.admin, true, k);
    for (const k of ["bravo2", "alpha-1,Bravo2", "", "charlie"]) assert.strictEqual((await call("/api/me", {}, k)).json.admin, false, JSON.stringify(k));
    assert.strictEqual((await call("/api/me")).json.passwordSet, true);
  } finally { stop(); tr.srv.close(); }
});

test("with ADMIN_PASSWORD: viewing is open, scouting needs the password", async () => {
  const tr = await mockTR();
  const { call, wait, stop } = await startApp(tr, "ace-serve-42");
  try {
    let me = (await call("/api/me")).json;
    assert.deepStrictEqual([me.admin, me.passwordSet], [false, true]);
    assert.strictEqual((await call("/api/state")).status, 200);
    assert.strictEqual((await call("/api/search", { method: "POST", body: { q: "Test", year: "2026" } })).status, 403);
    assert.strictEqual((await call("/api/search", { method: "POST", body: { q: "Test", year: "2026" } }, "wrong")).status, 403);
    assert.strictEqual((await call("/api/teams/x", { method: "DELETE" })).status, 403);
    me = (await call("/api/me", {}, "ace-serve-42")).json;
    assert.strictEqual(me.admin, true);
    const job = await wait((await call("/api/scout", { method: "POST", body: { name: L.OUR, year: "2026", deep: false } }, "ace-serve-42")).json);
    assert.strictEqual(job.status, "done", JSON.stringify(job.error));
    assert.strictEqual((await call("/api/state")).json.teams.length, 1);
    assert.strictEqual((await call("/api/notes/Avery%20Stone", { method: "PUT", body: { text: "x" } })).status, 200); // notes stay open
  } finally { stop(); tr.srv.close(); }
});

test("refresh all: late scores show up, unplayed matches are skipped", async () => {
  const tr = await mockTR({ late: true });
  const { call, wait, stop } = await startApp(tr, "");
  try {
    let job = await wait((await call("/api/scout", { method: "POST", body: { name: L.OUR, year: "2026", deep: false } })).json);
    assert.strictEqual(job.status, "done", JSON.stringify(job.error));
    assert.strictEqual(job.result.scorecards, 1); // 9001 blank, 9002 unplayed (0-0), 9003 ok
    const cardHits = () => tr.hits.filter((h) => h === "GET /adult/matchresults.aspx").length;
    const before = cardHits();

    tr.st.late = false; // scores are in now
    job = await wait((await call("/api/refresh-all", { method: "POST", body: {} })).json);
    assert.strictEqual(job.status, "done", JSON.stringify(job.error));
    assert.deepStrictEqual([job.result.ok.length, job.result.failed.length, job.result.ok[0].scorecards], [1, 0, 3]);
    assert.strictEqual(cardHits() - before, 2); // refetched 9001 (was blank) + fetched 9002; 9003 came from cache

    const t = (await call("/api/state")).json.teams[0];
    const core = fs.readFileSync(path.join(__dirname, "..", "public", "core.js"), "utf8");
    const TR = new Function(core + "; return TR;")();
    assert.strictEqual(TR.analyze(t).matches.length, 3);
  } finally { stop(); tr.srv.close(); }
});

test("same-name teams (s=2) are saved separately", async () => {
  const tr = await mockTR();
  const { call, wait, stop } = await startApp(tr, "");
  try {
    const a = await wait((await call("/api/scout", { method: "POST", body: { name: L.OUR, year: "2026", deep: false } })).json);
    const b = await wait((await call("/api/scout", { method: "POST", body: { name: L.OUR, year: "2026", s: "2", deep: false } })).json);
    assert.notStrictEqual(a.result.key, b.result.key);
    const teams = (await call("/api/state")).json.teams;
    assert.deepStrictEqual(teams.map((t) => t.s).sort(), [null, "2"].sort());
  } finally { stop(); tr.srv.close(); }
});

test("team nicknames: admin sets them, everyone sees them, refresh keeps them", async () => {
  const tr = await mockTR();
  const { call, wait, stop } = await startApp(tr, "pw1");
  try {
    const job = await wait((await call("/api/scout", { method: "POST", body: { name: L.OUR, year: "2026", deep: false } }, "pw1")).json);
    const key = job.result.key, url = "/api/teams/" + encodeURIComponent(key) + "/nickname";
    assert.strictEqual((await call(url, { method: "PUT", body: { nick: "Nope" } })).status, 403);
    assert.strictEqual((await call(url, { method: "PUT", body: { nick: "  Valley   Aces  " } }, "pw1")).status, 200);
    assert.strictEqual((await call("/api/state")).json.nicknames[key], "Valley Aces");
    await wait((await call("/api/scout", { method: "POST", body: { name: L.OUR, year: "2026", deep: false } }, "pw1")).json);
    assert.strictEqual((await call("/api/state")).json.nicknames[key], "Valley Aces");
    await call(url, { method: "PUT", body: { nick: "" } }, "pw1");
    assert.strictEqual((await call("/api/state")).json.nicknames[key], undefined);
  } finally { stop(); tr.srv.close(); }
});

test("team categories: admin files teams in bulk, everyone sees them, refresh keeps them, remove clears", async () => {
  const tr = await mockTR();
  const { call, wait, stop } = await startApp(tr, "pw1");
  try {
    const job = await wait((await call("/api/scout", { method: "POST", body: { name: L.OUR, year: "2026", deep: false } }, "pw1")).json);
    const key = job.result.key;
    assert.strictEqual((await call("/api/categories", { method: "PUT", body: { keys: [key], cat: "Nope" } })).status, 403);
    assert.strictEqual((await call("/api/categories", { method: "PUT", body: { keys: [], cat: "X" } }, "pw1")).status, 400);
    const r = await call("/api/categories", { method: "PUT", body: { keys: [key, "other-key"], cat: "  Sectionals   2026 " } }, "pw1");
    assert.deepStrictEqual([r.status, r.json.cat, r.json.n], [200, "Sectionals 2026", 2]);
    assert.strictEqual((await call("/api/state")).json.categories[key], "Sectionals 2026");
    await wait((await call("/api/scout", { method: "POST", body: { name: L.OUR, year: "2026", deep: false } }, "pw1")).json);
    assert.strictEqual((await call("/api/state")).json.categories[key], "Sectionals 2026");
    await call("/api/categories", { method: "PUT", body: { keys: ["other-key"], cat: "" } }, "pw1");
    assert.strictEqual((await call("/api/state")).json.categories["other-key"], undefined);
    await call("/api/teams/" + encodeURIComponent(key), { method: "DELETE" }, "pw1");
    assert.deepStrictEqual((await call("/api/state")).json.categories, {});
  } finally { stop(); tr.srv.close(); }
});

test("team level: search level wins and survives refresh; pages aren't cached stale", async () => {
  const tr = await mockTR();
  const { call, wait, stop } = await startApp(tr, "");
  try {
    let job = await wait((await call("/api/scout", { method: "POST", body: { name: L.OUR, year: "2026", deep: false, level: "3.5" } })).json);
    let t = (await call("/api/state")).json.teams[0];
    assert.deepStrictEqual([t.level, t.searchLevel, t.headerLevel], ["3.5", "3.5", "4.0"]);
    job = await wait((await call("/api/refresh-all", { method: "POST", body: {} })).json);
    assert.strictEqual(job.status, "done", JSON.stringify(job.error));
    t = (await call("/api/state")).json.teams[0];
    assert.strictEqual(t.level, "3.5");
    await wait((await call("/api/scout", { method: "POST", body: { name: L.OUR, year: "2026", deep: false, level: "<b>" } })).json);
    assert.strictEqual((await call("/api/state")).json.teams[0].level, "4.0"); // junk ignored → header level
    const page = await call("/app.js");
    assert.deepStrictEqual([page.status, page.headers.get("cache-control")], [200, "no-cache"]);
  } finally { stop(); tr.srv.close(); }
});

test("refresh one team: only that team is re-loaded, needs admin, keeps s tag", async () => {
  const tr = await mockTR({ late: true });
  const { call, wait, stop } = await startApp(tr, "pw1");
  try {
    const a = await wait((await call("/api/scout", { method: "POST", body: { name: L.OUR, year: "2026", deep: false } }, "pw1")).json);
    const b = await wait((await call("/api/scout", { method: "POST", body: { name: L.OUR, year: "2026", s: "2", deep: false } }, "pw1")).json);
    assert.strictEqual(a.result.scorecards, 1);
    const url = "/api/teams/" + encodeURIComponent(a.result.key) + "/refresh";
    assert.strictEqual((await call(url, { method: "POST", body: {} })).status, 403);
    assert.strictEqual((await call("/api/teams/nope/refresh", { method: "POST", body: {} }, "pw1")).status, 404);
    const stamp = (k) => call("/api/state").then((r) => r.json.teams.find((t) => t.key === k).fetchedAt);
    const bBefore = await stamp(b.result.key);
    tr.st.late = false;
    const j = await wait((await call(url, { method: "POST", body: {} }, "pw1")).json);
    assert.strictEqual(j.status, "done", JSON.stringify(j.error));
    assert.deepStrictEqual([j.result.key, j.result.scorecards], [a.result.key, 3]);
    assert.strictEqual(await stamp(b.result.key), bBefore); // the s=2 twin wasn't touched
    assert.strictEqual((await call("/api/state")).json.teams.length, 2);
  } finally { stop(); tr.srv.close(); }
});
