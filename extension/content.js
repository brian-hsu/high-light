(function () {
  'use strict';
  const { matcher } = globalThis.HL;
  const ranges = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    for (const hit of matcher.findAll(node.data, '台灣')) {
      const range = new Range();
      range.setStart(node, hit.start);
      range.setEnd(node, hit.end);
      ranges.push(range);
    }
  }
  const sheet = new CSSStyleSheet();
  sheet.replaceSync('::highlight(hlx-ffe066) { background-color: #ffe066; color: #000; }');
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  CSS.highlights.set('hlx-ffe066', new Highlight(...ranges));
})();
