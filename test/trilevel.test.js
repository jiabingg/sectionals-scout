// Tri-Level line levels: D1 = team level, D2 half a level lower, D3 a full level lower; players play their own level or one up.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const TR = new Function(fs.readFileSync(path.join(__dirname, "..", "public", "core.js"), "utf8") + "\nreturn TR;")();

// 4.5 Tri-Level team: four players at each of 4.5 / 4.0 / 3.5, the 3.5s rated highest, so a level-blind optimizer would misplace them.
function team(name, level, base) {
  const roster = [];
  [[level, 0], [level - 0.5, 0.3], [level - 1, 0.6]].forEach(([lv, bump], k) => {
    for (let i = 0; i < 4; i++) roster.push({ name: `${name} ${lv.toFixed(1)}-${i}`, ntrp: lv.toFixed(1), rating: +(base + bump - i * 0.02).toFixed(2) });
  });
  return { name, key: name, year: "2026", league: "Tri-Level 18+", gender: "F", level: level.toFixed(1), header: `Tri-Level 18+ So California F ${level.toFixed(1)}`, roster, matches: [], deep: {} };
}
const lvOf = (t, n) => +t.roster.find((r) => r.name === n).ntrp;

test("line levels for 4.5 and 4.0 Tri-Level teams; non-Tri-Level teams have none", () => {
  const a = team("A", 4.5, 4.3), b = team("B", 4.0, 3.8);
  assert.deepStrictEqual(["D1", "D2", "D3"].map((s) => TR.lineLevel(a, s)), [4.5, 4.0, 3.5]);
  assert.deepStrictEqual(["D1", "D2", "D3"].map((s) => TR.lineLevel(b, s)), [4.0, 3.5, 3.0]);
  assert.strictEqual(TR.lineLevel({ ...a, league: "Adult 18+", header: "Adult 18+ So California F 4.5" }, "D1"), null);
  // 4.5 team: D1 = 4.5 or 4.0, D2 = 4.0 or 3.5, D3 = 3.5 only
  const ok = (n, s) => TR.canPlay(a, `A ${n}-0`, s);
  assert.deepStrictEqual(["D1", "D2", "D3"].map((s) => ok("4.5", s)), [true, false, false]);
  assert.deepStrictEqual(["D1", "D2", "D3"].map((s) => ok("4.0", s)), [true, true, false]);
  assert.deepStrictEqual(["D1", "D2", "D3"].map((s) => ok("3.5", s)), [false, true, true]);
  assert.deepStrictEqual(["D1", "D2", "D3"].map((s) => TR.lineRule(a, s)), ["4.5 or 4.0", "4.0 or 3.5", "3.5 only"]);
  assert.deepStrictEqual(["D1", "D2", "D3"].map((s) => TR.lineRule(b, s)), ["4.0 or 3.5", "3.5 or 3.0", "3.0 only"]);
  assert.strictEqual(TR.canPlay(a, "Unknown sub", "D1"), true);
});

test("optimizer, prediction and opponent scenarios keep every player on a legal line", () => {
  const my = team("Mine", 4.5, 4.3), opp = team("Them", 4.5, 4.32);
  const mA = TR.analyze(my), oA = TR.analyze(opp);
  assert.deepStrictEqual(mA.slots, ["D1", "D2", "D3"]);
  const sc = TR.scenarios(opp, oA);
  assert.deepStrictEqual(sc.map((x) => x.key), ["pred", "best"]);
  sc.forEach((x) => ["D1", "D2", "D3"].forEach((s) => x.lineup[s].forEach((n) => assert.ok(TR.canPlay(opp, n, s), `${x.key} ${s} ${n}`))));
  const o = TR.optimize(my, mA, my.roster.map((r) => r.name), opp, oA, sc, { restarts: 10 });
  assert.ok(o.legal);
  ["D1", "D2", "D3"].forEach((s) => o.lineup[s].forEach((n) => assert.ok(TR.canPlay(my, n, s), `${s} ${n}`)));
  // the 3.5s out-rate everyone here, but can't go above D2; no 4.5 may drop to D2/D3
  o.lineup.D1.forEach((n) => assert.ok(lvOf(my, n) >= 4.0));
  o.lineup.D3.forEach((n) => assert.strictEqual(lvOf(my, n), 3.5));
});

test("not enough players for the bottom line: optimizer says it couldn't build a legal line-up", () => {
  const my = team("Mine", 4.0, 3.8), opp = team("Them", 4.0, 3.8);
  const mA = TR.analyze(my), oA = TR.analyze(opp), sc = TR.scenarios(opp, oA);
  const avail = my.roster.map((r) => r.name).filter((n) => !/ 3\.0-[1-3]$/.test(n)); // only one 3.0 available; D3 is 3.0 only
  assert.strictEqual(TR.optimize(my, mA, avail, opp, oA, sc, { restarts: 10 }).legal, false);
  const avail2 = my.roster.map((r) => r.name).filter((n) => !/ 4\.0-[0-3]$/.test(n)); // no 4.0s: 3.5s play up to D1
  const o = TR.optimize(my, mA, avail2, opp, oA, sc, { restarts: 10 });
  assert.ok(o.legal);
  o.lineup.D1.forEach((n) => assert.strictEqual(lvOf(my, n), 3.5));
});
