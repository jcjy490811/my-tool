import json
import re
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright

POLL_URLS = [
    "https://today.line.me/th/v3/poll/vXJNj83",
    "https://today.line.me/th/v3/poll/MLGrk00",
    "https://today.line.me/th/v3/poll/MLGrkM3",
    "https://today.line.me/th/v3/poll/0M23E0z",
    "https://today.line.me/th/v3/poll/YarVNYB",
    "https://today.line.me/th/v3/poll/vXJY8W3",
    "https://today.line.me/th/v3/poll/mWvQ1Ee",
    "https://today.line.me/th/v3/poll/wJXNGq5",
]

DOCS_DIR = Path("docs")
DISPLAY_TZ = ZoneInfo("Asia/Bangkok")


def get_poll_id(url: str) -> str:
    path_parts = [p for p in urlparse(url).path.split("/") if p]
    return path_parts[-1] if path_parts else "poll"


def parse_poll_lines(lines: list[str]) -> list[dict]:
    items = []
    seen = set()

    for i, line in enumerate(lines):
        pts_match = re.match(
            r"^([\d,]+(?:\.\d+)?[KkMm]?)\s*(?:points?|คะแนน)$",
            line,
            re.IGNORECASE,
        )
        if not pts_match or i == 0:
            continue

        raw_points = pts_match.group(1).replace(",", "")

        option = ""
        for j in range(i - 1, max(-1, i - 4), -1):
            candidate = lines[j].strip()
            if not candidate or candidate.lower() in {"choice", "vote", "โหวต"}:
                continue
            if re.match(
                r"^([\d,]+(?:\.\d+)?[KkMm]?)\s*(?:points?|คะแนน)$",
                candidate,
                re.IGNORECASE,
            ):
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


def scrape_one_poll(context, url: str, date_key: str, now_iso: str) -> None:
    poll_id = get_poll_id(url)
    history_path = DOCS_DIR / f"history_{poll_id}.json"

    page = context.new_page()
    try:
        page.goto(url, wait_until="domcontentloaded", timeout=45000)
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
    finally:
        page.close()

    if not options:
        raise RuntimeError(f"[{poll_id}] No poll options parsed from rendered page.")

    if history_path.exists():
        history_data = json.loads(history_path.read_text(encoding="utf-8"))
    else:
        history_data = {
            "poll_id": poll_id,
            "poll_url": url,
            "page_title": title,
            "days": [],
        }

    history_data["poll_id"] = poll_id
    history_data["poll_url"] = url
    history_data["page_title"] = title
    days = history_data.get("days", [])

    day_record = {
        "date": date_key,
        "updated_at_utc": now_iso,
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

    history_path.parent.mkdir(parents=True, exist_ok=True)
    history_path.write_text(
        json.dumps(history_data, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    print(f"[{poll_id}] Saved {date_key} ({len(days)} days) -> {history_path}")


def main() -> None:
    now_utc = datetime.now(timezone.utc)
    now_iso = now_utc.isoformat()
    date_key = now_utc.astimezone(DISPLAY_TZ).strftime("%Y-%m-%d")

    failures = []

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

        for url in POLL_URLS:
            try:
                scrape_one_poll(context, url, date_key, now_iso)
            except Exception as exc:
                failures.append((url, str(exc)))
                print(f"ERROR scraping {url}: {exc}")

        browser.close()

    if failures:
        raise RuntimeError(f"Failed {len(failures)}/{len(POLL_URLS)} polls.")


if __name__ == "__main__":
    main()
