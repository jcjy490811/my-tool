import asyncio
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse
from zoneinfo import ZoneInfo
from playwright.async_api import async_playwright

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
USER_DATA_DIR = Path.home() / ".line_poll_profile"
DISPLAY_TZ = ZoneInfo("Asia/Bangkok")
CONCURRENCY = 3

POINTS_RE = re.compile(
    r"^([\d,]+(?:\.\d+)?[KkMm]?)\s*(?:points?|คะแนน)$",
    re.IGNORECASE,
)
PCT_RE = re.compile(r"^(\d+(?:\.\d+)?)\s*%$")
NUM_ONLY_RE = re.compile(r"^(\d+(?:\.\d+)?)$")
SCORE_ANY_RE = re.compile(
    r"\d+(?:,\d+)*(?:\.\d+)?[KkMm]?\s*(?:points?|คะแนน)",
    re.IGNORECASE,
)
NOISE_LINES = {
    "",
    "vote",
    "โหวต",
    "choice",
    "เข้าสู่ระบบ",
    "-",
    "•",
    "%",
}


def get_poll_id(url: str) -> str:
    parts = [p for p in urlparse(url).path.split("/") if p]
    return parts[-1] if parts else "poll"


def parse_scored_items(lines: list[str]) -> list[dict]:
    items: list[dict] = []
    seen: set[tuple[str, str, str]] = set()

    for i, line in enumerate(lines):
        pts_match = POINTS_RE.match(line.strip())
        if not pts_match:
            continue

        points_val = pts_match.group(1).replace(",", "").strip()

        pct_val = None
        if i + 1 < len(lines):
            nxt = lines[i + 1].strip()
            m1 = PCT_RE.match(nxt)
            if m1:
                pct_val = f"{m1.group(1)}%"
            elif NUM_ONLY_RE.match(nxt) and i + 2 < len(lines) and lines[i + 2].strip() == "%":
                pct_val = f"{nxt}%"
            elif "%" in nxt:
                m3 = re.search(r"(\d+(?:\.\d+)?)\s*%", nxt)
                if m3:
                    pct_val = f"{m3.group(1)}%"

        if not pct_val:
            continue

        option_val = None
        for j in range(i - 1, max(-1, i - 5), -1):
            cand = lines[j].strip()
            if not cand or cand.lower() in NOISE_LINES:
                continue
            if POINTS_RE.match(cand) or PCT_RE.match(cand):
                break
            cleaned = cand.strip('"').strip("“”").strip()
            if cleaned:
                option_val = cleaned
                break

        if not option_val:
            continue

        key = (option_val, points_val, pct_val)
        if key in seen:
            continue
        seen.add(key)

        items.append({
            "option": option_val,
            "points": points_val,
            "percentage": pct_val,
        })

    return items


def save_poll_history(
    poll_id: str,
    url: str,
    title: str,
    items: list[dict],
    date_key: str,
    now_iso: str,
) -> int:
    history_path = DOCS_DIR / f"history_{poll_id}.json"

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
    days = [d for d in history_data.get("days", []) if d.get("date") != date_key]

    days.append({
        "date": date_key,
        "updated_at_utc": now_iso,
        "options": items,
    })
    days.sort(key=lambda x: x.get("date", ""))
    history_data["days"] = days

    history_path.parent.mkdir(parents=True, exist_ok=True)
    history_path.write_text(
        json.dumps(history_data, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    return len(days)


async def scrape_one_poll(
    context,
    sem: asyncio.Semaphore,
    url: str,
    date_key: str,
    now_iso: str,
) -> None:
    poll_id = get_poll_id(url)
    async with sem:
        page = await context.new_page()
        try:
            await page.goto(url, wait_until="domcontentloaded", timeout=35000)
            try:
                await page.wait_for_load_state("networkidle", timeout=12000)
            except Exception:
                pass

            for _ in range(12):
                body_text = await page.inner_text("body")
                if SCORE_ANY_RE.search(body_text):
                    break
                await page.wait_for_timeout(1000)

            await page.wait_for_timeout(600)
            title = (await page.title()).strip()
            body_text = await page.inner_text("body")
            lines = [line.strip() for line in body_text.splitlines() if line.strip()]
            items = parse_scored_items(lines)

            if not items:
                raise RuntimeError(
                    f"[{poll_id}] No per-item points & percentage rendered in this session."
                )
        finally:
            await page.close()

    total_days = save_poll_history(poll_id, url, title, items, date_key, now_iso)
    print(f"[{poll_id}] Saved {date_key} ({len(items)} items, {total_days} days)")


async def main_async(headless: bool) -> None:
    now_utc = datetime.now(timezone.utc)
    now_iso = now_utc.isoformat()
    date_key = now_utc.astimezone(DISPLAY_TZ).strftime("%Y-%m-%d")

    USER_DATA_DIR.mkdir(parents=True, exist_ok=True)
    sem = asyncio.Semaphore(CONCURRENCY)
    failures = []

    async with async_playwright() as p:
        context = await p.chromium.launch_persistent_context(
            user_data_dir=str(USER_DATA_DIR),
            headless=headless,
            locale="th-TH",
            timezone_id="Asia/Bangkok",
            viewport={"width": 1280, "height": 900},
            args=["--disable-blink-features=AutomationControlled"],
        )
        try:
            tasks = [
                scrape_one_poll(context, sem, url, date_key, now_iso)
                for url in POLL_URLS
            ]
            results = await asyncio.gather(*tasks, return_exceptions=True)

            for url, res in zip(POLL_URLS, results):
                if isinstance(res, Exception):
                    failures.append((url, str(res)))
                    print(f"ERROR scraping {url}: {res}")
        finally:
            await context.close()

    if failures:
        raise RuntimeError(f"Failed {len(failures)}/{len(POLL_URLS)} polls.")


def main() -> None:
    import argparse

    parser = argparse.ArgumentParser(description="Scrape poll items using persistent browser session.")
    parser.add_argument(
        "--headless",
        action="store_true",
        help="Run headless once ~/.line_poll_profile is signed in.",
    )
    args = parser.parse_args()
    asyncio.run(main_async(headless=args.headless))


if __name__ == "__main__":
    main()
