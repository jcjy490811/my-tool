
const BASE = "https://tboawardsvote.com/api/apps/6ad5a09c25eaa1b854772417/entities";
const FUNCTIONS_URL = "https://tboawardsvote.com/api/apps/6ad5a09c25eaa1b854772417/functions";

// ============================================
// TBO Awards - Historical Snapshot Fetcher
// Current data is loaded directly by HTML from API.
// This script only saves historical snapshots.
// Timezone: Asia/Shanghai
// ============================================

const fs = await import("node:fs/promises");

// Categories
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


// ============================================
// Schedule diagnostics
// ============================================

const actualStart = new Date();
const cron = process.env.SCHEDULE_CRON || "N/A";
const eventName = process.env.EVENT_NAME || "unknown";

console.log("========== Schedule Diagnostics ==========");
console.log(`Event type: ${eventName}`);
console.log(`Configured cron (UTC): ${cron}`);
console.log(`Actual start time (UTC): ${actualStart.toISOString()}`);
console.log(
  `Actual start time (China): ${
    actualStart.toLocaleString("en-US", {
      timeZone: "Asia/Shanghai",
      hour12: false
    })
  }`
);

if (eventName === "schedule") {
  let scheduledTime = null;

  // Scheduler 1: every N hours (default 1) at a fixed minute UTC (e.g. "7 */2 * * *")
  const everyNHours = cron.match(/^(\d+) (?:\*|\*\/(\d+)) \* \* \*$/);
  if (everyNHours) {
    const scheduledMinute = Number(everyNHours[1]);
    const step = Number(everyNHours[2] || 1);

    scheduledTime = new Date(actualStart);
    scheduledTime.setUTCHours(
      Math.floor(scheduledTime.getUTCHours() / step) * step,
      scheduledMinute,
      0,
      0
    );

    if (actualStart < scheduledTime) {
      scheduledTime.setUTCHours(
        scheduledTime.getUTCHours() - step
      );
    }
  }

  // Scheduler 2: 0,30 14,15 * * *
  // China time: 22:00, 22:30, 23:00, 23:30
  else if (cron === "0,30 14,15 * * *") {
    const candidates = [];

    // Check today and yesterday (UTC)
    for (const dayOffset of [-1, 0]) {
      for (const hour of [14, 15]) {
        for (const minute of [0, 30]) {
          const candidate = new Date(actualStart);

          candidate.setUTCDate(
            candidate.getUTCDate() + dayOffset
          );

          candidate.setUTCHours(hour, minute, 0, 0);

          if (candidate <= actualStart) {
            candidates.push(candidate);
          }
        }
      }
    }

    if (candidates.length > 0) {
      scheduledTime = candidates.sort(
        (a, b) => b.getTime() - a.getTime()
      )[0];
    }
  }

  if (scheduledTime) {
    const delayMinutes = (
      (actualStart.getTime() - scheduledTime.getTime()) / 60000
    ).toFixed(2);

    console.log(
      `Expected scheduled time (UTC): ${scheduledTime.toISOString()}`
    );

    console.log(
      `Expected scheduled time (China): ${
        scheduledTime.toLocaleString("en-US", {
          timeZone: "Asia/Shanghai",
          hour12: false
        })
      }`
    );

    console.log(
      `Actual start time (UTC): ${actualStart.toISOString()}`
    );

    console.log(
      `Actual start time (China): ${
        actualStart.toLocaleString("en-US", {
          timeZone: "Asia/Shanghai",
          hour12: false
        })
      }`
    );

    console.log(`Schedule delay: ${delayMinutes} minutes`);
  } else {
    console.log(`Unsupported cron format: ${cron}`);
  }
} else {
  console.log("Manual run: no scheduled-time comparison.");
}

console.log("===========================================");

// --------------------------------------------
// 1. Get China date and time
// --------------------------------------------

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
const minute = get("minute");

const chinaDate = `${year}-${month}-${day}`;
const hourlyFilename = `${chinaDate}-${hour}.json`;

console.log(`China time: ${chinaDate} ${hour}:${minute}`);

// --------------------------------------------
// 2. Fetch API data
// --------------------------------------------

async function fetchJSON(url) {
  const response = await fetch(url, {
    cache: "no-store"
  });

  if (!response.ok) {
    throw new Error(`API failed (${response.status}): ${url}`);
  }

  return response.json();
}

// Original (legacy) API, no longer returns tallies (VoteBoard is now empty):
// const [cands, boards] = await Promise.all([
//   fetchJSON(`${BASE}/VoteCandidate?limit=1000`),
//   fetchJSON(`${BASE}/VoteBoard`)
// ]);
//
// if (!Array.isArray(cands)) {
//   throw new Error("Invalid VoteCandidate response");
// }
//
// if (!Array.isArray(boards) || !boards[0]) {
//   throw new Error("Invalid VoteBoard response");
// }

// The site now serves candidates via the v2 list endpoint and public
// tallies via the getPublicTally function. Free votes are no longer public.
let candPage, publicTally;

try {
  [candPage, publicTally] = await Promise.all([
    fetchJSON(
      `${BASE}/VoteCandidate/v2/list?q=${encodeURIComponent('{"active":true}')}&limit=500&sort=-created_date`
    ),
    fetchJSON(FUNCTIONS_URL + "/getPublicTally")
  ]);
} catch (e) {
  // Don't save a snapshot without real tallies; keep the existing data and
  // let the workflow succeed so the next scheduled run can retry.
  console.warn(`::warning::API unavailable, snapshot skipped: ${e.message}`);
  process.exit(0);
}

const cands = candPage?.items;

if (!Array.isArray(cands)) {
  throw new Error("Invalid VoteCandidate response");
}

if (candPage.has_more) {
  throw new Error("VoteCandidate list has more than 500 items; add paging");
}

if (!publicTally || typeof publicTally.tally !== "object") {
  throw new Error("Invalid getPublicTally response");
}

// --------------------------------------------
// 3. Build snapshot data
// --------------------------------------------

// const t = boards[0].tallies || {};
// const f = boards[0].free_tallies || {};
const t = publicTally.tally || {};

const byCat = {};

for (const c of cands) {
  if (!CATS[c.category]) continue;

  const tally = Number(t[c.id] || 0);
  // const free = Number(f[c.id] || 0);
  const free = 0;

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

console.log("API data fetched successfully.");

// --------------------------------------------
// 4. Create directories
// --------------------------------------------

await fs.mkdir("data/hourly", { recursive: true });
await fs.mkdir("data/daily", { recursive: true });

// --------------------------------------------
// 5. Save hourly snapshot
// One file per China-time hour.
// Repeated runs in the same hour overwrite it.
// --------------------------------------------

const hourlyPath = `data/hourly/${hourlyFilename}`;

await fs.writeFile(
  hourlyPath,
  JSON.stringify(byCat, null, 2)
);

console.log(`Saved hourly: ${hourlyPath}`);

// --------------------------------------------
// 6. Save/update daily snapshot from China 22:00
// through 23:59
// --------------------------------------------

if (hour === "22" || hour === "23") {
  const dailyFilename = `${chinaDate}.json`;
  const dailyPath = `data/daily/${dailyFilename}`;

  await fs.mkdir("data/daily", { recursive: true });

  await fs.writeFile(
    dailyPath,
    JSON.stringify(byCat, null, 2)
  );

  console.log(`Updated daily snapshot: ${dailyPath}`);
  console.log(`Snapshot time (China): ${chinaDate} ${hour}`);
}

// --------------------------------------------
// 7. Archive previous days' hourly files
// Keep only today's hourly snapshots in data/hourly/,
// moving older ones into data/hourly/<date>/.
// --------------------------------------------

const existingHourlyFiles = (await fs.readdir("data/hourly"))
  .filter(name =>
    /^\d{4}-\d{2}-\d{2}-\d{2}\.json$/.test(name)
  );

for (const file of existingHourlyFiles) {
  if (!file.startsWith(`${chinaDate}-`)) {
    const fileDate = file.slice(0, 10);
    const archiveDir = `data/hourly/${fileDate}`;

    await fs.mkdir(archiveDir, { recursive: true });
    await fs.rename(`data/hourly/${file}`, `${archiveDir}/${file}`);
    console.log(`Archived old hourly file: ${file} -> ${archiveDir}/`);
  }
}

// --------------------------------------------
// 8. Build hourly file list
// --------------------------------------------

const hourlyFiles = (await fs.readdir("data/hourly"))
  .filter(name =>
    name.startsWith(`${chinaDate}-`) &&
    /^\d{4}-\d{2}-\d{2}-\d{2}\.json$/.test(name)
  )
  .sort();

// --------------------------------------------
// 9. Build daily file list
// --------------------------------------------

const dailyFiles = (await fs.readdir("data/daily"))
  .filter(name =>
    /^\d{4}-\d{2}-\d{2}\.json$/.test(name)
  )
  .sort();

// --------------------------------------------
// 10. Update index.json
// --------------------------------------------

const index = {
  updatedAt: now.toISOString(),
  chinaDate,
  hourlyFiles,
  dailyFiles
};

await fs.writeFile(
  "data/index.json",
  JSON.stringify(index, null, 2)
);

console.log("Updated data/index.json");

// --------------------------------------------
// 11. Summary
// --------------------------------------------

console.log("--------------------------------");
console.log("TBO snapshot completed.");
console.log(`China date: ${chinaDate}`);
console.log(`Hourly files: ${hourlyFiles.length}`);
console.log(`Daily files: ${dailyFiles.length}`);
console.log("--------------------------------");
