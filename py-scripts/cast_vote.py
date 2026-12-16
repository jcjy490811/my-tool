"""
Cast-Voting-V2.html 批量投票工具

读取 results.txt（格式：email----password----code），对每个账号依次：
  1) 填入 email / password，点击 Registry，等待 #authStatus 返回 ok
  2) 填入验证码(code)，点击 Verify，等待 #authStatus 返回 ok
  3) 点击 Login & Get Token，等待 #authStatus 返回 ok
  4) 点击 Submit All，等待提交完成

用法：
    python cast_vote.py
    python cast_vote.py --headless       # 不显示浏览器窗口
    python cast_vote.py --results other.txt
"""
import argparse
import os
import time

from patchright.sync_api import sync_playwright

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
RESULTS_FILE = os.path.join(BASE_DIR, "results.txt")
HTML_FILE = os.path.join(BASE_DIR, "Cast-Voting-V2.html")


def load_results(path):
    """解析 results.txt，跳过 NO_CODE_FOUND / 格式不对的行。"""
    accounts = []
    if not os.path.exists(path):
        print(f"[Error] 未找到 {path}")
        return accounts
    with open(path, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            parts = line.split("----")
            if len(parts) < 3:
                continue
            email, password, code = parts[0].strip(), parts[1].strip(), parts[2].strip()
            if not code or code == "NO_CODE_FOUND":
                print(f"[SKIP] {email} 没有可用的验证码，跳过")
                continue
            accounts.append((email, password, code))
    return accounts


def wait_for_auth_result(page, timeout_ms=30000):
    """等待 #authStatus 的 class 变为 ok 或 err，返回 (是否成功, 文本)。"""
    page.wait_for_function(
        """() => {
            const el = document.getElementById('authStatus');
            return !!el && (el.classList.contains('ok') || el.classList.contains('err'));
        }""",
        timeout=timeout_ms,
    )
    el = page.locator("#authStatus")
    text = (el.inner_text() or "").strip()
    classes = (el.get_attribute("class") or "").split()
    is_ok = "ok" in classes
    return is_ok, text


def wait_for_submit_all_complete(page, timeout_ms=120000):
    """点击 Submit All 后，等待按钮重新回到可用状态（整个提交循环结束）。"""
    try:
        page.wait_for_function(
            "() => document.getElementById('submitAllBtn').disabled === true",
            timeout=5000,
        )
    except Exception:
        pass  # 点击和禁用之间可能非常快，容忍没捕捉到这一瞬间
    page.wait_for_function(
        "() => document.getElementById('submitAllBtn').disabled === false",
        timeout=timeout_ms,
    )


def process_account(page, email, password, code, tag):
    page.goto(f"file://{HTML_FILE}", wait_until="load")

    page.fill("#email", email)
    page.fill("#password", password)

    print(f"{tag} 点击 Registry...")
    page.click("#registryBtn")
    ok, text = wait_for_auth_result(page)
    print(f"{tag} Registry -> {'OK' if ok else 'FAIL'} | {text}")
    if not ok:
        return False, f"Registry failed: {text}"

    page.fill("#otpcode", code)
    print(f"{tag} 点击 Verify...")
    page.click("#verifyBtn")
    ok, text = wait_for_auth_result(page)
    print(f"{tag} Verify -> {'OK' if ok else 'FAIL'} | {text}")
    if not ok:
        return False, f"Verify failed: {text}"

    print(f"{tag} 点击 Login...")
    page.click("#loginBtn")
    ok, text = wait_for_auth_result(page)
    print(f"{tag} Login -> {'OK' if ok else 'FAIL'} | {text}")
    if not ok:
        return False, f"Login failed: {text}"

    print(f"{tag} 点击 Submit All...")
    page.click("#submitAllBtn")
    wait_for_submit_all_complete(page)
    print(f"{tag} Submit All 完成")
    return True, "Submitted"


def main():
    parser = argparse.ArgumentParser(description="批量驱动 Cast-Voting-V2.html 完成注册/验证/登录/投票")
    parser.add_argument("--results", default=RESULTS_FILE, help="results.txt 路径")
    parser.add_argument("--headless", action="store_true", help="无头模式运行浏览器")
    args = parser.parse_args()

    accounts = load_results(args.results)
    if not accounts:
        print("没有可用账号，退出。")
        return

    total = len(accounts)
    succeeded, failed = [], []

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=args.headless)
        for idx, (email, password, code) in enumerate(accounts, 1):
            tag = f"[{idx}/{total}] {email}"
            context = browser.new_context()
            page = context.new_page()
            try:
                ok, detail = process_account(page, email, password, code, tag)
                if ok:
                    succeeded.append(email)
                else:
                    failed.append((email, detail))
            except Exception as e:
                print(f"{tag} [ERROR] {e}")
                failed.append((email, str(e)))
            finally:
                context.close()
            time.sleep(1)
        browser.close()

    print("\n=== 完成 ===")
    print(f"成功: {len(succeeded)}/{total}")
    print(f"失败: {len(failed)}/{total}")
    if failed:
        print("--- 失败明细 ---")
        for email, reason in failed:
            print(f"  {email} | {reason}")


if __name__ == "__main__":
    main()
