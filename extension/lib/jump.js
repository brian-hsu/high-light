// 主頁面命中之間的跳轉。
(function (root) {
  'use strict';

  /**
   * 位置表示成從根節點起的索引路徑，最後接上節點內的偏移，逐項比較即為頁面順序。
   * shadow root 排在宿主的一般子節點之前。
   */
  function createPosition() {
    const indexes = new Map();
    function indexOf(node, parent) {
      if (!indexes.has(node)) {
        let i = 0;
        for (let child = parent.firstChild; child; child = child.nextSibling) indexes.set(child, i++);
      }
      return indexes.get(node);
    }
    return (range) => {
      const path = [range.startOffset];
      for (let node = range.startContainer; node.parentNode || node.host;) {
        const parent = node.parentNode;
        path.push(parent ? indexOf(node, parent) : -1);
        node = parent || node.host;
      }
      return path.reverse();
    };
  }

  function compare(a, b) {
    const length = Math.min(a.length, b.length);
    for (let i = 0; i < length; i++) {
      if (a[i] !== b[i]) return a[i] - b[i];
    }
    return a.length - b.length;
  }

  /** 把範圍捲到畫面中間，包含頁面內部的捲動區塊 */
  function scrollToRange(range) {
    const element = range.startContainer.parentElement || range.startContainer.getRootNode().host;
    element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    const middle = () => {
      const r = range.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    };
    // 元素本身可能比畫面高，再依命中的實際位置由內而外微調
    for (let box = element; box && box !== document.documentElement && box !== document.body;
      box = box.parentElement || box.getRootNode().host) {
      if (box.scrollHeight <= box.clientHeight || !/auto|scroll/.test(getComputedStyle(box).overflowY)) continue;
      const rect = box.getBoundingClientRect();
      box.scrollBy({ top: middle().y - (rect.top + rect.height / 2), behavior: 'instant' });
    }
    const point = middle();
    scrollBy({ top: point.y - innerHeight / 2, behavior: 'instant' });
    if (point.x < 0 || point.x > innerWidth) scrollBy({ left: point.x - innerWidth / 2, behavior: 'instant' });
  }

  function createJumper(engine, highlighter) {
    let filter = null; // 只在這個 key 的命中之間跳轉
    let anchor = null; // 目前命中的位置；live Range，頁面變動時跟著調整
    let currentKey = null;

    /** 符合篩選的可見命中，依頁面順序；position 供比較 */
    function list() {
      const position = createPosition();
      const hits = engine.visibleHits()
        .filter((hit) => !filter || hit.key === filter)
        .map((hit) => ({ ...hit, position: position(hit.range) }))
        .sort((a, b) => compare(a.position, b.position));
      return { hits, position };
    }

    function findCurrent(hits) {
      if (!anchor) return -1;
      return hits.findIndex((hit) => hit.key === currentKey
        && hit.range.startContainer === anchor.startContainer && hit.range.startOffset === anchor.startOffset);
    }

    function setCurrent(hit) {
      anchor = hit ? hit.range.cloneRange() : null;
      currentKey = hit?.key ?? null;
      highlighter.setCurrent(hit?.range ?? null);
    }

    /** 目前命中已不存在時，它原本位置之後的第一個命中索引（沒有則 -1） */
    function indexAfterAnchor(hits, position) {
      const at = position(anchor);
      return hits.findIndex((hit) => compare(hit.position, at) >= 0);
    }

    const state = (hits = list().hits) => ({ index: findCurrent(hits) + 1, total: hits.length, filter });

    return {
      /** direction：1 下一個、-1 上一個 */
      go(direction) {
        const { hits, position } = list();
        if (!hits.length) return state(hits);
        const n = hits.length;
        let index = findCurrent(hits);
        if (index !== -1) index = (index + direction + n) % n;
        else if (anchor) {
          const after = indexAfterAnchor(hits, position);
          if (direction > 0) index = Math.max(after, 0);
          else index = ((after === -1 ? n : after) - 1 + n) % n;
        } else {
          // 第一次跳轉：從目前畫面位置往下找
          index = Math.max(hits.findIndex((hit) => hit.range.getBoundingClientRect().top >= 0), 0);
        }
        setCurrent(hits[index]);
        scrollToRange(hits[index].range);
        return state(hits);
      },

      setFilter(key) {
        filter = key || null;
        if (filter && filter !== currentKey) setCurrent(null);
        return state();
      },

      /** 重新掃描後：保持目前命中；它已消失就移到最近的下一個（不捲動） */
      refresh() {
        if (!anchor) return;
        const { hits, position } = list();
        const index = findCurrent(hits);
        if (index !== -1) highlighter.setCurrent(hits[index].range);
        else if (hits.length) setCurrent(hits[Math.max(indexAfterAnchor(hits, position), 0)]);
        else highlighter.setCurrent(null);
      },

      /** 規則改變：篩選的關鍵字不存在時取消；沒有任何規則時忘掉目前位置 */
      rulesChanged(keys) {
        if (filter && !keys.has(filter)) filter = null;
        if (!keys.size) setCurrent(null);
      },

      state,
      get key() { return filter; },
      /** 目前命中的位置；放大字體改動文字節點時要一起維持 */
      get anchor() { return anchor; },
    };
  }

  (root.HL = root.HL || {}).jump = { createJumper };
})(globalThis);
