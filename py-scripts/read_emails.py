import imaplib
import email
from email.header import decode_header
import requests

TOKEN_URL = "https://login.microsoftonline." + "com/common/oauth2/v2.0/token"
IMAP_HOST = "outlook.office365." + "com"
INPUT_FILE = "oauth2.txt"
EXPORT_FILE = "exported_emails.txt"
SUBJECT_FILTER = "TBO AWARDS Official"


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
        TOKEN_URL,
        data={
            "client_id": client_id,
            "grant_type": "refresh_token",
            "refresh_token": refresh_token,
        },
        proxies={"http": None, "https": None},
        timeout=20,
    )
    return resp.json().get("access_token")


def fetch_latest_emails(user_email, access_token, limit=3, subject_filter=SUBJECT_FILTER):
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


def main():
    with open(INPUT_FILE, "r", encoding="utf-8") as f:
        lines = [line.strip() for line in f if line.strip()]

    with open(EXPORT_FILE, "w", encoding="utf-8") as out:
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

    print(f"\nDone! All emails exported to {EXPORT_FILE}")


if __name__ == "__main__":
    main()
