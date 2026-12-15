import re
import html

INPUT_FILE = "exported_emails.txt"
OUTPUT_FILE = "results.txt"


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


def main():
    with open(INPUT_FILE, "r", encoding="utf-8") as f:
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

    with open(OUTPUT_FILE, "w", encoding="utf-8") as out:
        out.write("\n".join(results) + ("\n" if results else ""))

    print(f"\nDone! Extracted {len(results)} accounts to {OUTPUT_FILE}")


if __name__ == "__main__":
    main()
