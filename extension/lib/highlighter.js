// 建立和更新標記樣式（CSS Custom Highlight API），不插入或修改網頁元素。
(function (root) {
  'use strict';

  const { textColor } = root.HL.colors;
  const PREFIX = 'hlx-';
  const CURRENT = `${PREFIX}current`;
  const CURRENT_RULE = `::highlight(${CURRENT}) { background-color: #d9480f; color: #ffffff; text-decoration: underline; }`;

  function createHighlighter() {
    const sheet = new CSSStyleSheet();
    const highlights = new Map(); // 名稱 -> Highlight
    const scopes = new Set(); // 已加入樣式的 document 與 shadow root

    /** 樣式要加到文字所在的樹；網頁可能覆寫 adoptedStyleSheets，所以每次確認 */
    function ensureStyle(node) {
      const scope = node.getRootNode();
      scopes.add(scope);
      if (!scope.adoptedStyleSheets.includes(sheet)) {
        scope.adoptedStyleSheets = [...scope.adoptedStyleSheets, sheet];
      }
    }

    function highlightFor(color) {
      const name = `${PREFIX}c-${color.slice(1).toLowerCase()}`;
      let highlight = highlights.get(name);
      if (!highlight) {
        highlight = new Highlight();
        highlights.set(name, highlight);
        sheet.insertRule(`::highlight(${name}) { background-color: ${color}; color: ${textColor(color)}; }`,
          sheet.cssRules.length);
      }
      if (!CSS.highlights.has(name)) CSS.highlights.set(name, highlight);
      return highlight;
    }

    let current = null;

    return {
      /** 目前跳轉到的命中，蓋過原本的顏色 */
      setCurrent(range) {
        current?.clear();
        if (!range) return;
        if (!current) {
          current = new Highlight();
          current.priority = 1;
        }
        if (![...sheet.cssRules].some((r) => r.cssText.includes(`(${CURRENT})`))) {
          sheet.insertRule(CURRENT_RULE, sheet.cssRules.length);
        }
        ensureStyle(range.startContainer);
        current.add(range);
        CSS.highlights.set(CURRENT, current);
      },
      add(color, range) {
        ensureStyle(range.startContainer);
        highlightFor(color).add(range);
      },
      remove(color, range) {
        highlights.get(`${PREFIX}c-${color.slice(1).toLowerCase()}`)?.delete(range);
      },
      clear() {
        for (const name of highlights.keys()) CSS.highlights.delete(name);
        highlights.clear();
        CSS.highlights.delete(CURRENT);
        current = null;
        while (sheet.cssRules.length) sheet.deleteRule(0);
        for (const scope of scopes) {
          scope.adoptedStyleSheets = scope.adoptedStyleSheets.filter((s) => s !== sheet);
        }
        scopes.clear();
      },
    };
  }

  root.HL.highlighter = { createHighlighter, PREFIX };
})(globalThis);
