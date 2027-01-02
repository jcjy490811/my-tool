import fs from "node:fs/promises";
import { pathToFileURL } from "node:url";

const SITE_URL = "https://freevotetbo.com/";

// The site appends a trailing period to these labels after hydration
// (e.g. "Register and vote."), so both must stay optional here.
export const REGISTER_BUTTON_NAME = /^(Register and vote|ลงทะเบียนแล้วโหวต)\.?$/i;
export const CONFIRM_BUTTON_NAME = /^(Confirm vote for this category|ยืนยันการโหวตสาขานี้)\.?$/;

async function readEmailFile(readFile) {
  let text;
  try {
    text = await readFile(new URL("./email.json", import.meta.url), "utf8");
  } catch {
    throw new Error("Could not read email.json; create it or set FREEVOTE_EMAIL.");
  }
  let emails;
  if (text.trim().startsWith("[")) {
    try {
      emails = JSON.parse(text);
    } catch {
      throw new Error("Invalid JSON array in email.json.");
    }
  } else {
    emails = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  }
  if (!emails.length || emails.some(email => typeof email !== "string" ||
      !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim()) || email.trim().length > 200)) {
    throw new Error("email.json must contain email strings, one per line or in a JSON array.");
  }
  return emails.map(email => email.trim());
}

export async function readEmail(env = process.env, readFile = fs.readFile) {
  if (env.FREEVOTE_EMAIL?.trim()) return env.FREEVOTE_EMAIL.trim();
  const emails = await readEmailFile(readFile);
  const index = Number(env.FREEVOTE_EMAIL_INDEX ?? "1");
  if (!Number.isInteger(index) || index < 1 || index > emails.length) {
    throw new Error(`FREEVOTE_EMAIL_INDEX must be between 1 and ${emails.length}.`);
  }
  return emails[index - 1];
}

// Returns every email to process this run, each paired with its 1-based
// position in email.json (used to keep a stable, per-email Chrome profile).
// FREEVOTE_EMAIL or FREEVOTE_EMAIL_INDEX restrict the run to a single email.
export async function readEmailList(env = process.env, readFile = fs.readFile) {
  if (env.FREEVOTE_EMAIL?.trim()) return [{ email: env.FREEVOTE_EMAIL.trim(), index: 1 }];
  const emails = await readEmailFile(readFile);
  if (env.FREEVOTE_EMAIL_INDEX != null) {
    const index = Number(env.FREEVOTE_EMAIL_INDEX);
    if (!Number.isInteger(index) || index < 1 || index > emails.length) {
      throw new Error(`FREEVOTE_EMAIL_INDEX must be between 1 and ${emails.length}.`);
    }
    return [{ email: emails[index - 1], index }];
  }
  return emails.map((email, i) => ({ email, index: i + 1 }));
}

export function displayNameFromEmail(email) {
  const name = email.split("@")[0].replace(/\d/g, "").trim();
  if (!name || name.length > 120) {
    throw new Error("Provide a display name between 1 and 120 characters.");
  }
  return name;
}

export function validateChoices(choices) {
  const entries = Object.entries(choices);
  if (!entries.length) throw new Error("No category selections configured.");
  return entries.map(([code, choice]) => {
    if (choice.nominees?.length !== 1) {
      throw new Error(`Expected one nominee in a tracked category: ${code}`);
    }
    const selected = choice.nominees[0];
    if (!selected.id || !selected.name || !selected.nameTh) {
      throw new Error(`Invalid nominee selection for ${code}`);
    }
    return { code, ...selected };
  });
}

export async function waitForSubmission(page, button, timeout = 10 * 1000) {
  await button.waitFor({ state: "visible" });
  if (await button.isEnabled()) return;
  const deadline = Date.now() + timeout;
  while (!(await button.isEnabled())) {
    if (Date.now() >= deadline) {
      throw new Error("Submission is still disabled. Complete the human-verification check before rerunning.");
    }
    await page.waitForTimeout(1000);
  }
}

export async function register(page, email, displayName) {
  await page.goto(SITE_URL, { waitUntil: "domcontentloaded" });
  await page.mouse.move(200, 300);

  const nameField = page.getByPlaceholder(/^(Display name|ชื่อที่ใช้แสดง)$/);
  const emailField = page.getByPlaceholder(/^(Email or phone number|อีเมลหรือเบอร์โทร)$/);
  await nameField.fill(displayName);
  await emailField.fill(email);

  const submit = page.getByRole("button", { name: REGISTER_BUTTON_NAME });
  await waitForSubmission(page, submit);

  // The verification widget can reset the form fields while waiting above;
  // re-fill anything that came back empty before submitting.
  if (!(await nameField.inputValue())) await nameField.fill(displayName);
  if (!(await emailField.inputValue())) await emailField.fill(email);

  await submit.click();

  // The site refuses to reissue a link for an email already registered on a
  // different device, and shows this error instead of navigating anywhere.
  const alreadyRegisteredElsewhere = page.getByText(/ลิงก์โหวตถูกออกให้แล้ว/);
  const outcome = await Promise.race([
    page.waitForURL(url => url.origin === new URL(SITE_URL).origin &&
      /^\/vote\/[^/]+$/.test(url.pathname)).then(() => "navigated"),
    alreadyRegisteredElsewhere.waitFor({ state: "visible" }).then(() => "already-registered-elsewhere")
  ]);
  if (outcome === "already-registered-elsewhere") {
    console.log(`Skipping ${email}: already registered on a different device; needs the original link or a new one from the site team.`);
    return false;
  }
  await page.locator("#ballot-category").waitFor();
  return true;
}

export async function castVotes(page, selections) {
  for (const selected of selections) {
    const category = page.locator("#ballot-category");
    const option = category.locator("option");
    const voted = await option.evaluateAll((options, code) => {
      const match = options.find(o => o.value === code);
      if (!match) throw new Error(`Category not available: ${code}`);
      return match.disabled;
    }, selected.code);
    if (voted) {
      console.log(`Already voted: ${selected.code}; skipping.`);
      continue;
    }
    await category.selectOption(selected.code);
    const escaped = selected.nameTh.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    await page.getByRole("button", {
      name: new RegExp(`^\\d+\\s*${escaped}$`)
    }).click();
    const confirm = page.getByRole("button", { name: CONFIRM_BUTTON_NAME });
    await waitForSubmission(page, confirm);
    const [response] = await Promise.all([
      page.waitForResponse(response =>
        response.url() === `${SITE_URL}api/public-routes/vote` &&
        response.request().method() === "POST"),
      confirm.click()
    ]);
    const result = await response.json();
    if (!response.ok() || !result.ok || result.category_code !== selected.code) {
      throw new Error(`Vote not confirmed for ${selected.code}: ${result.code || response.status()}`);
    }
    await page.waitForFunction(code => {
      const option = Array.from(document.querySelectorAll("#ballot-category option"))
        .find(o => o.value === code);
      return option?.disabled === true;
    }, selected.code);
    console.log(`Vote confirmed: ${selected.code} - ${selected.name}`);
  }
}

async function processEmail(email, index, displayName, selections) {
  // const { chromium } = await import("playwright");
  // const { chromium } = await import("patchright");
  const patchrightMod = await import("patchright");
  const chromium = patchrightMod.chromium || patchrightMod.default?.chromium;
  
  // A separate persistent profile per email keeps each voter's registration
  // state and verification session from clobbering another's.
  const context = await chromium.launchPersistentContext(`./chrome_profile/email-${index}`, {
    channel: "chrome",
    headless: false,
    noViewport: true,
  });

  try {
    // Persistent contexts open with a default tab; reuse it instead of opening a blank one
    const page = context.pages()[0] || (await context.newPage());
    page.setDefaultTimeout(30000);

    const registered = await register(page, email, displayName);
    if (registered) await castVotes(page, selections);
  } finally {
    await context.close();
  }
}

async function main() {
  const entries = await readEmailList();
  const readJSON = async path => JSON.parse(await fs.readFile(new URL(path, import.meta.url), "utf8"));
  const selections = validateChoices(await readJSON("./freevote-nominee.json"));
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

  let failures = 0;
  for (let i = 0; i < entries.length; i++) {
    const { email, index } = entries[i];
    if (!email || email.length > 200 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      console.error(`Skipping email #${index}: invalid email address.`);
      failures++;
      continue;
    }
    const displayName = process.env.FREEVOTE_DISPLAY_NAME || displayNameFromEmail(email);
    if (!displayName.trim() || displayName.length > 120) {
      console.error(`Skipping email #${index}: invalid display name.`);
      failures++;
      continue;
    }
    if (entries.length > 1) console.log(`=== Processing email #${index} of ${entries.length} ===`);
    try {
      await processEmail(email, index, displayName, selections);
    } catch (error) {
      const message = error.message.replace(/https:\/\/freevotetbo\.com\/vote\/[^\s"'<>]+/g, "[private voting link]");
      console.error(`Voting stopped for email #${index}: ${message}`);
      failures++;
    }
    // Space out requests to freevotetbo.com's vote API to avoid rate_limited responses.
    if (i < entries.length - 1) await sleep(5000);
  }
  if (failures) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    const message = error.message.replace(/https:\/\/freevotetbo\.com\/vote\/[^\s"'<>]+/g, "[private voting link]");
    console.error(`Voting stopped: ${message}`);
    process.exitCode = 1;
  });
}
