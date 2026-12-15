LINE TODAY poll voting script
=============================

Votes once on 7 LINE TODAY polls (poll IDs and the option to pick are in the
POLLS constant at the top of line-vote.js). It opens a real Chromium window,
waits for you to log in, then votes and prints the top-3 results per poll.

Requirements
------------
- Node.js 18+ (tested with v20) and npm
- Git (to clone the repo)
- Internet access (Playwright downloads Chromium on first install)

Install on Mac
--------------
1. Install Homebrew if you don't have it (https://brew.sh), then:
     brew install node git
   (or install Node.js from https://nodejs.org)
2. Get the code and install dependencies:
     git clone https://github.com/jcjy490811/my-tool.git
     cd my-tool/line-vote-scripts
     npm install
     npx playwright install chromium
3. Check:  node -v   (should print v18 or newer)

Install on Windows
------------------
1. Install Node.js (LTS) from https://nodejs.org, tick "Add to PATH".
   Install Git from https://git-scm.com/download/win.
   Or in PowerShell with winget:
     winget install OpenJS.NodeJS.LTS
     winget install Git.Git
   Then close and reopen PowerShell so the PATH updates.
2. Get the code and install dependencies (PowerShell or Command Prompt):
     git clone https://github.com/jcjy490811/my-tool.git
     cd my-tool\line-vote-scripts
     npm install
     npx playwright install chromium
3. Check:  node -v   (should print v18 or newer)
   If PowerShell blocks npm/npx scripts ("running scripts is disabled"), run once:
     Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
   or use Command Prompt (cmd) instead.

Run
---
  node line-vote.js          (same command on Mac and Windows)
