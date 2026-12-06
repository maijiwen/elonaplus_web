'use strict';
/**
 * 死亡原因与尸体清理（core/deathmsg.js）—— 0-GQ
 *
 * 【源码依据 hsp/start.hsp】
 *   200036           普通击杀：`var_1165 = "<攻击者>に殺された。"`
 *   200039-200328    按 `prm_987` 的负值来源设置 `var_1165`（死因）与
 *                    `txt_select`（死亡播报）：陷阱 / 毒 / 饿死 / 诅咒 /
 *                    楼梯 / 听众 / 烧死 / 食中毒 / 以太病 / 溶解 / 属性残滓 /
 *                    自杀 / 核爆 / 铁处女 / 断头台 / 绞首 / 窒息 / 压死 等 25 条
 *   200330-200348    尸体清理：`cell_removechara`、`cbit(983)` 的血迹 / 碎片、
 *                    `spillblood` / `spillfrag`；
 *                    `prm_987` 为 -30 / -31 时跳过血迹
 *   200349-200455    经验 / 掉落 / 盗窃（killreward.js / loot.js / battle.js 已覆盖）
 *
 * 【差异】血痕与碎片既写进地图 `cell[7]`（= 源码 `var_704(x,y,7)`，由
 *   `core/blood.js` 与 renderer 还原成 chara.bmp 第 24 行的血迹图），
 *   也追加到 `g.bloodStains`（兼容/调试用的渲染层记录，上限 256）。
 *   `animeblood` 的崩散动画由 `Elona.Blood.animeDeath` 生成，renderer 的
 *   `kind: 'deathfrag'` 负责逐帧绘制。
 */
(function (global) {
  const Elona = global.Elona = global.Elona || {};

  let cached = null;
  function table() {
    if (!cached) {
      cached = (Elona.DeathTextData && Elona.DeathTextData.causes) ? Elona.DeathTextData : null;
      if (!cached && Elona.Data && Elona.Data.tableSync) {
        try { cached = Elona.Data.tableSync('deathtexts'); } catch (e) { cached = null; }
      }
    }
    return (cached && cached.causes) ? cached : null;
  }

  const MAX_STAINS = 256;
  function nameOf(c) { return (c && c.name) ? c.name : '???'; }
  /**
   * 当前语言键（0-ZAe）：源码只有 jp / en，本项目的数据表补了 `ch`，
   *   由 `Elona.Lang`（config.txt 的 language）决定取哪一份。
   */
  function langOf() {
    if (Elona.Lang && typeof Elona.Lang.current === 'function') return Elona.Lang.current();
    return 'ch';
  }
  /** 从 {jp,en,ch} 记录取当前语言，缺项按 中 → 日 → 英 回退 */
  function pickLang(rec) {
    if (!rec) return '';
    const k = langOf();
    return rec[k] || rec.ch || rec.jp || rec.en || '';
  }
  function fill(s, ctx) {
    return String(s || '')
      .replace(/\{name\}/g, ctx.name)
      .replace(/\{item\}/g, ctx.item)
      .replace(/\{attacker\}/g, ctx.attacker)
      .replace(/\{is\}/g, ctx.is)
      .replace(/\{his\}/g, ctx.his);
  }

  /** prm_987 的来源：攻击者 index；无攻击者时 -1（陷阱 / 环境） */
  function sourceOf(att, opts) {
    if (opts && opts.source !== undefined && opts.source !== null) return opts.source | 0;
    if (att && att.index !== undefined) return att.index | 0;
    return -1;
  }

  /**
   * 死因短句（var_1165）。
   * @param {object} g
   * @param {object} def 死者
   * @param {number} source prm_987
   * @param {{attacker?:string,item?:string}} [ctx]
   * @returns {string}
   */
  function text(g, def, source, ctx) {
    const T = table();
    if (!T) return '';
    const c = Object.assign({
      name: nameOf(def),
      attacker: (ctx && ctx.attacker) || 'someone',
      item: (ctx && ctx.item) || 'backpack',
      is: 'is', his: 'his',
    }, ctx || {});
    const key = String(source | 0);
    if (causesHas(T, key)) return fill(pickLang(T.causes[key]), c);
    if ((source | 0) >= 0) return fill(pickLang(T.killedBy), c);
    return '';
  }

  function causesHas(T, key) {
    return Object.prototype.hasOwnProperty.call(T.causes, key);
  }

  /**
   * 普通击杀播报（199930-200034）。
   *   源码在 HP < 0 时 `var_1159 = rnd(4)` 四选一：
   *     0 変えられた / 1 破壊された / 2 ミンチにされた / 3 殺された。
   *   死者是 NPC（index >= 16）且 var_65(809) == 2 时改用「～した。」的简短说法。
   * @returns {string} 空串 = 没有对应文案
   */
  function killText(g, def, ctx) {
    const T = table();
    if (!T || !T.kills) return '';
    const normal = T.kills.normal || [];
    const short = T.kills.sandbag || normal;
    const useShort = def && (def.index | 0) >= 16
      && g && typeof g.getV65 === 'function' && (g.getV65(809) | 0) === 2;
    const list = (useShort ? short : normal).filter(Boolean);
    if (!list.length) return '';
    const rng = (g && g.rng) ? g.rng : (Elona.rng || null);
    const n = list.length;
    const pick = rng && typeof rng.rnd === 'function' ? (rng.rnd(n) | 0) % n : 0;
    return fill(pickLang(list[pick]), Object.assign({
      name: nameOf(def), item: 'backpack', attacker: 'someone', is: 'is', his: 'his',
    }, ctx || {}));
  }

  /** 死亡播报（txt_select） */
  function message(g, def, source, ctx) {
    const T = table();
    if (!T) return '';
    const key = String(source | 0);
    const m = T.messages[key];
    const base = Object.assign({
      name: nameOf(def), item: 'backpack', attacker: 'someone', is: 'is', his: 'his',
    }, ctx || {});
    if (m) return fill(pickLang(m), base);
    if ((source | 0) >= 0) return killText(g, def, ctx);       // 普通击杀
    return '';
  }

  /**
   * 记录死因并写日志。
   * @returns {{ok:boolean, cause:string, message:string}}
   */
  function log(g, def, source, ctx) {
    const T = table();
    if (!T) return { ok: false, cause: '', message: '' };
    const cause = text(g, def, source, ctx);
    const msg = message(g, def, source, ctx);
    if (def) {
      def.__deathCause = cause;
      def.__deathSource = source | 0;
    }
    if (g) {
      g.lastDeathCause = cause;
      g.lastDeathSource = source | 0;
      if (typeof g.log === 'function') {
        if (msg) g.log(msg);
        else if (cause) g.log(`${nameOf(def)}：${cause}`);
      }
    }
    return { ok: true, cause, message: msg };
  }

  /**
   * 尸体清理（200330-200348）：移除占格 + 血痕 / 碎片 + 死亡动画 + 音效。
   *
   * 源码 200333-200348：
   *   if (prm_987 != -31 & prm_987 != -30) {
   *     if (cbit(983)) { snd 45 ; animeblood(c, 1, var_1131) ; spillfrag(x, y, 3) }
   *     else           { snd 8+rnd(2) ; animeblood(c, 0, var_1131) ; spillblood(x, y, 4) }
   *   }
   * 0-ZA1：血迹改为真正写进地图 cell[7]（源码 var_704(x,y,7)），由渲染层按
   *   chara.bmp 第 24 行绘制；`g.bloodStains` 保留为兼容/调试记录（旧回归脚本读它）。
   *
   * @returns {{ok:boolean, removed:boolean, stains:number, frag:boolean, painted:number, snd:number}}
   */
  function cleanup(g, def, source) {
    const T = table();
    if (!T) return { ok: false, removed: false, stains: 0, frag: false, painted: 0, snd: 0 };
    const out = { ok: true, removed: false, stains: 0, frag: false, painted: 0, snd: 0 };
    // 200330-200332：cell_removechara（不在骑乘状态时清占格）
    if (g && typeof g.syncCharaCells === 'function') {
      g.syncCharaCells();
      out.removed = true;
    }
    const skip = (T.cleanup.skipSource || []).indexOf(source | 0) >= 0;
    if (skip || !def) return out;
    const x = def.x | 0, y = def.y | 0;
    const frag = (Elona.Status && Elona.Status.cbit) ? (Elona.Status.cbit(def, T.cleanup.fragBit) | 0) === 1 : false;
    out.frag = frag;
    const n = frag ? T.cleanup.fragCount : T.cleanup.bloodCount;
    // ---- 0-ZA1：真正的血迹 / 碎片（写地图 cell[7]）----
    const B = Elona.Blood;
    if (B && g) {
      try {
        out.painted = frag ? B.frag(g, x, y, n) : B.spill(g, x, y, n);
      } catch (e) { out.painted = 0; }
    }
    // ---- 死亡音效（T.cleanup.sound）----
    if (g && typeof g.playSnd === 'function') {
      const s = T.cleanup.sound || {};
      if (frag) {
        out.snd = s.frag | 0 || 45;
      } else if (g.rng && typeof g.rng.rnd === 'function') {
        out.snd = (s.bloodBase | 0) + g.rng.rnd(Math.max(1, s.bloodRnd | 0));
      } else {
        out.snd = (s.bloodBase | 0) || 8;
      }
      try { g.playSnd(out.snd); } catch (e) { /* 无声卡 */ }
    }
    // ---- animeblood：角色贴图崩散 + 特殊死法的 animeNN 叠加 ----
    if (B && g) {
      try { B.animeDeath(g, def, frag ? 1 : 0, def.__deathAttr | 0); } catch (e) { /* 表现层失败不影响结算 */ }
    }
    // ---- 兼容记录（渲染不再依赖它）----
    if (g) {
      if (!Array.isArray(g.bloodStains)) g.bloodStains = [];
      if (g.bloodStains.length < MAX_STAINS) {
        g.bloodStains.push({ x, y, frag, n });
        out.stains = 1;
      }
    }
    return out;
  }

  Elona.DeathMsg = { table, text, message, log, cleanup, sourceOf, MAX_STAINS };
  if (typeof module !== 'undefined' && module.exports) module.exports = Elona.DeathMsg;
})(typeof window !== 'undefined' ? window : global);
