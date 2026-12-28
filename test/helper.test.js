const test = require("node:test");
const assert = require("node:assert");
const { helperZip, manifest } = require("../lib/helper");
const P = require("../lib/parse");
const F = require("./fixtures/pages");

test("helper is locked to TennisRecord and the site it came from", () => {
  const m = manifest("https://scout.example");
  assert.deepStrictEqual(m.host_permissions, ["https://www.tennisrecord.com/*", "https://scout.example/*"]);
  assert.deepStrictEqual(m.content_scripts[0].matches, ["https://scout.example/*"]);
  const z = helperZip("https://scout.example");
  assert.strictEqual(z.readUInt32LE(0), 0x04034b50);
  for (const f of ["manifest.json", "background.js", "bridge.js"]) assert.ok(z.includes(f), f);
});

test("schedule keeps the opponent's s tag, so 'Teams they play' adds the right same-name team", () => {
  const html = F.teamPage(F.league.team).replace(/(teamprofile\.aspx\?teamname=[^"]*?year=2026)"/, '$1&amp;s=2"');
  const sch = P.parseTeam(html).schedule;
  assert.ok(sch.some((x) => x.oppS === "2") && sch.some((x) => x.oppS === null));
});
