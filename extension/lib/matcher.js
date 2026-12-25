// 共用模組寫法：同一份檔案可用於 content script、背景程式（importScripts）、
// 擴充頁面（<script>）和 Node（require），不需打包。
(function (root) {
  'use strict';

  function findAll(text, keyword) {
    const hits = [];
    for (let i = text.indexOf(keyword); i !== -1; i = text.indexOf(keyword, i + keyword.length)) {
      hits.push({ start: i, end: i + keyword.length });
    }
    return hits;
  }

  const api = { findAll };
  (root.HL = root.HL || {}).matcher = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
