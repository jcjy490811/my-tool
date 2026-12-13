import asyncio
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse
from zoneinfo import ZoneInfo
from playwright.async_api import async_playwright

POLL_SOURCES = [
    {
        "id": "vXJNj83",
        "title": "Vote for Thai Series of the Year (GL)",
        "url": "https://today.line.me/th/v3/poll/vXJNj83",
    },
    {
        "id": "MLGrk00",
        "title": "Vote for Actress in a Series of the Year.",
        "url": "https://today.line.me/th/v3/poll/MLGrk00",
    },
    {
        "id": "MLGrkM3",
        "title": "Vote for Couple of the Year (Best Couple)",
        "url": "https://today.line.me/th/v3/poll/MLGrkM3",
    },
    {
        "id": "0M23E0z",
        "title": "Vote for Outstanding Thai Series on the Global Stage",
        "url": "https://today.line.me/th/v3/poll/0M23E0z",
    },
    {
        "id": "YarVNYB",
        "title": "Vote for the Outstanding Rising Star Award",
        "url": "https://today.line.me/th/v3/poll/YarVNYB",
    },
    {
        "id": "vXJY8W3",
        "title": "Vote for Series Soundtrack of the Year.",
        "url": "https://today.line.me/th/v3/poll/vXJY8W3",
    },
    {
        "id": "mWvQ1Ee",
        "title": "Vote for the Actor in a Series of the Year.",
        "url": "https://today.line.me/th/v3/poll/mWvQ1Ee",
    },
    {
        "id": "wJXNGq5",
        "title": "Vote for Thai Series of the Year",
        "url": "https://today.line.me/th/v3/poll/wJXNGq5",
    },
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
    "selected",
    "voted",
}


def resolve_poll_id(source: dict) -> str:
    if source.get("id"):
        return source["id"]
    parts = [p for p in urlparse(source["url"]).path.split("/") if p]
    return parts[-1] if parts else "poll"


def parse_points_number(raw: str) -> float:
    s = raw.strip().replace(",", "")
    if not s:
        return -1.0
    suffix = s[-1].lower()
    try:
        if suffix == "k":
            return float(s[:-1]) * 1000.0
        if suffix == "m":
            return float(s[:-1]) * 1000000.0
        return float(s)
    except ValueError:
        return -1.0


def find_nearby_percentage(lines: list[str], start_idx: int) -> str | None:
    limit = min(len(lines), start_idx + 4)
    for k in range(start_idx + 1, limit):
        cur = lines[k].strip()
        m_full = PCT_RE.match(cur)
        if m_full:
            return f"{m_full.group(1)}%"
        if NUM_ONLY_RE.match(cur) and k + 1 < len(lines) and lines[k + 1].strip() == "%":
            return f"{cur}%"
        m_inline = re.search(r"(\d+(?:\.\d+)?)\s*%", cur)
        if m_inline:
            return f"{m_inline.group(1)}%"
        if POINTS_RE.match(cur):
            break
    return None


def find_nearby_option(lines: list[str], pts_idx: int) -> str | None:
    skipped = 0
    for j in range(pts_idx - 1, -1, -1):
        cand = lines[j].strip()
        low = cand.lower()
        if not cand or low in NOISE_LINES:
            continue
        if POINTS_RE.match(cand) or PCT_RE.match(cand):
            break
        if NUM_ONLY_RE.match(cand):
            continue
        cleaned = cand.strip('"').strip("“”").strip()
        if cleaned:
            if low in {"choice", "selected", "voted"} and skipped < 2:
                skipped += 1
                continue
            return cleaned
    return None


def parse_scored_items(lines: list[str]) -> list[dict]:
    items: list[dict] = []
    seen: set[tuple[str, str, str]] = set()

    for i, line in enumerate(lines):
        pts_match = POINTS_RE.match(line.strip())
        if not pts_match:
            continue

        points_val = pts_match.group(1).replace(",", "").strip()
        pct_val = find_nearby_percentage(lines, i)
        if not pct_val:
            continue

        option_val = find_nearby_option(lines, i)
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

    items.sort(key=lambda x: parse_points_number(x["points"]), reverse=True)
    return items


def overwrite_current_date_history(
    poll_id: str,
    url: str,
    category_title: str,
    items: list[dict],
    mm_dd: str,
    now_iso: str,
) -> int:
    history_path = DOCS_DIR / f"history_{poll_id}.json"

    if history_path.exists():
        history_data = json.loads(history_path.read_text(encoding="utf-8"))
    else:
        history_data = {
            "poll_id": poll_id,
            "poll_url": url,
            "category_title": category_title,
            "days": [],
        }

    history_data["poll_id"] = poll_id
    history_data["poll_url"] = url
    history_data["category_title"] = category_title

    days = [d for d in history_data.get("days", []) if d.get("date") != mm_dd]
    days.append({
        "date": mm_dd,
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
    source: dict,
    mm_dd: str,
    now_iso: str,
) -> bool:
    poll_id = resolve_poll_id(source)
    url = source["url"]
    category_title = source["title"]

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
            body_text = await page.inner_text("body")
            lines = [line.strip() for line in body_text.splitlines() if line.strip()]
            items = parse_scored_items(lines)

            if not items:
                print(
                    f"SKIP [{poll_id}] {category_title}: no per-item points & percentage "
                    f"visible in this runner session."
                )
                return False
        finally:
            await page.close()

    total_days = overwrite_current_date_history(
        poll_id, url, category_title, items, mm_dd, now_iso
    )
    print(f"OK   [{poll_id}] {category_title} -> overwrote {mm_dd} ({len(items)} items, {total_days} days)")
    return True


async def main_async(headless: bool) -> None:
    now_utc = datetime.now(timezone.utc)
    now_iso = now_utc.isoformat()
    mm_dd = now_utc.astimezone(DISPLAY_TZ).strftime("%m-%d")

    USER_DATA_DIR.mkdir(parents=True, exist_ok=True)
    sem = asyncio.Semaphore(CONCURRENCY)
    ok_count = 0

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
                scrape_one_poll(context, sem, src, mm_dd, now_iso)
                for src in POLL_SOURCES
            ]
            results = await asyncio.gather(*tasks, return_exceptions=True)

            for src, res in zip(POLL_SOURCES, results):
                if isinstance(res, Exception):
                    print(f"ERROR scraping {src['id']}: {res}")
                elif res:
                    ok_count += 1
        finally:
            await context.close()

    print(f"Finished run for {mm_dd}: {ok_count}/{len(POLL_SOURCES)} polls updated.")


def main() -> None:
    import argparse

    parser = argparse.ArgumentParser(
        description="Hourly poll scraper overwriting the current MM-DD snapshot."
    )
    parser.add_argument(
        "--headless",
        action="store_true",
        help="Run headless using persistent session in ~/.line_poll_profile.",
    )
    args = parser.parse_args()
    asyncio.run(main_async(headless=args.headless))


if __name__ == "__main__":
    main()
