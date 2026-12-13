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
DISPLAY_TZ = ZoneInfo("Asia/Bangkok")
CONCURRENCY = 3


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
        for j in range(i - 1, max(-1, i - 5), -1):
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
            elif nxt.endswith("%"):
                pct_text = nxt.replace(" ", "")
            elif re.match(r"^[\d.]+$", nxt) and i + 2 < len(lines) and lines[i + 2].strip() == "%":
                pct_text = f"{nxt}%"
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


def save_poll_history(
    poll_id: str,
    url: str,
    title: str,
    options: list[dict],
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
                await page.wait_for_load_state("networkidle", timeout=15000)
            except Exception:
                pass

            # Poll body text up to ~25s until points/scores appear
            body_text = ""
            for _ in range(25):
                body_text = await page.inner_text("body")
                if re.search(r"\d+(?:\.\d+)?[KkMm]?\s*(?:points?|คะแนน)", body_text, re.IGNORECASE):
                    break
                await page.wait_for_timeout(1000)

            await page.wait_for_timeout(1000)
            title = (await page.title()).strip()
            body_text = await page.inner_text("body")
            lines = [line.strip() for line in body_text.splitlines() if line.strip()]
            options = parse_poll_lines(lines)

            if not options:
                preview = " | ".join(lines[:25])
                raise RuntimeError(
                    f"[{poll_id}] Parsed 0 options. URL={page.url} Title={title!r} Preview={preview!r}"
                )
        finally:
            await page.close()

    total_days = save_poll_history(poll_id, url, title, options, date_key, now_iso)
    print(f"[{poll_id}] Saved {date_key} ({total_days} days) -> docs/history_{poll_id}.json")


async def main_async() -> None:
    now_utc = datetime.now(timezone.utc)
    now_iso = now_utc.isoformat()
    date_key = now_utc.astimezone(DISPLAY_TZ).strftime("%Y-%m-%d")

    sem = asyncio.Semaphore(CONCURRENCY)
    failures = []

    async with async_playwright() as p:
        browser = await p.chromium.launch(
            headless=True,
            args=["--disable-blink-features=AutomationControlled"],
        )
        context = await browser.new_context(
            locale="th-TH",
            timezone_id="Asia/Bangkok",
            viewport={"width": 1280, "height": 900},
            user_agent=(
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) "
                "Chrome/124.0.0.0 Safari/537.36"
            ),
        )

        # Block only heavy media/fonts; keep images/scripts intact
        async def route_handler(route):
            if route.request.resource_type in {"media", "font"}:
                await route.abort()
            else:
                await route.continue_()

        await context.route("**/*", route_handler)

        tasks = [
            scrape_one_poll(context, sem, url, date_key, now_iso)
            for url in POLL_URLS
        ]
        results = await asyncio.gather(*tasks, return_exceptions=True)

        for url, res in zip(POLL_URLS, results):
            if isinstance(res, Exception):
                failures.append((url, str(res)))
                print(f"ERROR scraping {url}: {res}")

        await browser.close()

    if failures:
        raise RuntimeError(f"Failed {len(failures)}/{len(POLL_URLS)} polls.")


def main() -> None:
    asyncio.run(main_async())


if __name__ == "__main__":
    main()
