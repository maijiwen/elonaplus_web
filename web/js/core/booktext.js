'use strict';
/**
 * 普通书物（id 24 等）的正文——原版 *label_2759（291367-291457）
 *
 *   noteload "data\\book.txt"
 *   var_400 = instr(var_122, 0, "" + var_99(25, item) + "," + lang("JP","EN"))
 *
 * 即：实例字段 f[25] 是书本编号，正文从 `%<no>,JP` / `%<no>,EN` 段取到 `%END`。
 * 翻译表 `web/data/text/book.json` 由 tools/extract_book.py 从 cp932 原文件导出，
 * `zh` 字段留空待翻译；未翻译时按原版中文版习惯回退日文原文。
 */
(function (global) {
  const Elona = global.Elona = global.Elona || {};

  let DATA = null;

  const BookText = {
    inject(d) { DATA = d || null; this._rids = null; return DATA; },

    async load() {
      if (DATA) return DATA;
      if (!Elona.Data || !Elona.Data.fetchJson) return null;
      try { DATA = await Elona.Data.fetchJson('data/text/book.json'); }
      catch (e) { DATA = null; }
      return DATA;
    },

    /**
     * 书名（源码 `var_725`，222125-222131：从 book.txt 定义区读 `id,日文标题,英文标题`）。
     *   itemname 30115-30117 用它拼「《书名》という題名の本」。
     * @returns {string} 取不到时返回 ''（调用方回退到「书」）
     */
    title(bookId, lang) {
      if (!DATA || !DATA.books) return '';
      const b = DATA.books[String(bookId | 0)];
      if (!b) return '';
      if (lang === 'en') return b.enTitle || b.jpTitle || '';
      if (lang === 'jp') return b.jpTitle || b.enTitle || '';
      return (b.zhTitle || '').trim() || b.jpTitle || b.enTitle || '';
    },

    /**
     * 可随机生成的书本编号 —— 源码 `var_1562`（222131-222134）：
     *   book.txt 定义区第 4 列 `random == 1` 的条目（itemcreate 224413-224417 用它抽书）。
     */
    randomIds() {
      if (!DATA || !DATA.books) return [];
      if (this._rids) return this._rids;
      const out = [];
      for (const k of Object.keys(DATA.books)) {
        if ((DATA.books[k].random | 0) === 1) out.push(parseInt(k, 10));
      }
      out.sort((a, b) => a - b);
      this._rids = out;
      return out;
    },

    /** 取一节正文；lang='ch' 优先 zh，未翻译则回退 jp */
    section(bookId, lang) {
      if (!DATA || !DATA.books) return null;
      const b = DATA.books[String(bookId | 0)];
      if (!b) return null;
      const body = lang === 'en'
        ? (b.en || b.jp || '')
        : ((b.zh || '').trim() ? b.zh : (b.jp || b.en || ''));
      if (!body) return null;
      return {
        id: bookId | 0,
        title: this.title(bookId, lang),
        translated: lang !== 'en' && !!(b.zh || '').trim(),
        lines: String(body).replace(/\r/g, '').split('\n'),
      };
    },
  };

  Elona.BookText = BookText;
})(window);
