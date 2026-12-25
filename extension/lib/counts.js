// 命中數的彙整與顯示。純函式。
(function (root) {
  'use strict';

  const formatBadge = (total) => (total > 999 ? '999+' : total > 0 ? String(total) : '');

  /** docs：{ documentId: { frameId, total, counts } }；分開計算主頁面和 iframe */
  function aggregate(docs) {
    const result = { total: 0, topTotal: 0, frameTotal: 0, counts: {}, topCounts: {} };
    for (const doc of Object.values(docs)) {
      const top = doc.frameId === 0;
      result.total += doc.total;
      result[top ? 'topTotal' : 'frameTotal'] += doc.total;
      for (const [key, n] of Object.entries(doc.counts)) {
        result.counts[key] = (result.counts[key] || 0) + n;
        if (top) result.topCounts[key] = (result.topCounts[key] || 0) + n;
      }
    }
    return result;
  }

  const api = { formatBadge, aggregate };
  (root.HL = root.HL || {}).counts = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
