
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

// Get China time
const now = new Date();

const parts = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23"
}).formatToParts(now);

const get = key => parts.find(p => p.type === key).value;

const year = get("year");
const month = get("month");
const day = get("day");
const hour = get("hour");

const date = `${year}-${month}-${day}`;
const hourlyFilename = `${date}-${hour}.json`;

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

// 2. Create directories
await fs.mkdir("data/hourly", { recursive: true });
await fs.mkdir("data/daily", { recursive: true });

// 3. Save hourly snapshot
await fs.writeFile(
  `data/hourly/${hourlyFilename}`,
  JSON.stringify(byCat, null, 2)
);

console.log(`Saved hourly: data/hourly/${hourlyFilename}`);

// 4. Save daily snapshot only for the daily scheduled run
let schedule = null;

if (process.env.GITHUB_EVENT_PATH) {
  try {
    const event = JSON.parse(
      await fs.readFile(process.env.GITHUB_EVENT_PATH, "utf8")
    );
    schedule = event.schedule || null;
  } catch (e) {
    console.log("Could not read scheduled event:", e.message);
  }
}

if (schedule === "0 15 * * *") {
  const dailyFilename = `${date}.json`;

  await fs.writeFile(
    `data/daily/${dailyFilename}`,
    JSON.stringify(byCat, null, 2)
  );

  console.log(`Saved daily: data/daily/${dailyFilename}`);
}

// 5. Keep only today's hourly snapshots
const hourlyFiles = (await fs.readdir("data/hourly"))
  .filter(name => /^\d{4}-\d{2}-\d{2}-\d{2}\.json$/.test(name))
  .sort();

for (const file of hourlyFiles) {
  if (!file.startsWith(`${date}-`)) {
    await fs.unlink(`data/hourly/${file}`);
  }
}

// 6. Build index.json
const todayHourlyFiles = hourlyFiles
  .filter(name => name.startsWith(`${date}-`));

const dailyFiles = (await fs.readdir("data/daily"))
  .filter(name => /^\d{4}-\d{2}-\d{2}\.json$/.test(name))
  .sort();

await fs.writeFile(
  "data/index.json",
  JSON.stringify({
    updatedAt: now.toISOString(),
    chinaDate: date,
    hourlyFiles: todayHourlyFiles,
    dailyFiles
  }, null, 2)
);

console.log(`Hourly files retained: ${todayHourlyFiles.length}`);
console.log(`Daily files retained: ${dailyFiles.length}`);
