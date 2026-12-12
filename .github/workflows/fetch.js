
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

const [cands, boards] = await Promise.all([
  fetch(`${BASE}/VoteCandidate?limit=1000`).then(r => r.json()),
  fetch(`${BASE}/VoteBoard`).then(r => r.json()),
]);

const t = boards[0].tallies || {};
const f = boards[0].free_tallies || {};

const byCat = {};

for (const c of cands) {
  if (!CATS[c.category]) continue;

  const tally = t[c.id] || 0;
  const free = f[c.id] || 0;

  const name = [
    c.work_name_en || c.work_name,
    c.person_name_en || c.person_name
  ].filter(Boolean).join(" - ");

  (byCat[c.category] ||= []).push({
    name,
    tally,
    free,
    total: tally + free
  });
}

// Save only the filtered data
const fs = await import("node:fs/promises");

await fs.writeFile(
  "data.json",
  JSON.stringify(byCat, null, 2)
);
