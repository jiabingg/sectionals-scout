const test = require("node:test");
const assert = require("node:assert");
const P = require("../lib/parse");
const F = require("./fixtures/pages");
const L = F.league;

test("search results", () => {
  const r = P.parseSearch(F.searchPage("Test", L.search("Test")));
  assert.strictEqual(r.count, 2);
  assert.deepStrictEqual(r.teams.map((t) => t.name), [L.OUR, "Test - Harbor Hawks 3.5"]);
  assert.strictEqual(r.teams[0].type, "Adult 18+");
  assert.strictEqual(r.teams[0].gender, "M");
  assert.strictEqual(r.teams[0].level, "4.0");
});

test("search keeps same-name teams apart by their s= tag", () => {
  const two = [
    { name: "CV-LLW-Palm Desert Tennis Club/Young", year: "2026", type: "Tri-Level 18+", gender: "F", level: "4.0" },
    { name: "CV-LLW-Palm Desert Tennis Club/Young", year: "2026", type: "Tri-Level 18+", gender: "F", level: "4.5", s: "2" },
  ];
  const r = P.parseSearch(F.searchPage("CV-LLW", two));
  assert.deepStrictEqual(r.teams.map((t) => [t.level, t.s]), [["4.0", null], ["4.5", "2"]]);
});

test("search with no matches still parses; unexpected page throws", () => {
  assert.strictEqual(P.parseSearch(F.searchPage("zzz", [])).count, 0);
  assert.throws(() => P.parseSearch("<html><body>Server busy</body></html>"));
});

test("team profile: header, roster (desktop table only), schedule sections", () => {
  const t = P.parseTeam(F.teamPage(L.team));
  assert.strictEqual(t.league, "Adult 18+");
  assert.strictEqual(t.section, "So California");
  assert.strictEqual(t.gender, "M");
  assert.strictEqual(t.level, "4.0");
  assert.strictEqual(t.name, L.OUR);
  assert.match(t.flight, /Men's 4.0/);
  assert.strictEqual(t.roster.length, 8);
  const a = t.roster[0];
  assert.deepStrictEqual([a.name, a.ntrp, a.rating, a.record, a.localS, a.localD, a.loc], ["Avery Stone", "4.0", 3.98, "8-2", "2-0", "1-1", "Test City, CA"]);
  assert.strictEqual(t.roster[7].s, "3");
  assert.deepStrictEqual(t.schedule.map((s) => [s.mid, s.section, s.date]), [["9001", "Local", "03/01/2026"], ["9002", "Local", "03/15/2026"], ["9003", "Sectional", "07/18/2026"]]);
  assert.strictEqual(t.schedule[0].opp, L.OPP);
});

test("scorecard: players, ratings, scores, winner side", () => {
  const m = P.parseMatch(F.matchPage({ header: "2026 Adult 18+ So California Test M 4.0", ...L.matches[0] }));
  assert.strictEqual(m.date, "03/01/2026");
  assert.strictEqual(m.type, "Local Match");
  assert.strictEqual(m.home, L.OUR);
  assert.strictEqual(m.visit, L.OPP);
  assert.deepStrictEqual(m.lines.map((l) => l.line), ["S1", "S2", "D1", "D2", "D3"]);
  assert.deepStrictEqual(m.lines.map((l) => l.winner), ["home", "home", "visit", "home", "visit"]);
  assert.deepStrictEqual(m.lines[2].home, ["Casey Moore", "Drew Patel"]);
  assert.deepStrictEqual(m.lines[2].visitRs, [3.9, 3.8]);
  assert.strictEqual(m.lines[1].score, "4-6 6-3 1-0");
  assert.strictEqual(m.lines[0].homeR, 3.98);
});

test("player stats", () => {
  const s = P.parseStats(F.statsPage(L.stats["Harper Quinn"]));
  assert.strictEqual(s.gender, "M");
  assert.strictEqual(s.ntrp, "3.5");
  assert.strictEqual(s.ntrpType, "S");
  assert.strictEqual(s.edr, 3.6642);
  assert.strictEqual(s.record, "13-10 (56.5%)");
  assert.strictEqual(s.streak, "W1");
  assert.strictEqual(s.post, "1-1 (50.0%)");
  assert.strictEqual(s.avgOpp, 3.7768);
  assert.deepStrictEqual(s.gps, { s1: 4.48, s2: 4.87, s3: 2.25, tot: 4.32 });
});

// Live case (Dec 4 2026): Bako - LLW - Team Rodriguez, 2026 Tri-Level 4.0, mid 295352. Team Holliday (HOME) defaulted D1,
// so the home cell is a line of dashes. The parser used to take "first cell with players" as home, put Rodriguez's D1 pair
// on the home side, drop the court, and score a 2-1 win as 1-1 (record 6-2 instead of 7-2).
test("scorecard: home side defaulted a court — visitors stay visitors", () => {
  const html = F.matchPage({
    header: "2026 Tri-Level", date: "08/16/2026", type: "Local Match", home: "Team Holliday 3.0/3.5/4.0", visit: "Bako - LLW - Team Rodriguez",
    lines: [
      { line: "Doubles #1", home: [], visit: [["Sheridan Hadaway", 3.73], ["Natalie Chene", 4.04]], score: "6-0 6-0", winner: "visit" },
      { line: "Doubles #2", home: [["Michelle Pisano", 3.18], ["Rhonda Slegers", 3.37]], visit: [["Lauren Huynh", 3.46], ["Jessie Blackwell", 3.42]], score: "6-1 6-1", winner: "visit" },
      { line: "Doubles #3", home: [["Marri Tillema", 3.1], ["Suzanne Tevelde", 2.9]], visit: [["Brenda Kettler", 2.77], ["Cindy Goodmon", 2.8]], score: "6-3 6-3", winner: "home" },
    ],
  }).replace('<td class="padding10"></td><td></td><td></td>', '<td class="padding10">----------------------------------------</td><td></td><td></td>');
  const m = P.parseMatch(html);
  const d1 = m.lines[0];
  assert.deepStrictEqual(d1.home, []);
  assert.deepStrictEqual(d1.visit, ["Sheridan Hadaway", "Natalie Chene"]);
  assert.strictEqual(d1.winner, "visit");
  assert.ok(P.matchComplete(m));
  // and the analytics count it as a 2-1 team win, with the default credited to both players
  const TR = new Function(require("fs").readFileSync(require("path").join(__dirname, "..", "public", "core.js"), "utf8") + "\nreturn TR;")();
  const team = { name: "Bako - LLW - Team Rodriguez", league: "Tri-Level 18+", header: "Tri-Level 18+ So California F 4.0", level: "4.0",
    roster: [{ name: "Sheridan Hadaway", ntrp: "4.0", localD: "1-0" }, { name: "Natalie Chene", ntrp: "4.0", localD: "4-1" }], matches: [{ ...m, mid: "295352" }] };
  const A = TR.analyze(team);
  assert.deepStrictEqual([A.matches[0].w, A.matches[0].l], [2, 1]);
  assert.strictEqual(A.players["Sheridan Hadaway"].matches, 1);
  assert.strictEqual(A.players["Sheridan Hadaway"].defaults, 1);
});
