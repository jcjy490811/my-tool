<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>LINE TODAY 每日投票记录</title>
  <style>
    :root {
      --bg: #f6f7f9;
      --card: #ffffff;
      --text: #18191c;
      --muted: #6b7280;
      --accent: #06c755;
      --border: #e5e7eb;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 24px 16px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Noto Sans CJK SC", sans-serif;
      background: var(--bg);
      color: var(--text);
    }
    .container {
      max-width: 1080px;
      margin: 0 auto;
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 24px;
      box-shadow: 0 2px 10px rgba(0, 0, 0, 0.04);
    }
    h1 {
      margin: 0 0 8px;
      font-size: 20px;
      line-height: 1.4;
    }
    .meta {
      display: flex;
      flex-wrap: wrap;
      gap: 14px;
      font-size: 13px;
      color: var(--muted);
      margin-bottom: 18px;
    }
    .toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
      margin-bottom: 18px;
    }
    select, button {
      border: 1px solid var(--border);
      background: #fff;
      color: var(--text);
      padding: 7px 12px;
      border-radius: 8px;
      font-size: 13px;
      cursor: pointer;
    }
    button.active {
      border-color: var(--accent);
      background: rgba(6, 199, 85, 0.12);
      color: #047832;
      font-weight: 600;
    }
    .table-wrap {
      overflow-x: auto;
    }
    table {
      width: 100%;
      border-collapse: collapse;
    }
    th, td {
      padding: 10px 12px;
      border-bottom: 1px solid var(--border);
      font-size: 14px;
      text-align: left;
    }
    th {
      color: var(--muted);
      font-size: 13px;
      font-weight: 600;
      background: #fafafa;
      white-space: nowrap;
    }
    .num {
      text-align: right;
      white-space: nowrap;
      font-variant-numeric: tabular-nums;
    }
    .error {
      color: #dc2626;
      background: #fef2f2;
      padding: 12px;
      border-radius: 8px;
      font-size: 14px;
    }
  </style>
</head>
<body>
  <div class="container">
    <h1 id="title">正在加载每日数据...</h1>
    <div class="meta">
      <span id="daysCount">累计天数：0</span>
      <span id="updatedInfo">最后抓取：--</span>
      <a id="sourceLink" href="#" target="_blank" rel="noopener noreferrer">原投票链接</a>
    </div>

    <div class="toolbar">
      <button id="viewDailyBtn" class="active" type="button">按日期查看明细表</button>
      <button id="viewMatrixBtn" type="button">每日对比总表</button>
      <label id="datePickerWrap">
        选择日期：
        <select id="dateSelect"></select>
      </label>
    </div>

    <div id="tableContainer" class="table-wrap"></div>
  </div>

  <script>
    let historyData = null;
    let viewMode = "daily";
    let selectedDate = "";

    function escapeHtml(str) {
      return String(str ?? "")
        .replace(/&/g, "&")
        .replace(/</g, "<")
        .replace(/>/g, ">")
        .replace(/"/g, """);
    }

    function renderDailyTable() {
      const days = historyData.days || [];
      const dayObj = days.find((d) => d.date === selectedDate) || days[days.length - 1];
      if (!dayObj) {
        document.getElementById("tableContainer").innerHTML = '<div class="error">暂无每日记录。</div>';
        return;
      }

      const rows = dayObj.options || [];
      const html = `
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>选项</th>
              <th class="num">分数</th>
              <th class="num">百分比</th>
            </tr>
          </thead>
          <tbody>
            ${rows.map((item, idx) => `
              <tr>
                <td>${idx + 1}</td>
                <td>${escapeHtml(item.option)}</td>
                <td class="num">${escapeHtml(item.points_text)}</td>
                <td class="num">${escapeHtml(item.percentage)}</td>
              </tr>
            `).join("")}
          </tbody>
        </table>
      `;
      document.getElementById("tableContainer").innerHTML = html;
    }

    function renderMatrixTable() {
      const days = historyData.days || [];
      if (!days.length) {
        document.getElementById("tableContainer").innerHTML = '<div class="error">暂无每日记录。</div>';
        return;
      }

      // 收集所有出现过的选项名称，保持先后顺序
      const optionNames = [];
      const seen = new Set();
      for (const d of days) {
        for (const opt of (d.options || [])) {
          if (!seen.has(opt.option)) {
            seen.add(opt.option);
            optionNames.push(opt.option);
          }
        }
      }

      // 每天一行，最新日期排在最上面
      const sortedDays = [...days].reverse();

      const headerCells = [
        "<th>日期</th>",
        ...optionNames.map((name) => `<th class="num">${escapeHtml(name)}</th>`),
      ].join("");

      const bodyRows = sortedDays.map((d) => {
        const mapByOption = new Map((d.options || []).map((o) => [o.option, o]));
        const cells = optionNames.map((name) => {
          const found = mapByOption.get(name);
          if (!found) return '<td class="num">-</td>';
          return `<td class="num">${escapeHtml(found.points_text)} (${escapeHtml(found.percentage)})</td>`;
        }).join("");
        return `<tr><td><strong>${escapeHtml(d.date)}</strong></td>${cells}</tr>`;
      }).join("");

      document.getElementById("tableContainer").innerHTML = `
        <table>
          <thead><tr>${headerCells}</tr></thead>
          <tbody>${bodyRows}</tbody>
        </table>
      `;
    }

    function render() {
      if (!historyData) return;
      const days = historyData.days || [];
      document.getElementById("title").textContent = historyData.page_title || "LINE TODAY 每日投票记录";
      document.getElementById("daysCount").textContent = `累计天数：${days.length} 天`;
      if (historyData.poll_url) {
        document.getElementById("sourceLink").href = historyData.poll_url;
      }

      const currentDay = days.find((d) => d.date === selectedDate) || days[days.length - 1];
      if (currentDay && currentDay.updated_at_utc) {
        const dt = new Date(currentDay.updated_at_utc);
        document.getElementById("updatedInfo").textContent =
          `所选日期更新时间：${Number.isNaN(dt.getTime()) ? currentDay.updated_at_utc : dt.toLocaleString()}`;
      }

      document.getElementById("datePickerWrap").style.display = viewMode === "daily" ? "inline-block" : "none";

      if (viewMode === "daily") {
        renderDailyTable();
      } else {
        renderMatrixTable();
      }
    }

    document.getElementById("viewDailyBtn").addEventListener("click", () => {
      viewMode = "daily";
      document.getElementById("viewDailyBtn").classList.add("active");
      document.getElementById("viewMatrixBtn").classList.remove("active");
      render();
    });

    document.getElementById("viewMatrixBtn").addEventListener("click", () => {
      viewMode = "matrix";
      document.getElementById("viewMatrixBtn").classList.add("active");
      document.getElementById("viewDailyBtn").classList.remove("active");
      render();
    });

    document.getElementById("dateSelect").addEventListener("change", (e) => {
      selectedDate = e.target.value;
      render();
    });

    fetch("./history.json?t=" + Date.now())
      .then((res) => {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .then((data) => {
        historyData = data;
        const days = data.days || [];
        const selectEl = document.getElementById("dateSelect");
        selectEl.innerHTML = [...days].reverse()
          .map((d) => `<option value="${escapeHtml(d.date)}">${escapeHtml(d.date)}</option>`)
          .join("");
        selectedDate = days.length ? days[days.length - 1].date : "";
        render();
      })
      .catch((err) => {
        document.getElementById("tableContainer").innerHTML =
          `<div class="error">读取 history.json 失败：${escapeHtml(err.message)}（请先运行一次 GitHub Actions 生成 history.json）</div>`;
      });
  </script>
</body>
</html>
