// 文字正規化、比對、重疊處理。純函式，不碰 DOM。
//
// 共用模組寫法：同一份檔案可用於 content script、背景程式（importScripts）、
// 擴充頁面（<script>）和 Node（require），不需打包。
(function (root) {
  'use strict';

  const zhTable = typeof require === 'function' ? require('./zh-table.js') : root.HL.zhTable;

  const DEFAULT_OPTIONS = Object.freeze({
    caseSensitive: false,
    wholeWord: false,
    wildcard: false,
    foldWidth: true,
    foldChinese: true,
  });

  const WHITESPACE = /\s/;
  const WORD_CHAR = '[A-Za-z0-9_]';
  const ALNUM = '[A-Za-z0-9]';
  // 全字匹配：比對結果的首尾是英數字時，該側相鄰字元不可為英數字或底線
  const START_BOUNDARY = `(?<!${WORD_CHAR}(?=${ALNUM}))`;
  const END_BOUNDARY = `(?!(?<=${ALNUM})${WORD_CHAR})`;
  const isWord = (c) => c !== undefined && /[A-Za-z0-9_]/.test(c);
  const isAlnum = (c) => c !== undefined && /[A-Za-z0-9]/.test(c);

  /**
   * 轉成比對用的文字。starts[i]、ends[i] 是轉換後第 i 個碼元在原文中的範圍，
   * 因為全形、大小寫或連續空白可能讓長度改變。
   */
  function normalize(text, options) {
    const { caseSensitive, foldWidth, foldChinese } = options;
    const starts = new Int32Array(text.length * 2);
    const ends = new Int32Array(text.length * 2);
    let out = '';
    let length = 0;
    let inSpace = false;
    for (let i = 0; i < text.length;) {
      let code = text.codePointAt(i);
      const next = i + (code > 0xffff ? 2 : 1);
      if (foldWidth) {
        if (code >= 0xff01 && code <= 0xff5e) code -= 0xfee0;
        else if (code === 0x3000) code = 0x20;
      }
      let c = String.fromCodePoint(code);
      // 未開啟全形半形時，全形空白視為一般字元
      if (code !== 0x3000 && WHITESPACE.test(c)) {
        if (inSpace) {
          ends[length - 1] = next;
          i = next;
          continue;
        }
        inSpace = true;
        c = ' ';
      } else {
        inSpace = false;
        if (!caseSensitive) c = c.toLowerCase();
        if (foldChinese) c = zhTable.get(c) || c;
      }
      for (let k = 0; k < c.length; k++) {
        starts[length] = i;
        ends[length] = next;
        length++;
      }
      out += c;
      i = next;
    }
    return { text: out, starts, ends };
  }

  /** 把萬用字元寫法拆成 literal、one（?）、many（*），並去掉頭尾的 * */
  function parseWildcard(source) {
    const tokens = [];
    let literal = '';
    const flush = () => {
      if (literal) tokens.push({ type: 'literal', value: literal });
      literal = '';
    };
    for (let i = 0; i < source.length; i++) {
      const c = source[i];
      if (c === '\\' && '?*\\'.includes(source[i + 1] || 'x')) {
        literal += source[++i];
      } else if (c === '?' || c === '*') {
        flush();
        tokens.push({ type: c === '?' ? 'one' : 'many' });
      } else {
        literal += c;
      }
    }
    flush();
    while (tokens[0]?.type === 'many') tokens.shift();
    while (tokens[tokens.length - 1]?.type === 'many') tokens.pop();
    return tokens;
  }

  /** 把一般文字寫成萬用字元模式下的原意 */
  function escapeWildcard(text) {
    return text.replace(/[\\?*]/g, '\\$&');
  }

  /** 回傳不接受的原因，可接受時回傳 null */
  function validateKeyword(text, options) {
    const source = String(text).trim();
    if (!source) return '關鍵字不能是空白';
    if (options.wildcard && !parseWildcard(source).some((t) => t.type === 'literal' && t.value.trim())) {
      return '萬用字元關鍵字至少要有一個一般字元（要比對符號本身請寫 \\? 或 \\*）';
    }
    return null;
  }

  function compileKeyword(spec) {
    const options = { ...DEFAULT_OPTIONS, ...spec.options };
    if (validateKeyword(spec.text, options)) return null;
    const source = String(spec.text).trim();
    const normKey = `${+options.caseSensitive}${+options.foldWidth}${+options.foldChinese}`;
    const compiled = { spec, options, normKey };
    if (!options.wildcard) {
      compiled.literal = normalize(source, options).text;
      return compiled;
    }
    const tokens = parseWildcard(source);
    let pattern = '';
    compiled.required = [];
    for (const token of tokens) {
      if (token.type === 'one') pattern += '[^]';
      else if (token.type === 'many') pattern += '[^]*?';
      else {
        const value = normalize(token.value, options).text;
        compiled.required.push(value);
        pattern += value.replace(/[\^$\\.*+?()[\]{}|/]/g, '\\$&');
      }
    }
    if (options.wholeWord) pattern = START_BOUNDARY + pattern + END_BOUNDARY;
    compiled.regex = new RegExp(pattern, 'gu');
    return compiled;
  }

  /** 找出一個關鍵字的所有候選位置（含彼此重疊者），位置為正規化後的索引 */
  function findCandidates(compiled, text, add) {
    const { literal, regex, required, options } = compiled;
    if (literal !== undefined) {
      for (let i = text.indexOf(literal); i !== -1; i = text.indexOf(literal, i + 1)) {
        const j = i + literal.length;
        if (options.wholeWord) {
          if (isAlnum(text[i]) && isWord(text[i - 1])) continue;
          if (isAlnum(text[j - 1]) && isWord(text[j])) continue;
        }
        add(i, j);
      }
      return;
    }
    if (!required.every((part) => text.includes(part))) return;
    regex.lastIndex = 0;
    for (let m = regex.exec(text); m; m = regex.exec(text)) {
      add(m.index, m.index + m[0].length);
      regex.lastIndex = m.index + (text.codePointAt(m.index) > 0xffff ? 2 : 1);
    }
  }

  /**
   * specs：[{ text, options, rank, order, data }]
   *   rank  越小越優先（臨時關鍵字 0，群組依順序）
   *   order 在清單中的位置
   * 回傳的 match(文字) 給出不重疊的 [{ start, end, data }]，依位置排序。
   */
  function compile(specs) {
    const keywords = specs.map(compileKeyword).filter(Boolean);

    function match(source) {
      const normalized = new Map();
      const candidates = [];
      for (const keyword of keywords) {
        let norm = normalized.get(keyword.normKey);
        if (!norm) {
          norm = normalize(source, keyword.options);
          normalized.set(keyword.normKey, norm);
        }
        findCandidates(keyword, norm.text, (i, j) => {
          candidates.push({ start: norm.starts[i], end: norm.ends[j - 1], spec: keyword.spec });
        });
      }
      if (!candidates.length) return [];

      // 優先序：rank、較長者、清單順序、位置
      candidates.sort((a, b) => a.spec.rank - b.spec.rank
        || (b.end - b.start) - (a.end - a.start)
        || a.spec.order - b.spec.order
        || a.start - b.start);
      const taken = new Uint8Array(source.length);
      const hits = [];
      for (const { start, end, spec } of candidates) {
        let free = true;
        for (let i = start; i < end; i++) {
          if (taken[i]) { free = false; break; }
        }
        if (!free) continue;
        taken.fill(1, start, end);
        hits.push({ start, end, data: spec.data });
      }
      return hits.sort((a, b) => a.start - b.start);
    }

    return { match, size: keywords.length };
  }

  const api = { DEFAULT_OPTIONS, normalize, parseWildcard, escapeWildcard, validateKeyword, compile };
  (root.HL = root.HL || {}).matcher = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
