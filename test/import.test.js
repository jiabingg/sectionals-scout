const test = require("node:test");
const assert = require("node:assert");
const { importPages } = require("../lib/import");
const F = require("./fixtures/pages");
const L = F.league;
const teamHtml = F.teamPage(L.team);
const card = (m) => F.matchPage({ header: "2026 Adult 18+ So California Test M 4.0", ...m });

test("pasted team page + scorecards + player page build a report without addresses", () => {
  const pages = [...L.matches.map((m) => ({ html: card(m) })), { html: F.statsPage(L.stats["Harper Quinn"]) }, { html: teamHtml }];
  const { changed, results } = importPages([], pages);
  assert.ok(results.every((r) => r.status === "ok"), JSON.stringify(results));
  assert.strictEqual(changed.length, 1);
  const t = changed[0];
  assert.deepStrictEqual([t.name, t.year, t.level, t.roster.length], [L.OUR, "2026", "4.0", 8]);
  assert.deepStrictEqual(t.matches.map((m) => m.mid).sort(), L.matches.map((m) => m.mid).sort());
  assert.strictEqual(t.deep["Harper Quinn"].ntrpType, "S");
});

test("re-adding keeps scorecards, updates in place, and keeps a saved s tag", () => {
  let t = importPages([], [{ html: teamHtml }, { html: card(L.matches[0]) }]).changed[0];
  t = { ...t, key: t.key + "-s2", s: "2", searchLevel: "4.0" };
  const again = importPages([t], [{ html: teamHtml }, { html: card(L.matches[0]) }]).changed;
  assert.deepStrictEqual([again.length, again[0].key, again[0].s, again[0].matches.length], [1, t.key, "2", 1]);
});

test("a same-name team at another level doesn't overwrite the saved one", () => {
  const a = importPages([], [{ html: teamHtml }]).changed[0];
  const b = importPages([a], [{ html: teamHtml.replace(L.team.header, L.team.header.replace(/4\.0$/, "4.5")) }]).changed[0];
  assert.notStrictEqual(b.key, a.key);
  assert.strictEqual(b.level, "4.5");
});

test("wrong pages are explained, nothing saved", () => {
  const r = importPages([], [{ html: card(L.matches[0]) }, { html: F.searchPage("x", L.search("x")) }, { html: "<title>Browser Verification</title>" }, { html: "<p>hi</p>" }]);
  assert.strictEqual(r.changed.length, 0);
  assert.match(r.results[0].detail, /team's page first/);
  assert.match(r.results[1].detail, /search results/);
  assert.match(r.results[2].detail, /verification/);
  assert.match(r.results[3].detail, /Not a TennisRecord/);
});
