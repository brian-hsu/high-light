# T08 命中數量

依賴：T06　｜　SPEC：F6

## 目標

計算並彙整各關鍵字的命中數，顯示在擴充圖示上。

## 工作內容

- 計算目前可見的命中，依關鍵字分類。
- 背景程式彙整主頁面和 iframe 的數量。
- 圖示顯示總數，超過 999 顯示 `999+`，零則不顯示。
- 換頁、iframe 移除和關閉分頁時清除舊數量。
- 提供 popup 查詢並要求立即重算的介面。

## 驗收條件

- [x] 主頁面和 iframe 的總數正確。
- [x] 收合區塊內的命中不計入；展開後重新計算時會計入。
- [x] 動態載入內容後，數量更新（完成 A9 的數量部分）。
- [x] 0、999、1000 的顯示都正確。
- [x] 換頁後不殘留上一頁的數量；背景程式被 Chrome 暫停後再啟動，數量仍正確。

## 驗證紀錄

2026-12-25，Chrome 159.0.8154.112（headless、獨立暫存設定檔），以 `chrome.action.getBadgeText` 讀圖示數字。

- `node --test`：35 通過。`node --test --test-concurrency=4 tests/chrome/*.e2e.js`：17 通過（`t08.e2e.js` 3 項）。
- 主頁面 4 處 + 同源 iframe 1 + 跨網域 iframe 1 = 6，分類數量正確；移除 iframe 後總數跟著減少。
- `<details>` 收合、`display:none`、`visibility:hidden`、`max-height:0` 裁切的命中不計；展開後重新計算時計入。捲到畫面外的照計。
- 圖示：0 不顯示、999 顯示 `999`、1000 顯示 `999+`。
- 換頁、回上一頁、`pushState`、動態新增與清空內容後數量正確，不殘留舊值（A9 數量部分）。
- 強制停止 service worker 後頁面再新增一處：數量為 7（含停止前 iframe 回報的部分，取自 `storage.session`）。關閉分頁後紀錄清除。
- 查詢介面：`runtime.sendMessage({ type: 'getCounts', tabId })` 會要求各框架立即重算。
- 基準頁面（3,993 處命中）計算可見命中約 16 ms。
