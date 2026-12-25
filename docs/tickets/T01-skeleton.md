# T01 擴充骨架與技術驗證

依賴：無　｜　SPEC：6.1、6.2、6.4

## 目標

建立可載入 Chrome 的最小擴充，確認標記技術在實際擴充中可行。

## 工作內容

- 建立 git 儲存庫和 `.gitignore`。
- 建立 `extension/`（可直接載入 Chrome 的資料夾）和 `tests/`。
- `manifest.json`：Manifest V3，權限只有 `storage`、`contextMenus`，content script 在所有 `http`、`https` 網頁和 iframe 執行。
- 決定共用模組的寫法，讓同一份檔案能用於 content script、背景程式、擴充頁面和 Node 測試，不需打包。
- 以寫死的一個關鍵字完成標記。
- 建立測試頁和自動化方式：在獨立設定檔的 Chrome 載入擴充並截圖，不影響使用者平常的 Chrome。

## 驗收條件

- [x] 載入擴充沒有錯誤或警告。
- [x] 測試頁和 iframe 中的關鍵字顯示標記，網頁 HTML 不變。
- [x] `node --test` 可執行並通過一個範例測試。
- [x] 若 CSS Custom Highlight API 在實際擴充中不可行，停止後續工單並回報。

## 驗證紀錄

2026-12-25，Chrome 159.0.8154.112、Node 26.13.1。

- `node --test tests/chrome/t01.e2e.js`（獨立暫存設定檔的 headless Chrome）：通過。
  - `chrome.developerPrivate.getExtensionInfo`：狀態 `ENABLED`，`manifestErrors`、`runtimeErrors`、`installWarnings` 皆為空；頁面與 iframe 沒有 console 錯誤。
  - 主頁面 2 處、同源 iframe 1 處、跨網域 iframe（`other.test`，獨立程序）1 處標記；截圖 `tests/chrome/out/t01-basic.png` 目視確認黃色標記。
  - `document.body.innerHTML` 與原始碼解析結果相同，沒有插入 `<style>`（樣式用 `adoptedStyleSheets`）。
- `node --test`：1 通過、0 失敗。
- CSS Custom Highlight API 在實際載入的擴充中可行，不需停止。
