
const { chromium } = require('playwright');
const path = require('path');
const { pathToFileURL } = require('url');

const accounts = require('./email.json');
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

// Read Outlook verification email
async function getOutlookCode(browser, email, password) {
  const context = await browser.newContext();
  const page = await context.newPage();
  
  try {

    const page = await context.newPage();

    await page.goto('https://login.live.com/', { waitUntil: 'domcontentloaded' });

    console.log('Navigation successful:', page.url());

    await page.locator('#usernameEntry').fill(email);

    const subButton = page.locator('button[data-testid="primaryButton"]');
    await subButton.click();
    await sleep(2000); 
    
    await page.fill('input[type="password"]', password);
    
    const subButton2 = page.locator('button[data-testid="primaryButton"]');
    await subButton2.click();
    
    // Wait for login redirects to finish (lands on account.microsoft.com)
    await page.waitForURL(/account\.microsoft\.com|outlook\.live\.com|login\.live\.com\/ppsecure/, { timeout: 30000 }).catch(() => {});
    await page.waitForLoadState('load').catch(() => {});
    await sleep(3000);
    // Dismiss "Stay signed in?" prompt if present
    const decline = page.locator('#declineButton, button[data-testid="secondaryButton"]').first();
    if (await decline.isVisible().catch(() => false)) {
      await decline.click();
      await sleep(1500);
    }

    // Go straight to the mailbox instead of the account page
    for (let i = 0; i < 3; i++) {
      try {
        await page.goto('https://outlook.live.com/mail/0/inbox', { waitUntil: 'domcontentloaded' });
        break;
      } catch (e) {
        if (i === 2 || !/interrupted/i.test(e.message)) throw e;
        await sleep(3000);
      }
    }
    await page.waitForSelector('div[role="option"]', { timeout: 60000 });
    console.log(`[${email}] 登录成功，正在查找最新邮件...`);

    // Open newest message and read the reading pane
    await page.locator('div[role="option"]').first().click();
    await sleep(3000);

    const paneText = await page.locator('div[role="main"]').innerText().catch(() => '');

    // Prefer the code right after "verification code" text; ignore digits that belong to the username
    const username = email.split('@')[0].replace(/\D/g, '');
    const cleaned = paneText.split(username).join(' ');
    const match =
      cleaned.match(/verification code[\s\S]{0,200}?(?<![\w@.])(\d{6})(?![\w@])/i) ||
      cleaned.match(/(?<![\w@.])(\d{6})(?![\w@])/);
    
    if (match && match[1]) {
      console.log(`[${email}] 成功获取验证码: ${match[1]}`);
      return match[1];
    } else {
      console.log(`[${email}] 未能提取到验证码，可能需要开启“无痕模式”或手动排查。`);
      return null;
    }
  } catch (error) {
    console.error(`[${email}] 获取验证码失败:`, error.message);
    return null;
  } finally {
    await context.close(); 
  }
}

async function main() {
  const browser = await chromium.launch({
    headless: false
  });

  const page = await browser.newPage();

  try {
    const htmlPath = path.resolve(__dirname, 'Cast-Voting-V3.html');
    const localUrl = pathToFileURL(htmlPath).href;

    for (let i = 0; i < accounts.length; i++) {
      const account = accounts[i];

      console.log(
        `\n====== 开始处理第 ${i + 1} 个账号: ${account.email} ======`
      );

      try {
        if (!account.email || !account.password) {
          throw new Error('请配置 TEST_EMAIL 和 TEST_PASSWORD');
        }

        // 1. Open local HTML
        await page.goto(localUrl, {
          waitUntil: 'load'
        });

        console.log('本地 HTML 加载成功。');

        // 2. Check required elements
        const selectors = [
          '#email',
          '#password',
          '#registryBtn',
          '#otpcode',
          '#verifyBtn',
          '#loginBtn',
          '#authStatus',
          '#refreshStatsBtn',
          '#submitAllBtn',
          '#navLinks',
          '#app'
        ];

        for (const selector of selectors) {
          await page.locator(selector).waitFor({
            state: 'attached',
            timeout: 10000
          });
        }

        console.log('页面元素检查完成。');

        // 3. Fill account information
        await page.locator('#email').fill(account.email);
        await page.locator('#password').fill(account.password);

        // 4. Start automation
        // await page.locator('#startBtn').click();

        console.log('Run Automation clicked.');

        // 5. Register
        await page.locator('#registryBtn').click();

        console.log(
          `[${account.email}] 已点击 Registry，等待验证码邮件...`
        );

        await sleep(5000);

        // 6. Read Outlook code
        const code = await getOutlookCode(
          browser,
          account.email,
          account.password
        );

        if (!code) {
          console.log(
            `[${account.email}] 未获取到验证码，停止本次测试。`
          );
          continue;
        }

        // 7. Enter verification code
        await page.locator('#otpcode').fill(code);

        // 8. Verify
        await page.locator('#verifyBtn').click();
        await sleep(3000);
        console.log('Verification submitted.');

        // 9. Login and get token
        await page.locator('#loginBtn').click();
        await sleep(3000);

        // 10. Check authentication status
        const status = await page.locator('#authStatus').innerText();

        console.log(
          `[${account.email}] Authentication status: ${status}`
        );

        // 11. Submit
        await page.locator('#submitAllBtn').click();

        const SEL = 'span.status.ok:not(#authStatus), span.status.err:not(#authStatus)';

        await page.waitForFunction(
          (sel) => document.querySelectorAll(sel).length >= 8,
          SEL,
          { timeout: 30000 }
        );

        const ok = await page.locator('span.status.ok:not(#authStatus)').count();
        const err = await page.locator('span.status.err:not(#authStatus)').count();
        console.log(`投票成功 OK: ${ok}, 投票失败 ERR: ${err}`);

        console.log('投票完成!!!!!');
        console.log(
          `[${account.email}] 本地页面自动化测试完成。`
        );

      } catch (err) {
        console.error(
          `[${account.email}] 流程出错:`,err.message);

        await page.screenshot({
          path: 'test-error.png',
          fullPage: true
        });
      }
    }

    console.log('\n所有测试处理完毕！');

  } finally {
    await browser.close();
  }
}

main();
