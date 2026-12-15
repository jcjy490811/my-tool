// Usage: cd line-vote-scripts && npm install && node line-vote.js
// Opens a browser, votes once on each poll in POLLS, logs the results, then clears the session.
// Login (email, password, CAPTCHA) and the LINE terms page are done by you in the browser window;
// the script only clicks "Log in" once all fields are filled. No retries beyond one on a server error.
const { chromium } = require("playwright");
const path = require("path");

const accounts = require('./email.json');

const BASE = "https://today.line.me/th/v3/poll/";
// pollId -> pattern identifying the option to pick (must match exactly one option)
const POLLS = {
  vXJNj83: /PLS Love/,                                        // Thai Series of the Year (GL)
  MLGrk00: /ลีน่า - ลลินา ชูเอ็ทท์|Lalina/i,                           // Actress in a Series of the Year
  MLGrkM3: /(ลีน่า - ลลินา ชูเอ็ทท์|Lalina).*(หมิว - ณัชชา เตชะมงคลาภิวัฒน์|Mew - Natcha)/is, // Couple of the Year
  "0M23E0z": /PLS Love/,                                      // Outstanding Thai Series on the Global Stage
  YarVNYB: /หมิว - ณัชชา เตชะมงคลาภิวัฒน์|Mew - Natcha/i,                    // Outstanding Rising Star Award
  vXJY8W3: /Her in (the )?Frame/i,                                    // Thai Movie of the Year
  mWvQ1Ee: /ลลินา ชูเอ็ทท์|Lalina Chu|Her in (the )?frame/i,          // Lead Actress in a Movie of the Year
};
const CLEAR_SESSION = true; // last step: clear today.line.me session after all polls
const PROFILE_DIR = path.join(__dirname, ".line-profile"); // keeps login between runs
const LOGIN_TIMEOUT_MS = 10 * 60 * 1000;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log(...a);

// evaluate() that tolerates page navigations (LINE redirects during login/vote): returns undefined
async function ev(page, fn, arg) {
  try {
    return await page.evaluate(fn, arg);
  } catch (e) {
    if (/execution context was destroyed|navigat|frame was detached|target (page, context or browser )?has been closed|closed/i.test(e.message)) return undefined;
    throw e;
  }
}

// Wait until the poll page shows either the voting form or the results.
async function pageState(page) {
  for (let i = 0; i < 40; i++) {
    const state = await ev(page, () => {
      if (document.querySelector(".pollResult-item")) return "results";
      if (document.querySelectorAll(".pollOption").length) return "form";
      return "loading";
    });
    if (state === "results" || state === "form") return state;
    await sleep(250);
  }
  return "loading";
}

// true / false, or undefined while the page is navigating
async function isLoggedOut(page) {
  return ev(page, () => !!document.querySelector("button.loginBtn"));
}

// Goes through LINE's login page. CAPTCHA and terms are left to the user.
async function login(page, account) {
  log("  Not logged in. Opening LINE login...");
  const context = page.context();
  const loginPage = () => context.pages().find(p => /access\.line\.me/.test(p.url()));

  if (!loginPage()) {
    await page.locator("button.loginBtn").click();
    const deadline = Date.now() + 30000;
    while (!loginPage() && Date.now() < deadline) await sleep(300);
    if (!loginPage()) return false;
  }

  log("  >> In the browser window: enter email, password and the CAPTCHA.");
  log("  >> The script clicks 'Log in' once all fields are filled.");
  log("  >> If LINE TODAY shows its terms page, it is accepted by clicking Continue.");

  const deadline = Date.now() + LOGIN_TIMEOUT_MS;
  let clicked = false;
  let everClicked = false;
  let lastUrl = "";
  let codeSince = 0;
  let lastDiag = 0;
  let notified = false;
  let stableSince = 0;
  let lastSig = null;
  while (Date.now() < deadline) {
    const cur = page.url();
    if (cur !== lastUrl) { lastUrl = cur; log(`  [page] ${cur.slice(0, 120)}`); }
    // Consent screen after login (can be on access.line.me or today.line.me): click "Continue"
    for (const p of context.pages()) {
      for (const f of p.frames()) {
        const hit = await ev(f, () => {
          const btn = [...document.querySelectorAll("button, a, [role=button], input[type=submit], div, span")]
            .filter(b => b.children.length <= 1)
            .find(b => /^\s*(continue|ดำเนินการต่อ)\s*$/i.test((b.innerText || b.value || "").trim()));
          if (btn) { (btn.closest("button, a, [role=button]") || btn).click(); return true; }
          return false;
        });
        if (hit) { everClicked = true; log("  Clicked 'Continue'."); await sleep(2000); }
      }
    }
    const lp = loginPage();

    if (lp) {
      everClicked = true; // the user may log in manually, so any visit to the login page counts
      // Prefill credentials only into empty fields so manual typing is never overwritten
      for (const f of lp.frames()) {
        const fields = [
          ['input[name="tid"]', account.email],
          ['input[name="tpasswd"]', account.password],
        ];
        for (const [sel, val] of fields) {
          const loc = f.locator(sel).first();
          if (!val || !(await loc.count().catch(() => 0))) continue;
          if (!(await loc.inputValue({ timeout: 1000 }).catch(() => "x"))) {
            await loc.click({ timeout: 2000 }).catch(() => {});
            await loc.pressSequentially(val, { delay: 40, timeout: 5000 }).catch(() => {});
          }
        }
      }
      // Returns the field values once everything is filled (CAPTCHA is 5 characters), else null
      const sig = await ev(lp, () => {
        const btn = [...document.querySelectorAll("button")]
          .find(b => /^(log in|เข้าสู่ระบบ)$/i.test(b.innerText.trim()));
        const inputs = [...document.querySelectorAll("input")].filter(i => i.type !== "hidden");
        const captcha = document.querySelector('input[name="captcha"]') || inputs[inputs.length - 1];
        const filled = inputs.length > 0 && inputs.every(i => i.value.length > 0) && captcha.value.length >= 5;
        return btn && filled && !btn.disabled ? inputs.map(i => i.value).join("|") : null;
      });
      if (!sig) {
        clicked = false; // page reloaded (e.g. wrong CAPTCHA): wait for new input
        stableSince = 0;
        lastSig = null;
        if (!notified) {
          notified = true;
          process.stdout.write("\x07");
          log("  >> CAPTCHA/login fields required: type them in the browser. Waiting...");
        }
      } else {
        if (sig !== lastSig) { lastSig = sig; stableSince = Date.now(); }
        // Wait for the values to stay unchanged for 2s so the CAPTCHA can still be corrected
        if (!clicked && Date.now() - stableSince >= 2000) {
          const done = await ev(lp, () => {
            const btn = [...document.querySelectorAll("button")]
              .find(b => /^(log in|เข้าสู่ระบบ)$/i.test(b.innerText.trim()));
            if (btn && !btn.disabled) { btn.click(); return true; }
            return false;
          });
          if (done) {
            clicked = true;
            everClicked = true;
            if (notified) { notified = false; log("  >> All fields filled (CAPTCHA entered)."); }
            log("  Clicked 'Log in'.");
          }
        }
      }
    } else if (everClicked) {
      // Left the login page after we clicked Log in: let redirects/terms settle, then verify
      await sleep(3000);
      if (loginPage()) continue;
      const url = page.url();
      if (/today\.line\.me/.test(url) && !/agreement/.test(url)) {
        if (/[?&]code=/.test(url)) {
          // LIFF sometimes leaves the OAuth callback URL in place: reload the clean poll URL
          codeSince = codeSince || Date.now();
          if (Date.now() - codeSince > 6000) {
            codeSince = 0;
            await page.goto(url.split("?")[0], { waitUntil: "domcontentloaded" }).catch(() => {});
          }
        } else {
          await page.waitForLoadState("load").catch(() => {});
          const st = await pageState(page);
          const out = await isLoggedOut(page);
          if (Date.now() - lastDiag > 5000) { lastDiag = Date.now(); log(`  [check] state=${st} loginButtonVisible=${out}`); }
          if (st === "results" || (st !== "loading" && out === false)) return true;
        }
      }
    }
    await sleep(500);
  }
  return false;
}

async function readResults(page) {
  for (let i = 0; i < 75; i++) {
    const data = await ev(page, () => {
      const items = [...document.querySelectorAll(".pollResult-item")].map(el =>
        el.innerText.split("\n").map(s => s.trim()).filter(Boolean));
      const total = (document.body.innerText.match(/[\d.,]+K?\s*(?:คะแนน|points?)/i) || [])[0];
      return { items, total };
    });
    if (data && data.items.length && data.items.some(p => /[1-9]/.test(p.join("").replace(/\D/g, "")))) {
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
      Yours: parts.some(p => /^(ตัวเลือกของคุณ|ตัวเลือก|your (choice|vote|pick)s?)$/i.test(p)) || pattern.test(parts.join(" ")) ? "<--" : "",
    };
  });
  log(`  Total points: ${data.total ? data.total.replace(/(คะแนน|points?)/i, "").trim() : "n/a"}`);
  console.table(rows);
}

// One select-and-vote pass. Returns "voted", "results" (already shown), "needs-login", "failed" or "skip".
async function attemptVote(page, pollId, pattern) {
  await page.goto(BASE + pollId, { waitUntil: "domcontentloaded" });
  const state = await pageState(page);
  if (state === "results") return "results";
  if (state !== "form") { log("  Poll page did not load."); return "skip"; }
  if ((await isLoggedOut(page)) !== false) return "needs-login";

  const options = page.locator(".pollOption", { hasText: pattern });
  const count = await options.count();
  if (count !== 1) { log(`  Expected 1 option matching ${pattern}, found ${count}.`); return "skip"; }

  const label = (await options.first().innerText()).replace(/\s+/g, " ").trim();
  await options.first().click();
  const voteBtn = page.locator("button.pollForm-action-button");
  await page.waitForFunction(
    () => !document.querySelector("button.pollForm-action-button")?.disabled,
    null, { timeout: 5000 }
  ).catch(() => {});
  if (await voteBtn.isDisabled()) { log("  Vote button still disabled."); return "skip"; }

  await voteBtn.click();
  log(`  Voted for "${label}"`);

  // LINE may redirect (re-auth) or show the results/an error; tolerate navigations while waiting
  for (let i = 0; i < 100; i++) {
    if (/access\.line\.me/.test(page.url())) return "needs-login";
    const s = await ev(page, () => {
      const text = document.body.innerText;
      if (document.querySelector(".pollResult-item")) return "voted";
      if (/ไม่สามารถโหวตได้|unable to vote/i.test(text)) return "failed";
      if (/ต้องเข้าสู่ระบบ|must log in|need to log in/i.test(text)) return "needs-login";
      return "waiting";
    });
    if (s && s !== "waiting") return s;
    await sleep(300);
  }
  return "voted"; // outcome unclear; readResults decides what to report
}

async function votePoll(page, pollId, pattern) {
  log(`\n[${pollId}] ${BASE}${pollId}`);
  let retriedServerError = false;
  let outcome;

  for (let attempt = 0; attempt < 3; attempt++) {
    outcome = await attemptVote(page, pollId, pattern);
    if (outcome === "needs-login") {
      if (!(await login(page))) return log("  Login timed out. Skipping this poll.");
      continue;
    }
    if (outcome === "failed" && !retriedServerError) {
      // Server errors (e.g. HTTP 503) leave the vote uncounted: retry once
      retriedServerError = true;
      log("  Vote failed on LINE's side. Retrying once...");
      continue;
    }
    break;
  }

  if (outcome === "skip") { log("  Skipped."); return outcome; }
  if (outcome === "results") log("  This account already voted on this poll (results shown directly). Not voting again.");

  const data = await readResults(page);
  if (!data) { log("  Results not shown. Check the poll in the browser."); return outcome; }
  printResults(pattern, data);
  return outcome;
}

async function main(account) {
  const context = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false,
    viewport: { width: 1000, height: 900 },
  });
  const page = context.pages()[0] || (await context.newPage());

  try {
    // Log in first and wait for the user; no voting happens until login completes
    // Start from a fresh session so login always begins at the LINE login page
    await context.clearCookies();
    const firstId = Object.keys(POLLS)[0];
    await page.goto(BASE + firstId, { waitUntil: "domcontentloaded" });
    await ev(page, () => { localStorage.clear(); sessionStorage.clear(); });
    await page.reload({ waitUntil: "domcontentloaded" });
    await pageState(page);
    if ((await isLoggedOut(page)) !== false) {
      if (!(await login(page, account))) throw new Error("Login timed out. Nothing was voted.");
      log("  Logged in. Starting votes...");
    }

    const alreadyVoted = [];
    for (const [pollId, pattern] of Object.entries(POLLS)) {
      const outcome = await votePoll(page, pollId, pattern);
      if (outcome === "results") alreadyVoted.push(pollId);
    }
    log("\nAll polls processed.");
    if (alreadyVoted.length) {
      log(`\n!! WARNING: this account has already voted on ${alreadyVoted.length} of ${Object.keys(POLLS).length} polls (no new vote cast): ${alreadyVoted.join(", ")}`);
    }

    if (CLEAR_SESSION) {
      await context.clearCookies({ domain: "today.line.me" });
      await ev(page, () => { localStorage.clear(); sessionStorage.clear(); });
      log("Cleared today.line.me session (cookies + storage).");
    }
  } finally {
    await context.close();
  }
}

module.exports = { main };

if (require.main === module) {
  (async () => {
    // Accounts share one browser profile, so they must run one at a time
    for (const [i, account] of accounts.entries()) {
      log(`\n====== Started working on account #${i + 1} of ${accounts.length}, email: ${account.email} ======`);
      await main(account);
    }
  })().catch(err => {
    console.error(err);
    process.exit(1);
  });
}
