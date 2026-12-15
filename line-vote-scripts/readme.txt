LINE TODAY poll voting script
=============================

Votes once on 7 LINE TODAY polls (poll IDs and the option to pick are in the
POLLS constant at the top of line-vote.js). It opens a real Chromium window,
waits for you to log in, then votes and prints the top-3 results per poll.

Requirements
------------
- Node.js 18+ (tested with v20) and npm
- Internet access (Playwright downloads Chromium on first install)

Setup (Mac and Windows)
-----------------------
line-vote.js is a single file. Copy it into any empty folder, then in that
folder run:
     npm init -y
     npm install playwright
     npx playwright install chromium

Install Node.js first if "node -v" does not print v18 or newer:

  Mac:      brew install node        (or the installer from https://nodejs.org)
  Windows:  winget install OpenJS.NodeJS.LTS
            (or the LTS installer from https://nodejs.org, tick "Add to PATH")
            Close and reopen the terminal afterwards so the PATH updates.

Windows note: if PowerShell says "running scripts is disabled", run once:
     Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
or use Command Prompt (cmd) instead.

Run
---
  node line-vote.js          (same command on Mac and Windows)
The browser profile (.line-profile/) is created next to the script.
