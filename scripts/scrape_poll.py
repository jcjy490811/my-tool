import json
import re
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright

POLL_URL = "https://today.line.me/th/v3/poll/vXJNj83"
HISTORY_PATH = Path("docs/history.json")
DISPLAY_TZ = ZoneInfo("Asia/Bangkok")


def parse_poll_lines(lines: list[str]) -> list[dict]:
    items = []
    seen = set()

    for i, line in enumerate(lines):
        # Match lines like "547 points", "8.9K points", or "547 คะแนน"
        pts_match = re.match(
            r"^([\d,]+(?:\.\d+)?[KkMm]?)\s*(?:points?|คะแนน)$",
            line,
            re.IGNORECASE,
        )
        if not pts_match or i == 0:
            continue

        raw_points = pts_match.group(1).replace(",", "")

        # Walk backward to find the option title line (skipping UI labels like "choice")
        option = ""
        for j in range(i - 1, max(-1, i - 4), -1):
            candidate = lines[j].strip()
            if not candidate or candidate.lower() in {"choice", "vote", "โหวต"}:
                continue
            if re.match(r"^([\d,]+(?:\.\d+)?[KkMm]?)\s*(?:points?|คะแนน)$", candidate, re.IGNORECASE):
                break
            if re.match(r"^[\d.]+\s*%?$", candidate):
                break
            option = candidate
            break

        if not option:
            continue

        pct_text = None
        if i + 1 < len(lines):
            nxt = lines[i + 1].strip()
            if nxt == "%" and i + 2 < len(lines):
                pct_text = f"{lines[i + 2].strip()}%"
            elif "%" in nxt:
                pct_text = nxt.replace(" ", "")

        if not pct_text:
            continue

        key = (option, raw_points, pct_text)
        if key in seen:
            continue
        seen.add(key)

        items.append({
            "option": option,
            "points_text": raw_points,
            "percentage": pct_text,
        })

    return items


def main() -> None:
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(
            locale="th-TH",
            user_agent=(
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) "
                "Chrome/124.0.0.0 Safari/537.36"
            ),
        )
        page = context.new_page()
        page.goto(POLL_URL, wait_until="domcontentloaded", timeout=45000)

        # Wait until rendered poll scores and percentages appear
        page.wait_for_function(
            """() => {
                const text = document.body ? document.body.innerText : '';
                return /\\d+(?:\\.\\d+)?[KkMm]?\\s*(points?|คะแนน)/i.test(text) && text.includes('%');
            }""",
            timeout=30000,
        )
        page.wait_for_timeout(1500)

        title = page.title().strip()
        body_text = page.inner_text("body")
        lines = [line.strip() for line in body_text.splitlines() if line.strip()]
        options = parse_poll_lines(lines)

        browser.close()

    if not options:
        raise RuntimeError("No poll options parsed from rendered page.")

    now_utc = datetime.now(timezone.utc)
    date_key = now_utc.astimezone(DISPLAY_TZ).strftime("%Y-%m-%d")

    if HISTORY_PATH.exists():
        history_data = json.loads(HISTORY_PATH.read_text(encoding="utf-8"))
    else:
        history_data = {
            "poll_url": POLL_URL,
            "page_title": title,
            "days": [],
        }

    history_data["poll_url"] = POLL_URL
    history_data["page_title"] = title
    days = history_data.get("days", [])

    day_record = {
        "date": date_key,
        "updated_at_utc": now_utc.isoformat(),
        "options": options,
    }

    replaced = False
    for idx, entry in enumerate(days):
        if entry.get("date") == date_key:
            days[idx] = day_record
            replaced = True
            break

    if not replaced:
        days.append(day_record)

    days.sort(key=lambda x: x.get("date", ""))
    history_data["days"] = days

    HISTORY_PATH.parent.mkdir(parents=True, exist_ok=True)
    HISTORY_PATH.write_text(
        json.dumps(history_data, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    print(f"Saved {date_key} ({len(days)} total days) to {HISTORY_PATH}")


if __name__ == "__main__":
    main()
