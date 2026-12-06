'use strict';
/**
 * 血迹 / 碎片（core/blood.js）—— 0-ZA1
 *
 * 【源码依据 hsp/start.hsp】
 *   spillblood(x, y, n)   196631-196651
 *     repeat n+1：第 0 次就是本格，其余每次 x/y 各加 `rnd(2) - rnd(2)`（-1..1）。
 *     越界 / `var_593(2, 图块)` 非零 → 跳过；
 *     `var_704(x, y, 7) \ 10 < 5` 时 `var_704(x, y, 7)++`（血迹标量 +1，上限 5 档）。
 *   spillfrag(x, y, n)    196652-196672
 *     同样的位置与跳过规则；`var_704(x,y,7) / 10 < 4` 时
 *     `var_704(x,y,7) = var_704(x,y,7) \ 10 + (var_704(x,y,7) / 10 + 1) * 10`。
 *   var_704(x, y, 7) 就是地图 cell 的第 8 个字段（第三维索引 7），源码里
 *     **只有这两个函数写过它**，地图加载时全部清零（237819-237824）。
 *
 * 【编码】`var_704(x,y,7)` 一个标量同时承载「图案 × 偏移」：
 *   绘制（32654-32665 / 33675-33688）把它拆成
 *     var_811(0) = deco \ 10        → chara.bmp 第 24 行第 (deco\10) 个 48px 图块
 *     var_811(1) = deco / 10（实数）→ chara.bmp 第 24 行 x = 288 + (deco/10)*48 处
 *   两段都画在角色图集 chara.bmp 的 y = 1152（第 24 行）：
 *     x = 0..288    血迹 1..6 档浓淡（0 是空图）
 *     x = 336..624  碎片（机械类死亡的碎片、以及大数值时的"溢出色"）
 *
 * 【差异】原版写 var_704 后随地图存档一起走；本项目地图 JSON 的 cell 也是普通
 *   数组，所以直接写 cell[7] 即可，读档时会从地图文件重新生成（原版同样只在本
 *   地图生命周期内保留）。
 */
(function (global) {
  const Elona = global.Elona = global.Elona || {};

  /** var_704 的第三维：装饰 / 血迹层 */
  const LAYER = 7;
  /** chara.bmp 里血迹 / 碎片所在行（24 × 48） */
  const ROW_Y = 1152;
  /** `gcopy 5, x + 288, 1152` 的固定偏移（第 6 个 48px 图块） */
  const BASE_X = 288;
  /** 图块尺寸（config.txt 的 tileSize，默认 48） */
  const TILE = 48;

  /** 血迹最高档：`deco \ 10 < 5` */
  const BLOOD_MAX = 5;
  /** 碎片最高档：`deco / 10 < 4` */
  const FRAG_MAX = 4;

  function rnd(g, n) {
    const k = Math.max(1, n | 0);
    if (g && g.rng && typeof g.rng.rnd === 'function') return g.rng.rnd(k);
    return Math.floor(Math.random() * k);
  }

  function mapOf(g) {
    const m = g && g.map;
    return (m && Array.isArray(m.cells)) ? m : null;
  }

  /** 读某格的 deco 值；越界 / 无格子返回 0 */
  function decoAt(g, x, y) {
    const m = mapOf(g);
    if (!m) return 0;
    const px = x | 0, py = y | 0;
    if (px < 0 || py < 0 || px >= (m.width | 0) || py >= (m.height | 0)) return 0;
    const row = m.cells[py];
    if (!row) return 0;
    const c = row[px];
    if (!Array.isArray(c)) return 0;
    return c[LAYER] | 0;
  }

  /** 写某格的 deco 值（只在合法格子上写） */
  function setDeco(g, x, y, v) {
    const m = mapOf(g);
    if (!m) return false;
    const px = x | 0, py = y | 0;
    if (px < 0 || py < 0 || px >= (m.width | 0) || py >= (m.height | 0)) return false;
    const row = m.cells[py];
    if (!row) return false;
    const c = row[px];
    if (!Array.isArray(c)) return false;
    c[LAYER] = v | 0;
    return true;
  }

  /**
   * 这一格能不能沾血。
   * 源码 `var_593(2, var_704(x, y, 0))`：图块属性表第 2 字段非零 → 跳过。
   * 本项目对应 `map.attr(tile, 2)`；属性表缺少该项时按 0（可沾血）处理。
   */
  function canStain(m, c) {
    const tile = c[0] | 0;
    if (!m.attr) return true;
    return (m.attr(tile, 2) | 0) === 0;
  }

  /**
   * spillblood(x, y, n) —— 溅血（196631-196651）。
   * @param {object} g  game
   * @param {number} x  中心格 x
   * @param {number} y  中心格 y
   * @param {number} [n] 额外格数（总 n+1 格，源码默认 0）
   * @returns {number} 实际被加上血迹的格数
   */
  function spill(g, x, y, n) {
    const m = mapOf(g);
    if (!m) return 0;
    const cnt = (n === undefined || n === null) ? 0 : (n | 0);
    let painted = 0;
    for (let i = 0; i <= cnt; i++) {
      let px = x | 0, py = y | 0;
      if (i > 0) {
        px = (x | 0) + rnd(g, 2) - rnd(g, 2);
        py = (y | 0) + rnd(g, 2) - rnd(g, 2);
      }
      if (px < 0 || py < 0 || px >= (m.width | 0) || py >= (m.height | 0)) continue;
      const row = m.cells[py];
      const c = row && row[px];
      if (!Array.isArray(c)) continue;
      if (!canStain(m, c)) continue;
      const d = c[LAYER] | 0;
      if (Math.floor(d / 10) < BLOOD_MAX) { c[LAYER] = d + 1; painted++; }
    }
    return painted;
  }

  /**
   * spillfrag(x, y, n) —— 溅出碎片（196652-196672）。
   * 与 spill 的唯一区别是上升公式：把「十位」抬高，小数部分保留，
   * 于是绘制时 (deco/10)*48 + 288 会跳到 chara.bmp 的碎片列。
   */
  function frag(g, x, y, n) {
    const m = mapOf(g);
    if (!m) return 0;
    const cnt = (n === undefined || n === null) ? 0 : (n | 0);
    let painted = 0;
    for (let i = 0; i <= cnt; i++) {
      let px = x | 0, py = y | 0;
      if (i > 0) {
        px = (x | 0) + rnd(g, 2) - rnd(g, 2);
        py = (y | 0) + rnd(g, 2) - rnd(g, 2);
      }
      if (px < 0 || py < 0 || px >= (m.width | 0) || py >= (m.height | 0)) continue;
      const row = m.cells[py];
      const c = row && row[px];
      if (!Array.isArray(c)) continue;
      if (!canStain(m, c)) continue;
      const d = c[LAYER] | 0;
      // 注意：HSP 的 `/` 是实数除法，赋给整型数组元素时截断
      if (d / 10 < FRAG_MAX) {
        c[LAYER] = Math.trunc(Math.floor(d / 10) + (d / 10 + 1) * 10);
        painted++;
      }
    }
    return painted;
  }

  /**
   * 把 deco 值翻译成要画的图块（源码 33677-33686 的 var_838(0)/(1)）。
   * @returns {{frac:number, col:number}|null} frac 用于 `BASE_X + frac*TILE`，
   *   col 用于 `col*TILE`；两者都为 0 时不画。
   */
  function spriteOf(deco) {
    const d = deco | 0;
    if (d === 0) return null;
    let col = Math.floor(d / 10);          // var_838(0) = deco \ 10
    if (col > 6) col = 6;                  // 源码 `if (var_838 > 6) var_838 = 6`
    return { frac: d / 10, col };           // var_838(1) = deco / 10（实数）
  }

  /** 有血迹的格子数（测试 / 调试用） */
  function countStains(g) {
    const m = mapOf(g);
    if (!m) return 0;
    let n = 0;
    for (let y = 0; y < (m.height | 0); y++) {
      const row = m.cells[y];
      if (!row) continue;
      for (let x = 0; x < (m.width | 0); x++) {
        const c = row[x];
        if (Array.isArray(c) && (c[LAYER] | 0) !== 0) n++;
      }
    }
    return n;
  }

  /**
   * animeblood(chara, kind, attrId) —— 死亡时的「崩散」动画（194903-195106）。
   *
   * 源码把死者的贴图在 gsel 1 里做一次 gfini/gfdec2（红/灰粒子化），
   * 再以 24×24 为单位重复 20 次按抛物线散开，共 6 帧（每帧 15ms）。
   * kind = 0 是血、1 是碎片（机械类 cbit 983）；attrId 属于 50..59/63 时
   * 还会叠加 anime18..anime27 的爆炸/冻结特效。
   *
   * 网页版把「角色贴图分片飞散」交给渲染层（kind: 'deathfrag'），
   * 逐帧参数在这里一次算好，避免每帧重新随机。
   */
  function animeDeath(g, dead, kind, attrId) {
    if (!g || !dead || !g.effects) return null;
    const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const parts = [];
    for (let i = 0; i < 20; i++) {
      // var_1078 = rnd(48) - 24 ; var_1079 = rnd(16)
      parts.push({ ox: rnd(g, 48) - 24, oy: rnd(g, 16) });
    }
    const ef = {
      kind: 'deathfrag', t: now, x: dead.x | 0, y: dead.y | 0,
      frag: (kind | 0) === 1, parts,
      // 角色贴图索引：渲染层按 charaSpriteIndex 的等价规则自己取（死亡后仍在 charas 里）
      chara: dead,
      attr: attrId | 0,
    };
    g.effects.push(ef);
    // 特殊死法的 animeNN 叠加（195021-195080）
    const ANIME_BY_ATTR = {
      52: 18, 51: 19, 50: 20, 56: 22, 53: 21, 54: 23, 57: 24, 59: 25, 58: 26, 55: 27, 63: 27,
    };
    const animId = ANIME_BY_ATTR[attrId | 0] | 0;
    if (animId && typeof g.playCharaAnim === 'function') {
      // playCharaAnim 会检查 ch.get(0) == 1；死亡结算里 set(0, 0) 还没执行，所以可用
      try { g.playCharaAnim({ id: animId, chara: dead.index | 0 }); } catch (e) { /* 无素材静默 */ }
    }
    return ef;
  }

  Elona.Blood = {
    LAYER, ROW_Y, BASE_X, TILE, BLOOD_MAX, FRAG_MAX,
    decoAt, setDeco, spriteOf, spill, frag, countStains, animeDeath,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = Elona.Blood;
})(typeof window !== 'undefined' ? window : global);
