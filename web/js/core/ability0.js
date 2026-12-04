'use strict';
/**
 * type-0 动作型特殊能力的剩余分支 —— 原版 `*label_2965` 起的
 * `if ( var_1302 == id | var_1303 )` 大山（318379-340430，共 10,253 行）。
 *
 * 前几个阶段已经把其中成体系的几块拆成独立模块：
 *   core/melee.js    近接 7 条（0-EH）
 *   core/buffact.js  自身强化 7 条（0-EI）
 *   core/summon.js   召唤 7 条（0-EJ）
 *   core/gauge.js    斗志技 / 广域 4 条（0-EK）
 *   core/breathx.js  吐息 7 条（0-EL）
 * 本模块补的是剩下的 116 条零散分支（0-EM）。
 *
 * 原版的公共脚手架在这里统一实现，避免每条重复写：
 *
 *   synccheck(var_244, -1)         → H.visible(g, t)      目标对玩家可见才播报
 *   txt_select lang(...)           → H.say(g, t, '中文…') 单行播报（多选一取首句）
 *   dmghp / healhp / dmgmp / ...   → H.dmg / H.healHp / ...
 *   dmgcon                         → H.con（走 Resist.dmgcon）
 *   addbuff / delbuff              → H.buff / H.unbuff
 *   var_58(n, c) / var_82(n, c)    → c.get(n) / c.skill(n)
 *   var_65(n)                      → g.getV65(n)
 *
 * 三个反复出现的整块也提成了 helper：
 *   H.vampire(g, c, t)    `if ( findbuff(var_243, 50) != -1 )` 的吸血/吸魔段
 *   H.rage(g, c, t, id)   `var_2378` 斗志溢出判定 → 改放 728（或 730）
 *   H.recast(g, c, id, t) `var_396 = id ; gosub *label_2960` 的同回合改放
 */
(function (global) {
  const Elona = global.Elona = global.Elona || {};
  const idiv = (a, b) => (b === 0 ? 0 : ((a / b) | 0));
  const limit = (v, a, b) => (v < a ? a : (v > b ? b : v));

  // ------------------------------------------------------------------
  // 公共脚手架
  // ------------------------------------------------------------------
  function rndOf(g) {
    const owner = (g && g.rng) ? g.rng : Elona.rng;
    if (owner && typeof owner.rnd === 'function') return (n) => owner.rnd(n);
    return () => 0;
  }

  /**
   * 324818-324831 / 321628-321644 的 `var_2452`：
   *   遍历装备中的物品，累加 var_99(20,cnt)（重量，上限 20），
   *   再 `limit(平均*3+10, 13, 40)`，用作斗志技伤害的体重系数。
   */
  function gearFactor(g, c) {
    let sum = 1, n = 0;
    for (const it of ((c && c.inv) || [])) {
      if (!it || !it.f || (it.f[0] | 0) <= 0) continue;
      if (it.eqSlot === undefined ? ((it.f[18] | 0) === 0) : (it.eqSlot < 0)) continue;
      sum += limit(it.f[20] | 0, 0, 20);
      n++;
    }
    return limit(idiv(sum, Math.max(1, n)) * 3 + 10, 13, 40);
  }
  function v65(g, n) {
    if (!g || !g.getV65) return 0;
    const v = g.getV65(n);
    return (v === undefined || v === null) ? 0 : (v | 0);
  }
  function setV65(g, n, v) { if (g && g.setV65) g.setV65(n, v); }

  /** synccheck(var_244, -1)：目标对玩家是否可见（自己 / 队友 / 主角） */
  /**
   * synccheck(var_244, -1)：这段在原版是「玩家能不能看到这个角色」，
   * 决定要不要往消息栏写一行。本项目没有逐格视野缓存，因此按
   * 「自己 / 队友 / 视野内」三级判；拿不到视野信息时按可见处理（宁可多播报）。
   */
  /** 按 chara.index 找角色（g.charas 的数组下标不一定等于 index） */
  function findChara(g, idx) {
    for (const m of (g.charas || [])) {
      if (m && (m.index | 0) === (idx | 0)) return m;
    }
    return null;
  }
  function visible(g, c) {
    if (!c) return false;
    if ((c.index | 0) === 0) return true;
    if (g && g.getV65 && (c.index | 0) === v65(g, 183)) return true;
    if (Elona.Party && Elona.Party.isAlly && Elona.Party.isAlly(c)) return true;
    // 拿不到逐格视野时按「可见」处理：宁可多播报一行，也不要整段消息消失。
    return true;
  }
  function say(g, s) { if (g && g.log && s) g.log(s); }
  function nm(c) { return (c && c.name) || '某人'; }

  function dmg(g, t, n, caster, elem, arg, opts) {
    if (!t || (t.get(0) | 0) !== 1) return 0;
    // 0-EX：魔力控制（技能 188 / calcmagiccontrol）—— 源码在 10 处广域能力命中前调用
    //   （323937/324085/324165/327056/327887/327968/328081/329493/329564/338810）。
    //   项目把这些能力简化成单目标 handler，故统一在伤害包装器接线；
    //   calcMagicControl 只在「双方同一阵营」时才减伤，对敌对目标无影响。
    let dmgVal = n | 0;
    if (caster && caster !== t && g && g.rng && Elona.Spell && Elona.Spell.calcMagicControl) {
      const mc = Elona.Spell.calcMagicControl(g, caster, t, dmgVal);
      if (mc.avoided) return 0;
      dmgVal = mc.dmg;
    }
    if (Elona.Battle && Elona.Battle.applyDamage) {
      const callerDefer = !!(opts && opts.deferDeath);
      const shouldLog = !!(caster && caster !== t && (caster.index | 0) >= 0
        && g && g.log && Elona.Spell && Elona.Spell.logHitAndInjury && !(opts && opts.noHitLog));
      const useOpts = shouldLog ? Object.assign({}, opts || {}, { deferDeath: true }) : opts;
      const applied = Elona.Battle.applyDamage(t, dmgVal, g, caster || null,
        elem === undefined ? 0 : (elem | 0), arg === undefined ? 0 : (arg | 0), useOpts) | 0;
      if (shouldLog) {
        if (Elona.Spell && Elona.Spell.pushEffect) {
          const col = Elona.Spell.elemColorHex ? Elona.Spell.elemColorHex(elem | 0) : '#dff0ff';
          const dist = Math.max(Math.abs((caster.x | 0) - (t.x | 0)), Math.abs((caster.y | 0) - (t.y | 0)));
          if (dist > 1) {
            Elona.Spell.pushEffect(g, {
              kind: 'bolt', x0: caster.x | 0, y0: caster.y | 0,
              x1: t.x | 0, y1: t.y | 0, dur: 220, color: col,
            });
          } else {
            Elona.Spell.pushEffect(g, {
              kind: 'sparkle', x: t.x | 0, y: t.y | 0,
              dur: 360, color: col, up: false,
            });
          }
        }
        Elona.Spell.logHitAndInjury(g, t, applied, (opts && opts.hitSubj) || '攻击');
        if (!callerDefer && applied > 0 && (t.hp | 0) <= 0 && Elona.Battle.onDeath) {
          Elona.Battle.onDeath(g, t, caster);
        }
      }
      return applied;
    }
    t.set(50, Math.max(0, (t.get(50) | 0) - dmgVal));
    return dmgVal;
  }
  function healHp(c, n) { if (Elona.Status && Elona.Status.healhp) Elona.Status.healhp(c, n | 0); }
  function healMp(c, n) { if (Elona.Status && Elona.Status.healmp) Elona.Status.healmp(c, n | 0); }
  function dmgMp(c, n) { if (Elona.Status && Elona.Status.dmgmp) Elona.Status.dmgmp(c, n | 0); }
  function healSp(c, n) { if (Elona.Status && Elona.Status.healsp) Elona.Status.healsp(c, n | 0); }
  function dmgSan(c, n, g) { if (Elona.Status && Elona.Status.dmgsan) Elona.Status.dmgsan(c, n | 0, g); }
  function con(g, t, cond, pw) {
    if (Elona.Spell && Elona.Spell.dmgconOf) return Elona.Spell.dmgconOf(g, t, cond, pw | 0) | 0;
    return 0;
  }
  /** addbuff 的原型是 (g, c, id, p1, p2, caster)（status.js:103） */
  function buff(g, c, id, pw, dur, caster) {
    if (Elona.Status && Elona.Status.addbuff) {
      Elona.Status.addbuff(g, c, id | 0, pw | 0, dur | 0, caster || g._abilityCaster);
    }
  }
  function hasBuff(c, id) {
    if (!Elona.Status || !Elona.Status.findbuff) return false;
    return Elona.Status.findbuff(c, id | 0) >= 0;
  }
  function unbuff(c, id) {
    if (!Elona.Status || !Elona.Status.findbuff) return false;
    const slot = Elona.Status.findbuff(c, id | 0);
    if (slot < 0) return false;
    Elona.Status.delbuff(c, slot);
    return true;
  }
  function cbit(c, n) {
    if (Elona.Status && Elona.Status.cbit) return (Elona.Status.cbit(c, n | 0) | 0) === 1;
    return false;
  }
  function setCbit(c, n, v) {
    if (Elona.Status && Elona.Status.cbitmod) Elona.Status.cbitmod(c, n | 0, v ? 1 : 0);
  }
  function skillExp(c, n, amt) {
    if (!c) return;
    // 326xxx 各分支的 `skillexp <技能>, var_243, <经验>`：角色下标必须显式传，
    // 之前只传了 3 个参数（经验被当成 chara、exp 变 undefined），会把技能潜力写成 0。
    if (Elona.Stats && Elona.Stats.skillExp) Elona.Stats.skillExp(c, n | 0, c.index | 0, amt | 0);
  }
  function morale(c) { return c ? (c.get(182) | 0) : 0; }
  function setMorale(c, v) { if (c) c.set(182, v | 0); }
  /** var_58(182) += n，带上限（>100 时按 409/214/25 判 100，再夹到 200） */
  function addMorale(c, n) {
    let v = morale(c) + (n | 0);
    if (v > 100) {
      const free = (c.get(409) | 0) <= 0
        && ((c.get(214) | 0) <= 0 || (c.index | 0) === 0)
        && ((c.get(25) | 0) < 4 || (c.index | 0) < 16);
      if (free) v = 100;
    }
    if (v > 200) v = 200;
    setMorale(c, v);
  }
  function subMorale(c, n) { setMorale(c, Math.max(0, morale(c) - (n | 0))); }

  /** 是否「手持武器」（var_58(97)）—— 见 339619 的武器技判定 */
  function armed(c) { return (c.get(97) | 0) !== 0; }

  /** `var_396 = id ; gosub *label_2960` 的同回合改放 */
  function recast(g, c, id, t) {
    if (!Elona.Spell || !Elona.Spell.cast) return null;
    // 目标缺省时传施法者本人：619 影步这类自身位移的分支在效果函数里仍会读 tg.x
    return Elona.Spell.cast(g, c, id | 0, t || c);
  }

  /**
   * `if ( findbuff(var_243, 50) != -1 )` 的公共段（buff 50 = 朱亚的瞳孔）：
   *   目标 HP/MP 被吸 1/6，施法者回复 1/2，双方斗志各 -2 / +2。
   * 636 / 638 / 648 / 652 / 683 / 771 / 772 / 842 / 633 共用。
   */
  function vampire(g, c, t) {
    if (!hasBuff(c, 50) || !t || (t.get(0) | 0) !== 1) return false;
    const R = rndOf(g);
    const v = c.skill(16) | 0;
    say(g, '……' + nm(c) + '的瞳孔裂开了。');
    dmg(g, t, idiv(v, 6) + R(5 + idiv(v, 6)), c, 16, 0);
    healHp(c, idiv(v, 2) + R(5 + idiv(v, 2)));
    dmgMp(t, idiv(v, 6) + R(5 + idiv(v, 6)));
    healMp(c, idiv(v, 2) + R(5 + idiv(v, 2)));
    subMorale(t, 2);
    addMorale(c, 2);
    return true;
  }

  /**
   * `var_2378` 斗志溢出块（636/638/648/652/683/691/771/772/842 等）：
   * 斗志满且判定通过时，把本次动作改放成 728（部分为 730）。
   * 返回 true 表示已经改放，调用方应停止后续效果。
   */
  function rage(g, c, t, over) {
    if (!t || (t.get(0) | 0) !== 1) return false;
    if (morale(c) < 100) return false;
    let v = 0;
    const danger = v65(g, 22);
    if (v65(g, 252) < 350) { if ((c.get(38) | 0) >= 130) v = 100; }
    if (v65(g, 252) >= 350) { if ((c.get(38) | 0) >= 50) v = 100; }
    if ((c.index | 0) < 16 || (c.get(58) | 0) === 100 || (c.index | 0) === 0) v = 100;
    if (v65(g, 273) === 1) v = 100;
    if ((c.index | 0) >= 16 && (c.get(25) | 0) > 3
      && (c.get(50) | 0) > idiv(c.get(51) | 0, 2) && morale(c) < 200) {
      if (c._v1636 !== 100) v = 0;
    }
    if (v65(g, 193) === 888) v = 0;
    if ((c.get(266) | 0) === -1) { if ((c.get(185) | 0) !== 0) v = 0; }
    if ((c.get(266) | 0) === 1 || (c.get(266) | 0) === 2) v = 0;
    if (danger === -1 && false) v = 0;                    // 占位：danger 不参与
    if (v !== 100) return false;
    recast(g, c, over || 728, t);
    return true;
  }

  /** cbit(1016, c)：本回合已选定目标 → 直接对锁定者做一次近接（*label_3006） */
  function meleeLocked(g, c) {
    if (!cbit(c, 1016)) return false;
    const t = c.get(29) | 0;
    const tg = findChara(g, t);
    if (!tg || (tg.get(0) | 0) !== 1) return false;
    if (Elona.Battle && Elona.Battle.attackSeq) Elona.Battle.attackSeq(g, c, tg);
    return true;
  }

  // ------------------------------------------------------------------
  // 逐条实现
  // ------------------------------------------------------------------
  const T = {};

  // ---- 魔力系（325127-325273）------------------------------------
  T[621] = (g, c, t) => {                                   // 恢复魔力 325127
    const R = rndOf(g);
    if ((t.index | 0) === 0) healMp(t, idiv(g._v578 || 0, 2) + R(idiv(g._v578 || 0, 2) + 1));
    else healMp(t, idiv(t.get(56) | 0, 10) + R(t.skill(16) | 0) + 5);
    if (visible(g, t)) say(g, `${nm(t)}的魔力恢复了。`);
    return { implemented: true, mp: true };
  };
  T[624] = (g, c, t) => {                                   // 魔力吸收 325147
    const R = rndOf(g);
    healMp(t, idiv(t.get(56) | 0, 12) + R(4) + 1);
    if (visible(g, t)) say(g, `${nm(t)}从周围吸取了魔力。`);
    return { implemented: true, mp: true };
  };
  // 626 精神分析 318819
  //   0-EP：玩家侧的完整流程（邻格箭头 `*label_2893` + タッグ二选一 + 分析窗）已上移到
  //   `core/ability.js` 的 `use()` 里（318819-318868 的入口就是 `gosub *label_2893`，
  //   而类别 10000 在 `*label_2959` 里只把 var_244 设成使用者）。
  //   这里保留给「不经 Ability.use 的直呼路径」（NPC / 脚本），行为与源码一致：
  //   目标必须是存活角色，然后交给分析窗。
  T[626] = (g, c, t) => {
    if ((c.index | 0) !== 0) return { implemented: true, nothing: true };
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    say(g, `你窥视了${nm(t)}的心。`);
    return { implemented: true, request: 'analyze', target: t };
  };
  T[628] = (g, c, t) => {                                   // 他人变异 326652
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    if (!Elona.Mutation) return { implemented: true, nothing: true };
    const r = Elona.Mutation.mutate(g, t, { count: 1 });
    return { implemented: true, mutation: r };
  };
  // 629 魔力抽取 / 630 魔力充填（326463-326651）—— 都要先选一个物品
  T[629] = (g, c) => {
    if ((c.index | 0) !== 0) return { implemented: true, nothing: true };   // 326585
    return { implemented: true, request: 'recharge', mode: 'drain' };
  };
  T[630] = (g, c) => {
    if ((c.index | 0) !== 0) return { implemented: true, nothing: true };   // 326469
    return { implemented: true, request: 'recharge', mode: 'fill' };
  };
  // 以太凝视 339052：源码在「有目标」时直接 goto 2970（无事），只在无目标时继续，
  // 继续的那段属于 636 的共享尾块 —— 因此此处等价于「有目标则无事」。
  T[633] = (g, c, t) => ({ implemented: true, nothing: true, hasTarget: !!t });
  T[636] = (g, c, t) => {                                   // 疯狂凝视 318384
    const R = rndOf(g);
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    if (visible(g, t)) say(g, `${nm(t)}目睹了${nm(c)}啃食尸体的幻象。`);
    dmgSan(t, R(idiv(t.get(38) | 0, 1) + 1), g);
    vampire(g, c, t);
    if (rage(g, c, t, 728)) return { implemented: true, recast: 728 };
    return { implemented: true, san: true };
  };
  T[638] = (g, c, t) => daze(g, c, t, 638);                 // 眩晕凝视 339276（与 648 同块）
  T[648] = (g, c, t) => daze(g, c, t, 648);                 // 痛骂 339280
  /** 638 / 648 共用的 339276-339418 段；src 区分是哪一条触发的 */
  function daze(g, c, t, src) {
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    if (src === 648) {
      if (visible(g, t)) say(g, `${nm(c)}痛骂了${nm(t)}。`);
      if (v65(g, 191) === 100) say(g, '「你这只蛞蝓！」');
      con(g, t, 7, 100 + limit(c.skill(17) | 0, 1, 2000));   // 339281 迷糊
    } else {
      con(g, t, 7, 100 + limit(c.skill(15) | 0, 1, 2000));   // 638 用詠唱
    }
    subMorale(t, 5);
    vampire(g, c, t);
    if (src === 638 && rage(g, c, t, 728)) return { implemented: true, recast: 728 };
    return { implemented: true, cond: 7 };
  }
  T[649] = (g, c, t) => {                                   // 冲击波动 329440
    const R = rndOf(g);
    say(g, `${nm(c)}放出了冲击波。`);
    let pw = c.skill(152) | 0;                               // 325157：默认射撃
    if (v65(g, 172) === 100) pw = (g._v1369 !== -1) ? (c.skill(189) | 0) : (c.skill(152) | 0);
    g._v578 = pw;
    const hits = projLine(g, c, pw);
    return { implemented: true, type: 0, hits };
  };
  T[635] = (g, c, t) => {                                   // 顺手牵羊（偷金币）317880
    // 317881-317890：对自己使用 → 不生效
    if (!t || (t.get(0) | 0) !== 1 || (t.index | 0) === (c.index | 0)) {
      return { implemented: true, nothing: true };
    }
    const R = rndOf(g);
    // 317891-317893：施术者是召唤物（cbit 964）→ 不执行
    if (Elona.Status && Elona.Status.cbit && Elona.Status.cbit(c, 964)) {
      return { implemented: true, nothing: true };
    }
    // 317895-317902：目标被绳子绑着（cbit 985）→ 钱包抽不出来
    if (Elona.Status && Elona.Status.cbit && Elona.Status.cbit(t, 985)) {
      if (visible(g, t)) say(g, `${nm(c)}挣扎着，绳子太紧，钱包抽不出来。`);
      return { implemented: true, nothing: true, bound: true };
    }
    const gold = t.get(30) | 0;
    let amt = R(idiv(gold, 10) + 1);                        // 317903：rnd(gold/10+1)
    // 317907：目标知觉 var_82(13) vs 窃贼器用 var_82(12)*4；附魔 41（cbit15）→ 必定守住
    const guard = (Elona.Status && Elona.Status.cbit)
      ? (Elona.Status.cbit(t, 15) | 0) : 0;
    if (guard
      || R(Math.max(1, t.skill(13) | 0)) > R(Math.max(1, (c.skill(12) | 0) * 4))) {
      if (visible(g, t)) say(g, `${nm(t)}守住了自己的钱包。`);
      amt = 0;
    }
    if (amt > 0) {
      t.set(30, gold - amt);
      c.set(30, (c.get(30) | 0) + amt);
      if (visible(g, t)) say(g, `${nm(c)}从${nm(t)}那里夺走了 ${amt} 枚金币。`);
    }
    return { implemented: true, stolen: amt, guarded: amt === 0 };
  };

  T[651] = (g, c, t) => {                                   // 胡吃海喝 340260
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    if (visible(g, t)) say(g, `${nm(c)}翻找了${nm(t)}的背包。`);
    const foods = (t.inv || []).filter((e) => e && (e.id | 0) === 618);
    if (!foods.length) return { implemented: true, nothing: true };
    // 340299：目标知觉 var_82(13) vs 窃贼腕力 var_82(10)*4；
    //   附魔 41「防止财物被盗窃」（cbit15）→ 必定守住食物，本次偷食无效。
    const R = rndOf(g);
    const guard = (Elona.Status && Elona.Status.cbit)
      ? (Elona.Status.cbit(t, 15) | 0) : 0;
    if (guard
      || R(Math.max(1, t.skill(13) | 0)) > R(Math.max(1, (c.skill(10) | 0) * 4))) {
      if (visible(g, t)) say(g, `${nm(t)}守住了自己的食物。`);
      return { implemented: true, nothing: true, guarded: true };
    }
    healHp(c, idiv(c.get(51) | 0, 3));
    return { implemented: true, ate: foods.length };
  };
  T[652] = (g, c, t) => {                                   // 魔力凝视 339419
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    if (visible(g, t)) say(g, `${nm(c)}凝聚魔力瞪视着${nm(t)}。`);
    hostile(g, c, t);
    con(g, t, 21, 100 + limit(c.skill(16) | 0, 1, 400));
    dmgMp(t, idiv(c.skill(16) | 0, 4) + rndOf(g)(10 + idiv(c.skill(16) | 0, 4)));
    vampire(g, c, t);
    if (rage(g, c, t, 728)) return { implemented: true, recast: 728 };
    return { implemented: true, cond: 21 };
  };

  // ---- 斩击 / 射手系 -------------------------------------------------
  T[658] = (g, c, t) => {                                   // 斩首攻击 321670
    const R = rndOf(g);
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    say(g, `${nm(c)}瞄准了${nm(t)}的首级。`);
    dmg(g, t, limit((c.skill(12) | 0) * 3 + R(c.skill(12) | 0) - (t.get(70) | 0), 1, 99999), c, 0, 0);
    if ((t.get(50) | 0) > idiv(t.get(51) | 0, 8) && (t.get(263) | 0) < 10) t.set(263, (t.get(263) | 0) + 3);
    return { implemented: true, dmg: true };
  };
  T[659] = (g, c) => {                                      // 地雷埋下 327196
    if (v65(g, 6) === 1) return { implemented: true, nothing: true };   // 世界地图
    if (g.map && g.map.cellFeat) {
      if (g.map.cellFeat(c.x, c.y, 6)) return { implemented: true, nothing: true };
      g.map.cellFeat(c.x, c.y, { id: 14, arg: 7, owner: c.index | 0 });
    }
    return { implemented: true, mine: true };
  };
  /**
   * 660 玛尼的分解术 327339-327411（wiki：射程 1，令目标进入濒死）
   *   ① NPC 斗志 <100 → 改放 732 力量凝聚（327341-327347）
   *   ② NPC 且（槽位 <16 或 var_58(58)==100）→ 改放 716 时之泪（327348-327353）
   *   ③ 消耗 100 斗志；消耗后仍 ≥100（即原斗志 ≥200）→ 额外时停 1 回合（327372-327378）
   *   ④ 目标（非玩家/宠物）种族为「神」→ HP = HPMAX/3+1（327404-327405）
   *   ⑤ 其他目标 → HP = HPMAX/12+1（327407-327408）
   *   ⑥ NPC 且（槽位 <16 或 cbit 960）→「什么也没有发生」（327360-327368）
   */
  T[660] = (g, c, t) => {
    const r = moraleReject(g, c, t, 660, 732);
    if (r.recast) return r;
    say(g, '「多余的功能，删掉算了。」');
    if ((c.index | 0) !== 0 && ((c.index | 0) < 16 || cbit(c, 960))) {
      say(g, '什么也没有发生……');
      return { implemented: true, nothing: true };
    }
    subMorale(c, 100);
    if ((c.get(182) | 0) >= 100) {                 // 327373：消耗后斗志仍 ≥100
      if (v65(g, 801) === 0) setV65(g, 801, 2);    // 时停 1 回合
      c._v1636 = 100;
    }
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    const god = (t.index | 0) >= 16 && t.raceName === 'god';
    t.set(50, god ? idiv(t.get(51) | 0, 3) + 1 : idiv(t.get(51) | 0, 12) + 1);
    return { implemented: true, decompose: true, god };
  };
  T[662] = (g, c, t) => moraleReject(g, c, t, 662, 732);    // 超振动拳 327414
  T[664] = (g, c, t) => moraleReject(g, c, t, 664, 732);    // 闪华裂光 327490
  T[665] = (g, c, t) => moraleReject(g, c, t, 665, 732, 10); // 蜗牛闪光 327566（门槛 10）
  T[667] = (g, c, t) => {                                   // 魔力解放 327856
    const R = rndOf(g);
    say(g, `${nm(c)}解开了自身的魔力。`);
    const hits = [];
    const cr = c.get(9) | 0, ci = c.index | 0;
    for (const o of (g.charas || [])) {
      if (!o || (o.get(0) | 0) !== 1 || o === c) continue;
      // 327870-327874：玩家或 rel==10 的施法者不伤害同为 rel==10 的角色/玩家
      if ((cr === 10 || ci === 0) && ((o.get(9) | 0) === 10 || (o.index | 0) === 0)) continue;
      // 327881：半径 var_83(3,656)%1000+1 = 7，欧氏距离（源码 dist 就是 sqrt）
      if (Elona.Battle.dist(c.x, c.y, o.x, o.y) > areaRange()) continue;
      if (Elona.Spell && Elona.Spell.fovLos && !Elona.Spell.fovLos(g, c.x, c.y, o.x, o.y)) continue;
      const power = (c.get(55) | 0) > (c.skill(16) | 0) ? (c.get(55) | 0) : (c.skill(16) | 0);
      dmg(g, o, power, c, 0, 0);
      hits.push(o.index | 0);
    }
    if ((c.get(55) | 0) > (c.skill(16) | 0)) c.set(55, 0);
    else dmgMp(c, c.skill(16) | 0);
    return { implemented: true, hits, R };
  };
  T[668] = (g, c, t) => moraleReject(g, c, t, 668, 732);    // 元素撕裂 327636
  T[670] = (g, c, t) => moraleReject(g, c, t, 670, 732, 98); // 淘金热 327713（门槛 98）

  // ---- 魅惑 / 状态系 ------------------------------------------------
  T[672] = (g, c, t) => {                                   // 魔法之吻 335281
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    if (guardJuA(g, t)) return { implemented: true, nothing: true };
    // 335303 / 335310：原版有「えっ。」与「〜 kissed 〜.」，此前只改状态无消息
    say(g, `${nm(c)}亲吻了${nm(t)}。`);
    hostile(g, c, t);
    t.set(269, 1);                                           // 被魅惑标记
    const R = rndOf(g);
    if ((c.get(27) | 0) === 709) {                           // 335322：魅魔变体
      dmgMp(c, idiv(c.skill(17) | 0, 10) + 1);
      healMp(t, idiv(c.skill(17) | 0, 10) + 1);
    } else {
      dmgMp(t, idiv(c.skill(17) | 0, 10) + 1);
      healMp(c, idiv(c.skill(17) | 0, 20) + 1);
    }
    return { implemented: true, charmed: true, R };
  };
  T[681] = (g, c, t) => {                                   // 束缚 329655
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    if ((t.get(268) | 0) > 0) return { implemented: true, already: true };
    t.set(268, (t.get(268) | 0) + 10);
    return { implemented: true, bind: 10 };
  };
  T[682] = (g, c, t) => {                                   // 威吓 329417
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    if ((t.get(267) | 0) > 0) { say(g, '什么也没有发生……'); return { implemented: true, nothing: true }; }
    if (visible(g, t)) say(g, `${nm(t)}畏缩了。`);
    t.set(267, (t.get(267) | 0) + 5);
    return { implemented: true, fear: 5 };
  };
  T[683] = (g, c, t) => {                                   // 洗脑凝视 339133
    if ((c.index | 0) !== 0 && ((c.index | 0) < 16 || (c.get(58) | 0) === 100)) {
      recast(g, c, 652, t);
      return { implemented: true, recast: 652 };
    }
    const R = rndOf(g);
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    if (!visible(g, t)) return { implemented: true, nothing: true };
    if (R(c.skill(17) | 0) > 50 + R(c.skill(17) | 0) || hasBuff(t, 42)) {
      return { implemented: true, resisted: true };
    }
    t.set(269, limit(idiv(300 - (t.get(17) | 0), 10), 5, 30));
    t.set(201, 10);
    t.set(29, 0);
    say(g, `${nm(t)}被剥夺了战意。`);
    vampire(g, c, t);
    if (rage(g, c, t, 728)) return { implemented: true, recast: 728 };
    return { implemented: true, charmed: true };
  };
  T[690] = () => ({ implemented: true, nothing: true });     // 什么也不做 337151（调试）

  // ---- 重力 / 元素近接 ---------------------------------------------
  T[691] = (g, c, t) => {                                   // 重力球 338606
    const R = rndOf(g);
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    if (visible(g, t)) say(g, `${nm(t)}被重力球压扁了。`);
    let d = (idiv(c.skill(11) | 0, 5) + 5) * (idiv((c.skill(16) | 0) + 1, 5) + 5)
      + R((v65(g, 22) | 0) + 5)
      + idiv((limit((c.get(38) | 0) - 50, 1, 2000) + limit((c.get(38) | 0) - 100, 1, 2000))
        * 4 * Math.sqrt(limit(c.get(38) | 0, 1, 2000) * 3) + 31, 3);
    const stacks = t.get(262) | 0;                           // 重力累积层数
    if (stacks >= 50 && stacks < 100) d = idiv(d * 3, 2);
    else if (stacks >= 100 && stacks < 150) d = d * 2;
    else if (stacks >= 150 && stacks < 200) d = idiv(d * 5, 2);
    else if (stacks >= 200) d = d * 3;
    if (hasBuff(t, 31)) d = idiv(d, 10);                     // 338622 抗重力
    buff(g, t, 6, idiv(c.skill(11) | 0, 2) + 150, 5);
    t.set(262, stacks + limit(idiv(v65(g, 22), 10), 1, 50) + 10 + R(10));
    dmg(g, t, d, c, 68, 1000);
    if (rage(g, c, t, 730)) return { implemented: true, recast: 730 };
    return { implemented: true, dmg: d };
  };
  T[692] = (g, c, t) => {                                   // 元素之拳 336983
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    // 取目标最高的元素技能，决定附魔属性（336999-337035）
    let best = c.skill(60) | 0, elem = 10;
    for (let i = 0; i <= 10; i++) {
      const v = t.skill(50 + i) | 0;
      if (v > best) { best = v; elem = i; }
    }
    if ((t.get(414) | 0) !== 0) elem = (t.get(414) | 0) - 1;
    t.set(174, elem);
    buff(g, t, 36, elem, 101);                                  // 附加属性（元素之拳专用）
    return { implemented: true, elem };
  };
  T[693] = (g, c, t) => {                                   // 一齐射击 329048
    if (morale(c) < 50) { say(g, '什么也没有发生……'); return { implemented: true, nothing: true }; }
    subMorale(c, 50);
    setV65(g, 193, 100);
    const hits = [];
    const ci = c.index | 0, cr = c.get(9) | 0;
    for (const o of (g.charas || [])) {
      if (!o || (o.get(0) | 0) !== 1 || o === c) continue;
      if (v65(g, 20) === 40 && (o.index | 0) === 0) continue;   // 329065-329069
      // 329073-329082：玩家/同伴只作用槽位<16；NPC 只作用同 rel
      if (ci < 16) { if ((o.index | 0) >= 16) continue; }
      else if ((o.get(9) | 0) !== cr) continue;
      if ((o.get(266) | 0) === 1) continue;                      // 329083：跳过 266==1
      if (Elona.Spell && Elona.Spell.fovLos
          && !Elona.Spell.fovLos(g, c.x, c.y, o.x, o.y)) continue;   // 329089
      // 329092：正忙的角色不响应
      if ((o.get(251) | 0) !== 0 || (o.get(256) | 0) >= 60 || (o.get(253) | 0) !== 0
        || (o.get(252) | 0) !== 0 || (o.get(263) | 0) !== 0 || (o.get(269) | 0) !== 0) continue;
      if (ci === 0) hostile(g, c, o);                            // 329104-329106
      hits.push(o.index | 0);
    }
    setV65(g, 193, 0);
    return { implemented: true, hits };
  };
  T[696] = (g, c, t) => {                                   // 押送/强制同行 338552-338601
    if (v65(g, 20) === 35) return { implemented: true, nothing: true };              // 338560
    if (v65(g, 850) === 47) return { implemented: true, nothing: true };             // 338563
    // 338567-338586：只有「敌人对玩家」才成立，且玩家要够虚弱、够邪恶
    if ((c.index | 0) < 16 || (c.get(58) | 0) === 100) return { implemented: true, nothing: true };
    if (!t || (t.index | 0) !== 0) return { implemented: true, nothing: true };
    if ((t.get(50) | 0) > idiv(t.get(51) | 0, 5)) return { implemented: true, nothing: true };
    if ((t.get(49) | 0) >= -30) return { implemented: true, nothing: true };
    if (cbit(t, 16)) return { implemented: true, nothing: true };
    // 338587-338601：抓住 → var_65(64)=41,1、var_1777=2，随后重进地图（由 main.js 的
    // 'join' 消费方完成，因为它要调载图/回城，属视图-核心边界的动作）。
    say(g, '「観念しろ！」');
    return { implemented: true, request: 'join', target: t, caster: c };
  };
  T[697] = (g, c) => (meleeLocked(g, c) ? { implemented: true, melee: true } : { implemented: true, nothing: true });
  T[699] = (g, c, t) => {                                   // 神气溢发 331345
    if ((c.index | 0) !== 0 && ((c.index | 0) < 16 || (c.get(58) | 0) === 100)) {
      recast(g, c, 732, t);
      return { implemented: true, recast: 732 };
    }
    const R = rndOf(g);
    if ((c.get(9) | 0) === 0) {                              // 中立 → 只打一发
      const d = (c.skill(11) | 0);
      dmg(g, t, d, c, 0, 0);
      return { implemented: true, dmg: d };
    }
    return { implemented: true, nothing: true, R };
  };
  T[700] = (g, c) => (meleeLocked(g, c) ? { implemented: true, melee: true } : { implemented: true, nothing: true });
  T[701] = (g, c, t) => {                                   // 爱抚之手 333938
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    // 0-FO：333956-334025 —— 牧场里对家畜/种畜 + 持有大型ブラシ 921 时是「梳理」：
    // 显示 407/408 特性、f[177] +1（上限 5）、modimp +10、cbit 1012 冷却。
    const Ranch = Elona.Ranch;
    if (Ranch && Ranch.isRanch && Ranch.isRanch(g)
      && Ranch.isLivestock && Ranch.isLivestock(g, t)) {
      const r = Ranch.brush(g, c, t);
      if (r.ok || r.reason === 'cooldown' || r.reason === 'no-brush') {
        return { implemented: true, brushed: r.ok, reason: r.reason || 'ok',
          genes: r.genes, brushCount: r.brushCount, message: r.message };
      }
    }
    // 非畜牧目标：原版 333940-334955 的普通「爱抚」表现
    // 334072-334078：对自己 → 「what?」
    if (t === c && (c.index | 0) === 0) {
      say(g, '什么？');
      return { implemented: true, nothing: true };
    }
    if (guardJuA(g, t)) return { implemented: true, nothing: true };
    if (cbit(t, 1012)) return { implemented: true, already: true };
    // 334083：必须打印「rubbed」——此前只改内部状态，选完方向后屏幕上毫无反馈，
    //   看起来就像「八方向流程没有实现」。
    say(g, `${nm(c)}抚摸了${nm(t)}。`);
    // 334091：玩家对好感<100 的目标，按爱抚技能(12)掷骰成功则提升好感
    if ((c.index | 0) === 0 && (t.get(17) | 0) < 100 && g.rng) {
      const sk = (c.skill ? (c.skill(12) | 0) : 0);
      if (g.rng.rnd(sk + 1) < g.rng.rnd(200)) {
        if (Elona.Relation && Elona.Relation.modimp) Elona.Relation.modimp(t, 5, g);
        else t.set(17, (t.get(17) | 0) + 5);
      }
    }
    t.set(79, 6 + 100 * 3);                                 // 行动模式：被爱抚
    t.set(177, 5);
    setCbit(t, 1012, 1);
    return { implemented: true, touched: true };
  };
  T[710] = (g, c, t) => {                                   // 緊抱 / 家畜搾乳 334957
    const Ranch = Elona.Ranch;
    if (!Ranch || !Ranch.milk) return { implemented: true, nothing: true };
    const r = Ranch.milk(g, c, t);
    return { implemented: true, milked: r.ok, reason: r.reason || 'ok',
      item: r.item || null, killed: !!r.killed, weakened: !!r.weakened, message: r.message };
  };
  T[708] = (g, c, t) => {                                   // 魂之一击 324734
    if (morale(c) < 100) { say(g, '什么也没有发生……'); return { implemented: true, nothing: true }; }
    subMorale(c, 100);
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    // 324758-324759：var_2451 未由调用方传入时取格斗技能；324832 的伤害公式
    //   还用到 var_58(184,c) 与装备重量 var_2452。旧实现错误地拿 skill(111) /
    //   skill(152) 并加了目标 97/96 的门限，导致「发动了却没有伤害」。
    const force = Math.max(0, c.skill(106) | 0);
    const R = rndOf(g);
    const d = limit((c.get(184) | 0) + idiv(force + 1, 2), 2, 2500)
      * Math.sqrt(Math.max(1, force)) * Math.sqrt(Math.max(1, gearFactor(g, c) - 2))
      + R(force + 1);
    dmg(g, t, d, c, 702, 0);
    if ((t.get(0) | 0) === 1) t.set(60, Math.min(120, (t.get(60) | 0) + 40));
    if (g.var1636 !== 100) { skillExp(c, 152, 400); skillExp(c, 106, 400); }
    addMorale(c, 16);
    c.set(178, 1);
    return { implemented: true, dmg: d, hit: true };
  };
  T[711] = (g, c, t) => {                                   // 扰乱 333679
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    const bad = (t.index | 0) < 16 || (t.get(58) | 0) === 100 || (t.index | 0) === 0;
    const danger = v65(g, 22);
    const strong = (v65(g, 252) < 350) ? ((t.get(38) | 0) >= 130) : ((t.get(38) | 0) >= 50);
    if (!bad && !strong && v65(g, 273) !== 1) return { implemented: true, nothing: true };
    subMorale(c, 10);
    subMorale(t, 10);
    return { implemented: true, disturb: true };
  };
  T[712] = (g, c) => {                                      // 砍伐树木 333738-333790
    // 0-FZ：原先只看地图 cell[5]（那是地形，不是地面物品），也没有斧头判定与 rowact。
    //   现按源码交给 Camp.beginChop：脚下找树 → 找斧（234/1149/794）→
    //   回合数 limit(基础 - 伐採/8, 20, 100) → rowact 10 + var_65(91)=14。
    if ((c.index | 0) !== 0) return { implemented: true, nothing: true };
    if (!Elona.Camp || !Elona.Camp.beginChop) { say(g, '没有可砍伐的树木。'); return { implemented: true, nothing: true }; }
    const r = Elona.Camp.beginChop(g);
    if (!r.ok) {
      say(g, r.reason === 'no-axe' ? '你没有砍伐树木的工具。' : '没有可砍伐的树木。');
      return { implemented: true, nothing: true };
    }
    return { implemented: true, tree: r.tree, mode: 14, turns: r.turns };
  };
  T[714] = (g, c, t) => {                                   // 暴走 335446
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    if (hasBuff(t, 40)) return { implemented: true, nothing: true };
    buff(g, t, 40, (t.skill(14) | 0) + (t.skill(12) | 0) + (t.skill(15) | 0), 30);
    if ((t.get(264) | 0) === 0) {
      t.set(264, 30);
      say(g, `${nm(t)}狂暴化了。`);
    }
    if ((t.index | 0) === 0 && (t.get(254) | 0) === 0) {
      t.set(254, 5);
      say(g, `${nm(t)}陷入了混乱。`);
    }
    if ((t.get(7) | 0) === 739) t.set(7, 817);
    if ((t.get(7) | 0) === 579) t.set(7, 647);
    if ((t.get(7) | 0) === 864) {
      t.set(7, 865);
      if ((t.get(13) | 0) === 86) t.set(13, 87);
    }
    return { implemented: true, berserk: true };
  };
  T[715] = (g, c, t) => {                                   // 收束吐息 337276
    if (morale(c) < 100) { say(g, '什么也没有发生……'); return { implemented: true, nothing: true }; }
    subMorale(c, 100);
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    // 337301-337306 只根据 var_58(9) 决定光束的 var_1331 符号（-1/1），
    // 并不是「非敌对就不发生」的守卫；之前误当成守卫会让玩家永远放不出 715。
    const R = rndOf(g);
    const d = limit((c.get(184) | 0) + idiv((c.skill(16) | 0) + 5, 2), 2, 2500)
      * Math.sqrt(idiv(c.skill(11) | 0, 2) + 1) + R((c.skill(11) | 0) + 1);
    dmg(g, t, d, c, 702, 0);
    c.set(50, (c.get(50) | 0) + idiv(c.get(51) | 0, 3));
    return { implemented: true, dmg: d };
  };
  T[717] = (g, c) => {                                      // 零距离射击·突击型 322262
    if (cbit(c, 1016)) { const r = meleeLocked(g, c); if (r) return { implemented: true, melee: true }; }
    if (morale(c) < 100) return { implemented: true, nothing: true };
    subMorale(c, 100);
    skillExp(c, 189, 400); skillExp(c, 108, 400);
    skillExp(c, 110, 400); skillExp(c, 109, 400);
    setV65(g, 194, 1500);
    recast(g, c, 619, null);
    return { implemented: true, recast: 619 };
  };
  T[718] = (g, c, t) => {                                   // 魔仪迦 321528
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    if (morale(c) < 100) return { implemented: true, nothing: true };
    subMorale(c, 100);
    const R = rndOf(g);
    // 321605/321645：var_2451 = 詠唱技能 172，伤害 = limit((力+1)/2,2,2500)
    //   * sqrt(力) * sqrt(装备重量系数-2) + rnd(力*2+1)。旧实现把力先除 2
    //   又拿 skill(152) 当体重，结果几乎不造成伤害。
    const force = Math.max(0, c.skill(172) | 0);
    const d = limit(idiv(force + 1, 2), 2, 2500) * Math.sqrt(Math.max(1, force))
      * Math.sqrt(Math.max(1, gearFactor(g, c) - 2)) + R(force * 2 + 1);
    dmg(g, t, d, c, 702, 0);
    if ((t.get(0) | 0) === 1) t.set(60, Math.min(120, (t.get(60) | 0) + 30));
    healHp(c, idiv(d, 5));
    healMp(c, idiv(d, 5));
    return { implemented: true, dmg: d, hit: true };
  };
  T[722] = (g, c, t) => {                                   // 共振音波 339881
    if (morale(c) < 100) return { implemented: true, nothing: true };
    subMorale(c, 100);
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    subMorale(t, 50);
    skillExp(c, 156, 400);
    skillExp(c, 162, 400);
    skillExp(c, 156, limit(idiv((t.get(38) | 0) * (t.get(38) | 0), 10), 10, 1000));
    t.set(50, 0);
    dmg(g, t, 10, { get: () => 0, index: -31 }, 0, 0);
    return { implemented: true, sonic: true };
  };

  T[724] = (g, c, t) => {                                   // 灼热绘卷 321963
    const R = rndOf(g);
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    const d = (c.skill(11) | 0) * 2 + (c.skill(12) | 0) + R(20);
    dmg(g, t, d, c, 50, 1000);
    unbuff(t, 4);
    return { implemented: true, dmg: d };
  };
  T[725] = (g, c, t) => {                                   // 咒装豪身 336911
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    const R = rndOf(g);
    // 336941-336947：附魔 43「保护你免受诅咒」按强度提高抗诅咒阈值。
    let resist = 75 + (c.skill(19) | 0);
    if (Elona.ItemDB && Elona.ItemDB.encfind) {
      const e43 = Elona.ItemDB.encfind(c, 43);
      if (e43 !== -1) resist += idiv(e43, 2);
    }
    say(g, `${nm(c)}给自己施下了强烈的诅咒！`);
    let n = 0;
    for (const e of (t.inv || [])) {
      if (!e || !(e.id | 0)) continue;
      if ((e.cursed | 0) >= 1 && R(10)) continue;
      if (R(Math.max(1, resist)) <= (c.skill(15) | 0)) continue;   // 336945：rnd(r400) <= 意志 → 跳过
      e.cursed = ((e.cursed | 0) === -1) ? -2 : -1;
      n++;
    }
    if (n > 0) {
      healHp(c, n * 666 + (c.skill(15) | 0));
      buff(g, c, 64, idiv((c.skill(15) | 0) * (24 + n), 4), 67);
      return { implemented: true, cursed: n };
    }
    say(g, '什么也没有发生……');
    return { implemented: true, nothing: true };
  };
  T[734] = (g, c, t) => {                                   // 远距离打击 315977（附魔 63）
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    const prev175 = (g && g.getV65) ? (g.getV65(175) | 0) : 0;
    if (g && g.setV65) g.setV65(175, 200);                  // var_65(175)=200：远距离打击表现
    try {
      const result = (Elona.Battle && Elona.Battle.attackSeq)
        ? Elona.Battle.attackSeq(g, c, t) : null;
      if (g.log) g.log(`${nm(c)}对${nm(t)}发动了远距离打击。`);
      return { implemented: true, remoteBlow: true, result };
    } finally {
      if (g && g.setV65) g.setV65(175, prev175);
    }
  };
  T[728] = (g, c, t) => {                                   // 精神破坏光 339669
    if (morale(c) < 100) return { implemented: true, nothing: true };
    subMorale(c, 100);
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    const R = rndOf(g);
    const v16 = c.skill(16) | 0;
    const sc = Math.max(1, idiv(c.skill(152) | 0, 3));
    con(g, t, 7, 200);
    dmgSan(t, R(R(1 + idiv(v16, 20)) * 10 + 2) + 1, g);
    dmgMp(t, (idiv(v16, 10) + 1) * sc + R(10 + idiv(v16, 4)));
    if ((t.get(0) | 0) === 1) dmg(g, t, (idiv(v16, 10) + 1) * Math.sqrt(c.skill(15) | 0) * sc, c, 58, v16 + 100);
    if ((t.get(0) | 0) === 1) dmg(g, t, (idiv(v16, 10) + 1) * Math.sqrt(c.skill(15) | 0) * sc, c, 54, v16 + 100);
    if ((t.get(0) | 0) === 1) t.set(60, Math.min(120, (t.get(60) | 0) + 30));
    skillExp(c, 16, 200);
    return { implemented: true, mental: true };
  };
  T[729] = (g, c, t) => {                                   // 光辉之手 340005
    if (morale(c) < 100) return { implemented: true, nothing: true };
    subMorale(c, 100);
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    if (cbit(c, 1017)) {                                     // 340024：光之手已展开 → 打击
      const R = rndOf(g);
      const force = Math.max(1, idiv(c.skill(16) | 0, 2));
      const d = limit((c.get(184) | 0) + idiv(force + 1, 2), 2, 2500) * Math.sqrt(force)
        * Math.sqrt(Math.max(1, idiv(c.skill(152) | 0, 3))) + R(force + 1);
      dmg(g, t, d, c, 702, 0);
      if ((t.get(0) | 0) === 1) t.set(60, Math.min(120, (t.get(60) | 0) + 30));
      skillExp(c, 15, 100); skillExp(c, 16, 100);
      return { implemented: true, dmg: d };
    }
    // 340065：恢复系（解除异常 + 回气力/HP/MP）
    for (const f of [445, 250, 251, 253, 252, 263, 256, 257, 258, 262, 259, 264, 267, 268, 412]) t.set(f, 0);
    t.set(269, 1);
    healSp(t, 100); healHp(t, 100); healMp(t, 100);
    return { implemented: true, heal: true };
  };
  T[730] = (g, c, t) => {                                   // 重力爆发 338686
    if (morale(c) < 100) return { implemented: true, nothing: true };
    subMorale(c, 100);
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    if (g.map && g.map.setCellAttr) {
      const a = g.map.cell ? g.map.cell(t.x, t.y) : null;
      if (!a || (a[0] !== 701 && a[0] !== 671)) g.map.setCellAttr(t.x, t.y, 38);
    }
    t.set(262, (t.get(262) | 0) + 50);
    buff(g, t, 6, (c.skill(11) | 0) + 150, 5);
    const d = (c.skill(16) | 0);
    dmg(g, t, d, c, 702, 0);
    skillExp(c, 152, 400); skillExp(c, 164, 400);
    c.set(178, 1);
    return { implemented: true, dmg: d };
  };
  T[735] = (g, c, t) => {                                   // 超级旋转 322383
    if (morale(c) < 100) return { implemented: true, nothing: true };
    subMorale(c, 100);
    c._v1636 = 100;                                          // 322391：本次必定触发溢出判定
    if (v65(g, 801) === 0) setV65(g, 801, 2);
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    const R = rndOf(g);
    say(g, `${nm(c)}把武器旋转着掷了出去！`);
    let force = c.skill(111) | 0;
    if (R((t.skill(187) | 0) + 1000) > R(4000) && !cbit(t, 985)) {
      say(g, `${nm(t)}挡下了${nm(c)}的攻击！`);
      force = idiv(limit(force * 2 - (t.skill(187) | 0), 2, 4000), 2);
    }
    const d = limit((c.get(184) | 0) + idiv(force + 1, 2), 2, 2500) * Math.sqrt(force)
      * Math.sqrt(Math.max(1, idiv(c.skill(152) | 0, 3))) + R(force + 1);
    dmg(g, t, d, c, 702, 0);
    if ((t.get(0) | 0) === 1) t.set(60, Math.min(120, (t.get(60) | 0) + 60));
    skillExp(c, 152, 400); skillExp(c, 111, 400);
    c.set(178, 1);
    return { implemented: true, dmg: d };
  };
  T[737] = (g, c) => {                                      // 迅雷脚 330973
    if (meleeLocked(g, c)) return { implemented: true, melee: true };
    recast(g, c, 619, null);
    return { implemented: true, recast: 619 };
  };
  T[738] = (g, c) => {                                      // 三振出局 327134
    if (meleeLocked(g, c)) {
      setV65(g, 175, 300);
      return { implemented: true, melee: true };
    }
    return { implemented: true, nothing: true };
  };
  T[739] = (g, c, t) => {                                   // 魅态攻击 334206
    if (!t || (t.get(0) | 0) !== 1 || t === c) return { implemented: true, nothing: true };
    // 334224：原版「X tried fawn on Y.」；此前只改状态无消息
    say(g, `${nm(c)}试着向${nm(t)}撒娇。`);
    con(g, t, 9, 75);                                       // 呕吐
    if (v65(g, 191) === 100) {
      if ((t.get(252) | 0) === -1) return { implemented: true, nothing: true };
      t.set(14, 0);
      t.set(15, v65(g, 13) + v65(g, 12) * 24 + v65(g, 11) * 24 * 30 + v65(g, 10) * 24 * 30 * 12 + 12);
      t.set(60, (t.get(60) | 0) + 20);
      if ((t.get(252) | 0) === 0) t.set(252, 1);
    }
    return { implemented: true, vomit: true };
  };
  T[740] = (g, c, t) => {                                   // 全军突击 328919
    if (morale(c) < 75) {
      if ((c.index | 0) === 0) say(g, '什么也没有发生……');
      return { implemented: true, nothing: true };
    }
    subMorale(c, 75);
    setV65(g, 193, 100);
    recast(g, c, 619, t);
    hostile(g, c, t);
    setV65(g, 193, 0);
    return { implemented: true, recast: 619 };
  };
  T[741] = (g, c, t) => {                                   // タッグフォース 333096-333130
    // `var_58(182)`（士气）不足 50 →「什么也没有发生……」
    if (morale(c) < 50) {
      if ((c.index | 0) === 0) say(g, '什么也没有发生……');
      return { implemented: true, nothing: true };
    }
    subMorale(c, 50);                                       // 333109
    // 333110：addbuff var_244, 42, 50, 51 —— 目标是**选中的同伴**
    //   buff 42 = タッグフォース（buffnames.json），p1 = 50（强度）/ p2 = 51（回合）
    const ally = (t && (t.get(0) | 0) === 1) ? t : null;
    if (ally) buff(g, ally, 42, 50, 51);
    // 333111-333113：有搭档（var_58(167) > 0）时回复自身
    //   `healhp 0, 最大HP * (var_58(182) + 40) / 200`（用的是扣完 50 之后的值）
    if ((c.get(167) | 0) > 0) {
      healHp(c, idiv((c.get(51) | 0) * (morale(c) + 40), 200));
    }
    if ((c.index | 0) === 0) {
      const an = (Elona.Spell && Elona.Spell.actionName) ? Elona.Spell.actionName(741) : null;
      say(g, `*${(an && (an.ch || an.jp || an.en)) || '羁绊之力'}*`);
    }
    return { implemented: true, buff: ally ? 42 : 0, morale: morale(c) };
  };
  T[744] = (g, c, t) => {                                   // 一起上路 333077
    const R = rndOf(g);
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    say(g, `${nm(c)}拉着${nm(t)}一起自爆了。`);
    const d = (idiv(c.skill(16) | 0, 5) + 5) * (idiv((c.skill(16) | 0) + 1, 5) + 5)
      + R((c.skill(11) | 0) * 2 + 5)
      + (limit((c.get(38) | 0) - 50, 1, 2000) + limit((c.get(38) | 0) - 100, 1, 2000))
      * 4 * Math.sqrt(limit(c.get(38) | 0, 1, 2000) * 3) + 30;
    dmg(g, t, d, c, 64, 1000);
    if ((c.index | 0) !== 0) c.set(50, 0);                   // 333086：var_243 != 0 才清空
    if ((c.get(50) | 0) === 0) dmg(g, c, 99999, null, 0, 0);
    return { implemented: true, suicide: true, dmg: d };
  };
  T[746] = (g, c, t) => {                                   // 多重咏唱魔法 329130
    if (hasBuff(c, 2)) { say(g, '沉默之雾阻止了魔力的发生。'); return { implemented: true, silenced: true }; }
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    if (!hasBuff(t, 2)) return { implemented: true, nothing: true };
    // 329170：对沉默中的同伴 —— 每回合 5 点斗志，MP 上限 1/10
    addMorale(t, 5);
    t.set(55, (t.get(55) | 0) - (idiv(t.get(56) | 0, 10) + 1));
    return { implemented: true, support: true };
  };
  T[747] = (g, c, t) => {                                   // 碎地 327024
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    const R = rndOf(g);
    say(g, `${nm(c)}击碎了地面！`);
    const d = (idiv(c.skill(10) | 0, 5) + 5) * (idiv((c.skill(10) | 0) + 1, 5) + 5)
      + R((c.skill(10) | 0) * 2 + 5)
      + idiv((limit((c.get(38) | 0) - 50, 1, 2000) + limit((c.get(38) | 0) - 100, 1, 2000))
        * 4 * Math.sqrt(limit(c.get(38) | 0, 1, 2000) * 3) + 31, 2);
    dmg(g, t, d, c, 64, 1000);
    if ((t.get(175) | 0) <= 0) {
      t.set(175, 1 + R(5));
      say(g, `${nm(t)}胆怯了。`);
    }
    return { implemented: true, dmg: d };
  };
  T[749] = (g, c, t) => {                                   // 盾击 324615
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    if ((c.get(96) | 0) !== 1) return { implemented: true, nothing: true };   // 没拿盾
    if (Elona.Battle && Elona.Battle.attackSeq) Elona.Battle.attackSeq(g, c, t);
    return { implemented: true, melee: true };
  };
  // 炼成雨 328514-328596：消耗一瓶药水，对视野内**自己与同伴**按 90% 强度各用一次
  //   （射程 var_83(3,656)\1000+1 = 7、要有视线、非精油/挥发油则濡湿 25）。
  //   药水由 `g.potionChoice` 指定；未指定时取背包里第一瓶可用药水（见 core/potion.js 的差异说明）。
  T[751] = (g, c) => {
    const P = Elona.Potion;
    if (!P || !P.rain) return { implemented: false, reason: 'no-potion-module' };
    // 328519-328522：玩家发动时弹「使用するポーションは？」（var_486 = 23, 11）
    //   → 交给 UI 打开只列可用药水的选择窗；选中后由 Panels.openPotionPick 调 P.rain
    if ((c.index | 0) === 0 && !(g && g.potionChoice)) {
      return { implemented: true, request: 'potion-pick', kind: 'rain', noTurn: true };
    }
    const r = P.rain(g, c, (g && g.potionChoice) || null);
    for (const m of (r.messages || [])) say(g, m);
    if (r.message) say(g, r.message);
    if (!r.ok) return { implemented: true, nothing: true, reason: r.reason };
    return { implemented: true, rain: r.targets.length, targets: r.targets, item: r.item };
  };
  /**
   * 强制集合 752 —— 源码 338511-338540。
   *   `var_2450 = 1 ; var_396 = 620 ; gosub *label_2960`：效果 620 把目标
   *   `var_244` 直接挪到施法者脚下（317837-317841：`var_2374/2375 = var_58(1..2, var_243)`）。
   *   过滤条件（338515-338536）：
   *     · 槽位 0..244、`var_58(0) != 1` 跳过；跳过施法者自己
   *     · 施法者下标 < 16 时只认「玩家(0)」—— 即队友施放会把玩家拽过来
   *     · `dist(...) < var_83(3,656)\1000+1` 跳过（已经贴在身边的不用拉）
   *     · 每次最多 6 个（`if (var_2508 > 5) break`）
   */
  T[752] = (g, c) => {
    // 338533 的射程常数取自 656 号（鼓舞）的 var_83(3,656)：f[3] = 3006 → 7 格
    const R = (Elona.DirSel && Elona.DirSel.rangeOf) ? Elona.DirSel.rangeOf(656) : 7;
    const B = Elona.Battle;
    let moved = 0;
    for (const m of (g.charas || [])) {
      if (!m || m === c) continue;
      if ((m.get(0) | 0) !== 1) continue;
      if ((m.index | 0) < 16 && (m.index | 0) !== 0) continue;   // 338527-338531
      const d = B ? B.dist(c.x, c.y, m.x, m.y)
        : Math.max(Math.abs((c.x | 0) - (m.x | 0)), Math.abs((c.y | 0) - (m.y | 0)));
      if (d < R) continue;                                        // 338533
      const SC = Elona.Spell;
      if (SC && SC.placeChar) SC.placeChar(g, m, c.x | 0, c.y | 0);
      else { m.x = c.x | 0; m.y = c.y | 0; }                       // 效果 620：挪到施法者处
      if (visible(g, m)) say(g, `${nm(m)}被拉到了${nm(c)}身边。`);
      moved++;
      if (moved > 5) break;                                        // 338513 `> 5`
    }
    if (!moved) return { implemented: true, nothing: true };
    return { implemented: true, gathered: moved };
  };
  T[753] = (g, c, t) => {                                   // 心灵波动 329986
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    dmgSan(t, Math.max(1, idiv(c.skill(17) | 0, 5)), g);
    return { implemented: true, san: true };
  };
  T[755] = (g, c, t) => {                                   // 闪耀投掷 323985
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    addMorale(c, 5);
    const R = rndOf(g);
    const d = (idiv(c.skill(15) | 0, 5) + 5) * (idiv((c.skill(111) | 0) + 1, 5) + 5)
      + R((c.skill(111) | 0) * 2 + 5)
      + (limit((c.get(38) | 0) - 50, 1, 2000) + limit((c.get(38) | 0) - 100, 1, 2000))
      * 4 * Math.sqrt(limit(c.get(38) | 0, 1, 2000) * 3) + 30;
    dmg(g, t, d, c, 64, 1000);
    return { implemented: true, dmg: d, R };
  };
  // 328299 魔杖复制：源码在 var_243 != 0 时直接结束，玩家侧走道具栏 UI。
  T[756] = (g) => ({ implemented: true, nothing: true, flag: v65(g, 560) });
  /**
   * 757 暴力开锁（源码 328177-328300）：选一个上锁的容器，统计自身+视野内同伴的
   *   力量/2 与开锁等级之和，与锁难度比对判定，成功破锁开箱并给经验。
   *   源码通过 `var_486=23,14` 的物品选择 UI 选箱子（328182-328200），
   *   项目走 main.js consumeSpellRequest 的 'force-unlock-pick' → openItemPicker，
   *   只列 f[25]!=0（未开）且 f[26]>0（上锁）且 id!=784 的容器，选中后由
   *   DungeonFx.forceUnlock 按源码结算（力量/技能统计、A/2 与 rnd 判定、经验）。
   */
  T[757] = (g, c) => {
    const D = Elona.DungeonFx;
    if (!D || typeof D.forceUnlock !== 'function') return { implemented: true, nothing: true };
    const actor = c || (g && g.player);
    const inv = (actor && actor.inv) || [];
    // 23,14 不在 296202 的跳过表里：脚下这一格的上锁容器也能砸。
    const ground = (Elona.UI && Elona.UI.groundItemsAtPlayer)
      ? Elona.UI.groundItemsAtPlayer(g) : [];
    const candidates = ground.concat(inv).filter((it) => it && it.f && (it.f[0] | 0) > 0
      && (it.f[25] | 0) !== 0 && (it.f[26] | 0) > 0 && (it.id | 0) !== 784);
    if (!candidates.length) return { implemented: true, nothing: true, reason: 'no-locked-container' };
    // 源码 var_486=23,14 的物品选择窗；交给 UI 让玩家自己挑上锁容器
    return { implemented: true, request: 'force-unlock-pick', candidates };
  };
  T[760] = (g, c) => {                                      // 舍身攻击 330948
    if (meleeLocked(g, c)) {
      subMorale(c, 25);
      recast(g, c, 619, null);
      return { implemented: true, melee: true };
    }
    return { implemented: true, nothing: true };
  };
  T[768] = (g, c) => {                                      // 温戴尔柔术 328326
    if (cbit(c, 1028)) {
      setCbit(c, 1028, 0);
      say(g, `${nm(c)}调整呼吸，改变了架势。`);
      return { implemented: true, stance: 0 };
    }
    setCbit(c, 1028, 1);
    say(g, `${nm(c)}调整呼吸，改变了架势。`);
    return { implemented: true, stance: 1 };
  };
  T[770] = (g, c, t) => {                                   // 舞动的钢弦 338446
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    say(g, `${nm(c)}用钢丝缠住了${nm(t)}。`);
    if ((t.get(268) | 0) < 3) t.set(268, 3);
    recast(g, c, 620, t);
    return { implemented: true, bind: 3 };
  };
  T[771] = (g, c, t) => {                                   // 僵直凝视 339579
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    const R = rndOf(g);
    if (visible(g, t)) say(g, `${nm(c)}向${nm(t)}放出妖异的目光。`);
    dmg(g, t, (idiv(c.skill(16) | 0, 5) + 5) * (idiv((c.skill(15) | 0) + 1, 5) + 5)
      + R((c.skill(15) | 0) * 2 + 5)
      + idiv((limit((c.get(38) | 0) - 50, 1, 2000) + limit((c.get(38) | 0) - 100, 1, 2000))
        * 4 * Math.sqrt(limit(c.get(38) | 0, 1, 2000) * 3) + 31, 2), c, 58, (c.skill(16) | 0) * 2 + 100);
    if ((t.get(268) | 0) < 3) t.set(268, 3);
    t.set(179, -3);
    if (visible(g, t)) say(g, `${nm(t)}的身体像石头一样僵住了。`);
    vampire(g, c, t);
    if (rage(g, c, t, 728)) return { implemented: true, recast: 728 };
    return { implemented: true, paralyze: true };
  };
  T[772] = (g, c, t) => {                                   // 幻惑凝视 339500
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    const R = rndOf(g);
    if (visible(g, t)) say(g, `${nm(c)}让${nm(t)}看到了幻影。`);
    dmg(g, t, (idiv(c.skill(16) | 0, 5) + 5) * (idiv((c.skill(15) | 0) + 1, 5) + 5)
      + R((c.skill(15) | 0) * 2 + 5)
      + idiv((limit((c.get(38) | 0) - 50, 1, 2000) + limit((c.get(38) | 0) - 100, 1, 2000))
        * 4 * Math.sqrt(limit(c.get(38) | 0, 1, 2000) * 3) + 31, 2), c, 54, (c.skill(16) | 0) * 2 + 100);
    vampire(g, c, t);
    if (rage(g, c, t, 728)) return { implemented: true, recast: 728 };
    return { implemented: true, dmg: true };
  };
  T[775] = (g, c, t) => {                                   // 化为材料 321818
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    if ((t.get(50) | 0) > idiv(t.get(51) | 0, 8)) return { implemented: true, nothing: true };
    setV65(g, 809, 2);
    dmg(g, t, t.get(51) | 0, c, 658, 0);
    return { implemented: true, execute: true };
  };
  T[776] = (g, c, t) => {                                   // 可怕的笑脸 335578
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    dmgSan(t, 50, g);
    return { implemented: true, san: true };
  };
  T[777] = (g, c, t) => {                                   // 微笑力场 335654
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    healHp(t, 50);
    return { implemented: true, heal: true };
  };
  T[778] = (g, c, t) => {                                   // 瞳孔里的深渊 335622
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    dmgSan(t, 100, g);
    con(g, t, 7, 200);
    return { implemented: true, san: true };
  };
  T[780] = (g, c, t) => {                                   // 炮弹发射 322139
    // 322140-322155：斗志 <25 时优先改打近接；没有目标则走 *label_2840 选目标
    if (morale(c) < 25) {
      if (cbit(c, 1016) && meleeLocked(g, c)) return { implemented: true, melee: true };
      if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true, needTarget: true };
    }
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    say(g, `${nm(c)}发射了特殊炮弹。`);
    subMorale(c, 25);
    t.set(179, 2);                                           // 322172 硬直
    const R = rndOf(g);
    const d = (idiv(c.skill(13) | 0, 5) + 5) * (idiv((c.skill(189) | 0) + 1, 5) + 5)
      + R((c.skill(189) | 0) * 2 + 5)
      + (limit((c.get(38) | 0) - 50, 1, 2000) + limit((c.get(38) | 0) - 100, 1, 2000))
      * 4 * Math.sqrt(limit(c.get(38) | 0, 1, 2000) * 3) + 30;
    dmg(g, t, d, c, 64, 1000);
    return { implemented: true, shot: true, dmg: d };
  };
  T[781] = (g, c, t) => {                                   // 核射击 322178
    say(g, `${nm(c)}发射了核炮弹。`);
    if (morale(c) < 25) {
      if (cbit(c, 1016) && meleeLocked(g, c)) {
        subMorale(c, 25);
        return { implemented: true, melee: true };
      }
      if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    }
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    subMorale(c, 25);
    if (g.map && g.map.setCellAttr) g.map.setCellAttr(t.x, t.y, 37);
    dmg(g, t, c.skill(16) | 0, c, 64, 1000);
    return { implemented: true, shot: true };
  };
  T[782] = (g, c, t) => {                                   // 通货风暴 326966-327020
    // A99（0-HG）：源码取的是 var_58(30) 所持金，var_58(20) 是体重，不能混用。
    //   326968 不足 2000 金不发动；327019 每命中一个目标扣 200 金（不是一次扣光）。
    // 0-HS：326971 的 `repeat 10` 已按源码补齐 —— 每轮重新 `gosub *label_2841`
    //   （= Aim.candidates，射程 656/鼓舞 f3=3006 取余 → 7 格，0-Q0 / Q-N1）随机取一个目标，
    //   最多打 10 个；只有真正命中才扣 200 金，因此一回合最多花 2000。
    const R = rndOf(g);
    if ((c.get(30) | 0) < 2000) return { implemented: true, nothing: true, reason: 'gold' };
    if (!Elona.Aim || !Elona.Aim.candidates) return { implemented: true, nothing: true };
    const selfRel = c.get(9) | 0;
    const n111 = c.skill(111) | 0, n160 = c.skill(160) | 0;
    let hits = 0, spent = 0;
    for (let cnt = 0; cnt < 10; cnt++) {
      const pool = Elona.Aim.candidates(g, c);              // 326972 gosub *label_2841
      if (!pool.length) break;                              // 326973-326975
      const tg = pool[R(pool.length)].chara;                // 326976 var_484(0, rnd(var_701))
      const rel = tg.get(9) | 0;
      // 326977-326993：非敌对目标一律跳过（两段 `>= 0` 合起来等于「不打中立/友善」）；
      //   非玩家施法者在自己的阵营内部也互不攻击。
      if ((c.index | 0) === 0 || selfRel >= 0) {
        if (rel >= 0) continue;
      } else if (rel === selfRel) continue;
      // 326994-327003：第二次命中且施法者是 482/481 种族时的固定台词
      if (cnt === 1 && ((c.get(27) | 0) === 482 || (c.get(27) | 0) === 481)) {
        say(g, '「こぉぉんのっ！アホーーーーッ！！！」');
      }
      // 327005-327006：var_1117 = 30 → gosub *label_2111（特效层）
      // 327007：dmghp = 投擲111/5 * sqrt(160+1) * 3 + rnd(10) + 5，属性 64 / 强度 1000
      dmg(g, tg, idiv(n111, 5) * Math.sqrt(n160 + 1) * 3 + R(10) + 5, c, 64, 1000);
      con(g, tg, 4, 100 + v65(g, 22) * 2);                  // 327008 dmgcon 4
      if ((tg.get(253) | 0) === 0 && R(20) === 0) {         // 327009-327017 目眩
        tg.set(253, 1);
        say(g, `${nm(tg)}目眩了！`);
      }
      c.set(30, (c.get(30) | 0) - 200);                     // 327019
      spent += 200; hits++;
    }
    if (!hits) return { implemented: true, nothing: true };
    return { implemented: true, hits, spent };
  };
  T[784] = (g, c, t) => {                                   // 超重压杀 331153
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    const d = (c.get(184) | 0) + (c.skill(11) | 0);
    dmg(g, t, d, c, 68, 1000);
    return { implemented: true, dmg: d };
  };
  T[785] = (g, c, t) => {                                   // 烈走破 335383
    if ((c.index | 0) === 0 && v65(g, 183) === 0) {
      say(g, '什么也没有发生……');
      return { implemented: true, nothing: true };
    }
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    buff(g, t, 53, 30, 30);
    return { implemented: true, buff: 53 };
  };
  T[786] = (g, c, t) => {                                   // 暴虐的庭园 335978
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    addMorale(t, 10);
    return { implemented: true, morale: true };
  };
  T[791] = (g, c, t) => {                                   // 超认知 318870
    if ((c.index | 0) !== 0) return { implemented: true, nothing: true };
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    say(g, `你调查了${nm(t)}的状态。`);
    return { implemented: true, request: 'examine', target: t };
  };
  T[792] = (g, c, t) => {                                   // 溶解之握 334330
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    if ((t.get(268) | 0) < 1) t.set(268, 1);
    if ((t.get(267) | 0) < 1) t.set(267, 1);
    if ((c.get(268) | 0) < 2) c.set(268, 2);
    say(g, `${nm(c)}缠住${nm(t)}并开始溶解。`);
    const d = (c.skill(10) | 0) * 2 + (c.skill(11) | 0) * 2 + rndOf(g)((c.skill(10) | 0) + 10);
    dmg(g, t, d, c, 63, 1000);
    return { implemented: true, dmg: d };
  };
  T[793] = (g, c, t) => {                                   // 无形枷锁 334362
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    if ((t.get(268) | 0) < 5) t.set(268, 5);
    return { implemented: true, bind: 5 };
  };
  T[794] = (g, c, t) => {                                   // 鲜血投刃 329518
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    if ((c.get(258) | 0) < 100) c.set(258, (c.get(258) | 0) + 8);   // 出血
    const d = (c.skill(15) | 0);
    dmg(g, t, d, c, 64, 1000);
    return { implemented: true, dmg: d };
  };
  T[795] = (g, c, t) => {                                   // 愤怒的爆炎 336612
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    dmg(g, t, (c.skill(11) | 0) * 2, c, 50, 1000);
    con(g, t, 5, 200);
    return { implemented: true, fire: true };
  };
  T[796] = (g, c, t) => {                                   // 重冲击止动弹 323473
    if (morale(c) < 100) return { implemented: true, nothing: true };
    subMorale(c, 100);
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    const d = limit((c.get(184) | 0) + idiv((c.skill(111) | 0) + 1, 2), 2, 2500);
    dmg(g, t, d, c, 702, 0);
    t.set(434, 2);                                           // 击倒
    skillExp(c, 189, 400); skillExp(c, 110, 400);
    c.set(178, 1);
    return { implemented: true, dmg: d };
  };
  T[797] = (g, c, t) => {                                   // 定点连弹枪 323603
    if (morale(c) < 100) return { implemented: true, nothing: true };
    subMorale(c, 100);
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    dmg(g, t, limit((c.get(184) | 0) + idiv((c.skill(111) | 0) + 1, 2), 2, 2500), c, 702, 0);
    t.set(179, 3);                                           // 硬直
    skillExp(c, 189, 400); skillExp(c, 110, 400);
    c.set(178, 1);
    return { implemented: true, stun: true };
  };
  T[798] = (g, c, t) => {                                   // 临界粒子炮 323728
    if (morale(c) < 100) return { implemented: true, nothing: true };
    subMorale(c, 100);
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    if (sameSide(c, t)) return { implemented: true, nothing: true };
    dmg(g, t, limit((c.get(184) | 0) + idiv((c.skill(111) | 0) + 1, 2), 2, 2500), c, 702, 0);
    t.set(253, 2);
    skillExp(c, 189, 400); skillExp(c, 110, 400);
    c.set(178, 1);
    return { implemented: true, dmg: true };
  };
  T[799] = (g, c, t) => {                                   // 贯盔 323198
    if (morale(c) < 100) return { implemented: true, nothing: true };
    subMorale(c, 100);
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    dmg(g, t, limit((c.get(184) | 0) + idiv((c.skill(109) | 0) + 1, 2), 2, 2500), c, 702, 0);
    if ((t.get(0) | 0) === 1) t.set(60, Math.min(120, (t.get(60) | 0) + 30));
    t.set(252, 2);
    skillExp(c, 189, 400); skillExp(c, 109, 400);
    c.set(178, 1);
    return { implemented: true, dmg: true };
  };
  T[800] = (g, c, t) => {                                   // 箭如飞瀑 323034
    if (morale(c) < 100) return { implemented: true, nothing: true };
    subMorale(c, 100);
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    const hits = [];
    const ci = c.index | 0, cr = c.get(9) | 0;
    // 323152：射程取 var_83(3,631)%1000+1 = 1（631 的 f3=10000）
    const range = (Elona.Spell && Elona.Spell.field)
      ? ((Elona.Spell.field(631, 3) | 0) % 1000) + 1 : 1;
    for (const o of (g.charas || [])) {
      if (!o || (o.get(0) | 0) !== 1) continue;
      if (o === c) continue;
      // 323137-323148：原目标( var_2210 ) 不受阵营过滤，其他目标按玩家/NPC 分别判定
      if (o !== t) {
        if (ci < 16) {
          if ((o.get(9) | 0) !== -3) continue;
        } else if ((o.get(69) | 0) === (c.get(69) | 0)
          || (o.get(9) | 0) === cr
          || (cr >= -1 && (o.get(9) | 0) >= -1)) {
          continue;
        }
      }
      if (Elona.Battle.dist(c.x, c.y, o.x, o.y) > range) continue;
      if (Elona.Spell && Elona.Spell.fovLos
          && !Elona.Spell.fovLos(g, c.x, c.y, o.x, o.y)) continue;   // 323155
      dmg(g, o, limit((c.get(184) | 0) + idiv((c.skill(108) | 0) + 1, 2), 2, 2500), c, 702, 0);
      o.set(175, 2);
      hits.push(o.index | 0);
    }
    skillExp(c, 189, 400); skillExp(c, 108, 400);
    c.set(178, 1);
    return { implemented: true, hits };
  };
  T[801] = (g, c, t) => {                                   // 地狱的责罚 336227
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    if ((t.get(268) | 0) === 0) {
      t.set(268, (t.get(268) | 0) + 1);
      if (visible(g, t)) say(g, `${nm(t)}被束缚了。`);
    }
    say(g, `${nm(c)}拷问了${nm(t)}！`);
    const R = rndOf(g);
    const d = idiv((idiv(c.skill(11) | 0, 5) + 5) * (idiv((c.skill(15) | 0) + 1, 5) + 5)
      + R((c.skill(11) | 0) * 2 + 5)
      + idiv((limit((c.get(38) | 0) - 50, 1, 2000) + limit((c.get(38) | 0) - 100, 1, 2000))
        * 4 * Math.sqrt(limit(c.get(38) | 0, 1, 2000) * 3) + 31, 2), 4);
    for (let i = 0; i < 4; i++) {
      dmg(g, t, d, c, 56, 1000);
      if ((t.get(0) | 0) !== 1) break;
    }
    if ((t.get(0) | 0) === 1
      && R((c.skill(11) | 0) + (c.skill(15) | 0)) >= R((t.skill(11) | 0) + (t.skill(15) | 0))) {
      say(g, `${nm(t)}在拷问下屈服了。`);
      subMorale(t, 15);
    }
    return { implemented: true, torture: true };
  };
  T[802] = (g, c, t) => {                                   // *胜利* 336216
    if (v65(g, 273) !== 5) return { implemented: true, nothing: true };
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    t.set(50, 0);
    dmg(g, t, 100, c, 0, 0);
    return { implemented: true, execute: true };
  };
  T[806] = (g, c, t) => {                                   // 神经支配之线 338377
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    const R = rndOf(g);
    say(g, `${nm(c)}把丝线打进了${nm(t)}的身体。`);
    if (g.map && g.map.cellFeat && v65(g, 85) === 2) {
      g.map.cellFeat(t.x, t.y, { id: 14, arg: 20, owner: c.index | 0 });
    }
    setV65(g, 193, 4771);
    const d = (idiv(c.skill(13) | 0, 5) + 5) * (idiv((c.skill(151) | 0) + 1, 5) + 5)
      + R((c.skill(151) | 0) * 2 + 5)
      + idiv((limit((c.get(38) | 0) - 50, 1, 2000) + limit((c.get(38) | 0) - 100, 1, 2000))
        * 4 * Math.sqrt(limit(c.get(38) | 0, 1, 2000) * 3) + 31, 3);
    // 0-GH：斩杀要把「已生成肉人偶」的标记写进死亡结算，所以先延后结算
    const hasFD = !!(Elona.FleshDoll && Elona.FleshDoll.finish);
    dmg(g, t, d, c, 58, (c.skill(13) | 0) + 200, hasFD ? { deferDeath: true } : undefined);
    setV65(g, 193, 0);
    // 0-EZ / 338396-338443：濒死时触发斩杀，按条件生成肉人偶（Rank10 尸体料理）
    const fd = hasFD ? Elona.FleshDoll.finish(g, c, t)
      : (Elona.FleshDoll ? Elona.FleshDoll.execute(g, c, t) : null);
    return { implemented: true, dmg: d, fleshDoll: fd || undefined };
  };
  T[807] = (g, c, t) => {                                   // 标记 337666
    if ((c.get(446) | 0) < 10000) { say(g, '什么也没有发生……'); return { implemented: true, nothing: true }; }
    c.set(446, 5000);
    // 337685/337703：原版「 began marking. *slop around*」
    say(g, `${nm(c)}开始做标记。*哗啦啦*`);
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, mark: true };
    t.set(264, (t.get(264) | 0) + 3);
    t.set(259, (t.get(259) | 0) + 3);
    // 337710：目标陷入愤怒
    say(g, `${nm(t)}因极度屈辱而浑身颤抖！`);
    return { implemented: true, mark: true };
  };
  T[808] = (g, c, t) => ({ implemented: true, finale: !!(t && (t.get(0) | 0) === 1) });  // 大结局 336710
  T[809] = (g, c, t) => {                                   // 消除记忆 339788
    if (morale(c) < 100) return { implemented: true, nothing: true };
    subMorale(c, 100);
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    if ((c.get(27) | 0) === 822) t.set(182, 0);
    hostile(g, c, t);
    return { implemented: true, forget: true };
  };
  T[811] = (g, c, t) => {                                   // 死神舞步 335413
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    buff(g, t, 58, 13, 13);
    return { implemented: true, buff: 58 };
  };
  T[812] = (g, c, t) => {                                   // 斩首 321749
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    const rec = (Elona.CharaFactory && Elona.CharaFactory.ref)
      ? (Elona.CharaFactory.ref(c.get(27) | 0) || {}) : {};
    const div = 8 - ((rec.id === 'farmer') ? 1 : 0);         // 321752：farmer 上位职业加成
    if ((t.get(50) | 0) > idiv(t.get(51) | 0, div)) return { implemented: true, nothing: true };
    setV65(g, 809, 2);
    dmg(g, t, t.get(51) | 0, c, 658, 0);
    return { implemented: true, execute: true };
  };
  T[813] = (g, c, t) => {                                   // 引发过敏 336040
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    con(g, t, 22, 200);
    con(g, t, 23, 200);
    return { implemented: true, cond: 22 };
  };
  T[814] = (g, c, t) => {                                   // 危险食谱 328601
    if ((c.index | 0) !== 0) { say(g, '什么也没有发生……'); return { implemented: true, nothing: true }; }
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    hostile(g, c, t);
    con(g, t, 9, 100);                                      // 呕吐
    return { implemented: true, food: true };
  };
  T[815] = (g, c, t) => {                                   // 蚀骨剧毒 336126
    if (morale(c) < 25) { say(g, '什么也没有发生……'); return { implemented: true, nothing: true }; }
    subMorale(c, 25);
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    if (sameSide(c, t)) return { implemented: true, nothing: true };
    dmg(g, t, (c.skill(16) | 0), c, 64, 1000);
    if ((t.get(25) | 0) > 3 || (t.get(27) | 0) === 534) {
      t.set(250, 2);
      t.set(250, (t.get(250) | 0) + 10);
    }
    skillExp(c, 151, 50);
    return { implemented: true, poison: true };
  };
  T[816] = (g, c, t) => {                                   // 全力说服 333791
    // 0-GC：5 回合 rowact 19（*label_2921），每回合 `rnd(意志+説得)` 对抗。
    //   玩家与 NPC 都走同一条路（AI 每回合用 Actions.tickChara 推进）。
    if (Elona.Social) {
      const r = Elona.Social.begin(g, 19, c);
      return r.ok ? { implemented: true, rowact: 19 } : { implemented: true, nothing: true };
    }
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    subMorale(t, 10);
    return { implemented: true, persuade: true };
  };
  T[817] = (g, c, t) => {                                   // 搞笑绝活 308724
    if (Elona.Social) {
      const r = Elona.Social.begin(g, 20, c);
      return r.ok ? { implemented: true, rowact: 20 } : { implemented: true, nothing: true };
    }
    return T[816](g, c, t);
  };
  T[818] = (g, c, t) => {                                   // 信口开河 308962
    if (Elona.Social) {
      const r = Elona.Social.begin(g, 21, c);
      return r.ok ? { implemented: true, rowact: 21 } : { implemented: true, nothing: true };
    }
    return T[816](g, c, t);
  };
  T[819] = (g, c, t) => {                                   // 胁迫地狱 309224
    if (Elona.Social) {
      const r = Elona.Social.begin(g, 22, c);
      return r.ok ? { implemented: true, rowact: 22 } : { implemented: true, nothing: true };
    }
    return T[816](g, c, t);
  };
  T[820] = (g, c, t) => {                                   // 魔唱 309486
    if (Elona.Social) {
      const r = Elona.Social.begin(g, 23, c);
      return r.ok ? { implemented: true, rowact: 23 } : { implemented: true, nothing: true };
    }
    return T[816](g, c, t);
  };
  T[821] = (g, c, t) => {                                   // 快活乐园 336752
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    addMorale(t, 10);
    healHp(t, 20);
    return { implemented: true, cheer: true };
  };
  T[822] = (g, c, t) => {                                   // 一投入魂 330489
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    if (hasBuff(t, 62)) { unbuff(t, 62); return { implemented: true, toggle: 0 }; }
    buff(g, t, 62, 25, 25);
    return { implemented: true, toggle: 1 };
  };
  T[823] = (g, c, t) => {                                   // 乱骰一气 336321
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    const R = rndOf(g);
    dmg(g, t, 1 + R(6) + R(6), c, 0, 0);
    return { implemented: true, dice: true };
  };
  T[824] = (g, c, t) => {                                   // 腐蚀烈风 323893
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    say(g, `${nm(c)}乘风放出了酸液！`);
    const d = (c.skill(10) | 0) + (c.skill(111) | 0);
    dmg(g, t, d, c, 63, 1000);
    t.set(250, (t.get(250) | 0) + 5);
    return { implemented: true, acid: true };
  };
  T[825] = (g, c, t) => {                                   // 神威 336454
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    dmg(g, t, (c.skill(16) | 0) * 2, c, 54, 1000);
    return { implemented: true, dmg: true };
  };
  // 液体操纵弹 328350-328454：消耗一瓶药水，对视野内**敌人**先打一段 PVDV 伤害，
  //   再按 90% 强度用药水（射程与视线同上；非精油/挥发油则濡湿 25）。
  T[826] = (g, c) => {
    const P = Elona.Potion;
    if (!P || !P.spray) return { implemented: false, reason: 'no-potion-module' };
    // 328355 附近：与炼成雨相同，先选药水
    if ((c.index | 0) === 0 && !(g && g.potionChoice)) {
      return { implemented: true, request: 'potion-pick', kind: 'spray', noTurn: true };
    }
    const r = P.spray(g, c, (g && g.potionChoice) || null);
    for (const m of (r.messages || [])) say(g, m);
    if (r.message) say(g, r.message);
    if (!r.ok) return { implemented: true, nothing: true, reason: r.reason };
    return { implemented: true, spray: r.targets.length, targets: r.targets, item: r.item };
  };
  T[827] = (g, c, t) => {                                   // 数据扫描 330437
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    if ((t.get(58) | 0) === 0) {
      say(g, `${nm(t)}反过来分析了正在被分析的自己，改变了动作。`);
      t.set(31, 0);
      return { implemented: true, analyze: true };
    }
    if (hasBuff(t, 63)) { unbuff(t, 63); setV65(g, 669, 0); return { implemented: true, toggle: 0 }; }
    buff(g, t, 63, 20, 20);
    setV65(g, 669, (t.index | 0) + 1);
    return { implemented: true, toggle: 1 };
  };
  T[828] = (g, c, t) => {                                   // 高度咏唱阵 330419
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    buff(g, t, 32, 400, 5);
    return { implemented: true, buff: 32 };
  };
  T[829] = (g, c, t) => {                                   // 渗出的疯狂 329938
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    dmgSan(t, 100, g);
    return { implemented: true, san: true };
  };
  T[830] = (g, c, t) => {                                   // 认真乞讨 330872
    if ((c.index | 0) !== 0) return { implemented: true, nothing: true };
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    // A99（0-HG）：金币槽是 var_58(30)（307476），var_58(20) 是体重 kg。
    const gold = Math.min(t.get(30) | 0, 50);
    t.set(30, (t.get(30) | 0) - gold);
    c.set(30, (c.get(30) | 0) + gold);
    return { implemented: true, gold };
  };
  T[832] = (g, c, t) => {                                   // 磁化 334838
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    if (cbit(t, 1030)) {
      say(g, `${nm(t)}的磁力消失了……`);
      setCbit(t, 1029, 0); setCbit(t, 1030, 0);
      return { implemented: true, magnet: 0 };
    }
    // 334858 / 334870：原版两条 S/N 极播报
    if (!cbit(t, 1029)) {
      say(g, `${nm(t)}的前面变成了S极！`);
      setCbit(t, 1029, 1); setCbit(t, 1030, 0);
      return { implemented: true, magnet: 1 };
    }
    say(g, `${nm(t)}的前面变成了N极！`);
    setCbit(t, 1029, 0); setCbit(t, 1030, 1);
    return { implemented: true, magnet: 2 };
  };
  T[833] = (g, c, t) => {                                   // 质量发射器 328445
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    const d = (c.skill(16) | 0) + (c.get(184) | 0);
    if (cbit(c, 1029) || cbit(c, 1030)) dmg(g, t, d * 2, c, 64, 1000);
    dmg(g, t, d, c, 64, 1000);
    return { implemented: true, dmg: d };
  };
  T[834] = (g, c, t) => {                                   // 电磁狱 334563
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    dmg(g, t, (c.skill(16) | 0), c, 64, 1000);
    if ((t.get(268) | 0) < 3) t.set(268, 3);
    return { implemented: true, shock: true };
  };
  T[835] = (g, c, t) => {                                   // 超电磁龙卷 324121
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    say(g, `${nm(c)}放出了电磁龙卷！`);
    const d = (c.skill(16) | 0) + (c.get(184) | 0);
    if (cbit(t, 1029) || cbit(t, 1030)) {
      if ((t.get(268) | 0) === 0) t.set(268, 5);
      dmg(g, t, d, c, 64, 1000);
    }
    if ((t.get(268) | 0) === 0) t.set(268, 3);
    dmg(g, t, (c.skill(16) | 0), c, 64, 1000);
    if (!cbit(t, 1030)) { setCbit(t, 1029, 0); setCbit(t, 1030, 1); }
    return { implemented: true, dmg: d };
  };
  T[836] = (g, c, t) => {                                   // 弦葬世界 334743
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    dmg(g, t, (c.skill(13) | 0) * 2, c, 64, 1000);
    return { implemented: true, dmg: true };
  };
  T[838] = (g, c, t) => {                                   // 岩锁压碎 334656
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    dmg(g, t, (c.skill(11) | 0) * 2 + (c.get(184) | 0), c, 68, 1000);
    if ((t.get(268) | 0) < 2) t.set(268, 2);
    return { implemented: true, dmg: true };
  };
  T[839] = (g, c, t) => {                                   // 土龙斗气 330510
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    if (g.map && g.map.setCellAttr) g.map.setCellAttr(t.x, t.y, 12);
    t.set(55, (t.get(55) | 0) - idiv(t.get(56) | 0, 2));
    buff(g, t, 66, limit((t.skill(11) | 0) * 3, 0, 1200), 50);
    return { implemented: true, buff: 66 };
  };
  T[840] = (g, c) => {                                      // 个别指导 338874
    if ((c.get(60) | 0) >= 100) { say(g, '没有指导他人的余裕。'); return { implemented: true, nothing: true }; }
    return { implemented: true, request: 'teach' };
  };
  T[841] = (g, c, t) => {                                   // 强烈花粉炮 335709
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    say(g, `${nm(c)}喷出了强烈的花粉！`);
    if ((t.index | 0) === 0) say(g, '咕哇啊啊啊啊啊！！！');
    hostile(g, c, t);
    const R = rndOf(g);
    const p = (c.get(38) | 0) * 2;
    for (const cond of [22, 23, 4, 3, 5, 7, 1]) con(g, t, cond, R(p + 1));
    return { implemented: true, pollen: true };
  };
  T[842] = (g, c, t) => {                                   // 姐姐凝视 338926
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    const sisters = [1066, 1014, 676, 493, 364, 363, 361];
    if (sisters.indexOf(t.get(27) | 0) >= 0) {
      say(g, `${nm(c)}的目光被${nm(t)}的姐姐波动挡下了！`);
      return { implemented: true, blocked: true };
    }
    vampire(g, c, t);
    if (rage(g, c, t, 728)) return { implemented: true, recast: 728 };
    return { implemented: true, glare: true };
  };
  T[843] = (g, c, t) => {                                   // 直接输血 330810-330851
    if ((c.index | 0) === 0) { say(g, '首先要选择输血源。'); return { implemented: true, request: 'transfuse' }; }
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    // 330843-330845：源扣 MP（var_82(151,施法者)/2+1，由 con 承担）+ 敌对化
    con(g, t, 9, idiv(c.skill(151) | 0, 2) + 1);
    hostile(g, c, t);
    // 0-Z13 / 330844-330847：源码还做 healcon(目标,9,差额) 与 gain_iden(源,目标,5)。
    //   项目把「源」简化为施法者 c（ transfusion 双选人 UI 尚无消费方），
    //   受体为 t；遗传物质品质 5 由 Birth.gainIden 按 201765-201862 结算。
    let gene = null;
    if (Elona.Birth && Elona.Birth.gainIden) {
      try { gene = Elona.Birth.gainIden(g, c, t, 5); } catch (e) { gene = null; }
    }
    return { implemented: true, transfuse: true, gene };
  };
  T[844] = (g, c, t) => {                                   // 电流驱使 337718
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    // 337729（敌对）/ 337744（非敌对）：原版均有电击播报
    say(g, (t.get(9) | 0) === -3 || (c.get(9) | 0) === -3
      ? `${nm(c)}对${nm(t)}施以强烈的电击！「呀啊！？」`
      : `${nm(c)}对${nm(t)}的胸口放电。「呃啊！？」`);
    const R = rndOf(g);
    if ((t.get(9) | 0) === -3 || (c.get(9) | 0) === -3) {
      const d = idiv((idiv(c.skill(12) | 0, 5) + 5) * (idiv((c.skill(151) | 0) + 1, 5) + 5)
        + R((c.skill(151) | 0) * 2 + 5)
        + idiv((limit((c.get(38) | 0) - 50, 1, 2000) + limit((c.get(38) | 0) - 100, 1, 2000))
          * 4 * Math.sqrt(limit(c.get(38) | 0, 1, 2000) * 3) + 31, 2), 4);
      dmg(g, t, d, c, 52, 1000 + (c.skill(151) | 0));
    } else {
      t.set(263, idiv(t.get(263) | 0, 2));
      t.set(256, 59);
      t.set(251, 0);
    }
    skillExp(c, 151, 40);
    return { implemented: true, shock: true };
  };
  T[845] = (g, c, t) => {                                   // 神速缝合 338167
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    // 338179/338193：原版「 sewed 〜 up quickly!」
    say(g, `${nm(c)}迅速缝合了${nm(t)}的身体！`);
    if ((t.get(9) | 0) === -3 || (c.get(9) | 0) === -3) t.set(268, 10);
    else t.set(258, idiv(t.get(258) | 0, 2));
    skillExp(c, 177, 40);
    return { implemented: true, suture: true };
  };
  T[846] = (g, c) => {                                      // 摆出架势 337072
    say(g, `${nm(c)}自信满满地摆出了决胜姿势！`);
    addMorale(c, 15);
    let v = (c.get(60) | 0) - 15;
    if (v <= 100 && v >= 85) v = 0;
    if (v < 0) v = 0;
    c.set(60, v);
    return { implemented: true, pose: true };
  };
  T[847] = (g, c, t) => {                                   // 鲨式交易 337100
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    say(g, `${nm(c)}向${nm(t)}提出了鲨鱼交易！`);
    subMorale(t, 20);
    addMorale(c, 20);
    return { implemented: true, trade: true };
  };
  T[848] = () => ({ implemented: true, request: 'reconstruct' });   // 构造改变 328803
  T[849] = (g, c, t) => {                                   // 爆栓连发 323338
    if (morale(c) < 100) return { implemented: true, nothing: true };
    subMorale(c, 100);
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    dmg(g, t, limit((c.get(184) | 0) + idiv((c.skill(189) | 0) + 1, 2), 2, 2500), c, 702, 0);
    if ((t.get(0) | 0) === 1) t.set(60, Math.min(120, (t.get(60) | 0) + 30));
    skillExp(c, 189, 400);
    c.set(178, 1);
    return { implemented: true, dmg: true };
  };
  T[850] = (g, c, t) => {                                   // <能力限制> 337767
    if (v65(g, 6) === 1) return { implemented: true, nothing: true };
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    // 337802：原版「 status are temporarily limited.」
    say(g, `${nm(t)}的能力暂时受到了限制。`);
    t.set(182, 0);
    t.set(84, 0);
    t.set(50, t.get(51) | 0);
    t.set(55, t.get(56) | 0);
    t.set(52, t.get(53) | 0);
    return { implemented: true, restore: true };
  };
  T[851] = (g, c, t) => {                                   // <限制解除> 337818
    if (v65(g, 6) === 1) return { implemented: true, nothing: true };
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    // 337835：原版「 status are not limited.」
    say(g, `${nm(t)}的能力没有被限制。`);
    if (g.map && g.map.setCellAttr) g.map.setCellAttr(t.x, t.y, 12);
    t.set(84, 0);
    healSp(t, idiv(t.get(53) | 0, 2));
    healHp(t, idiv(t.get(51) | 0, 2));
    healMp(t, idiv(t.get(56) | 0, 2));
    const pw = 200 + rndOf(g)(100);
    for (const id of [1, 31, 4, 30, 10]) buff(g, t, id, pw, 200);
    return { implemented: true, unleash: true };
  };
  // 322017 阴影跳跃 / 322083 阴影跳行：位移技，落点由 *label_2670 选格后在移动侧结算
  /**
   * 852 阴影跳跃 —— 322017-322085。
   *   322019：自己身上「固定」(var_58(268) >= 20) 时不动；
   *   322031/322035：骑乘 / var_58(168)==1 时不动；
   *   322043：没有锁定目标（玩家侧播报「ターゲットをしていない。」）；
   *   322053-322078：反复抽点（最多 200 次）找目标附近的空格，成功后
   *     把目标 `var_58(268)` 抬到 5（束缚）并结束自身的 rowact。
   *   原版落点用 `rnd(cnt/8+2)` 随机偏移；这里取「目标附近最近的空格」，
   *   行为等价（都要求能落脚），省掉 200 次重试。
   */
  T[852] = (g, c, t) => {
    if ((c.get(268) | 0) >= 20) return { implemented: true, nothing: true };
    if ((c.get(168) | 0) === 1) return { implemented: true, nothing: true };
    const tgt = (t && (t.get(0) | 0) === 1 && t !== c) ? t : findChara(g, c.get(29) | 0);
    if (!tgt || (tgt.get(0) | 0) !== 1 || (tgt.index | 0) === (c.index | 0)) {
      if ((c.index | 0) === 0) say(g, '没有锁定目标。');
      return { implemented: true, nothing: true };
    }
    const map = g.map;
    let best = null;
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        if (!dx && !dy) continue;
        const x = (tgt.x | 0) + dx, y = (tgt.y | 0) + dy;
        if (!map || !map.inBounds || !map.inBounds(x, y)) continue;
        const chk = map.check ? map.check(x, y) : { walkable: true };
        if (!chk.walkable) continue;
        const score = Math.abs(dx) + Math.abs(dy);
        if (!best || score < best[0]) best = [score, x, y];
      }
    }
    if (!best) return { implemented: true, nothing: true };
    const SC = Elona.Spell;
    if (SC && SC.placeChar) SC.placeChar(g, c, best[1], best[2]);
    else { c.x = best[1]; c.y = best[2]; if (g.syncCharaCells) g.syncCharaCells(); }
    if ((tgt.get(268) | 0) < 5) tgt.set(268, 5);                 // 322070
    if ((c.index | 0) === 0 || visible(g, c)) {
      say(g, `${nm(c)}潜入${nm(tgt)}的影中，将其束缚。`);
    }
    return { implemented: true, shadow: true, x: c.x, y: c.y };
  };
  /**
   * 853 阴影跳行 —— 源码 322083-322136。
   *   · HP < maxHP/2 或已带 cbit(1035)（本图已召唤/分身本身）→ 「什么也没有发生……」
   *   · 消耗 maxHP/2，置位自身 cbit(1035)=1（切换地图后由 *label_2459 清零）
   *   · 等级 = 隐蔽(157)，主角施放时上限为 var_65(189)*3/2
   *   · 最多在 57..244 空槽生成 25 个物种 323（*label_2238 中 20% 阴影 / 80% 随机怪物+阴影外壳），
   *     HP/maxHP = limit(half/25, 1, 2000)，置位 cbit 964（召唤物）与 cbit 1035（防再分裂）
   *   · PC 召唤：置位 cbit 992（残缺死灵特性，可被 743 召集/ai 视野外传送，854/融合因 1035 跳过），关系 10/10
   *   · NPC 召唤：继承施法者的外观 7 / 435 / 名字 / 阵营 9,69 / 锁定目标 29,201
   */
  T[853] = (g, c) => {
    const hp = c.get(50) | 0;
    const hpMax = c.get(51) | 0;
    if (hp < idiv(hpMax, 2) || cbit(c, 1035)) {
      say(g, '什么也没有发生……');
      return { implemented: true, nothing: true };
    }
    const CF = Elona.CharaFactory;
    if (!CF || !CF.create) {
      say(g, '什么也没有发生……');
      return { implemented: true, nothing: true, reason: 'no-charafactory' };
    }
    const half = idiv(hpMax, 2);
    c.set(50, hp - half);
    if (typeof c.hp === 'number') c.hp = c.get(50) | 0;
    if (Elona.Audio && Elona.Audio.playIndex) { try { Elona.Audio.playIndex(65); } catch (e) { /* noop */ } }
    let lv = c.skill ? (c.skill(157) | 0) : 0;
    if ((c.index | 0) === 0) {
      const cap = idiv((v65(g, 189) | 0) * 3, 2);
      if (lv > cap) lv = cap;
    }
    setCbit(c, 1035, 1);
    const cloneHp = limit(idiv(half, 25), 1, 2000);
    const isPc = (c.index | 0) === 0;
    let spawned = 0;
    for (let i = 0; i < 25; i++) {
      const m = CF.create(g, 323, Math.max(1, lv), c.x | 0, c.y | 0, {
        var641: 2, var1023: lv, var1475: 1, strictSlot: true,
      });
      if (!m) break;
      m.set(50, cloneHp);
      m.set(51, cloneHp);
      m.hp = cloneHp;
      m.hpMax = cloneHp;
      setCbit(m, 964, 1);
      setCbit(m, 1035, 1);
      if (isPc) {
        setCbit(m, 992, 1);
        m.__necro = true;
        m.set(9, 10);
        m.set(69, 10);
        m.set(29, c.get(29) | 0);
        m.set(201, c.get(201) | 0);
      } else {
        m.set(7, c.get(7) | 0);
        m.set(435, c.get(435) | 0);
        m.name = c.name;
        m.set(9, c.get(9) | 0);
        m.set(69, c.get(69) | 0);
        m.set(29, c.get(29) | 0);
        m.set(201, c.get(201) | 0);
      }
      spawned++;
    }
    if (g.syncCharaCells) g.syncCharaCells();
    if (visible(g, c)) say(g, `${nm(c)}分出了影分身！`);
    return { implemented: true, clones: spawned };
  };
  T[855] = (g, c, t) => {                                   // 神填之杖 321386
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    if (morale(c) < 100) return { implemented: true, nothing: true };
    subMorale(c, 100);
    skillExp(c, 174, 400);
    const R = rndOf(g);
    const force = Math.max(1, idiv(c.skill(111) | 0, 2));
    dmg(g, t, limit(idiv(force + 1, 2), 2, 2500) * Math.sqrt(force)
      * Math.sqrt(Math.max(1, idiv(c.skill(152) | 0, 3))) + R(force * 2 + 1), c, 702, 0);
    if ((t.get(0) | 0) === 1) t.set(60, Math.min(120, (t.get(60) | 0) + 30));
    return { implemented: true, dmg: true };
  };
  T[856] = (g, c, t) => {                                   // 飞跳杀法 330336
    // 0-GC：5 回合 rowact 30（*label_2918）：跳起 → 落地时对 5 格内目标重击
    if (Elona.Social) {
      const r = Elona.Social.beginLeap(g, 30, c);
      return r.ok ? { implemented: true, rowact: 30 } : { implemented: true, nothing: true };
    }
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    if (Elona.Battle && Elona.Battle.attackSeq) Elona.Battle.attackSeq(g, c, t);
    return { implemented: true, melee: true };
  };
  T[857] = (g, c, t) => {                                   // 奇袭穿孔 330385
    // 0-GC：10 回合 rowact 31（*label_2919）：潜入地下 → 破土奇袭
    if (Elona.Social) {
      const r = Elona.Social.beginLeap(g, 31, c);
      return r.ok ? { implemented: true, rowact: 31 } : { implemented: true, nothing: true };
    }
    return T[856](g, c, t);
  };
  T[858] = (g, c, t) => {                                   // 圣者光刃 338132
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    if ((c.index | 0) === 0 && (c.get(49) | 0) < 1) {
      say(g, '什么也没有发生……看来你的业力太低了。');
      return { implemented: true, nothing: true };
    }
    const d = (c.skill(16) | 0) * 2 + (c.get(184) | 0);
    dmg(g, t, d, c, 64, 1000);
    skillExp(c, 181, 50);
    return { implemented: true, dmg: d };
  };
  T[859] = (g, c, t) => {                                   // 净化波动 338063
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    for (const id of [4, 5, 7, 9]) unbuff(t, id);
    return { implemented: true, purify: true };
  };
  T[860] = (g, c, t) => {                                   // 天使光环 338010
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    healHp(t, 100);
    buff(g, t, 31, 100, 20);
    return { implemented: true, halo: true };
  };
  T[861] = (g, c, t) => {                                   // 惩罚之光 337920
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    dmg(g, t, (c.skill(16) | 0) * 2, c, 58, 1000);
    return { implemented: true, dmg: true };
  };
  // 862/863（式折神·幻惑折鹤 / 荒纸手里剑）在源码 331595-331602 里只是
  //   `var_1303++` 的空分支 —— 照抄为空操作，不再借用 856 的近接。
  T[862] = () => ({ implemented: true, nothing: true, emptyBranch: true });
  T[863] = () => ({ implemented: true, nothing: true, emptyBranch: true });
  T[864] = (g, c, t) => {                                   // 式折神·纸风飞机 331603
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    if (Elona.Battle && Elona.Battle.attackSeq) Elona.Battle.attackSeq(g, c, t);
    return { implemented: true, melee: true };
  };
  T[865] = (g, c, t) => {                                   // 脑髓寄生攻击 318725
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    if (guardJuA(g, t)) return { implemented: true, nothing: true };
    hostile(g, c, t);
    if ((t.get(60) | 0) < 100) {
      t.set(60, (t.get(60) | 0) + 10);
      if ((t.get(60) | 0) >= 100) t.set(60, 120);
    }
    if (Elona.Parasite) Elona.Parasite.brain(g, t);
    return { implemented: true, parasite: true };
  };
  T[866] = (g, c) => {                                      // 纸隐 335825
    let buddy = null;
    for (const o of (g.charas || [])) {
      if (!o || (o.get(0) | 0) !== 1) continue;
      if ((o.get(9) | 0) !== 10 || !cbit(o, 992) || !cbit(o, 1035)) continue;
      const sp = o.get(27) | 0;
      if (sp === 1113 || sp === 1114 || sp === 1115) { buddy = o; break; }
    }
    if (!buddy) {
      say(g, `${nm(c)}还需要其他的式折神……`);
      return { implemented: true, nothing: true };
    }
    healHp(c, idiv(c.get(50) | 0, 4));
    healMp(c, idiv(c.get(55) | 0, 4));
    return { implemented: true, hidden: true };
  };
  T[867] = (g, c, t) => {                                   // 臀击 338205
    const R = rndOf(g);
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    if ((t.get(434) | 0) > 0) {
      say(g, `${nm(c)}用屁股压碎了倒地的${nm(t)}！`);
      t.set(434, (t.get(434) | 0) + 1);
      let d = (idiv(c.skill(10) | 0, 5) + 5) * (idiv((c.skill(152) | 0) + 1, 5) + 5)
        + R((c.skill(152) | 0) * 2 + 5)
        + idiv((limit((c.get(38) | 0) - 50, 1, 2000) + limit((c.get(38) | 0) - 100, 1, 2000))
          * 4 * Math.sqrt(limit(c.get(38) | 0, 1, 2000) * 3) + 31, 2);
      if ((c.get(27) | 0) === 31) d = idiv(d * 3, 2);
      dmg(g, t, d, c, 68, 1000);
      return { implemented: true, dmg: d };
    }
    if ((t.get(434) | 0) === 0) {
      say(g, `${nm(c)}用屁股撞飞了${nm(t)}。`);
      t.set(434, 2);
      if (visible(g, t)) say(g, `${nm(t)}摔倒了。`);
      let d = (idiv(c.skill(10) | 0, 5) + 5) * (idiv((c.skill(152) | 0) + 1, 5) + 5)
        + R((c.skill(152) | 0) * 2 + 5);
      if ((c.get(27) | 0) === 31) d = idiv(d * 3, 2);
      dmg(g, t, d, c, 68, 1000);
      return { implemented: true, dmg: d };
    }
    return { implemented: true, nothing: true };
  };
  T[868] = (g, c, t) => {                                   // 扑克之力 331709
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    dmg(g, t, 1 + rndOf(g)(52), c, 0, 0);
    return { implemented: true, card: true };
  };
  T[869] = (g, c) => {                                      // 【求饶】 332358
    subMorale(c, 30);
    return { implemented: true, beg: true };
  };
  T[870] = (g, c, t) => {                                   // 冥界瘴气 330076
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    con(g, t, 8, 200);                                      // 变异
    dmgSan(t, 50, g);
    return { implemented: true, miasma: true };
  };
  T[871] = (g, c) => {                                      // 预设炸药 338247
    dmgMp(c, idiv(c.get(56) | 0, 20) + 1);
    if ((c.index | 0) !== 0) return { implemented: true, nothing: true };
    const hits = [];
    const R = rndOf(g);
    for (const o of (g.charas || [])) {
      if (!o || (o.get(0) | 0) !== 1 || !cbit(o, 1054)) continue;
      setCbit(o, 1054, 0);
      const d = (idiv(c.skill(16) | 0, 5) + 5) * (idiv((c.skill(157) | 0) + 1, 5) + 5)
        + R((c.skill(157) | 0) * 2 + 5)
        + idiv((limit((c.get(38) | 0) - 50, 1, 2000) + limit((c.get(38) | 0) - 100, 1, 2000))
          * 4 * Math.sqrt(limit(c.get(38) | 0, 1, 2000) * 3) + 31, 2);
      dmg(g, o, d, c, 68, 1000);
      hits.push(o.index | 0);
      // 338299：原版「 pressed explosives against 〜 and detonated it.」
      say(g, `${nm(c)}把炸药按在${nm(o)}身上引爆了。`);
    }
    if (!hits.length) {
      // 338281：对同伴安放炸药后主动放弃
      say(g, '试着在同伴身上安放炸药，但最后还是放弃了……');
    }
    skillExp(c, 157, 40);
    return { implemented: true, hits };
  };
  T[872] = (g, c, t) => {                                   // 火箭推进 330528
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    if ((t.get(27) | 0) !== 1162) dmgMp(t, idiv(t.get(56) | 0, 2));
    say(g, `${nm(t)}全身喷出了爆炎。`);
    buff(g, t, 17, 20, 150);
    buff(g, t, 5, (c.skill(17) | 0) * 3 + 50, 150);
    return { implemented: true, blast: true };
  };
  T[873] = (g, c, t) => {                                   // 制导轰炸 330248
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    dmg(g, t, (c.skill(16) | 0) + (c.get(184) | 0), c, 50, 1000);
    return { implemented: true, bomb: true };
  };
  /**
   * 请求救援 874 —— 源码 328995-329035，整段自带结算、**不需要任何 UI**。
   *   329001-329010：`var_58(182)`（斗志）< 30 → 只是喊不出声，直接结束；
   *   329011：否则扣 30 斗志，喊话。
   *   329017-329033：遍历附近 15 格内、空闲（251/253/252/263/269 为 0、256 < 60）、
   *     且阵营与施法者一致的 NPC，让它们把施法者的当前目标当成共同敌人：
   *       `var_58(29) = 施法者的目标`、`var_58(201) = 30`、`var_58(79) = 120`、
   *       `var_58(182) += 15`（上限 80 才加）。
   */
  T[874] = (g, c) => {
    if (morale(c) < 30) {
      say(g, `${nm(c)}想要求救，却发不出声音……`);
      return { implemented: true, nothing: true };
    }
    subMorale(c, 30);
    say(g, `${nm(c)}向周围求助了。`);
    const cTarget = c.get(29) | 0;
    const cRel = c.get(69) | 0;
    const B = Elona.Battle;
    let n = 0;
    for (const m of (g.charas || [])) {
      if (!m || m === c) continue;
      if ((m.get(0) | 0) !== 1) continue;
      // 329024-329030：阵营（var_58(69)）—— 与 -3（敌对）互斥
      const mRel = m.get(69) | 0;
      if (cRel === -3) { if (mRel !== -3) continue; }
      else if (mRel === -3) continue;
      // 329031：正忙的角色不响应
      if ((m.get(251) | 0) !== 0 || (m.get(256) | 0) >= 60 || (m.get(253) | 0) !== 0
        || (m.get(252) | 0) !== 0 || (m.get(263) | 0) !== 0 || (m.get(269) | 0) !== 0) continue;
      const d = B ? B.dist(c.x, c.y, m.x, m.y)
        : Math.max(Math.abs((c.x | 0) - (m.x | 0)), Math.abs((c.y | 0) - (m.y | 0)));
      if (d > 15) continue;
      m.set(29, cTarget);          // 共同目标
      m.set(201, 30);              // 怒气/追击回合
      m.set(79, 120);              // 表情
      if (morale(m) <= 80) m.set(182, morale(m) + 15);
      if (visible(g, m)) n++;
    }
    return { implemented: true, rescued: n };
  };
  T[875] = (g, c) => {                                      // 响彻声援 333880
    // 0-GC：5 回合 rowact 33（*label_2920），每回合给同阵营角色 +2 斗志并回 SP
    if (Elona.Social) {
      const r = Elona.Social.beginCheer(g, c);
      return r.ok ? { implemented: true, rowact: 33 } : { implemented: true, nothing: true };
    }
    for (const o of (g.charas || [])) {
      if (!o || (o.get(0) | 0) !== 1 || !sameSide(c, o)) continue;
      addMorale(o, 10);
    }
    return { implemented: true, cheer: true };
  };
  T[876] = (g, c) => T[875](g, c);                          // 动态声援
  T[877] = () => ({ implemented: true, request: 'stance' });        // 姿态选择 328661
  T[878] = (g, c, t) => {                                   // 破灭催眠 334476
    if (!t || (t.get(0) | 0) !== 1) return { implemented: true, nothing: true };
    con(g, t, 7, 300);
    return { implemented: true, hypnotize: true };
  };

  // ---- 收尾补漏 -----------------------------------------------------
  // 678 战术指示（338868）：`goto *label_2973` —— 先选目标再下指令。
  T[678] = (g, c, t) => ({ implemented: true, request: 'order', target: t });
  // 719 同化吸收 / 720 Over Boost / 726 死亡束缚：var_83 里有定义（3452/3458/3500），
  //   但全 611,941 行里没有任何 `var_1302 ==` / `var_396 ==` 的分支消费它们，
  //   属于 2.33R 的「表里有、没人读」条目 —— 照源码实现为空操作。
  T[719] = () => ({ implemented: true, nothing: true, deadEntry: true });
  T[720] = () => ({ implemented: true, nothing: true, deadEntry: true });
  T[726] = () => ({ implemented: true, nothing: true, deadEntry: true });

  // ------------------------------------------------------------------
  // 共用小工具
  // ------------------------------------------------------------------
  /** 335285 / 318727：对方是「绝对防卫」的朱亚系守护者时拦下 */
  function guardJuA(g, t) {
    if (!t || (t.get(27) | 0) !== 359) return false;
    let guard = null;
    for (const o of (g.charas || [])) {
      if (!o || (o.get(0) | 0) !== 1) continue;
      if ((o.get(27) | 0) === 665) { guard = o; break; }
    }
    if (!guard) return false;
    say(g, `${nm(guard)}「绝对防卫！」`);
    return true;
  }
  /** 斗志不足时改放 732（部分改 716），返回统一的 implemented 结果 */
  function moraleReject(g, c, t, id, fallback, need) {
    if ((c.index | 0) !== 0 && (c.get(182) | 0) < (need === undefined ? 100 : need)) {
      recast(g, c, fallback, t);
      return { implemented: true, recast: fallback };
    }
    if ((c.index | 0) !== 0 && ((c.index | 0) < 16 || (c.get(58) | 0) === 100)) {
      recast(g, c, 716, t);
      return { implemented: true, recast: 716 };
    }
    return { implemented: true, nothing: true, id };
  }
  /** 敌我判定：var_58(9) 同号且都在 -1 以上视为同侧 */
  function sameSide(a, b) {
    const sa = a.get(9) | 0, sb = b.get(9) | 0;
    if (sa === sb) return true;
    if (sa >= -1 && sb >= -1) return true;
    return false;
  }
  function hostile(g, a, b) {
    if (!a || !b) return;
    if (Elona.Relation && Elona.Relation.hostile) Elona.Relation.hostile(a, b);
  }
  /**
   * `get_route` 的等价物：沿施法者朝向（没有瞄准信息时取正右方）逐格推进，
   * 命中第一个角色即停。649 冲击波动 / 794 鲜血投刃 等「射线」用它。
   */
  function projLine(g, c, pw) {
    const hits = [];
    const tx = (g._aimX === undefined || g._aimX === null) ? c.x + 1 : g._aimX;
    const ty = (g._aimY === undefined || g._aimY === null) ? c.y : g._aimY;
    const dx = Math.sign(tx - c.x);
    const dy = Math.sign(ty - c.y);
    if (!dx && !dy) return hits;
    for (let i = 1; i <= 8; i++) {
      const x = c.x + dx * i, y = c.y + dy * i;
      if (g.map && g.map.inBounds && !g.map.inBounds(x, y)) break;
      const o = findChara(g, 0) && (g.charas || []).find(
        (m) => m && (m.get(0) | 0) === 1 && m !== c && (m.x | 0) === x && (m.y | 0) === y);
      if (!o) continue;
      dmg(g, o, pw, c, 64, 1000);
      hits.push(o.index | 0);
      break;
    }
    return hits;
  }

  // ------------------------------------------------------------------
  // 0-HL：广域（3000 档）能力的效果分支补齐。
  //   源码：656@333157 / 666@326919 / 669@329288 / 671@329339 / 674@335526 /
  //         680@331436 / 687-689@330591-330604 / 721@330654 / 733@335421 /
  //         754@328112 / 766@331027 / 774@330686 / 805@329835。
  //   范围统一为 var_83(3,656)\1000+1 = 7（330585/330675 等十余处都用 656 的 f3，
  //   不是各自的 f3），且全部带 fov_los —— 与 656 共用同一条过滤链。
  //   旧实现半径 4、无视线、无 index<16 过滤，会把中立/敌对 NPC 也算进目标。
  // 注意：必须在运行时取值 —— 模块加载时 actions 表可能尚未载入（field 返回 0），
  //   在模块顶层求值会得到错误的 1。
  const areaRange = () => (Elona.Spell && Elona.Spell.field
    ? ((Elona.Spell.field(656, 3) | 0) % 1000) + 1 : 7) || 7;
  /**
   * 广域能力的统一目标遍历（对应 330568-330589 / 330659-330680 / 333166-333191）。
   * @param {boolean} includeSelf 是否含施法者自己（687/689/721/774 含，656 不含）
   * @param {boolean} allyOnly    true=只作用于同伴槽(<16)/同阵营（buff 类）；
   *                              false=不做阵营过滤，由调用方自己按 rel 判定（669/674/805 等）
   */
  function nearEach(g, c, includeSelf, allyOnly, fn) {
    if (!c) return 0;
    let n = 0;
    if (includeSelf && (c.get(0) | 0) === 1) { fn(c); n++; }
    const casterIdx = c.index | 0;
    for (const m of (g.charas || [])) {
      if (!m || m === c || (m.get(0) | 0) !== 1) continue;
      if (allyOnly) {
        const mi = m.index | 0;
        if (casterIdx < 16 || casterIdx === 0) {
          if (mi >= 16) continue;                       // 玩家/同伴只作用于槽位 <16
        } else if ((m.get(9) | 0) !== (c.get(9) | 0)) {
          continue;                                     // NPC 施法只作用于同阵营
        }
      }
      if (Elona.Battle.dist(c.x, c.y, m.x, m.y) > areaRange()) continue;
      if (Elona.Spell && Elona.Spell.fovLos
          && !Elona.Spell.fovLos(g, c.x, c.y, m.x, m.y)) continue;   // fov_los
      fn(m); n++;
    }
    return n;
  }

  // 687 緊急回避 / 688 魔装 / 689 超重装：按装备总重给同伴（含自己）加 buff
  //   源码 330625-330634 先按 var_243 过滤阵营，所以只作用于同阵营。
  T[687] = (g, c) => { nearEach(g, c, true, true, (m) => { if ((m.get(64) | 0) < 15000) buff(g, m, 33, 15, 15); }); return {}; };
  T[688] = (g, c) => { nearEach(g, c, true, true, (m) => { const w = m.get(64) | 0; if (w >= 15000 && w < 35000) buff(g, m, 34, 15, 15); }); return {}; };
  T[689] = (g, c) => { nearEach(g, c, true, true, (m) => { if ((m.get(64) | 0) >= 35000) buff(g, m, 35, 20, 20); }); return {}; };
  // 721 和声突击 / 774 炼成掌：广域 buff（330662/330691 有同伴过滤，旧版完全没过滤，连敌人都加 buff）
  T[721] = (g, c) => { nearEach(g, c, true, true, (m) => buff(g, m, 65, 50, 50)); return {}; };
  T[774] = (g, c) => { nearEach(g, c, true, true, (m) => buff(g, m, 49, 50, 50)); return {}; };
  // 656 鼓舞：严格照 333157-333205 的目标过滤链 ——
  //   ① 存活 ② 排除自己 ③ 玩家/同伴施法(caster<16)只作用于槽位<16 的同伴；
  //     NPC 施法只作用于关系值相同的角色 ④ 距离 ≤ var_83(3,656)%1000+1 = 7
  //   ⑤ fov_los 视线。旧的 nearEach + sameSide 把中立 NPC（关系>=-1）也算同侧，
  //     于是「连 NPC 都强化了」，且半径误写成 4、完全没有视线判定。
  T[656] = (g, c) => {
    say(g, `${nm(c)}鼓舞了同伴。`);
    const ch = c.get(17) | 0;
    const casterIdx = c.index | 0;
    const f3 = (Elona.Spell && Elona.Spell.field) ? (Elona.Spell.field(656, 3) | 0) : 3006;
    const range = (f3 % 1000) + 1;   // 3006 → 7
    for (const m of (g.charas || [])) {
      if (!m || m === c || (m.get(0) | 0) !== 1) continue;
      const mi = m.index | 0;
      if (casterIdx < 16) {
        if (mi >= 16) continue;                    // 333173-333176：只强化同伴槽
      } else if ((m.get(9) | 0) !== (c.get(9) | 0)) {
        continue;                                  // 333178-333182：NPC 只作用同阵营
      }
      if (Elona.Battle.dist(c.x, c.y, m.x, m.y) > range) continue;
      if (Elona.Spell && Elona.Spell.fovLos
          && !Elona.Spell.fovLos(g, c.x, c.y, m.x, m.y)) continue;   // 333189 fov_los
      // 333192-333199 只有 synccheck 通过者才显示「excited!」，且 txtef 4（蓝）
      if (g.txtef && (!Elona.Party || !Elona.Party.isAlly || Elona.Party.isAlly(m))) g.txtef(4);
      buff(g, m, 5, ch * 3 + 50, 75);
      buff(g, m, 7, ch * 3 + 100, 75);
      say(g, `${nm(m)}兴奋了起来！`);
    }
    return {};
  };
  // 669 狂化术：同类进入狂暴（含自己）
  T[669] = (g, c) => {
    nearEach(g, c, true, true, (m) => {
      if ((m.get(264) | 0) > 0) { say(g, `${nm(m)}已经处于狂暴状态。`); return; }
      m.set(264, (m.get(264) | 0) + rndOf(g)(20) + 10);
      say(g, `${nm(m)}狂暴化了。`);
    });
    return {};
  };
  // 671 灵魂同调：HP 低于 1/4 时与高魅力同伴共鸣，回血并加 buff
  T[671] = (g, c) => {
    if ((c.get(50) | 0) > ((c.get(51) | 0) / 4 | 0)) {
      say(g, '不在濒死状态，无法发动。');
      return {};
    }
    say(g, '与同伴的羁绊迸发出更强的力量！');
    nearEach(g, c, true, true, (m) => {
      const v = m.get(17) | 0;
      if (v < 100) return;
      buff(g, m, 17, v * 2, 50);
      buff(g, m, 3, v * 2, 50);
      healHp(m, (m.get(51) | 0) >> 1);
      if ((m.get(269) | 0) > 1) m.set(269, 1);
      healHp(c, (c.get(51) | 0) / 10 | 0);
    });
    return {};
  };
  // 674 压迫：消耗一半 MP，敌人士气 -50，概率恐惧
  T[674] = (g, c) => {
    dmgMp(c, (c.get(55) | 0) >> 1);
    say(g, `${nm(c)}释放出令人窒息的压迫感。`);
    const ci = c.index | 0;
    nearEach(g, c, false, false, (m) => {
      // 335538-335547：玩家只打 rel==-3；NPC 跳过 rel==-3
      if (ci < 16) { if ((m.get(9) | 0) !== -3) return; }
      else if ((m.get(9) | 0) === -3) return;
      subMorale(m, 50);
      if (rndOf(g)(8) === 0 && (m.get(255) | 0) === 0) m.set(255, 1);
    });
    return {};
  };
  // 680 挑衅：让敌人锁定自己，并提升其狂暴计数
  T[680] = (g, c) => {
    say(g, `${nm(c)}开始挑衅敌人。`);
    let hit = 0;
    const ci = c.index | 0, cr = c.get(9) | 0;
    nearEach(g, c, false, false, (m) => {
      const mr = m.get(9) | 0, mi = m.index | 0;
      // 331491-331495：施法者非敌（rel>-3 或是玩家）时只打 rel<=-3 的目标
      if ((cr > -3 || ci === 0) && mr > -3) return;
      // 331496-331500：敌方 NPC 不挑衅同为敌方且不是玩家的角色
      if (cr === -3 && mr === -3 && mi !== 0) return;
      if (cbit(m, 985)) return;                       // 331501（这里确实是 985）
      // 331504-331510：敌方 NPC 在 var_65(20)==40 时只挑衅 rel==10
      if (cr === -3 && v65(g, 20) === 40 && mr !== 10) return;
      m.set(201, (m.get(201) | 0) + 30);
      m.set(29, c.index | 0);
      if ((m.index | 0) !== 0) m.set(49, 3);
      if ((m.get(264) | 0) === 0) m.set(264, (m.get(264) | 0) + rndOf(g)(10) + 10);
      say(g, `${nm(m)}被挑衅了！`);
      hit++;
      if (hit <= 21) addMorale(c, 1);
    });
    return {};
  };
  // 733 空间控制：给目标加护盾并重置空间扭曲层数
  T[733] = (g, c, t) => {
    const m = t || c;
    buff(g, m, 41, 30, 30);
    const field = c.get(85) | 0;
    if (field > 0) { c.set(85, 0); say(g, '你重新稳定了周围的空间。'); }
    else if (field < 0) say(g, '空间已经安定，无法再控制。');
    return {};
  };
  // 805 集体催眠 329835-329934：范围催眠；NPC 施放时还可能洗脑
  T[805] = (g, c) => {
    say(g, `${nm(c)}大范围释放了催眠术！`);
    const ci = c.index | 0;
    nearEach(g, c, false, false, (m) => {
      // 329855-329863：玩家只作用于 rel==-3；NPC 跳过同族(69)/同 rel/双方≥-1
      if (ci < 16) {
        if ((m.get(9) | 0) !== -3) return;
      } else if ((m.get(69) | 0) === (c.get(69) | 0)
        || (m.get(9) | 0) === (c.get(9) | 0)
        || ((c.get(9) | 0) >= -1 && (m.get(9) | 0) >= -1)) {
        return;
      }
      if (cbit(m, 992)) return;                       // 329849：cbit 992（旧版误写 985）
      con(g, m, 2, limit(c.get(54) | 0, 10, 2000));
      buff(g, m, 11, 150, 10);
      if ((m.get(251) | 0) !== 0 || ci === 0 || (c.get(58) | 0) !== 0) return;  // 329881
      if ((m.index | 0) === 0) {
        m.set(269, limit(idiv(c.get(54) | 0, 15), 10, 30));
        m.set(201, 5);
        m.set(29, c.index | 0);
      }
    });
    return {};
  };
  // 666 土龙乱舞：把周围地面翻成泥土（图块 38），并提升土木技能
  T[666] = (g, c) => {
    const map = g.map;
    if (!map || !map.cells) { say(g, '这里无法翻动地面。'); return {}; }
    let n = 0;
    for (let i = 0; i < 400; i++) {
      const x = (c.x | 0) + rndOf(g)(31) - 15;
      const y = (c.y | 0) + rndOf(g)(31) - 15;
      if (!map.inBounds(x, y)) continue;
      const cell = map.cell(x, y);
      if (!cell || (cell[0] | 0) === 0) continue;
      cell[0] = 38;                                   // 38 = 泥土
      n++;
    }
    skillExp(c, 163, 500);
    say(g, `大地被翻动了（${n} 格）。`);
    return {};
  };
  // 754 读书会：项目简化 —— 直接取第一本可读的书开始阅读
  T[754] = (g, c) => {
    if ((c.index | 0) !== 0) return {};
    let idx = -1;
    (c.inv || []).forEach((it, i) => {
      if (idx >= 0 || !it) return;
      if (it.id === 687 || it.id === 783
        || (Elona.ItemUse && Elona.ItemUse.entryOf(it.id, 13))) idx = i;
    });
    if (idx < 0) { say(g, '你没有可以朗读的书。'); return {}; }
    const r = g.beginReading ? g.beginReading(idx) : null;
    if (r && r.ok) say(g, '你与同伴开始了读书会。');
    return { implemented: true };
  };
  // 766 亚空垂钓：在面前开一个水面，把附近的敌人钓过来（源码 331027 的简化）
  T[766] = (g, c) => {
    const map = g.map;
    const aimed = (g._aimX !== undefined && g._aimX !== null);
    const dx = aimed ? Math.sign(g._aimX - c.x) : 1;
    const dy = aimed ? Math.sign(g._aimY - c.y) : 0;
    const tx = (c.x | 0) + (dx || 1), ty = (c.y | 0) + dy;
    if (!map || !map.inBounds || !map.inBounds(tx, ty)) { say(g, '这里无法垂钓。'); return {}; }
    let foe = null;
    for (const m of (g.charas || [])) {
      // 331053-331064：只按 rel==-3 全场挑敌人，源码无距离/LOS 限制
      if (!m || m === c || (m.get(0) | 0) !== 1 || (m.get(9) | 0) !== -3) continue;
      foe = m; break;
    }
    if (!foe) { say(g, '似乎没有能钓到的猎物……'); return {}; }
    const cell = map.cell(tx, ty);
    const old = cell ? (cell[0] | 0) : 0;
    if (cell) cell[0] = 233;
    say(g, '你开始了亚空垂钓。');
    foe.x = tx; foe.y = ty;
    say(g, `钓到了${nm(foe)}！`);
    if (cell) cell[0] = old;
    return {};
  };

  // ------------------------------------------------------------------
  // 0-HN：NPC 专属（怪物固有）能力的最后 14 条
  //   源码：657@327250 / 661@329737 / 679@331293 / 694@337135 / 695@329602 /
  //         716@321344 / 727@336667 / 732@335504 / 759@330120 / 761@330028 /
  //         762@330169 / 764@333577 / 765@331224 / 790@329677。
  //   这些分支在 var_83 里都是 3000 档（W 页 / 怪物 AI 施放），
  //   range 统一取 var_83(3,id)\1000+1 = 4；项目没有 fov_los，只按距离筛选。
  // ------------------------------------------------------------------
  function allAlive(g, fn) {
    for (const m of (g.charas || [])) if (m && (m.get(0) | 0) === 1) fn(m);
  }
  /** var_243 < 16 或 var_243 == 0：施法者属于「玩家侧」 */
  function playerSide(c) { return (c.index | 0) === 0 || (c.index | 0) < 16; }
  /**
   * 源码各分支使用的三种敌对过滤：
   *   'rel'   caster<16 → 只打 rel==-3；caster>=16 → rel 不同
   *   'side'  caster<16 → 只打 rel==-3；caster>=16 → 跳过同种族(69)/同 rel/双方 rel>=-1
   *   'side2' 同 'side'，但 caster>=16 时只看同种族(69)/同 rel（762 少一条）
   */
  function isEnemy(c, m, mode) {
    const cr = c.get(9) | 0, mr = m.get(9) | 0;
    if (playerSide(c)) return mr === -3;                    // 玩家侧三种模式都只打 rel==-3
    if (mode === 'rel') return mr !== cr;
    if ((m.get(69) | 0) === (c.get(69) | 0)) return false;
    if (mr === cr) return false;
    if (mode !== 'side2' && mr >= -1 && cr >= -1) return false;
    return true;
  }
  /** var_75(0, id) == 1（正面增益，非 debuff、非成长类） */
  function isGoodBuff(id) {
    if (!id) return false;
    const B = Elona.BuffEffects;
    if (B && B.isDebuff && B.isDebuff(id)) return false;
    if ((id >= 20 && id <= 28) || id === 67) return false;
    return true;
  }

  // 657 疯狂之喵（327250）：消耗全部斗志，秒杀场上除自己以外的所有角色
  T[657] = (g, c) => {
    const r = moraleReject(g, c, c, 657, 732);
    if (r.recast) return r;
    if ((c.index | 0) !== 0 && cbit(c, 960)) {
      say(g, '什么也没发生……');
      return { implemented: true, nothing: true };
    }
    say(g, '喵喵喵！');
    subMorale(c, 100);
    allAlive(g, (m) => {
      if (m === c) return;
      const god = (m.index | 0) >= 16 && m.raceName === 'god';
      dmg(g, m, god ? 49999 : 99999, c);
    });
    return { implemented: true };
  };
  // 661 死亡宣告（329737）：斗志 -100，全场其他角色附加 11 号（死亡宣告）
  T[661] = (g, c) => {
    const r = moraleReject(g, c, c, 661, 732);
    if (r.recast) return r;
    if ((c.index | 0) !== 0 && cbit(c, 960)) {
      say(g, '什么也没发生……');
      return { implemented: true, nothing: true };
    }
    subMorale(c, 100);
    say(g, '「呵呵呵……啊哈哈哈哈！绝对不会放你逃走……」');
    allAlive(g, (m) => {
      if (m === c) return;
      const god = (m.index | 0) >= 16 && m.raceName === 'god';
      con(g, m, 11, god ? 1000 : 2000);
    });
    return { implemented: true };
  };
  // 679 女神之歌（331293）：范围内同伴获得魅力系强化
  T[679] = (g, c) => {
    const p = g.player;
    if (p && (p.get(30) | 0) > 100) p.set(30, (p.get(30) | 0) - 100);
    say(g, '「瓦莫斯·坎塔尔！」');
    const pw = (c.skill(17) | 0) * 3 + 100;
    allAlive(g, (m) => {
      if ((c.get(27) | 0) === 675 && m !== c) return;           // 675 只作用于自己
      if (playerSide(c)) { if ((m.index | 0) >= 16) return; }
      else if ((m.get(9) | 0) !== (c.get(9) | 0)) return;
      if (Elona.Battle.dist(c.x, c.y, m.x, m.y) > areaRange()) return;
      buff(g, m, 1, pw, 60);
      buff(g, m, 12, pw, 60);
      buff(g, m, 31, pw, 60);
      if ((m.get(269) | 0) > 1) m.set(269, 1);
    });
    return { implemented: true };
  };
  // 694（337135）：给目标加 37 号 buff
  T[694] = (g, c, t) => {
    buff(g, t, 37, 50, 50);
    return { implemented: true };
  };
  // 695 净化之炎（329602）：烧掉敌人的正面增益，同时附加 9 号
  T[695] = (g, c) => {
    say(g, `${nm(c)}释放出烧尽祝福的波动。`);
    allAlive(g, (m) => {
      if (m === c) return;
      if (!isEnemy(c, m, 'rel')) return;
      buff(g, m, 9, 150, 20);
      for (let slot = 15; slot >= 0; slot--) {                  // repeat 16，倒序
        const id = m.get(280 + slot * 3) | 0;
        if (!isGoodBuff(id)) continue;
        if (id === 13 || id === 0) continue;
        if (Elona.Status && Elona.Status.delbuff) Elona.Status.delbuff(m, slot);
        break;                                                  // continue cnt
      }
    });
    return { implemented: true };
  };
  // 716 时间停止（321344）
  T[716] = (g, c) => {
    if (morale(c) < 100) return { implemented: true, nothing: true };
    if (v65(g, 801) > 0 || v65(g, 663) > 0) {
      say(g, '时间已经停止了。');
      return { implemented: true, nothing: true };
    }
    subMorale(c, 100);
    if ((c.index | 0) === 0) c.set(214, 0);
    say(g, `${nm(c)}停止了时间。`);
    setV65(g, 801, 8);
    if (morale(c) >= 100) { c._v1636 = 100; setV65(g, 801, v65(g, 801) + 2); }
    return { implemented: true };
  };
  // 727 孢子（336667）
  T[727] = (g, c) => {
    say(g, `${nm(c)}喷出了孢子！`);
    allAlive(g, (m) => {
      if (m === c) return;
      if (!isEnemy(c, m, 'side')) return;
      if (Elona.Battle.dist(c.x, c.y, m.x, m.y) > areaRange()) return;
      buff(g, m, 6, 100 + (c.skill(16) | 0), 20);
      con(g, m, 2, 100 + (c.skill(16) | 0));
    });
    return { implemented: true };
  };
  // 732 集气（335504）：恢复斗志与 HP/MP/SP
  T[732] = (g, c) => {
    say(g, `${nm(c)}正在凝聚力量！`);
    const mo = morale(c);
    if (mo > 100 && mo < 185) setMorale(c, mo + 16);
    if (mo < 85) setMorale(c, morale(c) + 16);
    healHp(c, idiv(c.get(51) | 0, 20) + 2);
    healMp(c, idiv(c.get(56) | 0, 20) + 2);
    if (Elona.Status && Elona.Status.healsp) Elona.Status.healsp(c, idiv(c.get(53) | 0, 20) + 1);
    return { implemented: true };
  };
  // 759 风之刃（330120）
  T[759] = (g, c) => {
    say(g, `${nm(c)}放出了风之刃。`);
    allAlive(g, (m) => {
      if (m === c) return;
      if (!isEnemy(c, m, 'side')) return;
      if (Elona.Battle.dist(c.x, c.y, m.x, m.y) > areaRange()) return;
      dmg(g, m, (c.skill(188) | 0) * 2 + 5, c, 61, 100);
      con(g, m, 9, m.get(199) | 0);
    });
    return { implemented: true };
  };
  // 761 毁灭之歌（330028）：范围内其他角色被施加 16 号（死亡诅咒）
  T[761] = (g, c) => {
    say(g, `${nm(c)}高声唱起了毁灭之歌。`);
    allAlive(g, (m) => {
      if (cbit(m, 973)) return;
      if (m === c) buff(g, c, 16, 70000000, 20);
      if (Elona.Battle.dist(c.x, c.y, m.x, m.y) > areaRange()) return;
      if ((m.skill(57) | 0) > 0) {
        if (rndOf(g)((c.skill(16) | 0) + 1) > rndOf(g)(((m.skill(57) | 0)) + 1)) {
          buff(g, m, 16, 70000000, 44);
        } else {
          say(g, `${nm(m)}抵抗住了。`);
        }
      } else {
        buff(g, m, 16, 70000000, 20);
      }
    });
    return { implemented: true };
  };
  // 762 箭雨（330169）：范围内敌人均摊总伤害
  T[762] = (g, c) => {
    const foes = [];
    allAlive(g, (m) => {
      if (m === c) return;
      if (!isEnemy(c, m, 'side2')) return;
      if (Elona.Battle.dist(c.x, c.y, m.x, m.y) > areaRange()) return;
      foes.push(m);
    });
    if (!foes.length) return { implemented: true, nothing: true };
    say(g, `${nm(c)}瞄准了周围的敌人。`);
    const R = rndOf(g);
    const sk13 = c.skill(13) | 0;
    const lv = c.get(38) | 0;
    const base = idiv(sk13, 5) + 5;
    const mult = idiv((c.skill(189) | 0) + 1, 5) + 5;
    const extra = (R(sk13 * 2 + 5)
      + (limit(lv - 50, 1, 2000) + limit(lv - 100, 1, 2000)) * 4 * Math.sqrt(limit(lv, 1, 2000) * 3)
      + 30) / foes.length;
    const dmgVal = base * mult + (extra | 0);
    for (const m of foes) dmg(g, m, dmgVal, c, 64, 1000);
    return { implemented: true };
  };
  // 764 共鸣（333577）：同族之间互相强化
  T[764] = (g, c) => {
    say(g, `${nm(c)}向周围的同族发出了呼唤。`);
    const kin = (m, withSelf) => {
      if (!withSelf && m === c) return false;
      if ((m.get(158) | 0) !== (c.get(158) | 0)) return false;
      if (playerSide(c)) { if ((m.index | 0) >= 16) return false; }
      else if ((m.get(9) | 0) !== (c.get(9) | 0)) return false;
      if (Elona.Battle.dist(c.x, c.y, m.x, m.y) > areaRange()) return false;
      return true;
    };
    const n = (g.charas || []).filter((m) => m && (m.get(0) | 0) === 1 && kin(m, false)).length;
    if (n === 0) {
      say(g, `${nm(c)}孤零零的……`);
      return { implemented: true, nothing: true };
    }
    con(g, c, 9, 1000);
    allAlive(g, (m) => {
      if (!kin(m, true)) return;
      say(g, `${nm(m)}下定了决心！`);
      if ((m.get(182) | 0) < 50) m.set(182, (m.get(182) | 0) + limit((n + 1) * 2, 0, 30));
      const pw = (m.skill(15) | 0) * 3;
      buff(g, m, 5, pw + 50, 50);
      buff(g, m, 7, pw + 100, 50);
      buff(g, m, 4, pw + 100, 50);
      if ((m.index | 0) === 0) buff(g, m, 18, 150, 5);
      else buff(g, m, 18, 1500, 50);
    });
    return { implemented: true };
  };
  // 765 海洋与雾（331224）：把周围化成海，水中角色被浸湿
  T[765] = (g, c) => {
    const map = g.map;
    if (!map || !map.cells) { say(g, '这里无法唤来海洋。'); return { implemented: true }; }
    say(g, '雾与周围的海一起扩散开来。');
    const R = rndOf(g);
    const RAD = 6;
    for (let i = 0; i < 1000; i++) {
      const x = R(RAD) + (c.x | 0) - R(RAD);
      const y = R(RAD) + (c.y | 0) - R(RAD);
      if (!map.inBounds(x, y)) continue;
      const cell = map.cell(x, y);
      if (!cell) continue;
      if ((map.attr(cell[0] | 0, 7) & 4)) continue;             // var_593(7) & 4 = 不可通行
      if (Elona.Battle.dist(c.x, c.y, x, y) >= RAD) continue;
      const occ = cell[1] | 0;
      if (occ !== 0) {
        const m = g.charas[occ - 1];
        if (m) {
          m.set(170, 400);
          const rider = m.get(167) | 0;
          if ((m.get(168) | 0) !== 0 && rider > 0) {
            const r = g.charas[rider - 1];
            if (r) r.set(170, 400);
          }
        }
      }
      if ((cell[0] | 0) < 363) cell[0] = 168;                     // 168 = 海水
      const mefSlot = cell[8] | 0;
      if (mefSlot !== 0 && g.mef) g.mef.del(g, mefSlot - 1);
    }
    allAlive(g, (m) => {
      if ((m.get(170) | 0) === 400) {
        m.set(170, 0);
        buff(g, m, 2, 150, 20);
        if (!cbit(m, 5) || (m.get(262) | 0) > 0 || hasBuff(m, 52)) {
          if (Elona.Status && Elona.Status.wet) Elona.Status.wet(m, 25);
        }
      }
      m.set(170, 0);
    });
    return { implemented: true };
  };
  // 790 领域支配（329677）：消耗斗志，给全地图铺 9 号 mef
  T[790] = (g, c) => {
    if ((c.index | 0) !== 0
      && ((c.index | 0) < 16 || cbit(c, 960) || (c.get(58) | 0) === 100)) {
      say(g, '什么也没发生……');
      return { implemented: true, nothing: true };
    }
    subMorale(c, 50);
    if (morale(c) >= 50) {
      c._v1636 = 100;
      if (v65(g, 801) === 0) setV65(g, 801, 2);
    }
    buff(g, c, 54, 300, 300);
    const map = g.map;
    if (!map || !map.cells || !g.mef) return { implemented: true };
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const cell = map.cell(x, y);
        if (!cell) continue;
        if ((map.attr(cell[0] | 0, 7) & 4)) continue;
        g.mef.add(g, x, y, 9, 963, 300, 300);
      }
    }
    return { implemented: true };
  };

  // ------------------------------------------------------------------
  // 0-K0 / A375：3000 档（W 页广域技能）里此前没有任何效果分支的 9 条。
  // 全部按 hsp/start.hsp 的 `*label_2965` / `*label_2960` 逐条落地。
  // 原版依赖逐格视线 fov_los 与逐帧动画，项目统一沿用既有的 nearEach（半径 4，
  // 即 var_83(3,656)\1000+1）与「日志代替动画」，与 0-HL 的 15 条广域能力口径一致。
  // ------------------------------------------------------------------

  /** 627 空间扭曲 317949-317955：`var_2449 == 410 | 627` 时把目标随机位移 */
  T[627] = (g, c, t) => {
    const R = rndOf(g);
    const dx = (3 + R(5)) * (R(2) ? 1 : -1);
    const dy = (3 + R(5)) * (R(2) ? 1 : -1);
    const x = (t.x | 0) + dx, y = (t.y | 0) + dy;
    if (!g.map || !g.map.inBounds || !g.map.inBounds(x, y)) return { implemented: true, moved: false };
    t.x = x; t.y = y;
    if (visible(g, t)) say(g, `${nm(t)}的身影扭曲了一下。`);
    return { implemented: true, moved: true, x, y };
  };

  /** 637 狂气治愈之雨 316320 / 316437-316450：动画 46，同阵营范围治疗 */
  T[637] = (g, c) => {
    const R = rndOf(g);
    let n = 0;
    nearEach(g, c, true, true, (m) => {
      const amt = idiv(m.get(51) | 0, 5) + R(10) + 5;
      if (Elona.Status && Elona.Status.healhp) Elona.Status.healhp(m, amt);
      n++;
    });
    say(g, `${nm(c)}唤来了一阵治愈之雨。`);
    return { implemented: true, healed: n };
  };

  /** 779 盾牌架挡 330564-330613：同阵营、持盾者（96==1 且 32&1）得 buff 51 40/40 */
  T[779] = (g, c) => {
    let n = 0;
    nearEach(g, c, true, true, (m) => {
      if ((m.get(96) | 0) !== 1 || ((m.get(32) | 0) & 1) === 0) return;
      buff(g, m, 51, 40, 40); n++;
    });
    say(g, `${nm(c)}架起了盾阵。`);
    return { implemented: true, guarded: n };
  };

  /** 783 重力偏转 330617-330650：buff 52 强度 = limit(262+20, 20, sorg(18)/2) 上限 300 */
  T[783] = (g, c) => {
    let n = 0;
    nearEach(g, c, true, true, (m) => {
      const spd = (Elona.Stats && Elona.Stats.sorg) ? (Elona.Stats.sorg(m, 18) | 0) : 0;
      let pw = limit((m.get(262) | 0) + 20, 20, idiv(spd, 2));
      if (pw > 300) pw = 300;
      buff(g, m, 52, pw, 40);
      m.set(262, (m.get(262) | 0) + 20);
      n++;
    });
    say(g, `${nm(c)}偏转了重力。`);
    return { implemented: true, deflected: n };
  };

  /** 803 *Purge* 333546-333575：仅 `var_65(250+23)==5` 生效，范围内敌人 HP/MP 归零 */
  T[803] = (g, c) => {
    const flag = g.getV65 ? (g.getV65(250 + 23) | 0) : 0;
    if (flag !== 5) return { implemented: true, nothing: true };
    let n = 0;
    nearEach(g, c, false, false, (m) => {
      if ((m.get(9) | 0) !== -3) return;
      m.set(50, 0);   // var_58(50) 当前 HP
      m.set(55, 0);   // var_58(55) 当前 MP
      n++;
    });
    say(g, `${nm(c)}净化了四周。`);
    return { implemented: true, purged: n };
  };

  /**
   * 843 直接輸血的双选人结算 —— 330825-330855。
   *   `var_2472 = var_58(258, 源)` → `dmgcon 源, 9, 施法者技能151/2+1`
   *   → `hostileaction 施法者, 源` → `healcon 受, 9, 实际扣掉的量` → `gain_iden 源→受, 5`。
   * 玩家侧先用两次 `gosub *label_2707`（源 → 受）选人（330814-330838）。
   */
  function transfuseTo(g, caster, src, dst) {
    if (!src || !dst) return { ok: false, message: '取消了输血。' };
    if (src === dst) return { ok: false, message: '不能从自己输给自己。' };
    const before = src.get(258) | 0;                             // var_2472
    con(g, src, 9, idiv(((caster && caster.skill(151)) | 0), 2) + 1);
    if (Elona.Intimacy && Elona.Intimacy.hostileAction) {
      try { Elona.Intimacy.hostileAction(g, caster, src); } catch (e) { /* 敌意结算缺失不阻断 */ }
    }
    const delta = (src.get(258) | 0) - before;                   // var_2473（负数）
    if (delta < 0 && Elona.Status && Elona.Status.healcon) {
      try { Elona.Status.healcon(dst, 9, -delta); } catch (e) { /* noop */ }
    }
    let gene = null;
    if (Elona.Birth && Elona.Birth.gainIden) {
      try { gene = Elona.Birth.gainIden(g, src, dst, 5); } catch (e) { gene = null; }
    }
    const msg = `${nm(caster)}从${nm(src)}向${nm(dst)}输了血。`;
    say(g, msg);
    return { ok: true, message: msg, gene, healed: -delta };
  }

  // ------------------------------------------------------------------
  /**
   * 各技能自己的 `animeload` 序列（源码逐分支提取，见 `start.hsp` 的
   * `if ( var_1302 == N | var_1303 )` 段）。旧实现给所有消耗斗志的技能都播
   * 同一个 40 → 92 → 39，所以神速一闪和魔仪迦看起来一模一样。
   *
   *   charge: 源码的「40（蓄力）→ exist cutin 立绘，否则 repeat 2 animeload 92」
   *   self  : 之后追加在**施术者**身上的动画
   *   target: 追加在**目标**身上的动画
   */
  const MORALE_ANIM = {
    626: { target: [10] },                                   // 318852
    628: { target: [8] },                                    // 326672
    629: { self: [8] },                                      // 326631
    630: { self: [8] },                                      // 326553
    657: { charge: true },                                  // 喵咪咪！ 327283
    660: { charge: true, target: [17] },                    // 玛尼的分解术 327371
    661: { charge: true, target: [31] },                    // 病爱波动 329764
    662: { charge: true, target: [7] },                     // 暴风流法 327446
    664: { charge: true },                                  // 闪华裂光 327522
    665: { self: [92] },                                    // 蜗牛闪光 327620（只有 92）
    666: { self: [11] },                                    // 326921
    668: { charge: true, target: [16] },                    // 元素撕裂 327670
    669: { self: [20] },                                    // 329290
    670: { charge: true, target: [15] },                    // 淘金热 327747
    674: { target: [31] },                                   // 335529
    681: { target: [33] },                                   // 329670
    682: { target: [8] },                                    // 329435
    683: { target: [8, 8] },                                 // 339160
    691: { target: [34] },                                   // 338610
    692: { target: [11, 20, 19, 18, 21, 23, 27, 22, 24, 26, 25] }, // 337036
    693: { self: [26] },                                    // 一齐射击 329060
    694: { target: [11] },                                   // 337137
    695: { target: [20] },                                   // 329648
    699: { self: [38] },                                    // 331355
    702: { charge: true },                                  // 神速一闪 322672
    703: { charge: true },                                  // 逆手落 322807
    704: { charge: true },                                  // 322932
    705: { charge: true },                                  // 324258
    706: { charge: true },                                  // 胧刺 324381
    707: { charge: true },                                  // 怒涛连击 324511
    708: { charge: true, target: [39] },                    // 魂之一击 324762
    714: { target: [20] },                                   // 335451
    716: { self: [42] },                                    // 时之泪 321360
    717: { charge: true },                                  // 零距离射击·突击型 322295
    718: { charge: true, self: [43, 43, 43] },              // 魔仪迦 321567（3 个魔法阵）
    721: { self: [73] },                                    // 330657
    722: { charge: true, target: [23] },                    // 共振音波 339909
    725: { self: [14, 82] },                                // 336919
    728: { charge: true },                                  // 精神破坏光 339700
    729: { self: [46], charge: true, target: [59] },        // 光辉之手 340037
    730: { charge: true },                                  // 重力爆发 338717
    731: { charge: true },                                  // 魔刃之狩 322550
    733: { self: [10] },                                    // 335425
    735: { charge: true, self: [29], target: [39] },        // 超级旋转 322403（29 = 回旋）
    739: { self: [30] },                                    // 334209
    740: { self: [26] },                                    // 全军突击 328949
    746: { target: [46] },                                  // 多重咏唱魔法 329216
    747: { self: [17] },                                    // 327035
    749: { charge: true },                                  // 盾击 324644
    753: { target: [31] },                                   // 329995
    760: { self: [20] },                                    // 330957
    761: { target: [31] },                                   // 330037
    762: { self: [49, 49] },                                // 330210
    770: { target: [53] },                                   // 338449
    773: { self: [32] },                                    // 歼灭可变吐息 337448
    774: { self: [32] },                                    // 330689
    776: { self: [31] },                                    // 335581
    778: { self: [32] },                                    // 335625
    779: { target: [32] },                                   // 330567
    783: { target: [31] },                                   // 330620
    785: { target: [11] },                                   // 335401
    791: { target: [10] },                                   // 318877
    793: { self: [48] },                                    // 334370
    796: { charge: true, target: [39] },                    // 重冲击止动弹 323501
    797: { charge: true, target: [24] },                    // 定点连弹枪 323631
    798: { charge: true },                                  // 临界粒子炮 323753
    799: { charge: true, target: [62, 7] },                 // 贯盔 323226
    800: { charge: true },                                  // 箭如飞瀑 323062
    801: { target: [28, 28, 18, 7] },                       // 336259
    805: { target: [48, 8, 8] },                            // 329844
    809: { charge: true, target: [8] },                     // 消除记忆 339816
    811: { self: [43] },                                    // 335417
    816: { self: [73] },                                    // 333854
    817: { self: [73] },                                    // 333859
    818: { self: [73] },                                    // 333864
    819: { self: [73] },                                    // 333869
    820: { self: [24] },                                    // 333874
    822: { target: [20] },                                   // 330504
    825: { self: [68, 39], target: [43] },                  // 神威 336457
    826: { self: [49] },                                    // 328376
    829: { target: [30] },                                   // 329947
    832: { target: [11, 11, 11] },                          // 334842
    834: { self: [40] },                                    // 电磁狱 334574
    836: { self: [40] },                                    // 弦葬世界 334754
    838: { self: [40] },                                    // 岩锁压碎 334667
    839: { target: [68] },                                   // 330518
    841: { target: [8] },                                    // 335719
    844: { target: [18] },                                   // 337724
    849: { charge: true, self: [68] },                      // 爆栓连发 323364（40 → 68 → 92）
    850: { target: [80] },                                   // 337798
    851: { target: [68] },                                   // 337857
    855: { charge: true },                                  // 神填之杖 321425
    858: { target: [88] },                                   // 338150
    859: { self: [89] },                                    // 338076
    861: { self: [40] },                                    // 惩罚之光 337931
    865: { target: [87] },                                   // 318737
    869: { target: [59] },                                   // 332767
    872: { target: [98] },                                   // 330535
    873: { self: [99] },                                    // 330292
    875: { self: [73] },                                    // 333933
    876: { charge: true, self: [98] },                      // 动态声援 333235
    878: { self: [40] },                                    // 破灭催眠 334487
  };

  /** 帧间步长（毫秒）：源码按 animeload 顺序逐个播放 */
  const ANIM_STEP = 130;

  /**
   * 按技能自己的序列播放动画（0-ZAd）。
   * 旧版本对所有消耗斗志的技能统一播 40/92/39，导致不同斗志技观感完全一样。
   */
  function playAbilityAnims(g, id, caster, target) {
    const spec = MORALE_ANIM[id | 0];
    if (!spec || !g || typeof g.playCharaAnim !== 'function') return false;
    const s = caster.index | 0;
    const play = (n, who, delay) => {
      if (!(n > 0)) return;
      g.playCharaAnim({ id: n, chara: who | 0, delay: delay | 0 });
    };
    let t = 0;
    if (spec.charge) {
      play(40, s, 0);
      t = ANIM_STEP;
      // 源码 210340：有立绘就播立绘，没有则 `repeat 2 animeload 92`
      if (typeof g.cutinExists === 'function' && g.cutinExists(caster)) {
        if (typeof g.playCutin === 'function') g.playCutin(caster);
        t += ANIM_STEP;
      } else {
        play(92, s, t); t += ANIM_STEP;
        play(92, s, t); t += ANIM_STEP;
      }
    }
    for (const n of (spec.self || [])) { play(n, s, t); t += ANIM_STEP; }
    if (target && target !== caster && typeof target.get === 'function'
      && (target.get(0) | 0) === 1) {
      const ti = target.index | 0;
      for (const n of (spec.target || [])) { play(n, ti, t); t += ANIM_STEP; }
    }
    return true;
  }

  function has(id) { return !!T[id]; }
  function run(g, caster, id, tg, power) {
    const fn = T[id];
    if (!fn) return null;
    g._v578 = (power === undefined || power === null) ? (g._v578 || 0) : power;
    // 194782-194783：源码 addbuff 用全局 var_243 判定敌意，这里把施法者带进 helper
    const prevCaster = g._abilityCaster;
    g._abilityCaster = caster;
    try {
      const target = tg || caster;
      const r = fn(g, caster, target, power) || {};
      // 0-ZAd：每个技能播自己的 animeload 序列（源码逐分支提取）
      if (!r.nothing) playAbilityAnims(g, id, caster, target);
      return Object.assign({ ok: true, type: 0, implemented: true, id }, r);
    } finally {
      g._abilityCaster = prevCaster;
    }
  }

  Elona.Ability0 = { has, run, transfuse: transfuseTo, IDS: T, MORALE_ANIM, playAnims: playAbilityAnims };
})(window);
