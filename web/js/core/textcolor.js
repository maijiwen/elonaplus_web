'use strict';
/**
 * 消息文字颜色 / txtef 状态机（core/textcolor.js）—— HSP txtef 机制移植
 *
 * 【源码依据 hsp/start.hsp】
 *   8011-8018  `#deffunc txtef int prm_317`
 *              `var_209 = 255 - var_223(0,prm_317), 255 - var_223(1,prm_317), 255 - var_223(2,prm_317)`
 *              `if (prm_317 == 5) var_224 = 1 else var_224 = 0`
 *   7955       `color var_209(0), var_209(1), var_209(2)` —— msg_write 按此色绘制文字
 *   23456-23485 var_223 颜色表（索引 0..30）
 *   8100-8130  txt_conv：var_224==0 且文本含「「」→ 颜色 210,250,160（淡绿对话）
 *   194451-194457 hostileaction：txtef 8 → 「嫌な顔」→ var_209 复位 255,255,255
 *
 * 【移植方式】
 *   原版 txtef 是全局状态机：设置 var_209 后，后续 mes 都用它，直到下一次 txtef 或
 *   显式复位。网页消息是离散字符串，因此这里用「不可见颜色标记前缀」把颜色随消息
 *   一起传递：MARK + 颜色索引 + UNIT_SEP + 文本。渲染层解析标记后按色绘制、显示时剥离。
 *   这样 game.log / UI.pushMessage / 存档 / rebuildMessages 全都不用改数据结构。
 */
(function (global) {
  const Elona = global.Elona = global.Elona || {};

  // 源码 var_223 颜色表（0..30）。取值为「255 - 表值」后才是实际显示色。
  const COLOR_TABLE = [
    [0, 0, 0],       // 0  未使用（黑→白）
    null,            // 1  源码未定义
    [80, 0, 80],     // 2
    [0, 100, 100],   // 3
    [80, 80, 0],     // 4
    [0, 0, 80],      // 5
    [0, 40, 80],     // 6
    [100, 101, 102], // 7
    [70, 100, 40],   // 8  嫌な顔（淡紫）
    [100, 50, 50],   // 9  喊叫
    [0, 60, 70],     // 10
    [20, 40, 100],   // 11
    [10, 10, 10],    // 12
    [30, 40, 70],    // 13
    [150, 20, 150],  // 14
    [50, 50, 50],    // 15
    [0, 30, 30],     // 16
    [30, 30, 0],     // 17
    [30, 60, 0],     // 18
    [40, 0, 40],     // 19
    [45, 5, 95],     // 20
    [255, 100, 1],   // 21
    [0, 200, 200],   // 22
    [90, 60, 250],   // 23
    [150, 150, 150], // 24
    [0, 0, 200],     // 25
    [90, 110, 130],  // 26
    [80, 150, 0],    // 27
    [180, 180, 180], // 28
    [230, 230, 230], // 29
    [0, 150, 150],   // 30
  ];

  /** 源码 255 - var_223 → CSS rgb 字符串；未定义值回退白色 */
  function colorOf(effect) {
    const n = effect | 0;
    const e = COLOR_TABLE[n];
    if (!e) return '#ffffff';
    const r = 255 - e[0], g = 255 - e[1], b = 255 - e[2];
    return `rgb(${r},${g},${b})`;
  }

  /** 8100-8130 的对话淡绿（var_224==0 且含「」） */
  const DIALOGUE_COLOR = 'rgb(210,250,160)';

  // 颜色标记：U+0001 起 + 两位十六进制效果号 + U+001F + 正文
  const MARK = '\u0001';
  const SEP = '\u001f';
  const MARK_RE = new RegExp('^' + MARK + '([0-9a-fA-F]{1,2})' + SEP);

  /** 给一条消息附加 txtef 颜色（返回带标记的字符串） */
  function mark(text, effect) {
    const n = effect | 0;
    if (n <= 0 || n > 30) return String(text);
    return MARK + n.toString(16).padStart(2, '0') + SEP + String(text);
  }

  /** 解析消息 → { text, effect, color }；无标记时 effect=0、color=白 */
  function parse(raw) {
    const s = String(raw == null ? '' : raw);
    const m = MARK_RE.exec(s);
    if (!m) return { text: s, effect: 0, color: '#ffffff' };
    const effect = parseInt(m[1], 16);
    return { text: s.slice(m[0].length), effect, color: colorOf(effect) };
  }

  /** 仅取可读文本（剥离颜色标记），供日志比较、对话去重等使用 */
  function plain(raw) { return parse(raw).text; }

  /**
   * txtef 状态机：设置「下一条消息」的颜色。
   * 源码里 txtef 后通常紧跟一条 mes，然后 var_209 复位；这里用一次性消费避免颜色泄漏。
   * 需要连续多条同色时，调用方对每条消息各自 mark。
   */
  let pending = 0;
  function txtef(n) { pending = (n | 0); return pending; }
  function reset() { pending = 0; }
  function apply(text) {
    const n = pending;
    pending = 0;
    return n > 0 ? mark(text, n) : String(text);
  }

  /**
   * 数据表兜底：静态消息的 txtef 颜色（web/data/tables/msgcolor.json）。
   * 表在启动预加载时进 cache；未加载时返回 0（白）且不缓存，等下次再取。
   * 优先级：内联 g.txtef（pending）> 本表 > 白。
   */
  let tableCache = null;
  function lookup(text) {
    if (tableCache === null) {
      const t = (Elona.Data && Elona.Data.tableSync) ? Elona.Data.tableSync('msgcolor') : null;
      if (!t) return 0;                       // 尚未预加载：不缓存，下次重试
      tableCache = t.byText || {};
    }
    return tableCache[String(text)] | 0;
  }
  /** 供测试/热更新：清掉表缓存 */
  function invalidateTable() { tableCache = null; }

  Elona.TextColor = {
    COLOR_TABLE, DIALOGUE_COLOR, colorOf, mark, parse, plain,
    txtef, reset, apply, lookup, invalidateTable,
    get pending() { return pending; },
  };
})(window);
