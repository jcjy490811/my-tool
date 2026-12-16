"""
一体化脚本：read_emails + extract_codes 合并版

适用场景：你已经有 refresh token 文件（如 accounts_group.txt，
格式为 email----password----client_id----refresh_token，直接从读邮件开始。

  1) step2_read_emails()        读取 token 文件（默认 accounts_group.txt），写入 exported_emails.txt
  2) step3_extract_codes()      读取 exported_emails.txt，写入 results.txt（email----password----code）

用法：
    python all_in_one_no_token.py
    python all_in_one_no_token.py --tokens-file xxx.txt
    python all_in_one_no_token.py --only-codes      # 只跑第 2 步，从已有 exported_emails.txt 开始

输入文件说明：
  默认读取 accounts_group.txt。请将它放在运行脚本时所在的目录（通常就是脚本所在目录），
  并从该目录运行脚本；如果文件在其他位置，请用 --tokens-file 指定路径。

运行环境准备：
  macOS:
    1. 安装 Python 3（https://www.python.org/downloads/，或使用 Homebrew：brew install python）。
    2. 在终端确认安装：python3 --version
    3. 在脚本目录创建并启用虚拟环境：
       python3 -m venv .venv
       source .venv/bin/activate
    4. 安装依赖：python -m pip install requests
    5. 运行脚本：python all_in_one_no_token.py

  Windows (PowerShell):
    1. 从 https://www.python.org/downloads/ 安装 Python 3，并勾选 “Add python.exe to PATH”。
    2. 在 PowerShell 确认安装：py --version
    3. 在脚本目录创建并启用虚拟环境：
       py -m venv .venv
       .\\.venv\\Scripts\\Activate.ps1
    4. 安装依赖：python -m pip install requests
    5. 运行脚本：python all_in_one_no_token.py

  若不想启用虚拟环境，可用对应的 Python 命令运行 pip 和脚本。
"""
import argparse
import html
import imaplib
import email
import re
from email.header import decode_header

import requests

# ============================================================
# Step 1 (read_emails，原 read_emails.py)
# ============================================================
RE_TOKEN_URL = "https://login.microsoftonline." + "com/common/oauth2/v2.0/token"
IMAP_HOST = "outlook.office365." + "com"
RE_EXPORT_FILE = "exported_emails.txt"
RE_SUBJECT_FILTER = "TBO AWARDS Official"


def decode_str(s):
    if not s:
        return ""
    parts = decode_header(s)
    result = []
    for part, encoding in parts:
        if isinstance(part, bytes):
            result.append(part.decode(encoding or "utf-8", errors="ignore"))
        else:
            result.append(part)
    return "".join(result)


def get_access_token(client_id, refresh_token):
    resp = requests.post(
        RE_TOKEN_URL,
        data={
            "client_id": client_id,
            "grant_type": "refresh_token",
            "refresh_token": refresh_token,
        },
        proxies={"http": None, "https": None},
        timeout=20,
    )
    return resp.json().get("access_token")


def fetch_latest_emails(user_email, access_token, limit=3, subject_filter=RE_SUBJECT_FILTER):
    auth_string = f"user={user_email}\x01auth=Bearer {access_token}\x01\x01"
    mail = imaplib.IMAP4_SSL(IMAP_HOST, 993)
    mail.authenticate("XOAUTH2", lambda x: auth_string.encode("utf-8"))
    mail.select("INBOX")

    # Only look at emails whose subject contains subject_filter (e.g. the
    # real verification mail), so unrelated Microsoft account notifications
    # don't get picked up as the "latest" email.
    if subject_filter:
        _, messages = mail.search(None, f'(SUBJECT "{subject_filter}")')
    else:
        _, messages = mail.search(None, "ALL")
    mail_ids = messages[0].split()
    latest_ids = mail_ids[-limit:] if len(mail_ids) >= limit else mail_ids

    results = []
    for m_id in reversed(latest_ids):
        _, msg_data = mail.fetch(m_id, "(RFC822)")
        for response_part in msg_data:
            if isinstance(response_part, tuple):
                msg = email.message_from_bytes(response_part[1])
                subject = decode_str(msg["Subject"])
                sender = decode_str(msg["From"])
                date = msg["Date"]
                body = ""
                if msg.is_multipart():
                    for part in msg.walk():
                        if part.get_content_type() == "text/plain":
                            payload = part.get_payload(decode=True)
                            if payload:
                                body = payload.decode("utf-8", errors="ignore")
                            break
                else:
                    payload = msg.get_payload(decode=True)
                    if payload:
                        body = payload.decode("utf-8", errors="ignore")
                results.append(
                    f"Date: {date}\nFrom: {sender}\nSubject: {subject}\nBody:\n{body.strip()}\n"
                    + "-" * 40
                )
    mail.logout()
    return results


def step_read_emails(tokens_file):
    with open(tokens_file, "r", encoding="utf-8") as f:
        lines = [line.strip() for line in f if line.strip()]

    with open(RE_EXPORT_FILE, "w", encoding="utf-8") as out:
        for line in lines:
            parts = line.split("----")
            if len(parts) < 4:
                continue
            user_email, password, client_id, refresh_token = parts[:4]
            print(f"Checking {user_email}...")
            try:
                access_token = get_access_token(client_id, refresh_token)
                if not access_token:
                    print(f"  [FAIL] Could not refresh access token for {user_email}")
                    continue
                emails = fetch_latest_emails(user_email, access_token, limit=3)
                out.write(f"=== ACCOUNT: {user_email}----{password} ===\n")
                out.write("\n".join(emails) if emails else "No emails found.\n")
                out.write("\n\n")
                print(f"  [OK] Exported {len(emails)} emails.")
            except Exception as e:
                print(f"  [ERROR] {user_email}: {e}")

    print(f"\nDone! All emails exported to {RE_EXPORT_FILE}")


# ============================================================
# Step 2 (extract_codes，原 extract_codes.py)
# ============================================================
EC_INPUT_FILE = "exported_emails.txt"
EC_OUTPUT_FILE = "results.txt"


def extract_code_from_body(raw_body):
    # Remove <style> and <script> blocks so CSS values don't interfere
    cleaned = re.sub(
        r"<(style|script)[^>]*>.*?</\1>", " ", raw_body, flags=re.DOTALL | re.IGNORECASE
    )
    # Strip all HTML tags and unescape HTML entities
    text = html.unescape(re.sub(r"<[^>]+>", " ", cleaned))
    # Collapse whitespace
    text = re.sub(r"\s+", " ", text).strip()

    # Prefer a 6-digit number appearing near "verification code", fallback to any standalone 6-digit number
    match = re.search(
        r"verification code[^0-9]{0,50}\b(\d{6})\b", text, flags=re.IGNORECASE
    )
    if not match:
        match = re.search(r"\b(\d{6})\b", text)
    return match.group(1) if match else ""


def step_extract_codes():
    with open(EC_INPUT_FILE, "r", encoding="utf-8") as f:
        content = f.read()

    # Split content by each account block
    account_blocks = re.split(r"=== ACCOUNT:\s*(.+?)\s*===", content)

    results = []
    # account_blocks[1], [3], [5]... are "email----password" headers;, [4], [6]... are their email blocks
    for i in range(1, len(account_blocks), 2):
        account_header = account_blocks[i].strip()
        user_email, _, password = account_header.partition("----")
        emails_section = account_blocks[i + 1]

        # Split individual emails inside this account's section
        individual_emails = emails_section.split("-" * 40)
        found_code = ""

        for msg in individual_emails:
            if "Body:" in msg:
                body_part = msg.split("Body:", 1)[1]
                code = extract_code_from_body(body_part)
                if code:
                    found_code = code
                    break  # Stop at the newest email that contains a code

        if found_code:
            results.append(f"{user_email}----{password}----{found_code}")
            print(f"[OK] {user_email} -> {found_code}")
        else:
            results.append(f"{user_email}----{password}----NO_CODE_FOUND")
            print(f"[WARN] {user_email} -> No code found")

    with open(EC_OUTPUT_FILE, "w", encoding="utf-8") as out:
        out.write("\n".join(results) + ("\n" if results else ""))

    print(f"\nDone! Extracted {len(results)} accounts to {EC_OUTPUT_FILE}")


# ============================================================
# Pipeline 入口：依次运行两个步骤（跳过获取 refresh token）
# ============================================================

def parse_args():
    parser = argparse.ArgumentParser(
        description="合并执行 read_emails -> extract_codes（跳过 get_refresh_token）"
    )
    parser.add_argument(
        "--tokens-file", default="accounts_group.txt",
        help="已有 refresh token 的文件路径，格式 email----password----client_id----refresh_token"
             "（默认 accounts_group.txt，可传入如 xxx.txt）",
    )
    parser.add_argument(
        "--only-codes", action="store_true",
        help="只执行提取验证码这一步，使用已有的 exported_emails.txt",
    )
    return parser.parse_args()


def main():
    args = parse_args()

    if not args.only_codes:
        print("=" * 60)
        print(f"[Step 1/2] 读取邮件 (read_emails) <- {args.tokens_file}")
        print("=" * 60)
        step_read_emails(args.tokens_file)

    print("=" * 60)
    print("[Step 2/2] 提取验证码 (extract_codes)")
    print("=" * 60)
    step_extract_codes()

    print("=" * 60)
    print("全部完成！最终结果见 results.txt")
    print("=" * 60)


if __name__ == "__main__":
    main()
