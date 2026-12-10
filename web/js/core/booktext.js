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
    inject(d) { DATA = d || null; return DATA; },

    async load() {
      if (DATA) return DATA;
      if (!Elona.Data || !Elona.Data.fetchJson) return null;
      try { DATA = await Elona.Data.fetchJson('data/text/book.json'); }
      catch (e) { DATA = null; }
      return DATA;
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
        title: (lang === 'en' ? (b.enTitle || b.jpTitle || '') : (b.jpTitle || b.enTitle || '')),
        translated: lang !== 'en' && !!(b.zh || '').trim(),
        lines: String(body).replace(/\r/g, '').split('\n'),
      };
    },
  };

  Elona.BookText = BookText;
})(window);
