// 走訪網頁文字、組成段落、把比對位置換算回 DOM。
//
// 掃描單位（unit）是一個區塊元素或 shadow root「自己的」行內內容；
// 裡面的子區塊另成單位。這樣頁面變動時只需重掃受影響的單位。
(function (root) {
  'use strict';

  const EXCLUDED = new Set([
    'head', 'script', 'style', 'noscript', 'template', 'textarea', 'input', 'select', 'option',
    'optgroup', 'datalist', 'svg', 'canvas', 'iframe', 'frame', 'object', 'embed', 'video', 'audio', 'img',
  ]);
  // 注音標示不納入段落，讓底字能連在一起比對
  const SKIPPED = new Set(['rt', 'rp']);

  function isExcluded(element) {
    return EXCLUDED.has(element.localName) || element.isContentEditable;
  }

  function isInline(element) {
    const { display } = getComputedStyle(element);
    return display === 'inline' || display === 'contents' || display.startsWith('ruby');
  }

  /**
   * 回傳 { segments, children }。
   * segments：[{ text, parts: [{ node, start }] }]，一段之內可以比對。
   * children：需要另外掃描的子單位。
   */
  function collect(unit) {
    const segments = [];
    const children = [];
    if (unit.nodeType === Node.ELEMENT_NODE) {
      if (isExcluded(unit)) return { segments, children };
      if (unit.shadowRoot) children.push(unit.shadowRoot);
    }

    let text = '';
    let parts = [];
    const flush = () => {
      if (text.trim()) segments.push({ text, parts });
      text = '';
      parts = [];
    };
    const visit = (parent) => {
      for (let node = parent.firstChild; node; node = node.nextSibling) {
        if (node.nodeType === Node.TEXT_NODE) {
          if (!node.data) continue;
          parts.push({ node, start: text.length });
          text += node.data;
        } else if (node.nodeType === Node.ELEMENT_NODE) {
          if (SKIPPED.has(node.localName)) continue;
          if (isExcluded(node) || node.localName === 'br') {
            flush();
          } else if (node.shadowRoot || !isInline(node)) {
            flush();
            children.push(node);
          } else {
            visit(node);
          }
        }
      }
    };
    visit(unit);
    flush();
    return { segments, children };
  }

  function partAt(parts, offset) {
    let low = 0;
    let high = parts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (parts[mid].start <= offset) low = mid;
      else high = mid - 1;
    }
    return parts[low];
  }

  /** 把段落內的 [start, end) 換算成 Range；頁面已變動而對不上時回傳 null */
  function toRange(segment, start, end) {
    const first = partAt(segment.parts, start);
    const last = partAt(segment.parts, end - 1);
    const startOffset = start - first.start;
    const endOffset = end - last.start;
    if (startOffset > first.node.length || endOffset > last.node.length) return null;
    const range = new Range();
    range.setStart(first.node, startOffset);
    range.setEnd(last.node, endOffset);
    return range;
  }

  (root.HL = root.HL || {}).scanner = { collect, toRange, isExcluded };
})(globalThis);
