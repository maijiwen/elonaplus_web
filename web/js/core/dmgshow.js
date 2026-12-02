'use strict';
/**
 * 伤害数字（core/dmgshow.js）—— 0-ZAe
 *
 * 【源码依据 hsp/start.hsp】
 *   199090-199103  dmghp 末尾：
 *       `var_58(50) -= var_1134`
 *       `if (var_1146 == 1) { if (prm_987 != -31 & prm_987 != -30) {
 *            if (var_58(9, prm_985) == -3) { txtmore; txtef 5; txt_select "(" + var_1134 + ")" } } }`
 *       —— `txtmore` 让这条消息**接在上一条播报后面**，所以日志里显示为
 *          「你攻击了亡灵。(17)」而不是单独一行。
 *   201361-201373  *label_2045：`if (var_1146 == 2) { if (cbit(985, prm_985)) ... }`
 *       —— 选项 2「吊るし時のみ」时只对训练用沙包显示，且是单独一行 `(N) `。
 *   201403-201414  dmgmp：`if (var_1146 == 1) { txtef 21; txt_select "<" + var_1183 + ">" }`
 *       —— MP 伤害用尖括号、蓝色，单独一行。
 *
 * 【选项】config.txt 的 `damage_show`：0 = 不显示 / 1 = 显示 / 2 = 仅沙包。
 *   见 hsp 601146-601153（"しない" / "する" / "吊るし時のみ"）。
 *
 * 【差异】原版 `(N)` 用 txtef 5 的浅黄色单独绘制；网页消息行是「整行一个颜色」，
 *   接在已有播报后面时沿用该行的颜色（数值本身与位置完全一致）。
 *   沙包模式与 MP 伤害是独立消息，颜色照源码（5 / 21）。
 */
(function (global) {
  const Elona = global.Elona = global.Elona || {};

  /** 选项值（0..2，缺省 1） */
  function mode() {
    const v = (Elona.Options && Elona.Options.values)
      ? Elona.Options.values.damage_show : 1;
    const n = (v === undefined || v === null) ? 1 : (v | 0);
    if (n <= 0) return 0;
    return n >= 2 ? 2 : 1;
  }

  function cbit(c, bit) {
    if (!c || !Elona.Status || !Elona.Status.cbit) return 0;
    return Elona.Status.cbit(c, bit) | 0;
  }

  /**
   * HP 伤害数字（199090-199103）。
   *   mode 1 不在扣血瞬间写日志，而是先记在受伤者身上（`__dmgNums`），
   *   由紧随其后的命中播报（`Spell.logHitAndInjury` / 玩家攻击）调用
   *   `flush()` 把 "(N)" 接到那一行的末尾 —— 源码里 `txtmore` 正是接在
   *   「攻击了 X」这一行后面的。
   *   mode 2（沙包）是独立一行，立即输出。
   * @param {object} g
   * @param {object} def 受伤者（prm_985）
   * @param {object} att 攻击者（prm_987）
   * @param {number} dmg 实际扣血量（var_1134）
   * @returns {boolean} 是否登记/输出了数字
   */
  function hp(g, def, att, dmg) {
    const m = mode();
    const d = dmg | 0;
    if (!m || d <= 0 || !g || !def || typeof def.get !== 'function') return false;
    // 201361-201373：选项 2「吊るし時のみ」→ 只对沙包，单独一行
    if (m === 2) {
      if (!cbit(def, 985)) return false;
      if (typeof g.txtef === 'function') g.txtef(5);
      if (typeof g.log === 'function') g.log(`(${d})`);
      return true;
    }
    // 199093-199099：只播报敌对目标
    if ((def.get(9) | 0) !== -3) return false;
    const turn = g.turn | 0;
    if (!Array.isArray(def.__dmgNums) || def.__dmgTurn !== turn) {
      def.__dmgNums = [];
      def.__dmgTurn = turn;
    }
    def.__dmgNums.push(d);
    if (def.__dmgNums.length > 8) def.__dmgNums.shift();
    return true;
  }

  /**
   * 把受伤者身上待播报的伤害数字接到**最后一条消息**末尾（txtmore）。
   * 多段攻击按命中顺序逐条取出。
   * @returns {boolean}
   */
  function flush(g, def) {
    const q = (def && Array.isArray(def.__dmgNums)) ? def.__dmgNums : null;
    if (!q || !q.length) return false;
    const d = q.shift() | 0;
    if (d <= 0) return false;
    const txt = `(${d})`;
    if (typeof g.logAppend === 'function') g.logAppend(txt);
    else if (typeof g.log === 'function') g.log(txt);
    return true;
  }

  /**
   * MP 伤害数字（201403-201414）：`<N>`，txtef 21（蓝）。
   * @returns {boolean}
   */
  function mp(g, c, amt) {
    if (mode() !== 1 || !g || !c) return false;
    const d = amt | 0;
    if (d <= 0) return false;
    if (typeof g.txtef === 'function') g.txtef(21);
    if (typeof g.log === 'function') g.log(`<${d}>`);
    return true;
  }

  Elona.DamageShow = { mode, hp, mp, flush };
  if (typeof module !== 'undefined' && module.exports) module.exports = Elona.DamageShow;
})(typeof window !== 'undefined' ? window : global);
