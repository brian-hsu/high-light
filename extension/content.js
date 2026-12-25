// 協調比對、掃描、標記。掃描分段執行，避免卡住頁面。
(function () {
  'use strict';
  const { matcher, scanner, highlighter: highlighterModule } = globalThis.HL;

  const SLICE_MS = 10;
  const highlighter = highlighterModule.createHighlighter();
  const units = new Map(); // 單位 -> 命中 [{ range, color, key }]
  const queue = new Set(); // 待掃描的單位
  let compiled = null;
  let job = null; // 目前單位的掃描工作（generator）
  let scheduled = false;
  const stats = { scanStarted: 0, scanMs: 0, maxSliceMs: 0, slices: 0, unitsScanned: 0 };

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

  function dropHits(unit) {
    for (const hit of units.get(unit) || []) highlighter.remove(hit.color, hit.range);
  }

  function* scanUnit(unit) {
    const { segments, children } = scanner.collect(unit);
    for (const child of children) {
      if (!units.has(child)) queue.add(child);
    }
    dropHits(unit);
    const hits = [];
    units.set(unit, hits);
    stats.unitsScanned++;
    for (const segment of segments) {
      for (const { start, end, data } of compiled.match(segment.text)) {
        const range = scanner.toRange(segment, start, end);
        if (!range) continue;
        highlighter.add(data.color, range);
        hits.push({ range, color: data.color, key: data.key });
      }
      yield;
    }
  }

  function runSlice() {
    scheduled = false;
    if (!compiled) return;
    const started = performance.now();
    while (performance.now() - started < SLICE_MS) {
      if (!job) {
        const unit = queue.values().next().value;
        if (!unit) break;
        queue.delete(unit);
        job = scanUnit(unit);
      }
      if (job.next().done) job = null;
    }
    const elapsed = performance.now() - started;
    stats.slices++;
    stats.maxSliceMs = Math.max(stats.maxSliceMs, elapsed);
    if (job || queue.size) schedule();
    else stats.scanMs = performance.now() - stats.scanStarted;
  }

  /** 清除全部標記並停止掃描 */
  function clear() {
    compiled = null;
    job = null;
    queue.clear();
    units.clear();
    highlighter.clear();
  }

  /** specs：matcher.compile 的輸入，data 為 { color, key } */
  function setRules(specs) {
    clear();
    const next = matcher.compile(specs);
    if (!next.size) return;
    compiled = next;
    Object.assign(stats, { scanMs: 0, maxSliceMs: 0, slices: 0, unitsScanned: 0 });
    enqueue(document.documentElement);
  }

  globalThis.HL.app = { setRules, clear, stats, units };

  setRules([{ text: '台灣', rank: 1, order: 0, data: { color: '#ffe066', key: 'demo' } }]);
})();
