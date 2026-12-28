const test = require("node:test");
const assert = require("node:assert");
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const P = require("../lib/parse");
const F = require("./fixtures/pages");
const { open } = require("../lib/db");
const { Fetcher } = require("../lib/fetcher");
const { scoutTeam, refreshAll } = require("../lib/scout");
const L = F.league;

test("a search with over 100 matches (no count line) still lists teams", () => {
  const html = F.searchPage("LA", L.search("LA")).replace(/\d+ team\(s\) found for LA\./, "First 100 teams returned.");
  const r = P.parseSearch(html);
  assert.strictEqual(r.truncated, true);
  assert.strictEqual(r.teams.length, L.search("LA").length);
  assert.throws(() => P.parseSearch("<body>something else</body>"), { code: "parse" });
});

test("verification page: clear error, no retry, not cached, refresh-all stops, deep scan doesn't save gaps", async () => {
  let block = true, statsOnly = false, hits = 0;
  const srv = http.createServer((req, res) => {
    hits++;
    const stats = req.url.includes("playerstats");
    if (block && (!statsOnly || stats)) return res.end("<html><head><title>Browser Verification</title></head><body>Checking your browser...</body></html>");
    if (req.url.includes("teamprofile")) return res.end(F.teamPage(L.team));
    if (req.url.includes("matchresults")) return res.end(F.matchPage({ header: "x", ...L.matches[0] }));
    res.end(F.searchPage("Test", L.search("Test")));
  });
  await new Promise((r) => srv.listen(0, r));
  const db = open(fs.mkdtempSync(path.join(os.tmpdir(), "scout-")));
  const f = new Fetcher(db, { base: `http://127.0.0.1:${srv.address().port}`, concurrency: 2, gapMs: 0, timeoutMs: 5000, userAgent: "t" });
  const job = { signal: new AbortController().signal, update() {} };
  try {
    await assert.rejects(f.postForm("/s", { a: 1 }, { cacheMs: 3600e3 }), { code: "blocked" });
    assert.strictEqual(hits, 1);
    await assert.rejects(refreshAll(f, [{ name: "a", year: "2026" }, { name: "b", year: "2026" }], () => assert.fail("saved"), job), { code: "blocked" });
    assert.strictEqual(hits, 2);
    statsOnly = true;
    await assert.rejects(scoutTeam(f, { name: L.OUR, year: "2026", deep: true }, job), { code: "blocked" });
    block = false;
    assert.strictEqual(P.parseSearch(await f.postForm("/s", { a: 1 }, { cacheMs: 3600e3 })).count, 2);
  } finally { srv.close(); srv.closeAllConnections(); db.close(); }
});
