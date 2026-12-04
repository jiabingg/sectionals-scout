// Tri-Level line levels: D1 = team level, D2 half a level lower, D3 a full level lower; players play their own level.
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
  assert.strictEqual(TR.canPlay(a, "A 3.5-0", "D1"), false);
  assert.strictEqual(TR.canPlay(a, "A 3.5-0", "D3"), true);
  assert.strictEqual(TR.canPlay(a, "Unknown sub", "D1"), true);
});

test("optimizer, prediction and opponent scenarios keep every player on their own level", () => {
  TR.rules.playUp = false;
  const my = team("Mine", 4.5, 4.3), opp = team("Them", 4.5, 4.32);
  const mA = TR.analyze(my), oA = TR.analyze(opp);
  assert.deepStrictEqual(mA.slots, ["D1", "D2", "D3"]);
  const sc = TR.scenarios(opp, oA);
  assert.deepStrictEqual(sc.map((x) => x.key), ["pred", "best"]);
  sc.forEach((x) => ["D1", "D2", "D3"].forEach((s) => x.lineup[s].forEach((n) => assert.strictEqual(lvOf(opp, n), TR.lineLevel(opp, s), `${x.key} ${s} ${n}`))));
  const o = TR.optimize(my, mA, my.roster.map((r) => r.name), opp, oA, sc, { restarts: 10 });
  assert.ok(o.legal);
  ["D1", "D2", "D3"].forEach((s) => o.lineup[s].forEach((n) => assert.strictEqual(lvOf(my, n), TR.lineLevel(my, s))));
});

test("not enough players at a level: optimizer says it couldn't build a legal line-up; play-up fixes it", () => {
  const my = team("Mine", 4.0, 3.8), opp = team("Them", 4.0, 3.8);
  const mA = TR.analyze(my), oA = TR.analyze(opp), sc = TR.scenarios(opp, oA);
  const avail = my.roster.map((r) => r.name).filter((n) => !/ 3\.0-[1-3]$/.test(n)); // only one 3.0 available
  TR.rules.playUp = false;
  assert.strictEqual(TR.optimize(my, mA, avail, opp, oA, sc, { restarts: 10 }).legal, false);
  TR.rules.playUp = true; // a 3.0 may play the 3.5 line, not the reverse: D3 still needs 3.0s
  assert.strictEqual(TR.canPlay(my, "Mine 3.0-0", "D2"), true);
  assert.strictEqual(TR.canPlay(my, "Mine 3.5-0", "D3"), false);
  assert.strictEqual(TR.canPlay(my, "Mine 3.0-0", "D1"), false); // two levels up: never
  TR.rules.playUp = false;
});
