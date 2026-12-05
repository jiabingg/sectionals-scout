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
    for (let i = 0; i < 4; i++) roster.push({ name: `${name} ${lv.toFixed(1)}-${i}`, ntrp: lv.toFixed(1), rating: +(base + bump - i * 0.02).toFixed(2), localS: "0-0", localD: "2-1" });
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

test("sectionals eligibility: fewer than 2 local matches = not eligible, never in any line-up", () => {
  const my = team("Mine", 4.5, 4.3), opp = team("Them", 4.5, 4.32);
  // the two best 4.5s on each side have only 1 local match (one per roster record, one per scorecard-less)
  [my, opp].forEach((t) => { t.roster[0].localD = "1-0"; t.roster[1].localD = "0-0"; t.roster[1].localS = "0-1"; });
  const mA = TR.analyze(my), oA = TR.analyze(opp);
  assert.deepStrictEqual([0, 1, 2].map((i) => mA.players[my.roster[i].name].eligible), [false, false, true]);
  assert.strictEqual(mA.players[my.roster[0].name].matches, 1);
  const dq = new Set([my.roster[0].name, my.roster[1].name, opp.roster[0].name, opp.roster[1].name]);
  const sc = TR.scenarios(opp, oA);
  sc.forEach((x) => Object.values(x.lineup).flat().forEach((n) => assert.ok(!dq.has(n), `${x.key} used ${n}`)));
  Object.values(TR.predict(opp, oA).lineup).flat().forEach((n) => assert.ok(!dq.has(n)));
  const o = TR.optimize(my, mA, my.roster.map((r) => r.name), opp, oA, sc, { restarts: 10 });
  assert.ok(o.legal);
  Object.values(o.lineup).flat().forEach((n) => assert.ok(!dq.has(n), `optimizer used ${n}`));
  // scorecards count too: two local matches on record make a player eligible even if the roster record is blank
  const t2 = team("Two", 4.0, 3.8); t2.roster[0].localD = null;
  const mk = (mid, who) => ({ mid, date: "05/0" + mid.slice(-1) + "/2026", type: "Local Match", home: "Two", visit: "X", lines: [{ line: "D1", home: who, visit: ["a", "b"], winner: "home", score: "6-1 6-1" }] });
  t2.matches = [mk("m1", [t2.roster[0].name, t2.roster[1].name]), mk("m2", [t2.roster[0].name, t2.roster[2].name])];
  assert.strictEqual(TR.analyze(t2).players[t2.roster[0].name].eligible, true);
});

test("defaults count toward the 2 matches (Kiana Lua case: roster local 0-0, four default wins on scorecards)", () => {
  const t = team("Bako", 4.5, 4.3); const k = t.roster[0]; k.localS = null; k.localD = "0-0";
  const card = (mid, d) => ({ mid, date: `07/${10 + d}/2026`, type: "Local Match", home: "Bako", visit: "Opp", lines: [{ line: "D1", home: [k.name, t.roster[1].name], visit: [], winner: "home", score: "6-0 6-0" }] });
  t.matches = [card("d1", 1), card("d2", 2)];
  const p = TR.analyze(t).players[k.name];
  assert.deepStrictEqual([p.matches, p.defaults, p.eligible], [2, 2, true]);
  t.matches = [card("d1", 1)];
  assert.strictEqual(TR.analyze(t).players[k.name].eligible, false);
});

test("Allow not-eligible players checkbox: off by default; on lets roster players with <2 matches into line-ups", () => {
  const a = team("A", 4.5, 4.3), b = team("B", 4.5, 4.2);
  a.roster[0].localD = "1-0"; a.roster[0].rating = 5.5; // a strong 4.5 with only one match
  const A = TR.analyze(a);
  const n = a.roster[0].name;
  assert.strictEqual(TR.rules.allowIneligible, false);
  assert.strictEqual(A.players[n].eligible, false);
  assert.strictEqual(TR.eligible(A, n), false);
  const used = (lu) => Object.values(lu).flat();
  assert.ok(!used(TR.predict(a, A).lineup).includes(n));
  try {
    TR.rules.allowIneligible = true;
    assert.strictEqual(A.players[n].eligible, false); // still tagged not eligible
    assert.strictEqual(TR.eligible(A, n), true);      // but may be picked
    const o = TR.optimize(a, A, a.roster.map((r) => r.name), b, TR.analyze(b), TR.scenarios(b), { restarts: 4 });
    assert.ok(used(o.lineup).includes(n)); // top-rated, so the optimizer takes her
  } finally { TR.rules.allowIneligible = false; }
});
