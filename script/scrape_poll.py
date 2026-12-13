import json
import re
from datetime import datetime, timezone
from pathlib import Path
from playwright.sync_api import sync_playwright

POLL_URL = "https://today.line.me/th/v3/poll/vXJNj83"
OUTPUT_PATH = Path("docs/data.json")


def parse_poll_lines(lines: list[str]) -> list[dict]:
    items = []
    seen = set()

    for i, line in enumerate(lines):
        # 匹配类似 "547 points" 或 "547 คะแนน" 的行
        pts_match = re.match(r"^([\d,]+(?:\.\d+)?[KkMm]?)\s*(?:points?|คะแนน)$", line, re.IGNORECASE)
        if pts_match and i > 0:
            raw_points = pts_match.group(1).replace(",", "")
            option = lines[i - 1].strip()

            # 过滤掉明显不是选项的噪声行
            if not option or option in {"vote", "โหวต"}:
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

        # 等待页面出现投票结果（points 或 %）
        page.wait_for_function(
            """() => {
                const text = document.body ? document.body.innerText : '';
                return /\\d+\\s*(points?|คะแนน)/i.test(text) && text.includes('%');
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
        raise RuntimeError("未解析到任何投票选项数据，请检查页面结构或是否需要额外等待。")

    payload = {
        "poll_url": POLL_URL,
        "page_title": title,
        "updated_at_utc": datetime.now(timezone.utc).isoformat(),
        "options": options,
    }

    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"成功写入 {len(options)} 条选项到 {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
