LINE TODAY poll voting script
=============================

Votes once on 7 LINE TODAY polls (poll IDs and the option to pick are in the
POLLS constant at the top of line-vote.js). It opens a real Chromium window,
waits for you to log in, then votes and prints the top-3 results per poll.

Requirements
------------
- Node.js 18+ (tested with v20)
- Internet access (Playwright downloads Chromium on first install)

Install
-------
  cd line-vote-scripts
  npm install
  npx playwright install chromium

Run
---
  node line-vote.js

What happens
------------
1. All cookies/storage are cleared, so login always starts fresh.
2. The first poll opens and the script goes to the LINE login page.
3. YOU type the email, password and CAPTCHA. The script clicks "Log in" once all
   fields are filled, then clicks "Continue" on the follow-up screen.
   (The CAPTCHA is never read or solved by the script.)
4. Each poll is voted on. If a poll already shows results, this account has voted
   already: it is logged, skipped, and listed in a warning at the end.
5. The today.line.me session is cleared at the end (CLEAR_SESSION = true).

Use from another script
-----------------------
  const { main } = require("./line-vote.js");
  await main();

Configuration (top of line-vote.js)
-----------------------------------
- POLLS          poll ID -> regex of the option to pick (Thai and English names)
- CLEAR_SESSION  true/false: clear the session after all polls
- LOGIN_TIMEOUT_MS  how long to wait for you to log in (default 10 minutes)

Notes
-----
- Each poll allows one vote per day per account.
- Use only with your own account and in line with LINE's terms.
- .line-profile/ (browser profile) and node_modules/ are git-ignored.
