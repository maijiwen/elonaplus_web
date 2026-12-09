/**
 * 魔杖（杖 / 魔杖）—— 源码 `*label_2986`（342598-342623）+ `*label_2956`（315335-315475）
 *
 * ## 效果 id 的数据来源（不是猜的）
 *
 * `*label_1934`（itemcreate 的模板表）里每个 `if ( var_60 == <物品id> )` 块都有一段：
 *     if ( var_59 == 14 ) {
 *         var_396 = 414        ← 效果 id（= actions.json / var_83 的索引）
 *         var_578 = 100        ← 威力基数
 *         return -1
 *     }
 * 使用流程（342598-342607）：
 *     var_59 = 14
 *     var_60 = var_99(3, var_579)     ← 物品 id
 *     gosub *label_0598                ← 空 label，紧接 *label_0599 → goto *label_1934
 *     gosub *label_2956                ← 用 var_396 施法
 * 所以「杖 → 法术」是源码写死的表（32 条），由 `tools/extract_wands.py` 提成 wands.json。
 *
 * 【重要】`var_396 = var_99(25)` 只在 364084-364096 的 `var_1302 == 30`（机械类）分支里，
 * 与魔杖无关 —— 之前把它当成「魔杖读 f[25]」是错的，f[25] 对杖恒为 0。
 *
 * ## 每次使用的完整流程（逐行对应）
 *   315336-315352  充能 f[9] <= 0 → 「zap ... / Nothing happens...」（不消耗、不结束回合）
 *   315354-315357  var_2362 = f[17]（祝福 >= 1 / 诅咒 <= -1）
 *   315359        precheck（`*label_2959`）
 *   315382-315388  威力 = 魔道具*4 + 基数 + limit(等级*8, 0, 8000)，再乘 `var_2423`（魔力/5）
 *   315432-315457  成功率 = 魔道具*20 + 100（祝福 ×125% / 诅咒 ×50%）；f[17]==0 时 rnd(2) 直接成功；
 *                 rnd(var_83(4)+1)/2 <= 成功率 → 成功；魔道具 < 100 时 rnd(魔道具+20)==0 → 失败
 *   315458-315466  成功 → `*label_2960`（效果分派）；未鉴定 → 鉴定
 *   315476-315506  消耗：f[9]-- （成功与失败都扣）
 *   342620-342622  使用者带 buff 38 时 `modgauge 5`
 */
(function (window) {
  'use strict';

  const Elona = window.Elona = window.Elona || {};

  const idiv = (a, b) => Math.floor((a | 0) / (b || 1));
  const limit = (v, a, b) => Math.max(a, Math.min(b, v));

  const CAT_WAND = 56000;
  const SKILL_MAGIC_DEVICE = 174;      // 魔道具
  const SKILL_MAGIC = 16;              // 魔力
  const FIELD_CHARGES = 9;             // var_99(9) 充能
  const FIELD_BLESS = 17;              // var_99(17) 祝福(1) / 诅咒(-1)
  const FIELD_LEVEL = 38;              // var_99(38) 生成等级

  let table = null;
  const cache = {};                    // itemId → 条目（少一次字符串拼接）

  async function load() {
    if (table) return table;
    table = await Elona.Data.table('wands');
    return table;
  }

  /** 表是否就绪；传入表则直接注入（测试 / 控制台用） */
  function ready(d) {
    if (d) { table = d; for (const k in cache) delete cache[k]; }
    return !!table;
  }

  function entry(itemId) {
    const k = String(itemId | 0);
    if (cache[k] !== undefined) return cache[k];
    const e = (table && table.wands && table.wands[k]) || null;
    cache[k] = e;
    return e;
  }

  function isWand(it) {
    if (!it || !Elona.ItemDB) return false;
    return (Elona.ItemDB.ref(it.id, 5) | 0) === CAT_WAND;
  }

  /** 效果 id（var_396）；表外物品返回 0 */
  function effectOf(it) {
    const e = entry(it && it.id);
    return (e && e.effectId) ? (e.effectId | 0) : 0;
  }

  /** 威力基数（var_578 的初值，全部是 100） */
  function basePower(it) {
    const e = entry(it && it.id);
    return (e && e.power) ? (e.power | 0) : 100;
  }

  function chargesOf(it) { return it ? (it.f[FIELD_CHARGES] | 0) : 0; }

  /** 名称（日志用） */
  function nameOf(it, lang) {
    if (!it || !Elona.ItemDB) return '魔杖';
    return Elona.ItemDB.name(it, lang || 'en');
  }

  /**
   * 威力（315382-315388 + 315862-315877 的祝福修正）。
   *   var_578  = 魔道具*4 + 魔杖强度 + limit(等级*8, 0, 8000)
   *   var_2423 = limit(var_58(98)*2/3, 0, 1000)/10 + limit(var_82(16)/5, 0, 300)
   *   `var_58(98)` 是装备上「魔法威力增强」(附魔 34) 的合计，由
   *   stats.applyEquipment 的 `case 34` 累加（对应源码 213745-213748），不是恒 0。
   */
  /** 增幅前的原始强度（315382 的 var_578 初值）*/
  function calcRaw(p, it) {
    const dev = p.skill(SKILL_MAGIC_DEVICE) | 0;
    return dev * 4 + basePower(it) + limit((it.f[FIELD_LEVEL] | 0) * 8, 0, 8000);
  }

  function calcPower(g, p, it, effectId) {
    const eid = effectId | 0;
    let power = calcRaw(p, it);
    const ench = limit(idiv((p.get(98) | 0) * 2, 3), 0, 1000);
    const mod = idiv(ench, 10) + limit(idiv((p.get(16) | 0), 5), 0, 300);
    power = idiv(power * (100 + mod), 100);
    // 315386-315388：状態 64 在 15000..34999 且有 buff 34 → ×6/5
    let hasBuff34 = false;
    if (Elona.Battle && Elona.Battle.findbuff) {
      try { hasBuff34 = Elona.Battle.findbuff(p, 34) !== -1; } catch (e) { hasBuff34 = false; }
    }
    const st = p.get(64) | 0;
    if (st >= 15000 && st < 35000 && hasBuff34) power = idiv(power * 6, 5);

    // 315849-315877：祝福 / 诅咒对威力的修正（buff 类方向相反）
    const S = Elona.Spell;
    const f1 = S ? S.field(eid, 1) : 0;
    const isBuff = idiv(f1, 1000) === 1;
    const bless = it.f[FIELD_BLESS] | 0;
    if (!isBuff) {
      if (bless >= 1) power = idiv(power * 150, 100);
      if (bless <= -1) power = 50;
    } else {
      if (bless >= 1) power = 50;
      if (bless <= -1) power = idiv(power * 150, 100);
    }
    return power;
  }

  /**
   * 成功率（315432-315457）。
   *   chance = 魔道具*20 + 100；祝福 ×125%、诅咒 ×50%
   *   f[17] <= -1 之外（即祝福与普通）先 rnd(2) 掷一次直接成功
   *   rnd(var_83(4)+1)/2 <= chance → 成功
   *   魔道具 < 100 且 rnd(魔道具+20)==0 → 失败
   */
  function calcSuccess(g, p, it, effectId) {
    const S = Elona.Spell;
    const dev = p.skill(SKILL_MAGIC_DEVICE) | 0;
    const bless = it.f[FIELD_BLESS] | 0;
    let chance = dev * 20 + 100;                                  // var_2384
    if (bless >= 1) chance = idiv(chance * 125, 100);
    let ok = false;
    if (bless <= -1) {
      chance = idiv(chance * 50, 100);
    } else if (g.rng.rnd(2)) {
      ok = true;                                                  // 315441-315445
    }
    const base = S ? (S.field(effectId, 4) | 0) : 0;              // var_83(4)
    if (idiv(g.rng.rnd(base + 1), 2) <= chance) ok = true;        // 315446-315448
    if (dev < 100 && g.rng.rnd(dev + 20) === 0) ok = false;       // 315453-315457
    return ok;
  }

  /**
   * 方向 → 该方向上的第一个角色（原版 5000 系的准星只取方向：`var_1311/1312`
   * 是射线终点，效果沿这条线结算，315809-315838）。
   * 遇到墙 / 出界就中断。
   */
  function targetByDir(g, p, dir, maxSteps) {
    if (!dir || !g.map) return null;
    const dx = dir.dx | 0, dy = dir.dy | 0;
    if (!dx && !dy) return null;
    // 0-Z50 / *label_2893：八方向箭头选的是玩家**相邻**一格（maxSteps=1）；
    // f1==5000 的法术/旧杖仍沿射线找目标，保持既有语义。
    const steps = Math.max(1, maxSteps | 0 || 20);
    for (let i = 1; i <= steps; i++) {
      const x = (p.x | 0) + dx * i, y = (p.y | 0) + dy * i;
      if (!g.map.inBounds(x, y)) return null;
      const cell = g.map.cell(x, y);
      if (!cell) return null;
      if (cell[1]) {
        const c = (g.charas || [])[cell[1] - 1];
        if (c && (c.get(0) | 0) === 1 && (c.index | 0) !== (p.index | 0)) return c;
      }
      if (g.map.attr && g.map.attr(cell[0], 0) === 3) return null;   // 墙挡住射线
    }
    return null;
  }

  /**
   * 315389-315421：杖的一次复制。
   *   NPC 分支（315390-315404）：魔道具 `var_82(178)` 判 `sqrt() + 80 >= rnd(100)`，
   *   成功 → 充能 +1、威力 ×7/10+1、练技能 178（+80）。
   *   玩家分支（315406-315421）：`var_65(250+310) == 100` 时必定复制（练 178 +40、dmgsp 3）。
   * @returns {{cloned:boolean, power:number}}
   */
  const CLONE_IDS = [901, 887, 570, 565, 175, 123, 122, 120, 1026, 1027, 1032];
  function tryClone(g, p, it, eid, power) {
    const id = it.f[3] | 0;
    if (CLONE_IDS.indexOf(id) < 0) return { cloned: false, power };
    const sp = (typeof p.get === 'function') ? (p.get(52) | 0) : (p.sp | 0);
    if (sp <= 0) return { cloned: false, power };
    const dev = (Elona.Stats && Elona.Stats.sorg) ? (Elona.Stats.sorg(p, 178) | 0) : 0;
    const rnd = (n) => ((g && g.rng && g.rng.rnd) ? (g.rng.rnd(n) | 0) : 0);
    let ok = false;
    if (dev > 0 && Math.sqrt(dev) + 80 >= rnd(100)) ok = true;       // 315390-315391
    if (!ok && g && typeof g.getV65 === 'function' && (g.getV65(560) | 0) === 100) ok = true;  // 315406
    if (!ok) return { cloned: false, power };
    it.f[FIELD_CHARGES] = chargesOf(it) + 1;                          // 315393 / 315409
    if (Elona.Stats && Elona.Stats.skillExp) {
      try {
        Elona.Stats.skillExp(p, 178, p.index | 0, dev > 0 ? 80 : 40, 9999, 0, g);
      } catch (e) { /* 技能表缺失 */ }
    }
    if (Elona.Status && Elona.Status.dmgsp) {
      try { Elona.Status.dmgsp(p, 3); } catch (e) { /* 忽略 */ }      // 315421
    }
    return { cloned: true, power: Math.floor(power * 7 / 10) + 1 };   // 315394
  }

  /**
   * 使用魔杖（`*label_2986` → `*label_2956`）。
   * @param {object} g
   * @param {number} idx 背包下标（也接受物品实例）
   * @param {object} [opts] { target, dir, askDirection, identify }
   *        dir   —— 由 `DirSel` 的 item 档给出的方向（315822「どの方向に振る？」）
   *        askDirection —— UI 要求「先选方向」时置 true；没有方向就返回 need-direction
   * @returns {object} { ok, reason?, effectId?, power?, charges?, ...效果结果 }
   */
  function use(g, idx, opts) {
    const o = opts || {};
    const p = g.player;
    const it = (typeof idx === 'object') ? idx : p.inv[idx];
    if (!it) return { ok: false, reason: 'no-item' };
    if (!isWand(it)) return { ok: false, reason: 'not-wand' };
    const nm = nameOf(it);

    // 315336-315352：没有充能 → 挥一下，什么也不发生（不消耗、不结束回合）
    if (chargesOf(it) <= 0) {
      g.log(`你挥了挥 ${nm}。`);
      g.log('何もおきない…');
      return { ok: false, reason: 'no-charge', charges: 0 };
    }

    const eid = effectOf(it);
    if (!eid) return { ok: false, reason: 'no-effect' };
    const S = Elona.Spell;
    if (!S) return { ok: false, reason: 'no-spell' };

    // 342070-342099：feat 215「活体玛娜电池」—— 玩家使用有充能的魔杖时，
    //   先被自己吸干：效果 id 落在 400..491 → 获得该魔法的库存（并练该法术）；
    //   否则 → 回复 MP（充能 × 5 × 数量；源码 healmp 没有 +10）。
    //   之后 `var_99(9) = 0`，所以紧接着的 *label_2956 只会「何もおきない」——
    //   等于这次挥杖被「吸取」顶替掉。
    if ((p.index | 0) === 0 && Elona.Feat && Elona.Feat.get && Elona.Feat.get(p, 215)) {
      const chg = chargesOf(it) | 0;
      if (chg > 0) {
        const cnt = it.f[0] | 0 || 1;
        it.f[9] = 0;
        g.log(`你从 ${nm} 吸取了魔力！`);
        if (eid >= 400 && eid < 492) {
          const gain = chg * 5 * cnt + 10;
          const st = p.spellStock || (p.spellStock = []);
          st[eid - 400] = (st[eid - 400] | 0) + gain;
          if (Elona.Stats && Elona.Stats.skillExp) {
            try { Elona.Stats.skillExp(p, eid, 0, gain, 2, 1000, g); } catch (e) { /* 忽略 */ }
          }
          const sn = S.actionName ? S.actionName(eid) : null;
          g.log(`你获得了「${sn ? (sn.ch || sn.jp || eid) : eid}」的魔法库存。`);
        } else {
          const add = chg * 5 * cnt;
          if (Elona.Status && Elona.Status.healmp) Elona.Status.healmp(p, add, g);
          else p.mp = Math.min(p.mpMax | 0, (p.mp | 0) + add);
          g.log('你的魔力恢复了。');
        }
        return { ok: true, absorbed: true, effectId: eid, charges: chg };
      }
    }

    // 0-Z50 / 315580-315590：目标类别由效果表 field3 决定（`var_938 = var_83(3)/1000*1000`）。
    //   `*label_2959`（315575-315838）按 var_938 分派：
    //     8000 / 5000 → 「どの方向？」八方向箭头（label_2893）
    //     7000        → 光标指定地面（label_2670）
    //     2000 / 6000 / 9000 → 自动索敌（label_2836）＋ 非敌对确认（label_2838）
    //     3000 / 10000 → 目标即施法者自己（玩家侧 3000 先被 315581 改写成 8000）
    //   此前按 f1 猜类别，导致攻击魔杖（175 雷光射线，类别 9000）被当成方向系，
    //   玩家身边多出八个箭头；而 480 支配 / 517 他人变异（f1=0、类别 2000）被当成自身系。
    const f1 = S.field(eid, 1);
    const f3 = S.field(eid, 3);
    let cls = idiv(f3, 1000) * 1000;
    if ((p.index | 0) === 0 && cls === 3000) cls = 8000;   // 315581-315585
    const dirCls = (cls === 8000 || cls === 5000);
    const selfCls = (cls === 3000 || cls === 10000);
    const autoCls = (cls === 2000 || cls === 6000 || cls === 9000);
    let target = p;
    if (dirCls) {
      target = o.target || (o.dir ? targetByDir(g, p, o.dir, 1) : null);
      // 315822 / 315670：没方向就先弹箭头，允许空格（效果自己决定落空）
      if (!target && o.dir === undefined && o.target === undefined) {
        return { ok: false, reason: 'need-direction', effectId: eid, allowEmpty: true, passEmpty: true };
      }
      if (o.target === null && (eid === 409 || eid === 635)) {
        // 317841-317849：箭头选中空格 → 「何もおきない…」，不消耗充能
        g.log('何もおきない…');
        return { ok: false, reason: 'nothing', effectId: eid };
      }
      if (!target && o.dir !== undefined) {
        g.log('那个方向没有可以瞄准的目标。');
        return { ok: false, reason: 'no-target', effectId: eid };
      }
      if (!target) target = p;                        // 回车 = 对自己挥
    } else if (autoCls) {
      // 300333-300382（label_2836）：先校验锁定槽，失效则按 敌对→中立→非同伴 重挑
      target = o.target
        || (Elona.Aim && Elona.Aim.autoLock ? Elona.Aim.autoLock(g, p) : null)
        || (Elona.Throw && Elona.Throw.nearestEnemy ? Elona.Throw.nearestEnemy(g, p, 20) : null);
      if (!target) {
        g.log('没有可以瞄准的目标。');
        return { ok: false, reason: 'no-target', effectId: eid };
      }
      // 315779-315785（label_2838）：对非敌对目标（var_58(9) >= 0）攻击前确认
      if ((p.index | 0) === 0 && target !== p && (target.get(9) | 0) >= 0 && !o.confirmed) {
        return { ok: false, reason: 'confirm-attack', effectId: eid, target };
      }
    } else if (cls === 7000) {
      // 地面指定类（蛛网 / 造墙 / 酸海 / 火墙 / 造门）：原版是光标选格（label_2670），
      //   本项目尚无地图光标，退化为「以自己所在格为落点」，效果本体按目标坐标铺开。
      target = o.target || p;
    } else {
      target = o.target || p;
    }

    // 315359：precheck（`*label_2959`）—— var_2367 == 1 的魔杖分支（315581-315610）
    //   7000 类（造墙 / 火墙 / 酸海 / 造门 / 蛛网）需要格子坐标，由 `o.tile` 传入。
    const pre = S.precheck
      ? S.precheck(g, p, eid, target, o.tile || null, { wand: true })
      : { ok: true, target };
    if (!pre.ok) {
      if (pre.reason === 'need-tile') {
        // 315731 `gosub *label_2670`：交给 UI 打开全屏光标
        return { ok: false, reason: 'need-tile', effectId: eid };
      }
      g.log(`杖的力量没有发挥出来（${pre.reason}）。`);
      return { ok: false, reason: pre.reason };
    }
    target = pre.target || target;
    // 315679-315682：`var_1311/1312` 是效果本体的落点。法术侧由 Spell.cast 写
    // `g.dirTile`，魔杖侧此前漏了这一步 —— 7000 类（造墙/造门）的效果拿不到格子，
    // 于是「那里无法指定」，墙壁根本不会生成。
    const preTile = pre.tile || o.tile || null;
    if (preTile && g) g.dirTile = { x: preTile.x | 0, y: preTile.y | 0 };

    // 315424-315431：挥动消息
    g.log(`你挥动了 ${nm}。`);

    // 315432-315457：成功判定
    if (!calcSuccess(g, p, it, eid)) {
      g.log(`你没能很好地使用 ${nm} 的力量。`);
      it.f[FIELD_CHARGES] = Math.max(0, chargesOf(it) - 1);      // 315485
      if (g.endTurn) g.endTurn();
      return { ok: false, reason: 'fail', effectId: eid, charges: chargesOf(it) };
    }

    let power = calcPower(g, p, it, eid);                        // 315382-315388
    // 315383：var_2422 = var_578（增幅**前**）—— 骰个数用它
    if (g) g.var2422 = calcRaw(p, it);
    // 315354-315357：var_2362 = 物品 f[17]（祝福/诅咒档，buff 系效果会用到）
    if (g) g.var2362 = (it.f[17] | 0);

    // 315389-315421：杖的一次复制
    //   315389-315404  NPC：id ∈ {901,887,570,565,175,123,122,120,1026,1027,1032}、
    //                   SP>0、魔道具>0 时 sqrt(魔道具)+80 >= rnd(100) → 充能 +1、威力 ×7/10+1、练技能 178
    //   315406-315421  玩家：var_65(250+310) == 100 且 SP>0 → 必定复制（练 178，dmgsp 3）
    const clone = tryClone(g, p, it, eid, power);
    if (clone.cloned) {
      power = clone.power;
      g.log(`你复制了 ${nm} 。`);
    }

    const r = S.dispatchEffect(g, p, eid, target, power, f1) || { ok: true };
    // 效果自带的台词（438「地面隆了起来」/ 457「一扇门出现了」等）——
    //   法术侧由 castPlayerSpell 统一 log，魔杖侧此前没有出口，台词全丢了。
    if (r && r.message) g.log(r.message);
    for (const m of ((r && r.messages) || [])) g.log(m);

    // 315476-315506：消耗充能
    it.f[FIELD_CHARGES] = Math.max(0, chargesOf(it) - 1);
    // 315460-315463：使用者是玩家时，用一次即鉴定（var_2101 == 1）
    if (o.identify !== false) it.identified = true;

    // 315489-315506（A157）：杖使用完毕后的「神填之杖（855）」追加发动。
    //   条件：效果不是 1132；杖的动作类型 var_83(1) ∈ {1 直线, 2 球, 3 特殊}；
    //        使用者 var_58(266) == 0（本回合还没决定行动，只有 NPC 会满足）；
    //        士气 var_58(182) >= 100 且全局 var_65(172) == 0；
    //        类型 3 时排除 637 / 404。
    //   满足时把 var_396 改成 855，再走一次 *label_2960（T[855] 自己会扣满槽）。
    try {
      const t1 = S.field(eid, 1);
      if (eid !== 1132 && (t1 === 1 || t1 === 2 || t1 === 3)
        && (p.get(266) | 0) === 0
        && (p.get(182) | 0) >= 100
        && (typeof g.getV65 === 'function' ? (g.getV65(172) | 0) : 0) === 0
        && (t1 === 1 || t1 === 2 || (t1 === 3 && eid !== 637 && eid !== 404))) {
        S.dispatchEffect(g, p, 855, target, power, S.field(855, 1));
        g.log('神填之力涌了出来！');
      }
    } catch (e) { /* 855 不可用时静默 */ }

    // 342620-342622：带 buff 38 时士气 +5
    if (Elona.Battle && Elona.Battle.modgauge) {
      try { if (Elona.Battle.findbuff(p, 38) !== -1) Elona.Battle.modgauge(p, 5); } catch (e) { /* 忽略 */ }
    }

    if (g.endTurn) g.endTurn();
    return Object.assign({ ok: true, effectId: eid, power, charges: chargesOf(it) }, r);
  }

  /** 表里所有杖的清单（控制台 / 测试用） */
  function list() {
    if (!table) return [];
    return Object.keys(table.wands).map((k) => table.wands[k]);
  }

  Elona.Wand = {
    CAT_WAND,
    load, ready, entry, isWand,
    effectOf, basePower, chargesOf, nameOf,
    calcPower, calcSuccess, use, list,
    get table() { return table; },
  };
})(window);
