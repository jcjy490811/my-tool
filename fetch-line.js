// Snapshot of public LINE TODAY poll counts (no login, no voting).
// One file per 4-hour window (China hours 00, 04, 08, ...), overwritten by every
// run inside that window, so delayed or repeated runs are harmless.
// Saves data/line/hourly/<date>/<date>-<HH>.json and data/line/index.json.
// Timezone: Asia/Shanghai, to match the TBO hourly snapshots.

const fs = await import("node:fs/promises");

const API = "https://today.line.me/webapi/poll/list";

// LINE page id -> numeric poll id (the id in /webapi/poll/<id>/my/vote)
const POLLS = [
  { pageId: "vXJNj83", pollId: 292910492 },
  { pageId: "MLGrk00", pollId: 292911307 },
  { pageId: "MLGrkM3", pollId: 292911495 },
  { pageId: "YarVNYB", pollId: 292912009 },
  { pageId: "vXJY8W3", pollId: 292841192 },
  { pageId: "mWvQ1Ee", pollId: 292900161 },
  { pageId: "0M23E0z", pollId: 292911734 },
];

const OUT_DIR = "data/line";

function chinaParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = key => parts.find(p => p.type === key).value;
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: get("hour") };
}

async function fetchJSON(url, retries = 3) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { "user-agent": "Mozilla/5.0", accept: "application/json" },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) {
      if (attempt > retries) throw new Error(`${url}: ${e.message}`);
      await new Promise(r => setTimeout(r, 2000 * attempt));
    }
  }
}

const now = new Date();
const { date, hour: currentHour } = chinaParts(now);
const hour = String(Math.floor(Number(currentHour) / 4) * 4).padStart(2, "0");
const file = `${OUT_DIR}/hourly/${date}/${date}-${hour}.json`;

const ids = POLLS.map(p => p.pollId).join(",");
const list = await fetchJSON(`${API}?country=TH&ids=${ids}`);
const byId = new Map(list.map(p => [String(p.id), p]));

const polls = [];
for (const { pageId, pollId } of POLLS) {
  const p = byId.get(String(pollId));
  if (!p) {
    console.warn(`Missing poll ${pageId} (${pollId}) in API response`);
    continue;
  }
  polls.push({
    pageId,
    id: p.id,
    title: p.title,
    totalVotes: p.totalVotes ?? null,
    dataTimeUnix: p.dataTimeUnix ?? null,
    options: Object.values(p.options || {}).map(o => ({
      label: String(o.label || "").trim(),
      votes: o.votes ?? null,
    })),
  });
}

if (!polls.length) {
  console.error("No poll data returned; not writing a snapshot.");
  process.exit(1);
}

await fs.mkdir(`${OUT_DIR}/hourly/${date}`, { recursive: true });
await fs.writeFile(
  file,
  JSON.stringify({ fetchedAt: now.toISOString(), chinaDate: date, chinaHour: hour, polls }, null, 1)
);
console.log(`Saved ${polls.length}/${POLLS.length} polls -> ${file}`);

// Rebuild the index of available snapshots.
const hourlyFiles = [];
for (const d of (await fs.readdir(`${OUT_DIR}/hourly`)).sort()) {
  for (const f of (await fs.readdir(`${OUT_DIR}/hourly/${d}`)).sort()) {
    if (f.endsWith(".json")) hourlyFiles.push(`${d}/${f}`);
  }
}
await fs.writeFile(`${OUT_DIR}/index.json`, JSON.stringify({ hourlyFiles }, null, 1));
