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

START_MARKERS = {
    "you can vote once a day.",
    "คุณสามารถโหวตได้วันละ 1 ครั้ง",
}
END_MARKERS = {
    "ร่วมโหวตโพลอื่น ๆ",
    "participate in other polls.",
    "the system will count every vote you cast, but will only display your most recent vote.",
}
NOISE_LINES = {
    "",
    "vote",
    "โหวต",
    "choice",
    "เข้าสู่ระบบ",
    "-",
    "•",
}


def get_poll_id(url: str) -> str:
    path_parts = [p for p in urlparse(url).path.split("/") if p]
    return path_parts[-1] if path_parts else "poll"


def extract_total_points(lines: list[str]) -> str | None:
    for line in lines[:20]:
        if re.search(r"[\d,]+(?:\.\d+)?[KkMm]?\s*(?:points?|คะแนน|people voted|voters)", line, re.IGNORECASE):
            return line
    return None


def parse_poll_data(lines: list[str]) -> tuple[str | None, list[dict]]:
    total_points = extract_total_points(lines)

    start_idx = 0
    for i, line in enumerate(lines):
        if line.strip().lower() in START_MARKERS:
            start_idx = i + 1
            break

    end_idx = len(lines)
    for i in range(start_idx, len(lines)):
        low = line_val = lines[i].strip()
        if low.lower() in END_MARKERS:
            end_idx = i
            break

    segment = lines[start_idx:end_idx]
    items: list[dict] = []
    seen: set[str] = set()

    i = 0
    while i < len(segment):
        cur = segment[i].strip()
        low = cur.lower()

        if low in NOISE_LINES or cur.startswith("•") or cur == "-":
            i += 1
            continue

        # Skip standalone score/percentage lines if attached to the previous option
        pts_match = re.match(
            r"^([\d,]+(?:\.\d+)?[KkMm]?)\s*(?:points?|คะแนน)$",
            cur,
            re.IGNORECASE,
        )
        if pts_match and items:
            items[-1]["points_text"] = pts_match.group(1).replace(",", "")
            if i + 1 < len(segment):
                nxt = segment[i + 1].strip()
                if nxt == "%" and i + 2 < len(segment):
                    items[-1]["percentage"] = f"{segment[i + 2].strip()}%"
                    i += 2
                elif "%" in nxt:
                    items[-1]["percentage"] = nxt.replace(" ", "")
                    i += 1
            i += 1
            continue

        if re.match(r"^[\d.]+\s*%?$", cur) or cur == "%":
            i += 1
            continue

        # Clean surrounding quotes if present
        option_name = cur.strip('"').strip("“”").strip()
        if option_name and option_name not in seen:
            seen.add(option_name)
            items.append({
                "option": option_name,
                "points_text": None,
                "percentage": None,
            })

        i += 1

    return total_points, items


def save_poll_history(
    poll_id: str,
    url: str,
    title: str,
    total_points: str | None,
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
        "total_points": total_points,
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
                await page.wait_for_load_state("networkidle", timeout=12000)
            except Exception:
                pass

            # Wait until poll title or voting instruction appears
            for _ in range(20):
                body_text = await page.inner_text("body")
                if "โหวต" in body_text or "vote" in body_text.lower():
                    break
                await page.wait_for_timeout(1000)

            await page.wait_for_timeout(800)
            title = (await page.title()).strip()
            body_text = await page.inner_text("body")
            lines = [line.strip() for line in body_text.splitlines() if line.strip()]
            total_points, options = parse_poll_data(lines)

            if not options:
                preview = " | ".join(lines[:30])
                raise RuntimeError(
                    f"[{poll_id}] Parsed 0 options. URL={page.url} Title={title!r} Preview={preview!r}"
                )
        finally:
            await page.close()

    total_days = save_poll_history(poll_id, url, title, total_points, options, date_key, now_iso)
    print(
        f"[{poll_id}] Saved {date_key} ({len(options)} options, total={total_points}, "
        f"{total_days} days) -> docs/history_{poll_id}.json"
    )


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
