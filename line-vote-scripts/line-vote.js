// Usage: cd line-vote-scripts && npm install && node line-vote.js
// Opens a browser, votes once on each poll in POLLS, logs the results, then clears the session.
// Login (email, password, CAPTCHA) and the LINE terms page are done by you in the browser window;
// the script only clicks "Log in" once all fields are filled. No retries beyond one on a server error.
const { chromium } = require("playwright");
const path = require("path");

const BASE = "https://today.line.me/th/v3/poll/";
// pollId -> pattern identifying the option to pick (must match exactly one option)
const POLLS = {
  vXJNj83: /PLS Love/,                                        // Thai Series of the Year (GL)
  MLGrk00: /ลีน่า - ลลินา ชูเอ็ทท์/,                           // Actress in a Series of the Year
  MLGrkM3: /ลีน่า - ลลินา ชูเอ็ทท์.*หมิว - ณัชชา เตชะมงคลาภิวัฒน์/s, // Couple of the Year
  "0M23E0z": /PLS Love/,                                      // Outstanding Thai Series on the Global Stage
  YarVNYB: /หมิว - ณัชชา เตชะมงคลาภิวัฒน์/,                    // Outstanding Rising Star Award
  vXJY8W3: /Her in Frame/,                                    // Thai Movie of the Year
  mWvQ1Ee: /ลลินา ชูเอ็ทท์|Lalina Chu|Her in frame/i,          // Lead Actress in a Movie of the Year
};
const CLEAR_SESSION = true; // last step: clear today.line.me session after all polls
const PROFILE_DIR = path.join(__dirname, ".line-profile"); // keeps login between runs
const LOGIN_TIMEOUT_MS = 10 * 60 * 1000;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log(...a);

// Wait until the poll page shows either the voting form or the results.
async function pageState(page) {
  for (let i = 0; i < 40; i++) {
    const state = await page.evaluate(() => {
      if (document.querySelector(".pollResult-item")) return "results";
      if (document.querySelectorAll(".pollOption").length) return "form";
      return "loading";
    });
    if (state !== "loading") return state;
    await sleep(250);
  }
  return "loading";
}

async function isLoggedOut(page) {
  return page.evaluate(() => !!document.querySelector("button.loginBtn"));
}

// Goes through LINE's login page. CAPTCHA and terms are left to the user.
async function login(page) {
  log("  Not logged in. Opening LINE login...");
  await page.locator("button.loginBtn").click();
  await page.waitForURL(/access\.line\.me/, { timeout: 30000 });

  log("  >> In the browser window: enter email, password and the CAPTCHA.");
  log("  >> The script clicks 'Log in' once all fields are filled.");
  log("  >> If LINE TODAY shows its terms page, accept it yourself.");

  const deadline = Date.now() + LOGIN_TIMEOUT_MS;
  let clicked = false;
  while (Date.now() < deadline) {
    const url = page.url();
    if (/today\.line\.me/.test(url) && !/agreement/.test(url)) {
      if (!(await isLoggedOut(page).catch(() => true))) return true;
    }
    if (/access\.line\.me/.test(url)) {
      const ready = await page.evaluate(() => {
        const btn = [...document.querySelectorAll("button")]
          .find(b => /^(log in|เข้าสู่ระบบ)$/i.test(b.innerText.trim()));
        const filled = [...document.querySelectorAll("input")]
          .filter(i => i.type !== "hidden")
          .every(i => i.value.length > 0);
        if (btn && filled && !btn.disabled) { btn.click(); return true; }
        return false;
      }).catch(() => false);
      if (ready && !clicked) { clicked = true; log("  Clicked 'Log in'."); }
      if (!ready) clicked = false; // page reloaded (e.g. wrong CAPTCHA): wait for new input
    }
    await sleep(500);
  }
  return false;
}

async function readResults(page) {
  for (let i = 0; i < 75; i++) {
    const data = await page.evaluate(() => {
      const items = [...document.querySelectorAll(".pollResult-item")].map(el =>
        el.innerText.split("\n").map(s => s.trim()).filter(Boolean));
      const total = (document.body.innerText.match(/[\d.,]+K?\s*(?:คะแนน|points?)/i) || [])[0];
      return { items, total };
    });
    if (data.items.length && data.items.some(p => /[1-9]/.test(p.join("").replace(/\D/g, "")))) {
      return data;
    }
    await sleep(200);
  }
  return null;
}

function printResults(pattern, data) {
  const rows = data.items.map(parts => {
    const name = parts[0].replace(/^"|"$/g, "");
    const points = parts.find(s => /(คะแนน|points?)$/i.test(s)) || "";
    const pct = parts.find(s => /^[\d.]+$/.test(s)) || "";
    return {
      Option: name,
      Points: points.replace(/(คะแนน|points?)$/i, ""),
      Share: `${pct}%`,
      Yours: pattern.test(parts.join(" ")) ? "<--" : "",
    };
  });
  log(`  Total points: ${data.total ? data.total.replace(/(คะแนน|points?)/i, "").trim() : "n/a"}`);
  console.table(rows);
}

async function votePoll(page, pollId, pattern) {
  log(`\n[${pollId}] ${BASE}${pollId}`);
  await page.goto(BASE + pollId, { waitUntil: "domcontentloaded" });
  let state = await pageState(page);

  if (state === "form" && (await isLoggedOut(page))) {
    if (!(await login(page))) return log("  Login timed out. Skipping this poll.");
    await page.goto(BASE + pollId, { waitUntil: "domcontentloaded" });
    state = await pageState(page);
  }

  if (state === "results") {
    log("  Already voted (results shown). Not voting again.");
  } else if (state === "form") {
    const options = page.locator(".pollOption", { hasText: pattern });
    const count = await options.count();
    if (count !== 1) return log(`  Expected 1 option matching ${pattern}, found ${count}. Skipping.`);

    const label = (await options.first().innerText()).replace(/\s+/g, " ").trim();
    await options.first().click();
    const voteBtn = page.locator("button.pollForm-action-button");
    await voteBtn.waitFor({ state: "visible" });
    await page.waitForFunction(
      () => !document.querySelector("button.pollForm-action-button")?.disabled,
      null, { timeout: 5000 }
    ).catch(() => {});
    if (await voteBtn.isDisabled()) return log("  Vote button still disabled. Skipping.");

    await voteBtn.click();
    log(`  Voted for "${label}"`);
  } else {
    return log("  Poll page did not load. Skipping.");
  }

  let data = await readResults(page);
  if (!data) {
    // Server errors (e.g. HTTP 503) leave the form in place and the vote uncounted: retry once
    const failed = await page.evaluate(() =>
      /ไม่สามารถโหวตได้|unable to vote/i.test(document.body.innerText));
    if (failed) {
      log("  Vote failed on LINE's side. Retrying once...");
      await page.reload({ waitUntil: "domcontentloaded" });
      if ((await pageState(page)) === "form") {
        const opt = page.locator(".pollOption", { hasText: pattern });
        if ((await opt.count()) === 1) {
          await opt.first().click();
          await page.waitForFunction(
            () => !document.querySelector("button.pollForm-action-button")?.disabled,
            null, { timeout: 5000 }
          ).catch(() => {});
          await page.locator("button.pollForm-action-button").click();
        }
      }
      data = await readResults(page);
    }
  }
  if (!data) return log("  Results not shown. Check the poll in the browser.");
  printResults(pattern, data);
}

(async () => {
  const context = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false,
    viewport: { width: 1000, height: 900 },
  });
  const page = context.pages()[0] || (await context.newPage());

  try {
    for (const [pollId, pattern] of Object.entries(POLLS)) {
      await votePoll(page, pollId, pattern);
    }
    log("\nAll polls processed.");

    if (CLEAR_SESSION) {
      await context.clearCookies({ domain: "today.line.me" });
      await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
      log("Cleared today.line.me session (cookies + storage).");
    }
  } finally {
    await context.close();
  }
})().catch(err => {
  console.error(err);
  process.exit(1);
});
