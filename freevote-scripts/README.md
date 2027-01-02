# Free Vote browser script

Runs the registration and voting flow at https://freevotetbo.com/ using
Playwright and a visible Chromium browser. This is a local script, separate
from the scheduled website-data fetcher.

**Running `npm run vote` submits real votes**, including final confirmation,
for the nominees configured in `freevote-nominee.json` in this directory.

## Setup

Use Node.js 22 or later. From the repository root:

```bash
cd freevote-scripts
npm ci
npx playwright install chromium
```

## Run

Put your email addresses in `email.json` in this directory, one per line:

```text
first@example.com
second@example.com
```

Despite the filename, the existing file uses plain lines. A JSON array of
email strings is also supported. `email.json` is git-ignored.

The script uses **one email per run**, defaulting to the first entry:

```bash
npm run vote
```

Choose another entry using a **1-based** index:

```bash
FREEVOTE_EMAIL_INDEX=2 npm run vote
```

An explicit email overrides the file and index:

```bash
FREEVOTE_EMAIL='your-email@example.com' npm run vote
```

The display name defaults to the part before `@`, with digits removed.
For example, `ExamplePerson123@example.com` produces `ExamplePerson`.
To override it:

```bash
FREEVOTE_EMAIL='your-email@example.com' \
FREEVOTE_DISPLAY_NAME='Your display name' \
npm run vote
```

The email must be valid and at most 200 characters. The display name must
contain 1-120 characters. Keep contact details and private voting links
out of committed files.


## What happens

1. Opens the homepage and fills the display name and email.
2. Submits registration and waits for the private voting page.
3. Selects each configured category and nominee, leaving the optional review blank.
4. Clicks final confirmation and checks the server response and updated category state.
5. Logs confirmed votes and closes the browser when finished.

Categories marked as already voted are skipped. Confirmed votes cannot
be changed. On an error, the script stops rather than automatically
resubmitting; check the voting page before rerunning. If a security check
appears, complete it manually in the visible browser. When a registration
or confirmation button is disabled, the script logs a message and waits
up to 10 seconds for it to become enabled, then continues automatically.
If it remains disabled, the script stops.
It does not click or bypass the human-verification widget. Other page
operations retain their 60-second timeout.

## Tests

```bash
npm test
```

Tests use mocked page interactions and do not register anyone or cast live
votes. They cover selection validation, display-name generation, nominee
matching, confirmation responses, and skipping already-voted categories.
