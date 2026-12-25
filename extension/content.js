// 監聽設定變化，依網站決定生效的規則，交給掃描引擎。
(function () {
  'use strict';
  const { storage, rules, engine: engineModule, jump } = globalThis.HL;

  const REPORT_INTERVAL_MS = 500;
  const engine = engineModule.createEngine({
    onIdle() {
      jumper.refresh();
      scheduleReport();
    },
    tracked: () => (jumper.anchor ? [jumper.anchor] : []),
  });
  const jumper = jump.createJumper(engine, engine.highlighter);
  const store = storage.createStore(chrome.storage.local);
  const isTop = window === window.top;
  let signature = '';
  let temp = null; // 此分頁的臨時關鍵字
  let tempReady = null;
  let tempVersion = 0;
  let latest = 0;

  /** iframe 依最上層網頁的網域判斷 */
  async function topHost() {
    if (isTop) return location.hostname;
    const origins = location.ancestorOrigins;
    const origin = origins[origins.length - 1];
    if (origin && origin !== 'null') return new URL(origin).hostname;
    // 上層來源被遮蔽時，向最上層的 content script 詢問
    return chrome.runtime.sendMessage({ type: 'topHost' });
  }

  let hostPromise = null;
  let reported = '';
  let reportTimer = 0;
  let lastReport = 0;

  /** 傳訊息給背景程式；擴充重新載入後舊的 content script 會失效，忽略錯誤 */
  function send(message) {
    try {
      chrome.runtime.sendMessage(message).catch(() => {});
    } catch { /* Extension context invalidated */ }
  }

  function report() {
    clearTimeout(reportTimer);
    reportTimer = 0;
    lastReport = performance.now();
    const result = engine.count();
    const next = JSON.stringify(result);
    if (next === reported) return;
    reported = next;
    send({ type: 'counts', ...result });
  }

  function scheduleReport() {
    reportTimer ||= setTimeout(report, Math.max(0, lastReport + REPORT_INTERVAL_MS - performance.now()));
  }

  /** 向背景程式查詢；查詢期間若已收到推送，以推送為準 */
  function loadTemp() {
    const version = ++tempVersion;
    tempReady = (async () => {
      try {
        const value = await chrome.runtime.sendMessage({ type: 'getTemp' });
        if (version === tempVersion) temp = value;
      } catch { /* 擴充重新載入後舊的 content script 會失效 */ }
    })();
  }

  async function refresh() {
    const ticket = ++latest;
    hostPromise ||= topHost();
    const [data, host] = await Promise.all([store.load(), hostPromise, tempReady]);
    if (ticket !== latest) return; // 有更新的設定正在載入
    const specs = typeof host === 'string' ? rules.buildSpecs(data, host, temp) : [];
    const next = JSON.stringify(specs);
    if (next !== signature) {
      signature = next;
      jumper.rulesChanged(new Set(specs.map((spec) => spec.data.key)));
      engine.setRules(specs);
    }
    if (!specs.length) report();
    engine.loaded = true;
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local') refresh();
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === 'getHost' && isTop) sendResponse(location.hostname);
    // 跳轉只在主頁面進行
    if (isTop && message.type === 'nav') sendResponse(jumper.go(message.direction));
    if (isTop && message.type === 'navState') sendResponse(jumper.state());
    if (isTop && message.type === 'filter') sendResponse(jumper.setFilter(message.key));
    if (message.type === 'temp') {
      temp = message.temp;
      tempVersion++;
      refresh();
    }
    if (message.type === 'recount') {
      const result = engine.count();
      reported = JSON.stringify(result);
      sendResponse(result);
    }
  });

  // 離開頁面（含 iframe 被移除）時清掉這份文件的數量；從上一頁快取回來時重新回報
  addEventListener('pagehide', () => send({ type: 'bye' }));
  addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    reported = '';
    report();
    // 在快取期間收不到通知，重新讀一次
    loadTemp();
    refresh();
  });

  globalThis.HL.app = engine;
  loadTemp();
  refresh();
})();
