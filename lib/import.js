// Builds reports from TennisRecord pages a person opened in their own browser and pasted (or saved) here.
// The server fetches nothing. Pages are recognised by content, because pasted pages carry no address.
const cheerio = require("cheerio");
const P = require("./parse");

const slug = (s) => String(s).replace(/[^A-Za-z0-9_\-.~:@+]/g, "_").slice(0, 180);
const norm = (s) => String(s || "").replace(/\s+/g, " ").trim().toLowerCase();
const unplayed = (r) => /^0\s*-\s*0$/.test(r || "");
const yearIn = (html, page) => { const m = html.match(new RegExp(page + "\\.aspx\\?[^\"']*?\\byear=(\\d{4})", "i")); return m ? m[1] : null; };

function classify(page) {
  const html = String((page && page.html) || ""), url = String((page && page.url) || "");
  if (html.length < 20000 && /Checking your browser|<title>\s*Browser Verification/i.test(html)) return { kind: "verify" };
  const $ = cheerio.load(html);
  const text = $("body").text().replace(/\s+/g, " ");
  if (/Scheduled Date:/.test(text) && /(Singles|Doubles) #\d/.test(text)) {
    const card = P.parseMatch(html);
    return { kind: "card", card, mid: P.qp(url, "mid"), year: P.qp(url, "year") || (card.date || "").slice(-4) };
  }
  if (/Estimated Dynamic Rating/.test(text) && /Record:/.test(text)) {
    const a = $('a[href*="playername="]').first();
    return { kind: "player", name: P.qp(url, "playername") || P.qp(a.attr("href"), "playername"), year: P.qp(url, "year") || yearIn(html, "playerstats"), stats: P.parseStats(html) };
  }
  const team = P.parseTeam(html);
  if (team.roster.length && team.header) {
    const head = text.match(/(\d{4}) ?Record/);
    return { kind: "team", team, name: P.qp(url, "teamname") || team.name, s: P.qp(url, "s"), year: P.qp(url, "year") || (head && head[1]) || yearIn(html, "matchresults") };
  }
  if (/team\(s\) found|First \d+ teams returned/i.test(text)) return { kind: "search" };
  return { kind: "other" };
}

// Same-name teams (one captain, two levels) must stay apart even when the page's s tag is unknown.
function findSaved(teams, c) {
  const same = teams.filter((t) => !t.example && norm(t.name) === norm(c.name) && String(t.year) === c.year);
  if (c.s) return same.find((t) => String(t.s || "") === c.s) || null;
  return same.find((t) => (t.headerLevel || t.level) === c.team.level && (t.league || null) === (c.team.league || null)) || null;
}

function applyTeam(teams, c) {
  const old = findSaved(teams, c);
  const base = slug(c.year + "-" + c.name + (c.s ? "-s" + c.s : ""));
  const key = old ? old.key : teams.some((t) => t.key === base) ? slug(`${base}-${c.team.league || ""}-${c.team.level || ""}`) : base;
  const t = Object.assign({}, c.team, { key, name: c.name, year: c.year, s: c.s || (old && old.s) || null, matches: (old && old.matches) || [], deep: (old && old.deep) || {}, headerLevel: c.team.level, imported: true });
  if (old && old.searchLevel) { t.level = old.searchLevel; t.searchLevel = old.searchLevel; }
  const i = teams.findIndex((x) => x.key === key);
  if (i >= 0) teams[i] = t; else teams.push(t);
  return t;
}

// Which schedule row of team t is this scorecard?
function slotFor(t, c) {
  if (!t.schedule || String(t.year) !== String(c.year)) return null;
  const names = [norm(c.card.home), norm(c.card.visit)];
  const i = names.indexOf(norm(t.name));
  if (i < 0) return null;
  if (c.mid) return t.schedule.find((x) => x.mid === c.mid) || null;
  const hits = t.schedule.filter((x) => x.date === c.card.date && norm(x.opp) === names[1 - i]);
  return hits.length === 1 ? hits[0] : null;
}

// teams: saved team objects (each with .key). Returns { changed: [team], results: [{label, status, detail}] }.
function importPages(teams, pages) {
  teams = teams.slice();
  const changed = new Map(), results = [];
  const add = (page, status, detail, key) => results.push({ label: String(page.label || "").slice(0, 120), status, detail, key: key || null });
  const items = pages.map((page) => ({ page, c: classify(page) }));
  // team pages first, so scorecards and players in the same drop find their team
  for (const { page, c } of items.filter((x) => x.c.kind === "team")) {
    if (!c.year || !c.name) { add(page, "error", "This looks like a team page, but the season or team name is missing. Copy the whole page (Ctrl+A)."); continue; }
    const t = applyTeam(teams, c);
    changed.set(t.key, t);
    add(page, "ok", `Team page: ${t.name} (${t.year}), ${t.roster.length} players`, t.key);
  }
  for (const { page, c } of items.filter((x) => x.c.kind !== "team")) {
    if (c.kind === "card") {
      const what = `${c.card.date || "?"} ${c.card.home || "?"} vs ${c.card.visit || "?"}`;
      const to = teams.map((t) => [t, slotFor(t, c)]).filter((x) => x[1]);
      if (!to.length) { add(page, "error", `Scorecard ${what}: add either team's page first.`); continue; }
      if (!c.card.lines.some((l) => l.winner || l.note)) { add(page, "error", `Scorecard ${what}: no results on it yet.`); continue; }
      for (const [t, row] of to) {
        const m = Object.assign({}, c.card, { mid: row.mid, section: row.section, date: c.card.date || row.date, type: c.card.type || row.section + " Match" });
        const n = Object.assign({}, t, { matches: (t.matches || []).filter((x) => x.mid !== row.mid).concat(m) });
        n.matches.sort((a, b) => n.schedule.findIndex((x) => x.mid === a.mid) - n.schedule.findIndex((x) => x.mid === b.mid));
        teams[teams.indexOf(t)] = n; changed.set(n.key, n);
      }
      add(page, "ok", `Scorecard: ${what}`, to[0][0].key);
    } else if (c.kind === "player") {
      const to = c.name ? teams.filter((t) => !t.example && (!c.year || String(t.year) === c.year) && t.roster.some((p) => norm(p.name) === norm(c.name))) : [];
      if (!to.length) { add(page, "error", `Player page${c.name ? " for " + c.name : ""}: not on a saved team's roster for that season.`); continue; }
      for (const t of to) {
        const nm = t.roster.find((p) => norm(p.name) === norm(c.name)).name;
        const n = Object.assign({}, t, { deep: Object.assign({}, t.deep, { [nm]: c.stats }) });
        teams[teams.indexOf(t)] = n; changed.set(n.key, n);
      }
      add(page, "ok", `Player: ${c.name}`, to[0].key);
    } else add(page, "error", {
      verify: "This is TennisRecord's verification page. Wait for the real page to load, then copy it.",
      search: "This is the search results page. Open the team from it and copy that page.",
    }[c.kind] || "Not a TennisRecord team, scorecard or player page. Copy the whole page (Ctrl+A).");
  }
  const now = Date.now();
  const out = [...changed.values()];
  out.forEach((t) => { t.fetchedAt = now; });
  return { changed: out, results };
}

module.exports = { importPages, classify, unplayed };
