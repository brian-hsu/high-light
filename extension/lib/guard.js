// 放大字體時，網頁原本的文字節點只剩前半段（SPEC 6.1.1）。網頁的程式可能還拿著這個節點，
// 所以這支程式在網頁自己的執行環境裡，只接管被截短的節點：網頁要讀寫它之前，先請擴充
// 立即還原，之後的操作就作用在原本完整的節點上。不使用擴充的任何功能，只靠 DOM 事件溝通。
(() => {
  'use strict';

  const describe = Object.getOwnPropertyDescriptor;
  // [名稱, 原生定義, 讀取前是否要還原]
  // textContent 不在讀取時還原：操作錄影之類的工具會在每次變動時讀它，還原了就無法放大
  const PROPERTIES = [
    ['data', describe(CharacterData.prototype, 'data'), true],
    ['nodeValue', describe(Node.prototype, 'nodeValue'), true],
    ['textContent', describe(Node.prototype, 'textContent'), false],
    ['length', describe(CharacterData.prototype, 'length'), true],
    ['wholeText', describe(Text.prototype, 'wholeText'), true],
  ];
  // [名稱, 會不會修改內容]
  const METHODS = [
    ['appendData', true], ['insertData', true], ['deleteData', true], ['replaceData', true],
    ['splitText', true], ['substringData', false], ['cloneNode', false],
  ];

  const held = new Set(); // 目前接管中的節點

  /** 事件是同步的，回來時節點已經是完整內容 */
  const release = (node, writing) => node.dispatchEvent(new Event(writing ? 'hlx-write' : 'hlx-read'));

  // 沒辦法在單一節點上接管的操作，第一次需要時才包一層原生方法
  let patched = false;
  function patchPrototypes() {
    if (patched) return;
    patched = true;
    const wrap = (prototype, name, around) => {
      const native = prototype[name];
      Object.defineProperty(prototype, name, {
        value: { [name](...args) { return around.call(this, native, args); } }[name],
      });
    };

    // normalize 會刪掉清空的節點、合併相鄰節點，範圍內有接管中的節點時要先全部還原
    wrap(Node.prototype, 'normalize', function (native) {
      for (const node of [...held]) {
        if (this.contains(node)) release(node, true);
      }
      return native.call(this);
    });

    // 用事先算好的位置選取文字時可能超過截短後的長度：只有原生方法丟出錯誤時才還原再試一次
    const retry = (positions) => function (native, args) {
      try {
        return native.apply(this, args);
      } catch (error) {
        const nodes = positions.map((i) => args[i]).filter((node) => held.has(node));
        if (!nodes.length) throw error;
        for (const node of nodes) release(node, false);
        return native.apply(this, args);
      }
    };
    wrap(Range.prototype, 'setStart', retry([0]));
    wrap(Range.prototype, 'setEnd', retry([0]));
    wrap(Selection.prototype, 'collapse', retry([0]));
    wrap(Selection.prototype, 'extend', retry([0]));
    wrap(Selection.prototype, 'setBaseAndExtent', retry([0, 2]));
  }

  addEventListener('hlx-hold', (event) => {
    const node = event.composedPath()[0];
    const names = [];
    const define = (name, descriptor) => {
      Object.defineProperty(node, name, { configurable: true, ...descriptor });
      names.push(name);
    };
    patchPrototypes();
    held.add(node);
    for (const [name, native, onRead] of PROPERTIES) {
      define(name, {
        get() {
          if (onRead) release(node, false);
          return native.get.call(node);
        },
        set: native.set && ((value) => {
          release(node, true);
          native.set.call(node, value);
        }),
      });
    }
    for (const [name, writes] of METHODS) {
      const native = node[name];
      define(name, {
        value(...args) {
          release(node, writes);
          return native.apply(node, args);
        },
      });
    }
    node.addEventListener('hlx-unhold', () => {
      for (const name of names) delete node[name];
      held.delete(node);
    }, { once: true });
  }, true);
})();
