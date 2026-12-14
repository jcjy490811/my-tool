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
