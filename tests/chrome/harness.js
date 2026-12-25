'use strict';
// 用獨立的暫存設定檔啟動 Chrome，以 DevTools pipe 控制，不影響使用者平常的 Chrome。
const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const EXTENSION = path.join(ROOT, 'extension');
const PAGES = path.join(ROOT, 'tests/pages');
const OUT = path.join(__dirname, 'out');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 測試頁伺服器。routes 可放動態頁面：{ '/x.html': '<html>…' } */
async function startServer(routes = {}) {
  const server = http.createServer((req, res) => {
    const name = new URL(req.url, 'http://x').pathname;
    if (name === '/favicon.ico') return res.writeHead(204).end();
    let body = routes[name];
    if (body === undefined) {
      const file = path.join(PAGES, path.basename(name));
      if (!fs.existsSync(file)) return res.writeHead(404).end('not found');
      body = fs.readFileSync(file, 'utf8');
    }
    const port = server.address().port;
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(String(body).replaceAll('{{PORT}}', String(port)));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    port,
    url: (file, host = 'localhost') => `http://${host}:${port}/${file}`,
    close: () => { server.closeAllConnections(); server.close(); },
  };
}

class Session {
  constructor(browser, sessionId, targetId) {
    this.browser = browser;
    this.sessionId = sessionId;
    this.targetId = targetId;
    this.contexts = new Map(); // contextId -> context
  }

  send(method, params) {
    return this.browser.send(method, params, this.sessionId);
  }

  async eval(expression, { contextId } = {}) {
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', {
      expression, contextId, awaitPromise: true, returnByValue: true, userGesture: true,
    });
    if (exceptionDetails) {
      throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    }
    return result.value;
  }

  /** content script 所在的隔離環境 */
  async isolated(expression) {
    const context = [...this.contexts.values()].reverse()
      .find((c) => c.auxData?.type === 'isolated' && c.name === '關鍵字 Highlight');
    if (!context) throw new Error('找不到 content script 的執行環境');
    return this.eval(expression, { contextId: context.id });
  }

  async waitFor(expression, { timeout = 8000, contextEval } = {}) {
    const run = contextEval || ((e) => this.eval(e));
    const deadline = Date.now() + timeout;
    let last;
    for (;;) {
      try {
        last = await run(expression);
        if (last) return last;
      } catch (error) {
        last = error.message;
      }
      if (Date.now() > deadline) throw new Error(`等待逾時：${expression}（最後結果：${JSON.stringify(last)}）`);
      await sleep(30);
    }
  }

  async navigate(url) {
    this.contexts.clear();
    await this.send('Page.navigate', { url });
    await this.waitFor(`location.href === ${JSON.stringify(url)} && document.readyState === 'complete'`);
  }

  async screenshot(name) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, name), Buffer.from(data, 'base64'));
  }

  /** 用真正的滑鼠事件點擊元素 */
  async click(selector) {
    const point = await this.waitFor(`(() => { const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect();
      return r.width && r.height ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; })()`);
    const base = { ...point, button: 'left', clickCount: 1 };
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...base });
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...base });
  }

  /** 按一個鍵；modifiers：Alt=1、Ctrl=2、Shift=8 */
  async press(key, { code = key, keyCode = 0, modifiers = 0, text } = {}) {
    const base = { key, code, modifiers, windowsVirtualKeyCode: keyCode };
    await this.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', text, ...base });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  }

  /** 像使用者一樣輸入文字（取代選取範圍） */
  type(text) {
    return this.send('Input.insertText', { text });
  }

  /** 自動回應 confirm()，回傳出現過的訊息 */
  autoDialog(accept = () => true) {
    const messages = [];
    this.browser.listeners.add(({ method, params, sessionId }) => {
      if (method !== 'Page.javascriptDialogOpening' || sessionId !== this.sessionId) return;
      messages.push(params.message);
      this.send('Page.handleJavaScriptDialog', { accept: accept(params.message) }).catch(() => {});
    });
    return messages;
  }

  /** 附加在此分頁下、位於其他程序的 iframe */
  frames() {
    return [...this.browser.sessions.values()].filter((s) => s.parent === this.sessionId);
  }

  close() {
    return this.browser.send('Target.closeTarget', { targetId: this.targetId });
  }
}

class Browser {
  constructor(child, userDataDir, ownsProfile) {
    this.child = child;
    this.userDataDir = userDataDir;
    this.ownsProfile = ownsProfile;
    this.nextId = 1;
    this.pending = new Map();
    this.sessions = new Map();
    this.errors = [];
    this.listeners = new Set();
    this.stderr = '';
    child.stderr.on('data', (d) => { this.stderr = (this.stderr + d).slice(-20000); });
    let buffer = '';
    child.stdio[4].setEncoding('utf8');
    child.stdio[4].on('data', (chunk) => {
      buffer += chunk;
      let end;
      while ((end = buffer.indexOf('\0')) !== -1) {
        this.handle(JSON.parse(buffer.slice(0, end)));
        buffer = buffer.slice(end + 1);
      }
    });
    this.exited = new Promise((resolve) => child.on('exit', resolve));
    this.exited.then(() => {
      for (const { reject, timer } of this.pending.values()) {
        clearTimeout(timer);
        reject(new Error(`Chrome 已結束\n${this.stderr}`));
      }
      this.pending.clear();
    });
  }

  handle(message) {
    if (message.id) {
      const call = this.pending.get(message.id);
      if (!call) return;
      this.pending.delete(message.id);
      clearTimeout(call.timer);
      if (message.error) call.reject(new Error(`${call.method}: ${message.error.message}`));
      else call.resolve(message.result);
      return;
    }
    const { method, params, sessionId } = message;
    const session = this.sessions.get(sessionId);
    if (method === 'Runtime.executionContextCreated') session?.contexts.set(params.context.id, params.context);
    if (method === 'Runtime.executionContextDestroyed') session?.contexts.delete(params.executionContextId);
    if (method === 'Runtime.executionContextsCleared') session?.contexts.clear();
    if (method === 'Runtime.exceptionThrown') {
      this.errors.push(params.exceptionDetails.exception?.description || params.exceptionDetails.text);
    }
    if (method === 'Runtime.consoleAPICalled' && ['error', 'warning', 'assert'].includes(params.type)) {
      this.errors.push(params.args.map((a) => a.value ?? a.description).join(' '));
    }
    if (method === 'Log.entryAdded' && ['error', 'warning'].includes(params.entry.level)) {
      this.errors.push(`${params.entry.text} ${params.entry.url || ''}`);
    }
    if (method === 'Target.attachedToTarget' && sessionId) {
      const child = new Session(this, params.sessionId, params.targetInfo.targetId);
      child.parent = sessionId;
      this.sessions.set(params.sessionId, child);
      this.prepare(child).catch(() => {});
    }
    if (method === 'Target.detachedFromTarget') this.sessions.delete(params.sessionId);
    for (const listener of this.listeners) listener(message);
  }

  send(method, params = {}, sessionId) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} 逾時`));
      }, 20000);
      this.pending.set(id, { resolve, reject, method, timer });
      this.child.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
    });
  }

  async prepare(session) {
    const results = [session.send('Runtime.enable'), session.send('Log.enable')];
    results.push(session.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }));
    await Promise.all(results.map((p) => p.catch(() => {})));
    await session.send('Page.enable').catch(() => {});
  }

  async attach(targetId) {
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
    const session = new Session(this, sessionId, targetId);
    this.sessions.set(sessionId, session);
    await this.prepare(session);
    return session;
  }

  async newPage(url) {
    const { targetId } = await this.send('Target.createTarget', { url: 'about:blank' });
    const session = await this.attach(targetId);
    if (url) await session.navigate(url);
    return session;
  }

  async targets() {
    const { targetInfos } = await this.send('Target.getTargets', { filter: [{}] });
    return targetInfos;
  }

  async waitForTarget(predicate, timeout = 8000) {
    const deadline = Date.now() + timeout;
    for (;;) {
      const found = (await this.targets()).find(predicate);
      if (found) return found;
      if (Date.now() > deadline) throw new Error('等不到指定的目標');
      await sleep(50);
    }
  }

  async worker() {
    const target = await this.waitForTarget((t) => t.type === 'service_worker' && t.url.includes(this.extensionId));
    const existing = [...this.sessions.values()].find((s) => s.targetId === target.targetId);
    return existing || this.attach(target.targetId);
  }

  /** 開啟擴充頁面（設定頁、popup） */
  extensionPage(file) {
    return this.newPage(`chrome-extension://${this.extensionId}/${file}`);
  }

  /** 從 chrome://extensions 讀取擴充的錯誤與警告 */
  async extensionProblems() {
    const page = await this.newPage('chrome://extensions/');
    await page.eval('chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true })');
    const info = await page.eval(`chrome.developerPrivate.getExtensionInfo(${JSON.stringify(this.extensionId)})`);
    await page.close();
    return {
      state: info.state,
      manifestErrors: info.manifestErrors.map((e) => e.message),
      runtimeErrors: info.runtimeErrors.map((e) => e.message),
      installWarnings: info.installWarnings,
      permissions: info.permissions.simplePermissions.map((p) => p.message),
    };
  }

  async close() {
    this.send('Browser.close').catch(() => {});
    const timer = setTimeout(() => this.child.kill('SIGKILL'), 5000);
    await this.exited;
    clearTimeout(timer);
    if (this.ownsProfile) fs.rmSync(this.userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

/** installed：設定檔裡已安裝過擴充時給 id，啟動後不再重新載入 */
async function launch({ headless = true, userDataDir, env = {}, extraArgs = [], installed, load = true, cwd } = {}) {
  const ownsProfile = !userDataDir;
  const profile = userDataDir || fs.mkdtempSync(path.join(os.tmpdir(), 'hl-profile-'));
  const args = [
    `--user-data-dir=${profile}`,
    '--remote-debugging-pipe',
    '--enable-unsafe-extension-debugging',
    '--no-first-run',
    '--no-default-browser-check',
    '--password-store=basic',
    '--use-mock-keychain',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-sync',
    '--lang=zh-TW',
    '--window-size=1100,800',
    // 測試用網域一律指向本機，不連外
    '--host-resolver-rules=MAP example.com 127.0.0.1, MAP *.example.com 127.0.0.1, MAP notexample.com 127.0.0.1, MAP other.test 127.0.0.1',
    ...(headless ? ['--headless=new'] : []),
    ...extraArgs,
    'about:blank',
  ];
  const child = spawn('google-chrome', args, {
    cwd,
    stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'],
    env: { ...process.env, LANGUAGE: 'zh_TW', ...env },
  });
  const browser = new Browser(child, profile, ownsProfile);
  const id = installed || load && (await browser.send('Extensions.loadUnpacked', { path: EXTENSION })).id;
  browser.extensionId = id;
  return browser;
}

module.exports = { launch, startServer, sleep, ROOT, EXTENSION, PAGES, OUT, execFile };
