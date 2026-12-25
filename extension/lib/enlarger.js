// 放大字體（SPEC 6.1.1）：把命中的文字放進自訂元素，並能完整還原。
//
// 網頁原本的文字節點留在原位，只截短內容；命中和後續文字放在新增的節點。
// 網頁的程式要讀寫原本的節點時，guard.js 會通知這裡先還原。
// 所有修改都由呼叫端保證不會被自己的 MutationObserver 當成網頁的變動。
(function (root) {
  'use strict';

  const { FONT_SCALES } = root.HL.styles;
  const BIG = 'hlx-big'; // 放大的命中
  const RUN = 'hlx-run'; // flex／grid 容器裡整段文字的外框，避免拆成多個項目
  // 網頁連續只讀不寫這麼多次，就不再放大那個節點，避免「讀、還原、放大、又讀」停不下來
  const MAX_READS = 3;

  // 兩個不存在的 id 讓權重高於網頁的選擇器
  const BOOST = ':not(#hlx-a):not(#hlx-b)';
  const RULES = [
    `${BIG}${BOOST}, ${RUN}${BOOST} { all: unset !important; }`,
    `${BIG}[data-s]${BOOST} { line-height: 1 !important; }`,
    ...FONT_SCALES.filter((s) => s > 1).map((s) => `${BIG}[data-s="${s}"]${BOOST} { font-size: ${s}em !important; }`),
    `${BIG}${BOOST}::before, ${BIG}${BOOST}::after, ${RUN}${BOOST}::before, ${RUN}${BOOST}::after { content: none !important; }`,
  ];

  /** 放大的元素；設定頁的預覽也用它 */
  function bigElement(scale, text) {
    const element = document.createElement(BIG);
    element.dataset.s = scale;
    element.append(text);
    return element;
  }

  const isOurs = (node) => node.nodeType === Node.ELEMENT_NODE && (node.localName === BIG || node.localName === RUN);

  /** 文字節點的父層是不是會把每個子節點當成獨立項目的排版 */
  function splitsChildren(node) {
    let element = node.parentElement || node.getRootNode().host;
    while (element) {
      const style = getComputedStyle(element);
      if (style.display !== 'contents') {
        return /flex|grid/.test(style.display)
          || (style.display.endsWith('-webkit-box') && style.webkitLineClamp === 'none');
      }
      element = element.parentElement || element.getRootNode().host;
    }
    return false;
  }

  /** b 是否緊接在 a 後面（中間只有註解） */
  function follows(a, b) {
    let node = a.nextSibling;
    while (node && node.nodeType === Node.COMMENT_NODE) node = node.nextSibling;
    return node === b;
  }

  /**
   * tracked：回傳需要維持位置的 Range（例如跳轉的目前位置）。
   * 選取範圍一律維持。
   * accessed(unit, restore)：網頁即將讀寫被截短的節點，必須在返回前呼叫 restore。
   */
  function createEnlarger({ tracked = () => [], accessed = (unit, restore) => restore() } = {}) {
    const sheet = new CSSStyleSheet();
    for (const rule of RULES) sheet.insertRule(rule, sheet.cssRules.length);
    const scopes = new Set();
    const index = new Map(); // 原本的文字節點、新增的節點 -> record
    const byUnit = new Map(); // 單位 -> Set(record)
    const reads = new WeakMap(); // 原本的節點 -> 網頁讀過幾次（寫入後歸零）

    // 讀選取範圍可能強制重新排版，一批修改只在開始前讀一次
    const selections = new Map(); // 樹的根 -> { selection, nodes }
    let depth = 0;

    function batch(change) {
      depth++;
      try {
        return change();
      } finally {
        if (--depth === 0) selections.clear();
      }
    }

    function selectionOf(node) {
      const scope = node.getRootNode();
      let found = selections.get(scope);
      if (!found) {
        const selection = scope !== document && scope.getSelection ? scope.getSelection() : document.getSelection();
        const nodes = selection?.rangeCount ? [selection.anchorNode, selection.focusNode] : [];
        selections.set(scope, found = { selection, nodes });
      }
      return found;
    }

    function ensureStyle(node) {
      const scope = node.getRootNode();
      scopes.add(scope);
      if (!scope.adoptedStyleSheets.includes(sheet)) scope.adoptedStyleSheets = [...scope.adoptedStyleSheets, sheet];
    }

    // ---- 修改文字節點時維持選取範圍與追蹤中的位置 ----

    /**
     * before 為依頁面順序、合起來是同一段文字的節點；change() 重新切割後回傳新的節點。
     * 端點記成這段文字裡的第幾個字，修改後再放回去。
     */
    function preserve(before, change) {
      const starts = new Map();
      const containers = new Set(); // 端點落在這些元素上也可能受影響
      let total = 0;
      for (const node of before) {
        starts.set(node, total);
        total += node.length;
        let parent = node.parentNode;
        while (parent && isOurs(parent)) {
          containers.add(parent);
          parent = parent.parentNode;
        }
        if (parent) containers.add(parent);
      }
      const near = (node) => starts.has(node) || containers.has(node);
      const watched = selectionOf(before[0]);
      const selected = watched.nodes.some(near);
      const following = tracked().filter((range) => near(range.startContainer) || near(range.endContainer));
      if (!selected && !following.length) {
        change();
        return;
      }
      /** 我們的節點（或外框）裡第一個、最後一個文字節點；不是我們的回傳 null */
      const textOf = (child, edge) => {
        let node = child;
        while (node && !starts.has(node) && (isOurs(node) || isOurs(node.parentNode))) node = node[edge];
        return starts.has(node) ? node : null;
      };
      /**
       * 把端點記成 { at }（這段文字裡的第幾個字），或 { container, ref }（某個子節點之前）。
       * 不受這次修改影響時回傳 null。
       */
      const capture = (node, offset) => {
        if (starts.has(node)) return { at: starts.get(node) + offset };
        if (!containers.has(node)) return null;
        const previous = node.childNodes[offset - 1];
        const last = previous && textOf(previous, 'lastChild');
        if (last) return { at: starts.get(last) + last.length };
        const next = node.childNodes[offset];
        const first = next && textOf(next, 'firstChild');
        if (first) return { at: starts.get(first) };
        return { container: node, ref: next || null };
      };
      const { selection } = watched;
      let anchor = null;
      let focus = null;
      let forward = true;
      if (selected) {
        anchor = capture(selection.anchorNode, selection.anchorOffset);
        focus = capture(selection.focusNode, selection.focusOffset);
        if (anchor || focus) {
          const range = selection.getRangeAt(0);
          forward = selection.anchorNode === range.startContainer && selection.anchorOffset === range.startOffset;
        }
      }
      const ranges = following.map((range) => ({
        range,
        start: capture(range.startContainer, range.startOffset),
        end: capture(range.endContainer, range.endOffset),
      })).filter((t) => t.start || t.end);

      const after = change();

      if (!anchor && !focus && !ranges.length) return;
      /** 開頭端落在邊界時取後面的節點，結尾端取前面的 */
      const locate = (offset, isStart) => {
        let position = 0;
        let last = null;
        for (const node of after) {
          const end = position + node.length;
          if (node.length && (isStart ? offset < end : offset <= end)) return [node, Math.max(0, offset - position)];
          if (node.length) last = node;
          position = end;
        }
        const node = last || after[after.length - 1];
        return [node, node.length];
      };
      const place = (point, isStart) => {
        if ('at' in point) return locate(point.at, isStart);
        const { container, ref } = point;
        const index = ref?.parentNode === container ? Array.prototype.indexOf.call(container.childNodes, ref) : -1;
        return [container, index === -1 ? container.childNodes.length : index];
      };
      if (anchor || focus) {
        const collapsed = anchor && focus && anchor.at !== undefined && anchor.at === focus.at;
        const from = anchor ? place(anchor, !collapsed && forward) : [selection.anchorNode, selection.anchorOffset];
        const to = focus ? place(focus, !collapsed && !forward) : [selection.focusNode, selection.focusOffset];
        if (from[0] && to[0]) {
          selection.setBaseAndExtent(...from, ...to);
          watched.nodes = [from[0], to[0]];
        }
      }
      for (const { range, start, end } of ranges) {
        if (start) range.setStart(...place(start, true));
        if (end) range.setEnd(...place(end, start?.at !== undefined && start.at === end.at));
      }
    }

    // ---- 和網頁環境的 guard.js 溝通 ----

    function onAccess(event) {
      const node = event.target;
      const record = index.get(node);
      if (!record) return;
      if (event.type === 'hlx-write') reads.delete(node);
      else reads.set(node, (reads.get(node) || 0) + 1);
      accessed(record.unit, () => batch(() => {
        if (index.get(node) !== record) return;
        restoreRecord(record);
        // 網頁可能已經先取得子節點清單，移掉的節點不能留著文字
        for (const text of record.texts) {
          if (!text.parentNode || !text.isConnected) text.data = '';
        }
        for (const added of record.added) {
          if (isOurs(added) && !added.isConnected) added.textContent = '';
        }
      }));
    }

    function hold(record) {
      for (const { node } of record.originals) {
        node.addEventListener('hlx-read', onAccess);
        node.addEventListener('hlx-write', onAccess);
        node.dispatchEvent(new Event('hlx-hold', { bubbles: true, composed: true }));
      }
    }

    function unhold(record) {
      for (const { node } of record.originals) {
        node.removeEventListener('hlx-read', onAccess);
        node.removeEventListener('hlx-write', onAccess);
        node.dispatchEvent(new Event('hlx-unhold'));
      }
    }

    // ---- 包裝 ----

    /** 把 text（在段落中從 base 開始）切成文字節點和放大元素 */
    function pieces(text, base, hits, parts) {
      const nodes = [];
      let at = 0;
      const plain = (end) => {
        if (end <= at) return;
        const node = document.createTextNode(text.slice(at, end));
        nodes.push(node);
        parts.push({ node, start: base + at });
        at = end;
      };
      for (const hit of hits) {
        const start = Math.max(hit.start - base, 0);
        const end = Math.min(hit.end - base, text.length);
        if (start >= end) continue;
        plain(start);
        const node = document.createTextNode(text.slice(start, end));
        nodes.push(bigElement(hit.scale, node));
        parts.push({ node, start: base + start });
        at = end;
      }
      plain(text.length);
      return nodes;
    }

    function wrapOne(unit, group, hits, parts) {
      const record = { unit, originals: [], added: [], texts: [], touched: false };
      const nodes = group.parts.map((p) => p.node);
      const base = group.parts[0].start;
      const full = nodes.map((n) => n.data).join('');
      const last = nodes[nodes.length - 1];
      ensureStyle(last);
      preserve(nodes, () => {
        const added = [];
        if (group.run) {
          // 整段移到同一個外框，原本的節點清空但留在原位
          const run = document.createElement(RUN);
          run.append(...pieces(full, base, hits, added));
          for (const node of nodes) {
            record.originals.push({ node, text: node.data, written: false });
            node.data = '';
            parts.push({ node, start: base });
          }
          last.after(run);
          record.added.push(run);
        } else {
          // 原本的節點只留下第一個命中之前的文字
          const cut = Math.max(hits[0].start - base, 0);
          const rest = pieces(full.slice(cut), base + cut, hits, added);
          record.originals.push({ node: last, text: last.data, written: false });
          last.data = full.slice(0, cut);
          parts.push({ node: last, start: base });
          last.after(...rest);
          record.added.push(...rest);
        }
        parts.push(...added);
        record.texts = added.map((p) => p.node);
        return [...nodes, ...record.texts];
      });
      for (const node of [...nodes, ...record.added, ...record.texts]) index.set(node, record);
      let records = byUnit.get(unit);
      if (!records) byUnit.set(unit, records = new Set());
      records.add(record);
      hold(record);
    }

    /**
     * 準備放大段落裡的命中。hits 為 [{ start, end, scale }]（段落內位置、不重疊）。
     * 回傳 { run, segment }：run(毫秒) 分批包裝，全部完成時回傳 true，
     * 之後 segment 是指向包裝後節點的段落。頁面已變動而對不上的節點維持原樣。
     */
    function prepare(unit, segment, hits) {
      const sorted = [...hits].sort((a, b) => a.start - b.start);
      // 先讀完排版資訊再修改，避免每改一次就重新計算樣式
      const groups = [];
      let first = 0; // 第一個可能和目前這組重疊的命中
      for (let i = 0; i < segment.parts.length;) {
        const head = segment.parts[i];
        const run = Boolean(head.node.parentNode) && splitsChildren(head.node);
        const members = [head];
        i++;
        while (run && i < segment.parts.length && follows(members[members.length - 1].node, segment.parts[i].node)) {
          members.push(segment.parts[i++]);
        }
        const tail = members[members.length - 1];
        const end = tail.start + tail.node.length;
        while (first < sorted.length && sorted[first].end <= head.start) first++;
        let last = first;
        while (last < sorted.length && sorted[last].start < end) last++;
        groups.push({ parts: members, run, hits: sorted.slice(first, last) });
      }

      const parts = [];
      let next = 0;
      const unchanged = (p) => p.node.parentNode && !index.has(p.node)
        && p.node.data === segment.text.slice(p.start, p.start + p.node.length)
        && !(reads.get(p.node) >= MAX_READS);
      return {
        segment: { text: segment.text, parts },
        run(budgetMs) {
          const deadline = performance.now() + budgetMs;
          return batch(() => {
            while (next < groups.length) {
              const group = groups[next++];
              if (group.hits.length && group.parts.every(unchanged)) wrapOne(unit, group, group.hits, parts);
              else parts.push(...group.parts);
              if (performance.now() >= deadline) break;
            }
            return next === groups.length;
          });
        },
      };
    }

    // ---- 還原 ----

    function flatten(element) {
      for (const child of [...element.childNodes]) {
        if (isOurs(child)) flatten(child);
      }
      element.replaceWith(...element.childNodes);
    }

    function restoreRecord(record) {
      const originals = record.originals.map((o) => o.node);
      for (const node of [...originals, ...record.added, ...record.texts]) index.delete(node);
      const records = byUnit.get(record.unit);
      records?.delete(record);
      if (records && !records.size) byUnit.delete(record.unit);
      unhold(record);
      preserve([...originals, ...record.texts.filter((n) => n.parentNode)], () => {
        if (record.touched) {
          // 網頁改過新增節點的內容：只拆掉外框，保留現在的文字
          for (const node of record.added) {
            if (isOurs(node) && node.parentNode) flatten(node);
          }
          return [...originals, ...record.texts.filter((n) => n.parentNode)];
        }
        for (const original of record.originals) {
          // 網頁寫過的節點保留網頁的內容
          if (!original.written) original.node.data = original.text;
        }
        for (const node of record.added) node.remove();
        return originals;
      });
    }

    function restore(unit) {
      batch(() => {
        for (const record of [...(byUnit.get(unit) || [])]) restoreRecord(record);
      });
    }

    function restoreAll() {
      batch(() => {
        for (const unit of [...byUnit.keys()]) restore(unit);
      });
      for (const scope of scopes) scope.adoptedStyleSheets = scope.adoptedStyleSheets.filter((s) => s !== sheet);
      scopes.clear();
    }

    // ---- 網頁的變動 ----

    /**
     * 網頁改到相關內容時立即還原；回傳需要重新掃描的單位。
     * beforeRestore 在還原前收到受影響的單位和紀錄數。
     */
    function react(mutations, beforeRestore) {
      const dirty = new Set();
      const parents = new Set();
      const editable = [];
      for (const mutation of mutations) {
        const { type, target } = mutation;
        const owner = index.get(target);
        if (type === 'characterData') {
          if (!owner) continue;
          const original = owner.originals.find((o) => o.node === target);
          if (original) original.written = true;
          else owner.touched = true;
          dirty.add(owner);
        } else if (type === 'childList') {
          if (owner && isOurs(target)) {
            owner.touched = true;
            dirty.add(owner);
          }
          for (const node of mutation.removedNodes) {
            const record = index.get(node);
            if (record) dirty.add(record);
          }
          parents.add(target);
        } else {
          editable.push(target);
        }
      }
      // 在記錄過的節點旁邊插入或移除內容，也會讓順序不對
      for (const parent of parents) {
        for (let node = parent.firstChild; node; node = node.nextSibling) {
          const record = index.get(node);
          if (record) dirty.add(record);
        }
      }
      // 變成可編輯區之前要先還原
      if (editable.length) {
        for (const record of index.values()) {
          if (editable.some((element) => element.contains(record.originals[0].node))) dirty.add(record);
        }
      }
      const units = new Set([...dirty].map((record) => record.unit));
      if (dirty.size) {
        beforeRestore?.(units, dirty.size);
        batch(() => {
          for (const record of dirty) restoreRecord(record);
        });
      }
      return units;
    }

    /** 網頁複製出來的包裝元素（沒有紀錄）拆掉，只留文字 */
    function unwrapStrays(node) {
      if (node.nodeType !== Node.ELEMENT_NODE || !node.isConnected) return;
      const found = [...node.getElementsByTagName(BIG), ...node.getElementsByTagName(RUN)];
      if (isOurs(node)) found.push(node);
      for (const element of found) {
        if (!index.has(element) && element.parentNode) element.replaceWith(...element.childNodes);
      }
    }

    return {
      prepare,
      batch,
      restore,
      restoreAll,
      react,
      unwrapStrays,
      /** 網頁寫入了某個文字節點 */
      written: (node) => reads.delete(node),
      get size() { return index.size; },
    };
  }

  root.HL.enlarger = { createEnlarger, bigElement, RULES };
})(globalThis);
