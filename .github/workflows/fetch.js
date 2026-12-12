
const BASE = "https://tboawardsvote.com/api/apps/6ad5a09c25eaa1b854772417/entities";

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

const fs = await import("node:fs/promises");

// 1. Fetch API data
const [cands, boards] = await Promise.all([
  fetch(`${BASE}/VoteCandidate?limit=1000`).then(async r => {
    if (!r.ok) throw new Error(`VoteCandidate API failed: ${r.status}`);
    return r.json();
  }),
  fetch(`${BASE}/VoteBoard`).then(async r => {
    if (!r.ok) throw new Error(`VoteBoard API failed: ${r.status}`);
    return r.json();
  }),
]);

if (!Array.isArray(cands) || !Array.isArray(boards) || !boards[0]) {
  throw new Error("Invalid API response");
}

const t = boards[0].tallies || {};
const f = boards[0].free_tallies || {};

if (typeof t !== "object" || typeof f !== "object") {
  throw new Error("Invalid vote tally data");
}

// 2. Filter categories and build data
const byCat = {};

for (const c of cands) {
  if (!CATS[c.category]) continue;

  const tally = Number(t[c.id] || 0);
  const free = Number(f[c.id] || 0);

  const name = [
    c.work_name_en || c.work_name,
    c.person_name_en || c.person_name
  ].filter(Boolean).join(" - ");

  (byCat[c.category] ||= []).push({
    id: c.id,
    name,
    tally,
    free,
    total: tally + free
  });
}

// 3. Generate filename using China Standard Time (UTC+8)
const now = new Date();

const parts = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  hourCycle: "h23"
}).formatToParts(now);

const get = key => parts.find(p => p.type === key).value;

const filename =
  `${get("year")}-${get("month")}-${get("day")}-${get("hour")}.json`;

await fs.mkdir("data", { recursive: true });

// 4. Save hourly snapshot
await fs.writeFile(
  `data/${filename}`,
  JSON.stringify(byCat, null, 2)
);

// 5. Update index.json with all hourly snapshots
const files = (await fs.readdir("data"))
  .filter(name => /^\d{4}-\d{2}-\d{2}-\d{2}\.json$/.test(name))
  .sort();

await fs.writeFile(
  "data/index.json",
  JSON.stringify({
    updatedAt: now.toISOString(),
    files
  }, null, 2)
);

console.log(`Saved: data/${filename}`);
console.log(`Indexed ${files.length} hourly snapshots`);

