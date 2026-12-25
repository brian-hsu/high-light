# T03 頁面掃描與標記

依賴：T02　｜　SPEC：F4、6.1、6.5　｜　驗收案例：A6、A11

## 目標

把網頁文字交給比對核心，並將結果標記在正確位置。

## 工作內容

- 走訪網頁文字並組成段落：行內標籤相連，區塊、表格儲存格和 `<br>` 分開。
- 排除 `script`、`style`、輸入框、選單和可編輯區。
- 支援開放式 Shadow DOM。
- 將命中位置換算回 DOM，依顏色建立標記，名稱加專用前綴。
- 文字色依背景亮度自動選黑或白。
- 掃描分段執行，避免卡住頁面。
- 提供清除全部標記的功能。

## 驗收條件

- [x] A6、A11 在真正的 Chrome 中通過。
- [x] 不同段落、儲存格或 `<br>` 兩側的文字不會合併命中。
- [x] 原始碼中換行的 `machine learning` 可命中。
- [x] 輸入框和可編輯區沒有標記。
- [x] 清除後沒有殘留標記，網頁 HTML 前後一致。
- [x] 記錄基準頁面的首次掃描時間和最長單段時間，對照 6.5。

## 驗證紀錄

2026-12-25，Chrome 159.0.8154.112（headless、獨立暫存設定檔）。

- `node --test`：19 通過。`node --test --test-concurrency=4 tests/chrome/*.e2e.js`：4 通過。
- A6：`<b>台</b>灣`、`<span>台<em>灣</em></span>`、開放式 Shadow DOM 內的 `<b>台</b>灣` 都完整標記；截圖 `t03-scan.png` 目視確認。
- A11：用真正的複製、貼上指令；剪貼簿 `text/plain` 與貼上文字正確，`text/html` 和貼上後的 HTML 不含標記樣式，原段落 `outerHTML` 不變。
- 段落、表格儲存格、`<br>`、區塊、inline-block、圖片兩側的「台」「灣」沒有合併命中。
- `<pre>` 與一般段落中換行的 `machine learning` 命中。
- input、textarea、contenteditable、select、noscript、script、svg 內沒有標記。
- `clear()` 後 `CSS.highlights` 與 `adoptedStyleSheets` 為空，HTML（含 shadow root）與標記前完全相同。
- 基準頁面（100,159 字、100 個關鍵字、3,993 處命中），對照 SPEC 6.5（首次 ≤500 ms、單段 ≤50 ms）：
  - 多段落版本：首次掃描 約 40 ms，最長單段 10.0 ms，沒有 longtask。
  - 單一區塊版本：首次掃描 約 35 ms，最長單段 10.1 ms，沒有 longtask。
