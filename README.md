# Sectionals Scout (website)

Opponent scouting for USTA Southern California league captains. It reads team rosters, scorecards and player pages from TennisRecord.com, then builds:

- **Scouting report**: likely line-up, what stands out, biggest threats, courts to target
- **Roster & ratings**
- **Matchup**: your best line-up against theirs, with win chances by court (pick your team and the opponent right in the tab)
- **Lineup patterns** (who plays where, partnerships, match log)
- **Game plan** written by Claude (optional, needs your Anthropic API key)

**Refresh this team** (admin, on a team's report) re-loads just that team from TennisRecord (about a minute), with the same season, search level and deep-scan setting it was scouted with.

**Refresh all teams** (admin, on any team's report) re-loads every scouted team from TennisRecord in one go, so new results show up everywhere. It runs on the server, a few minutes per team, and keeps going if you close the page. Unplayed matches ("0-0" on TennisRecord) are skipped, and a scorecard is only cached for good once every court has a result.

**Team nicknames** (admin): on a team's report, **Add nickname** gives it a short name that everyone sees in place of the TennisRecord name (the real name still shows underneath). Refreshing keeps it; clear the box to remove it.

**Organizing the board**: once you have a few teams, the left column gets a **Show** menu (all teams, or just one league & level such as "Adult 18+ · Women 4.0"), a **Find** box and a **Group by** menu (League & level, Category, Season, or None). Groups fold up when you click their heading; each browser remembers the grouping and which groups are folded. The team dropdowns follow the same grouping.

**Matchup** only offers opponents in your team's league & level (e.g. Tri-Level 18+ · Women 4.0), and the "You %" odds on the board only show for those teams. **Tri-Level** line-ups follow the line levels: D1 is the team's level, D2 half a level lower, D3 a full level lower, and players play their own level or one level up. On a 4.5 team: D1 = 4.5s or 4.0s, D2 = 4.0s or 3.5s, D3 = 3.5s only (a 4.0 team: 4.0/3.5, 3.5/3.0, 3.0 only). This applies to your optimized line-up, the opponent's predicted line-ups, and the court pickers.

**Sectionals eligibility**: a player needs at least 2 local matches for the team (defaults count) to play at sectionals. The count is the higher of TennisRecord's local record on the roster and the local scorecards the app has loaded (TennisRecord's local record leaves defaults out; scorecards include them). Players short of 2 are marked **Not eligible** on the Roster tab and listed on the Scouting report, and they're left out of every line-up: the most-likely and other opponent line-ups, your optimized line-up, the Matchup pickers and Who's available. To use them anyway, tick **Allow not-eligible players in line-ups** (Roster or Matchup tab; off by default, remembered per browser). They then appear in every line-up and picker, still tagged **Not eligible**.

**Team categories** (admin): file teams under your own categories, like "Sectionals 2026" or "Local flight". Click **Organize** on the board, tick teams (or **Select** a whole group), type a category and click **Move to category**. To file one team, open its report and click **Set category**. Everyone sees the categories; refreshing keeps them. Once any team has a category, the board groups by category unless someone picks another grouping.

There are no accounts. Anyone with the link can read the reports, add player notes and plan line-ups. "My team" and availability are remembered in each person's own browser.

**Recommended:** set `ADMIN_PASSWORD`. Then only someone who enters it (the **Admin** button, top right) can search TennisRecord, scout or remove teams, and write game plans. Each device remembers the password until you click **Lock**. Without it, anyone with the link can do all of that.

---

## 1. Run it on your PC

1. Install **Node.js 22 LTS or newer** from nodejs.org.
2. In this folder: `npm install`, then copy `.env.example` to `.env` (Windows: `copy .env.example .env`).
3. Optionally set `ADMIN_PASSWORD` in `.env`.
4. `npm start`, then open http://localhost:3000.

TennisRecord is slow: a search takes 20–30 seconds, and a full scout (team page, every scorecard, every player) takes a few minutes. Scorecards are cached, so refreshing a team later is faster.

## 2. Put it online (Railway)

1. Push this folder to a private GitHub repo (don't upload `node_modules`, `data` or `.env`).
2. Railway → New Project → Deploy from GitHub repo. It builds with the Dockerfile.
3. Add a **Volume** to the service (right-click the project canvas → Volume) with mount path `/data`.
4. Variables:
   - `DATA_DIR=/data`
   - `RAILWAY_RUN_UID=0` (Railway volumes are owned by root)
   - `ADMIN_PASSWORD=` something only you know. To accept several passwords, separate them with commas (`first,second,third`); any one unlocks Admin. Case-sensitive; no commas inside a password.
   - `ANTHROPIC_API_KEY=` (optional, for game plans)
   - Leave `PORT` unset; Railway sets it.
5. Service → Settings → Networking → **Generate Domain**. Share that link with your team.

Other hosts (Render, Fly.io) work the same way with the Dockerfile: mount a persistent disk at `/data`. Without one, data is wiped on every redeploy.

## 3. Game plans (optional)

Set `ANTHROPIC_API_KEY` (console.anthropic.com) to turn on the Game plan tab. Usage is billed to that key; each plan is one request. Only admins (people with the admin password) can write plans; everyone can read saved ones. The model is set by `ANTHROPIC_MODEL`.

## Adding teams: the browser helper

TennisRecord answers real browsers, not servers, so adding and refreshing teams runs through a small Chrome/Edge helper on the admin's computer (viewing needs nothing):

1. On the site, open **Set up this computer** and download the helper. Extract it to a folder you'll keep.
2. `chrome://extensions` (or `edge://extensions`) → turn on **Developer mode** → **Load unpacked** → pick that folder.

It opens one TennisRecord tab in the background, reads only team search, team, scorecard and player pages, one per second, and closes the tab 3 minutes after the last read. If TennisRecord wants to check the browser, it brings the tab forward for you and waits. The download is tied to the address it came from: if the site moves to a new address, download it again.

If extensions are blocked, **Can't install it?** in the same box has a bookmark and a copy-and-paste way.

## Being a good guest on TennisRecord

TennisRecord's robots.txt allows crawling, but it's a small, slow site. This app:
- only fetches when someone clicks (no background crawling), at most 3 lookups at a time
- runs at most 2 requests at once (`SCOUT_CONCURRENCY`), 1 second apart (`REQUEST_GAP_MS`)
- caches scorecards forever, player pages for 12 hours, searches for an hour

Setting `ADMIN_PASSWORD` keeps strangers who find the link from running lookups. Read TennisRecord's terms before sharing the site widely. Ratings are TennisRecord's estimates; the site is not affiliated with the USTA or TennisRecord.

## If something breaks

- **"unable to open database file"** on Railway: add `RAILWAY_RUN_UID=0` and check the volume is mounted at `/data`.
- **Search or scout fails with a parse message**: TennisRecord changed its page layout. The parsers are in `lib/parse.js`, and `test/fixtures/pages.js` mirrors the markup they expect.
- **"TennisRecord doesn't answer this site's server"**: TennisRecord shows a browser check to servers. Scout doesn't try to get around it. Install the helper (below) on a computer and lookups go through that person's own browser.
- **"took longer than 90 s"**: TennisRecord is slow or down. Try again later, or raise `REQUEST_TIMEOUT_MS`.
- **Works on your PC but not online**: some sites block cloud-provider addresses.

## Project layout

```
server.js           Express app: API, admin password, jobs
lib/parse.js        TennisRecord HTML parsers
lib/scout.js        search + scout pipelines, job runner
lib/import.js       reports from pages pasted or saved by hand (no fetching)
helper/             the Chrome/Edge helper; lib/helper.js zips it, locked to this site's address
public/live.js      search, the add/refresh queue, reading TennisRecord through the browser
public/grab.js      bookmark fallback, runs in a TennisRecord tab
lib/fetcher.js      polite HTTP client with caching
lib/plan.js         Claude API call for game plans
lib/db.js           SQLite schema
public/             the web page (core.js = analytics and line-up optimizer)
test/               parser tests + end-to-end tests against a mock TennisRecord (npm test)
```
