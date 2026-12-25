// 建立和更新標記樣式（CSS Custom Highlight API），不插入或修改網頁元素。
(function (root) {
  'use strict';

  const styles = root.HL.styles;
  const PREFIX = 'hlx-';
  const CURRENT = `${PREFIX}current`;
  // 目前位置的命中會先移出群組的標記，所以不會殘留群組的線條和粗體
  const CURRENT_RULE = `::highlight(${CURRENT}) { background-color: #d9480f; color: #ffffff; `
    + 'text-shadow: none; text-decoration: underline; }';

  function createHighlighter() {
    const sheet = new CSSStyleSheet();
    const highlights = new Map(); // 名稱 -> Highlight
    const owners = new WeakMap(); // Range -> 所屬的 Highlight
    const scopes = new Set(); // 已加入樣式的 document 與 shadow root

    /** 樣式要加到文字所在的樹；網頁可能覆寫 adoptedStyleSheets，所以每次確認 */
    function ensureStyle(node) {
      const scope = node.getRootNode();
      scopes.add(scope);
      if (!scope.adoptedStyleSheets.includes(sheet)) {
        scope.adoptedStyleSheets = [...scope.adoptedStyleSheets, sheet];
      }
    }

    /** 相同的「標記色＋樣式」共用一個 Highlight */
    function highlightFor(color, style) {
      const name = PREFIX + styles.appearanceName(color, style);
      let highlight = highlights.get(name);
      if (!highlight) {
        highlight = new Highlight();
        highlights.set(name, highlight);
        sheet.insertRule(`::highlight(${name}) { ${styles.declarations(color, style)} }`, sheet.cssRules.length);
      }
      if (!CSS.highlights.has(name)) CSS.highlights.set(name, highlight);
      return highlight;
    }

    let current = null; // 目前位置的 Highlight
    let lifted = null; // 因為是目前位置而暫時移出群組標記的 Range

    function putBack() {
      if (lifted) owners.get(lifted)?.add(lifted);
      lifted = null;
    }

    return {
      /** 目前跳轉到的命中，蓋過原本的樣式 */
      setCurrent(range) {
        putBack();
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
        if (owners.get(range)?.delete(range)) lifted = range;
        current.add(range);
        CSS.highlights.set(CURRENT, current);
      },
      add(color, style, range) {
        ensureStyle(range.startContainer);
        const highlight = highlightFor(color, style);
        highlight.add(range);
        owners.set(range, highlight);
      },
      remove(range) {
        if (lifted === range) lifted = null;
        owners.get(range)?.delete(range);
        owners.delete(range);
      },
      clear() {
        for (const name of highlights.keys()) CSS.highlights.delete(name);
        highlights.clear();
        CSS.highlights.delete(CURRENT);
        current = null;
        lifted = null;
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
