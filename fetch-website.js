// ============================================
// TBO Awards - Website Fetcher (thaiboxofficeawards.com + freevotetbo.com)
// The old tboawardsvote.com API is blocked (403). thaiboxofficeawards.com is
// the primary working data source, but it exposes only each nominee's vote
// SHARE (percentage), never a raw count: see NOTES.md / session discussion
// for how this was confirmed (no client-facing API; data is embedded
// directly in the server-rendered HTML; `current_score` field exists in the
// page's own JS but is omitted unless the site owner enables `reveal_raw`
// server-side).
//
// freevotetbo.com/scoreboard is a second, unrelated site (separate base44
// app, separate nominee-id space) tracking "free vote" standings. It is
// also server-rendered with the same embedded-$R[]-object pattern and has
// no client-facing API either, but it does expose a raw score:
// `free_points` (a weighted score derived from votes, NOT a flat multiple
// of `free_votes` despite earlier assumption here - it can be fractional,
// e.g. `free_points:54982.5`, and the points-per-vote ratio varies per
// nominee) and `share` (percentage, equivalent info to
// thaiboxofficeawards.com's share but from a different voter pool).
//
// This script saves hourly/daily snapshots, mirroring fetch.js's layout but
// under data/website/ since the schema (id/name/share/freePoints/
// freeVoteShare) differs from the old tally/free/total schema and must not
// collide with it.
// Timezone: Asia/Shanghai
// ============================================

const SITE_URL = "https://thaiboxofficeawards.com/";
const FREEVOTE_URL = "https://freevotetbo.com/scoreboard";

const fs = await import("node:fs/promises");

// Categories tracked by this tool (same 8 as fetch.js/tbo-tallies-v2.html).
const CATS = {
  "voting.movie.2": "Actress of the Year (Movies)",
  "voting.movie.0": "Thai Movie of the Year",
  "voting.movie.6": "Ensemble Cast of the Year (Movies)",
  "voting.series.3": "Girl Love Series of the Year",
  "voting.series.4": "Couple of the Year",
  "voting.series.6": "Series Actress of the Year 2026",
  "voting.series.8": "Outstanding Thai Series on the Global Stage",
  "voting.series.9": "Outstanding Rising Star Award",
};

// Maps each thaiboxofficeawards.com nominee id to its English display name
// (hand-verified against the old site's nominees; see website-nominee-map.json
// for notes).
const NOMINEE_MAP = JSON.parse(
  await fs.readFile(new URL("./website-nominee-map.json", import.meta.url))
);

// Maps each freevotetbo.com nominee id (a separate id space) to the same
// English display names used above, so the two sources can be merged per
// nominee; see freevote-nominee-map.json for notes.
const FREEVOTE_NOMINEE_MAP = JSON.parse(
  await fs.readFile(new URL("./freevote-nominee-map.json", import.meta.url))
);

// --------------------------------------------
// 1. China time bookkeeping (same convention as fetch.js)
// --------------------------------------------

const now = new Date();
const chinaParts = now.toLocaleString("en-CA", {
  timeZone: "Asia/Shanghai",
  hour12: false,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit"
}).match(/(\d+)-(\d+)-(\d+), (\d+)/);

const chinaDate = `${chinaParts[1]}-${chinaParts[2]}-${chinaParts[3]}`;
const hour = chinaParts[4] === "24" ? "00" : chinaParts[4];
const hourlyFilename = `${chinaDate}-${hour}.json`;

console.log(`China time: ${chinaDate} ${hour}:00`);

// --------------------------------------------
// 2. Fetch and parse the page's embedded data
// --------------------------------------------

async function fetchHTML(url) {
  const response = await fetch(url, { cache: "no-store" });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${url}`);
  }

  return response.text();
}

// The page embeds its data directly as serialized JS (no separate API call),
// e.g. `$R[16]={code:"voting.series.4",order:1,group:"...",name:"...",
// total_share:100,nominees:$R[17]=[{id:"...",name:"...",rank:1,share:52.64},
// ...]},$R[26]={code:"voting.series.1",...`. Categories are not valid JSON
// (they use back-references and are comma-joined with no outer array), so we
// slice the HTML between consecutive category starts and regex within each
// slice, rather than trying to JSON.parse it.
function parseCategories(html) {
  const starts = [...html.matchAll(/\$R\[\d+\]=\{code:"(voting\.[\w.]+)"/g)]
    .map(m => ({ index: m.index, code: m[1] }));

  return starts.map(({ index, code }, i) => {
    const end = i + 1 < starts.length ? starts[i + 1].index : html.length;
    const body = html.slice(index, end);

    const nominees = [...body.matchAll(
      /\{id:"(\w+)",name:"([^"]+)",rank:(\d+),share:([\d.]+)\}/g
    )].map(([, id, name, rank, share]) => ({
      id,
      name,
      rank: Number(rank),
      share: Number(share)
    }));

    return { code, nominees };
  });
}

// freevotetbo.com/scoreboard embeds the same kind of serialized $R[] objects,
// e.g. `$R[171]={id:"...",name:"ราคี",rank:3,free_points:30,free_votes:6,
// share:10.91}`. free_points is a weighted score (not a flat multiple of
// free_votes) and can be fractional, e.g. free_points:54982.5; free_votes
// itself is always a whole vote count. We only need free_points and share;
// free_votes/rank aren't surfaced downstream.
function parseFreevoteCategories(html) {
  const starts = [...html.matchAll(/\$R\[\d+\]=\{code:"(voting\.[\w.]+)"/g)]
    .map(m => ({ index: m.index, code: m[1] }));

  return starts.map(({ index, code }, i) => {
    const end = i + 1 < starts.length ? starts[i + 1].index : html.length;
    const body = html.slice(index, end);

    const nominees = [...body.matchAll(
      /\{id:"(\w+)",name:"([^"]+)",rank:(\d+),free_points:([\d.]+),free_votes:(\d+),share:([\d.]+)\}/g
    )].map(([, id, name, , freePoints, , share]) => ({
      id,
      name,
      freePoints: Number(freePoints),
      freeVoteShare: Number(share)
    }));

    return { code, nominees };
  });
}

const html = await fetchHTML(SITE_URL);
const categories = parseCategories(html);

if (!categories.length) {
  throw new Error("No categories found in thaiboxofficeawards.com response");
}

let freevoteByCode = {};

try {
  const freevoteHtml = await fetchHTML(FREEVOTE_URL);
  const freevoteCategories = parseFreevoteCategories(freevoteHtml);

  if (!freevoteCategories.length) {
    throw new Error("No categories found in freevotetbo.com response");
  }

  // Resolve each freevotetbo.com nominee id to the shared English name, then
  // index by that name so it can be merged with thaiboxofficeawards.com's
  // nominees below (the two sites use separate id spaces).
  for (const cat of freevoteCategories) {
    if (!CATS[cat.code]) continue;

    const known = FREEVOTE_NOMINEE_MAP[cat.code];
    const byName = {};

    for (const n of cat.nominees) {
      const mapped = known && known.nominees.find(m => m.id === n.id);

      if (!mapped) {
        console.warn(`::warning::Unmapped freevotetbo.com nominee ${n.id} ("${n.name}") in ${cat.code}; add it to freevote-nominee-map.json`);
        continue;
      }

      byName[mapped.name] = { freePoints: n.freePoints, freeVoteShare: n.freeVoteShare };
    }

    freevoteByCode[cat.code] = byName;
  }
} catch (err) {
  // freevotetbo.com is a secondary, supplementary source: if it's down or
  // changes shape, don't fail the whole run, just skip the free-vote fields
  // for this snapshot (same resilience approach as the old fetch.js's
  // handling of the now fully-blocked tboawardsvote.com).
  console.warn(`::warning::Failed to fetch/parse freevotetbo.com: ${err.message}`);
  freevoteByCode = {};
}

// --------------------------------------------
// 3. Build snapshot data, resolving names via the nominee map
// --------------------------------------------

const byCat = {};

for (const cat of categories) {
  if (!CATS[cat.code]) continue;

  const known = NOMINEE_MAP[cat.code];
  const freevoteNames = freevoteByCode[cat.code] || {};

  byCat[cat.code] = cat.nominees.map(n => {
    const mapped = known && known.nominees.find(m => m.id === n.id);

    if (!mapped) {
      console.warn(`::warning::Unmapped nominee ${n.id} ("${n.name}") in ${cat.code}; add it to website-nominee-map.json`);
    }

    const name = mapped ? mapped.name : n.name;
    const freevote = freevoteNames[name];

    return {
      id: n.id,
      name,
      share: n.share,
      ...(freevote ? { freePoints: freevote.freePoints, freeVoteShare: freevote.freeVoteShare } : {})
    };
  });
}

for (const code of Object.keys(CATS)) {
  if (!byCat[code]) {
    console.warn(`::warning::Category ${code} missing from thaiboxofficeawards.com response`);
  }
}

console.log("Website data fetched and parsed successfully.");

// --------------------------------------------
// 4. Save hourly / daily snapshots (mirrors fetch.js layout, separate tree)
// --------------------------------------------

await fs.mkdir("data/website/hourly", { recursive: true });
await fs.mkdir("data/website/daily", { recursive: true });

const hourlyPath = `data/website/hourly/${hourlyFilename}`;
await fs.writeFile(hourlyPath, JSON.stringify(byCat, null, 2));
console.log(`Saved hourly: ${hourlyPath}`);

if (hour === "22" || hour === "23") {
  const dailyPath = `data/website/daily/${chinaDate}.json`;
  await fs.writeFile(dailyPath, JSON.stringify(byCat, null, 2));
  console.log(`Updated daily snapshot: ${dailyPath}`);
}

// --------------------------------------------
// 5. Archive previous days' hourly files
// --------------------------------------------

const existingHourlyFiles = (await fs.readdir("data/website/hourly"))
  .filter(name => /^\d{4}-\d{2}-\d{2}-\d{2}\.json$/.test(name));

for (const file of existingHourlyFiles) {
  if (!file.startsWith(`${chinaDate}-`)) {
    const fileDate = file.slice(0, 10);
    const archiveDir = `data/website/hourly/${fileDate}`;

    await fs.mkdir(archiveDir, { recursive: true });
    await fs.rename(`data/website/hourly/${file}`, `${archiveDir}/${file}`);
    console.log(`Archived old hourly file: ${file} -> ${archiveDir}/`);
  }
}

// --------------------------------------------
// 6. Update data/website/index.json
// --------------------------------------------

const hourlyFiles = (await fs.readdir("data/website/hourly"))
  .filter(name =>
    name.startsWith(`${chinaDate}-`) &&
    /^\d{4}-\d{2}-\d{2}-\d{2}\.json$/.test(name)
  )
  .sort();

const dailyFiles = (await fs.readdir("data/website/daily"))
  .filter(name => /^\d{4}-\d{2}-\d{2}\.json$/.test(name))
  .sort();

await fs.writeFile(
  "data/website/index.json",
  JSON.stringify({ updatedAt: now.toISOString(), chinaDate, hourlyFiles, dailyFiles }, null, 2)
);

console.log("Updated data/website/index.json");
console.log("--------------------------------");
console.log("Website snapshot completed.");
console.log(`Hourly files: ${hourlyFiles.length}`);
console.log(`Daily files: ${dailyFiles.length}`);
console.log("--------------------------------");
