// 掃描引擎：分段掃描、監看 DOM 變動、維護每個單位的命中。
(function (root) {
  'use strict';
  const { matcher, scanner, highlighter: highlighterModule, enlarger: enlargerModule } = root.HL;

  /** 被收合（寬或高為零且裁切內容）的上層元素藏起來 */
  function isClipped(element, cache) {
    if (!element || element === document.body || element === document.documentElement) return false;
    let clipped = cache.get(element);
    if (clipped === undefined) {
      const style = getComputedStyle(element);
      clipped = (style.overflow !== 'visible' && style.display !== 'inline' && style.display !== 'contents'
        && (element.clientWidth === 0 || element.clientHeight === 0))
        || isClipped(element.parentElement || element.getRootNode().host, cache);
      cache.set(element, clipped);
    }
    return clipped;
  }

  /** 目前看得到的命中才算（收合區塊、隱藏元素不算；捲到畫面外的算） */
  function isVisible(range, cache) {
    const element = range.startContainer.parentElement || range.startContainer.getRootNode().host;
    if (!element?.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false;
    if (isClipped(element, cache)) return false;
    return [...range.getClientRects()].some((r) => r.width > 0 && r.height > 0);
  }

  /**
   * 等頁面穩定後呼叫 done：太早插入元素，會讓伺服器端產生內容的頁面在啟動（hydration）時對不上。
   * 載入完成後等瀏覽器有空再多等一下；一直載不完時最多等 SETTLE_LIMIT_MS。
   */
  function whenSettled(done) {
    const AFTER_LOAD_MS = 500;
    const SETTLE_LIMIT_MS = 10000;
    let started = false;
    const start = () => {
      if (started) return;
      started = true;
      requestIdleCallback(() => setTimeout(done, AFTER_LOAD_MS), { timeout: 3000 });
    };
    if (document.readyState === 'complete') start();
    else {
      addEventListener('load', start, { once: true });
      setTimeout(start, SETTLE_LIMIT_MS);
    }
  }

  /** 使用者按住滑鼠（正在拖曳選取）期間通知 false，放開後通知 true */
  function watchPointer(onRelease) {
    const state = { down: false };
    const release = () => {
      if (!state.down) return;
      state.down = false;
      onRelease();
    };
    addEventListener('mousedown', (e) => { if (e.button === 0) state.down = true; }, true);
    for (const type of ['mouseup', 'dragend', 'contextmenu', 'blur']) addEventListener(type, release, true);
    addEventListener('mousemove', (e) => { if (!(e.buttons & 1)) release(); }, true);
    return state;
  }

  /**
   * onIdle：掃描告一段落或標記清除時呼叫。
   * tracked：回傳放大字體時需要維持位置的 Range。
   */
  function createEngine({ onIdle = () => {}, tracked } = {}) {
    const SLICE_MS = 10;
    const FLUSH_INTERVAL_MS = 200; // 頁面持續變動時最多約每 200 毫秒更新一次
    const SETTLE_MS = 50; // 合併短時間內的變動
    const OBSERVE = { subtree: true, childList: true, characterData: true, attributeFilter: ['contenteditable'] };
    const highlighter = highlighterModule.createHighlighter();
    // 網頁即將修改被截短的節點：立即還原，之後重新掃描
    const accessed = (unit, restore) => {
      dropHits(unit);
      mutate(restore);
      restored.add(unit);
      scheduleFlush();
    };
    const enlarger = enlargerModule.createEnlarger({ tracked, accessed });
    const restored = new Set(); // 因網頁變動而還原、需要重掃的單位
    const waiting = new Set(); // 頁面還沒穩定，之後才能放大的單位
    let enlarging = false; // 目前的規則有沒有要放大的
    let settled = false;
    const pointer = watchPointer(() => { if (job || queue.size) schedule(); });
    whenSettled(() => {
      settled = true;
      for (const unit of waiting) {
        if (unit.isConnected && units.has(unit)) enqueue(unit);
      }
      waiting.clear();
    });
    const units = new Map(); // 單位 -> 命中 [{ range, key }]
    const queue = new Set(); // 待掃描的單位
    let compiled = null;
    let job = null; // 目前單位的掃描工作（generator）
    let jobUnit = null;
    let scheduled = false;
    const stats = { scanStarted: 0, scanMs: 0, maxSliceMs: 0, slices: 0, unitsScanned: 0, flushes: 0, observing: false };
    let records = []; // 尚未處理的 DOM 變動
    let flushTimer = 0;
    let lastFlush = 0;
    const observer = new MutationObserver(onMutations);

    function onMutations(list) {
      if (!list.length) return;
      for (const record of list) {
        records.push(record);
        if (record.type === 'characterData') enlarger.written(record.target);
      }
      if (enlarger.size) {
        // 在畫面更新前先還原，再排入重新掃描
        const changed = enlarger.react(list, (affected, size) => {
          if (size > 100) affected.forEach(dropHits);
        });
        for (const unit of changed) restored.add(unit);
        observer.takeRecords(); // 還原是自己的修改
      }
      scheduleFlush();
    }

    /** 擴充自己修改網頁都經過這裡，不觸發重新掃描 */
    function mutate(change) {
      onMutations(observer.takeRecords()); // 先處理網頁尚未通知的變動
      try {
        return change();
      } finally {
        observer.takeRecords();
      }
    }

    const channel = new MessageChannel();
    channel.port1.onmessage = runSlice;

    function schedule() {
      if (scheduled) return;
      scheduled = true;
      channel.port2.postMessage(null);
    }

    function enqueue(unit) {
      if (!queue.size && !job) stats.scanStarted = performance.now();
      queue.add(unit);
      schedule();
    }

    // 網頁上存在大量 live Range 時，每次增刪節點都很慢；用完的移到另一份文件
    const discarded = document.implementation.createHTMLDocument('');

    function dropHits(unit) {
      const hits = units.get(unit);
      if (!hits?.length) return;
      for (const { range } of hits) {
        highlighter.remove(range);
        if (enlarger.size) {
          range.setStart(discarded, 0);
          range.setEnd(discarded, 0);
        }
      }
      hits.length = 0;
    }

    /** 刪掉一個單位的紀錄，之後遇到時重新掃描 */
    function forget(unit) {
      if (!units.has(unit)) return;
      dropHits(unit);
      mutate(() => enlarger.restore(unit));
      units.delete(unit);
      if (jobUnit === unit) job = null;
    }

    function forgetSubtree(node) {
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      for (const element of [node, ...node.getElementsByTagName('*')]) {
        forget(element);
        if (element.shadowRoot) {
          forget(element.shadowRoot);
          for (const child of element.shadowRoot.children) forgetSubtree(child);
        }
      }
    }

    /** 找出負責某個節點的單位；位於排除區域（可編輯區、svg 等）時回傳 null */
    function unitOf(node) {
      let unit = null;
      for (let current = node; current; current = current.parentNode || current.host) {
        if (current.nodeType === Node.ELEMENT_NODE && scanner.isExcluded(current)) return null;
        if (!unit && units.has(current)) unit = current;
      }
      return unit;
    }

    function scheduleFlush() {
      if (flushTimer) return;
      const delay = Math.max(SETTLE_MS, lastFlush + FLUSH_INTERVAL_MS - performance.now());
      flushTimer = setTimeout(flush, delay);
    }

    /** 把累積的變動換成需要重掃的單位 */
    function flush() {
      flushTimer = 0;
      lastFlush = performance.now();
      if (!compiled) return;
      stats.flushes++;
      stats.flushLog = [...(stats.flushLog || []).slice(-19), lastFlush];
      const list = records;
      records = [];
      const targets = new Set();
      const changed = new Set(); // 新增（或搬移）的子樹
      let removed = false;
      for (const record of list) {
        if (record.type === 'attributes') {
          // contenteditable 改變：整棵子樹重新判斷，由上層單位重掃
          changed.add(record.target);
          targets.add(record.target.parentNode || record.target);
          continue;
        }
        targets.add(record.target.nodeType === Node.TEXT_NODE ? record.target.parentNode : record.target);
        for (const node of record.addedNodes || []) changed.add(node);
        if (record.removedNodes?.length) removed = true;
      }
      for (const node of changed) {
        forgetSubtree(node);
        mutate(() => enlarger.unwrapStrays(node));
      }
      if (removed) {
        for (const unit of units.keys()) {
          if (!unit.isConnected) forget(unit);
        }
      }
      for (const target of targets) {
        const unit = target?.isConnected && unitOf(target);
        if (unit) enqueue(unit);
      }
      for (const unit of restored) {
        if (unit.isConnected && units.has(unit)) enqueue(unit);
      }
      restored.clear();
    }

    function* scanUnit(unit) {
      if (unit.nodeType === Node.DOCUMENT_FRAGMENT_NODE) observer.observe(unit, OBSERVE);
      dropHits(unit);
      mutate(() => enlarger.restore(unit)); // 以網頁原本的節點掃描
      const { segments, children } = scanner.collect(unit);
      for (const child of children) {
        if (!units.has(child)) queue.add(child);
      }
      const hits = [];
      units.set(unit, hits);
      stats.unitsScanned++;
      for (let segment of segments) {
        const found = compiled.match(segment.text);
        // 同一段的命中全部算完才包裝，位置不會錯開；沒有放大的群組不經過這裡
        const big = found.filter((hit) => hit.data.style.fontScale > 1)
          .map(({ start, end, data }) => ({ start, end, scale: data.style.fontScale }));
        if (big.length && !settled) waiting.add(unit);
        else if (big.length) {
          yield; // 比對和包裝分屬不同段
          const task = mutate(() => enlarger.prepare(unit, segment, big));
          while (!mutate(() => task.run(SLICE_MS))) yield;
          segment = task.segment;
        }
        for (const { start, end, data } of found) {
          const range = scanner.toRange(segment, start, end);
          if (!range) continue;
          highlighter.add(data.color, data.style, range);
          hits.push({ range, key: data.key });
        }
        yield;
      }
    }

    function runSlice() {
      scheduled = false;
      // 拖曳選取中不改動文字節點，放開滑鼠再繼續
      if (!compiled || (pointer.down && enlarging)) return;
      const started = performance.now();
      enlarger.batch(() => {
        while (performance.now() - started < SLICE_MS) {
          if (!job) {
            const unit = queue.values().next().value;
            if (!unit) break;
            queue.delete(unit);
            if (!unit.isConnected) continue;
            jobUnit = unit;
            job = scanUnit(unit);
          }
          if (job.next().done) job = null;
        }
      });
      const elapsed = performance.now() - started;
      stats.slices++;
      stats.maxSliceMs = Math.max(stats.maxSliceMs, elapsed);
      if (job || queue.size) schedule();
      else {
      stats.scanMs = performance.now() - stats.scanStarted;
      onIdle();
    }
    }

    /** 清除全部標記並停止掃描 */
    function clear() {
      for (const unit of units.keys()) dropHits(unit);
      mutate(() => enlarger.restoreAll());
      observer.disconnect();
      stats.observing = false;
      clearTimeout(flushTimer);
      flushTimer = 0;
      records = [];
      restored.clear();
      waiting.clear();
      compiled = null;
      job = null;
      queue.clear();
      units.clear();
      highlighter.clear();
    }

    /** specs：matcher.compile 的輸入，data 為 { color, style, key }。沒有規則時不監看頁面 */
    function setRules(specs) {
      clear();
      const next = matcher.compile(specs);
      if (!next.size) return;
      compiled = next;
      enlarging = specs.some((spec) => spec.data.style?.fontScale > 1);
      Object.assign(stats, { scanMs: 0, maxSliceMs: 0, slices: 0, unitsScanned: 0, flushes: 0 });
      observer.observe(document.documentElement, OBSERVE);
      stats.observing = true;
      enqueue(document.documentElement);
    }

    /** 目前可見的命中，順序不固定 */
    function visibleHits() {
      const cache = new Map();
      const result = [];
      for (const hits of units.values()) {
        for (const hit of hits) {
          if (isVisible(hit.range, cache)) result.push(hit);
        }
      }
      return result;
    }

    function count() {
      const counts = {};
      const hits = visibleHits();
      for (const { key } of hits) counts[key] = (counts[key] || 0) + 1;
      return { total: hits.length, counts };
    }

    return {
      setRules, clear, count, visibleHits, highlighter, stats, units,
      /** 所有該放大的都已經放大 */
      get enlarged() { return !enlarging || (settled && !job && !queue.size); },
      get wrapCount() { return enlarger.size; },
    };
  }

  root.HL.engine = { createEngine };
})(globalThis);
