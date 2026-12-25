// 監聽設定變化，依網站決定生效的規則，交給掃描引擎。
(function () {
  'use strict';
  const { storage, rules, engine: engineModule } = globalThis.HL;

  const engine = engineModule.createEngine();
  const store = storage.createStore(chrome.storage.local);
  const isTop = window === window.top;
  let signature = '';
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

  async function refresh() {
    const ticket = ++latest;
    hostPromise ||= topHost();
    const [data, host] = await Promise.all([store.load(), hostPromise]);
    if (ticket !== latest) return; // 有更新的設定正在載入
    const specs = typeof host === 'string' ? rules.buildSpecs(data, host) : [];
    const next = JSON.stringify(specs);
    if (next !== signature) {
      signature = next;
      engine.setRules(specs);
    }
    engine.loaded = true;
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local') refresh();
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === 'getHost' && isTop) sendResponse(location.hostname);
  });

  globalThis.HL.app = engine;
  refresh();
})();
