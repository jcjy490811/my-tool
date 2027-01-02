import assert from "node:assert/strict";
import test from "node:test";
import { castVotes, displayNameFromEmail, readEmail, validateChoices, waitForSubmission } from "./vote.js";

test("waits for manual verification without interacting with the check", async () => {
  let checks = 0;
  let waits = 0;
  await waitForSubmission({ waitForTimeout: async () => { waits++; } }, {
    waitFor: async () => {},
    isEnabled: async () => ++checks >= 4
  });
  assert.equal(waits, 2);
});

test("does not wait for an enabled button and fails if verification times out", async () => {
  await waitForSubmission({}, { waitFor: async () => {}, isEnabled: async () => true });
  await assert.rejects(waitForSubmission({}, {
    waitFor: async () => {},
    isEnabled: async () => false
  }, 0), /still disabled/);
});

test("reads one entry from newline-separated or JSON email lists", async () => {
  const read = async () => "first@example.com\r\n\r\nsecond@example.com\n";
  assert.equal(await readEmail({}, read), "first@example.com");
  assert.equal(await readEmail({ FREEVOTE_EMAIL_INDEX: "2" }, read), "second@example.com");
  assert.equal(await readEmail({}, async () => '["first@example.com"]'), "first@example.com");
  assert.equal(await readEmail({ FREEVOTE_EMAIL: " override@example.com " }, () => {
    throw new Error("File should not be read");
  }), "override@example.com");
});

test("rejects invalid email lists and out-of-range selections", async () => {
  const read = async () => "first@example.com";
  for (const index of ["0", "2", "1.5", "invalid"]) {
    await assert.rejects(readEmail({ FREEVOTE_EMAIL_INDEX: index }, read), /FREEVOTE_EMAIL_INDEX/);
  }
  for (const text of ["", "not an email", "[", "[123]"]) {
    await assert.rejects(readEmail({}, async () => text), /email.json/);
  }
  await assert.rejects(readEmail({}, async () => { throw new Error("missing"); }), /Could not read/);
});

test("derives display name without digits and rejects an empty result", () => {
  assert.equal(displayNameFromEmail("ExamplePerson123@example.com"), "ExamplePerson");
  assert.throws(() => displayNameFromEmail("123@example.com"));
});

test("validates each selection against its category and nominee map", () => {
  const nominee = { id: "a", name: "Example", nameTh: "Example Thai" };
  const choices = { category: { nominees: [nominee] } };
  const categories = { category: {} };
  const map = { category: { nominees: [nominee] } };
  assert.deepEqual(validateChoices(choices, categories, map), [{ code: "category", ...nominee }]);
  assert.throws(() => validateChoices(choices, {}, map));
  assert.throws(() => validateChoices(choices, categories, { category: { nominees: [] } }));
  assert.throws(() => validateChoices({ category: { nominees: [nominee, nominee] } }, categories, map));
});

function mockPage(result, disabled = false) {
  const clicks = [];
  const options = [{ value: "category", disabled }];
  const page = {
    locator: () => ({
      locator: () => ({ evaluateAll: (fn, code) => fn(options, code) }),
      selectOption: async value => clicks.push(`category:${value}`)
    }),
    getByRole: (_, { name }) => ({
      waitFor: async () => {},
      isEnabled: async () => true,
      click: async () => {
        clicks.push(name);
        if (String(name).includes("Confirm")) options[0].disabled = true;
      }
    }),
    waitForResponse: async predicate => {
      const response = {
        url: () => "https://freevotetbo.com/api/public-routes/vote",
        request: () => ({ method: () => "POST" }),
        ok: () => true,
        status: () => 200,
        json: async () => result
      };
      assert.equal(predicate(response), true);
      return response;
    },
    waitForFunction: async () => assert.equal(options[0].disabled, true)
  };
  return { page, clicks };
}

const selection = [{ code: "category", name: "Example", nameTh: "Example (Thai)" }];

test("selects the exact nominee, confirms once, and checks success", async () => {
  const { page, clicks } = mockPage({ ok: true, category_code: "category" });
  await castVotes(page, selection);
  assert.equal(clicks.length, 3);
  assert.equal(clicks[1].test("1Example (Thai)"), true);
  assert.equal(clicks[1].test("1Other Example (Thai)"), false);
});

test("skips previously voted categories without submitting", async () => {
  const { page, clicks } = mockPage({}, true);
  await castVotes(page, selection);
  assert.deepEqual(clicks, []);
});

test("stops on rejected or mismatched vote responses", async () => {
  for (const result of [{ ok: false, code: "rejected" }, { ok: true, category_code: "other" }]) {
    const { page } = mockPage(result);
    await assert.rejects(castVotes(page, selection), /Vote not confirmed/);
  }
});
