'use strict';
/**
 * 玩家动作层 —— 原版配置键里「尚未实现」的探索/物品动作。
 *
 * 每个动作都注明来源（start.hsp 标签 + 行号）。凡是由源码直接确认的，注释写
 * 【已确认】；凡是原版依赖本项目尚未移植的子系统、只能按上下文近似的，写
 * 【推断】并在 docs/01-dev-progress.md 的差异表中登记。
 *
 * 动作与按键的对应关系见 core/keys.js（键名取自 original/config.txt），
 * 按键 → 分派标签的提取结果见 docs/03-keymap.md。
 */
(function (global) {
  const Elona = global.Elona = global.Elona || {};
  const idiv = (a, b) => (b === 0 ? 0 : ((a / b) | 0));
  const limit = (v, a, b) => (v < a ? a : (v > b ? b : v));

  // 角色行动的 var_58 字段（与 Game.eatFood 一致）
  const F_ROWACT = 140;      // 行动类别：1=进食 3=睡眠 4=休息 5=挖墙 9=探索 107/108=收容所劳动
  const F_ROWLEFT = 141;     // 剩余回合
  const F_ROWARG = 142;      // 附加参数

  /**
   * 0-FX：原版持续行动（rowact）全表。
   *
   * 名称取自 var_366（9145 / 9153 的日/英两份表），起点取自
   * 「var_58(140, var_243) = N」的赋值处，每回合分派在 604652-604800。
   * 玩家在 var_58(140) != 0 期间不能操作，只有 var_58(141) 减到 0
   * （且中途没被 label_2844 中断）才执行完成结算。
   *
   * owner 标明由哪个模块接管每回合逻辑；'generic' = 由本文件的通用倒计时处理。
   */
  const ROWACT_DEFS = {
    1: { name: '进食', src: '313508 *label_2944', turns: 8, owner: 'Game.advanceEating' },
    2: { name: '读书', src: '313738 *label_2947', turns: null, owner: 'generic → Game.completeRowAct' },
    3: { name: '睡眠', src: '312427 *label_2937', turns: 20, owner: 'Actions.finishSleep' },
    4: { name: '休息', src: '312365 *label_2936', turns: 50, owner: 'Actions.tickRowAct' },
    5: { name: '採掘（挖矿/挖墙）', src: '313126 *label_2943', turns: 40, owner: 'Actions.tickDig' },
    6: { name: '演奏', src: '306514 *label_2912', turns: 121, owner: 'Perform.tick' },
    7: { name: '钓鱼', src: '312799 *label_2940', turns: null, owner: 'Fishing.tick' },
    8: { name: '採取（采集点）', src: '312985 *label_2941', turns: 40, owner: 'generic' },
    9: { name: '探索（挖采集点）', src: '313008 *label_2942', turns: 20, owner: 'Actions.finishDig' },
    10: { name: '偷窃 / 建设 / 训练', src: '311082 *label_2932', turns: null, owner: 'Game.tickSteal / Camp' },
    11: { name: '脱衣', src: '309874 *label_2929', turns: 25, owner: 'Intimacy.tick' },
    12: { name: '調合', src: '281753 *label_2659', turns: null, owner: 'generic' },
    13: { name: '蓄力', src: '308014 *label_2917', turns: null, owner: 'BuffAct.chargeTick' },
    14: { name: '伐採', src: '（由 10 号分支转入）', turns: null, owner: 'generic' },
    15: { name: '説法', src: '307632 *label_2916', turns: null, owner: 'Preach.tick' },
    16: { name: '分食（料理篮）', src: '309681 *label_2926', turns: 20, owner: 'Social.tick' },
    17: { name: '舞蹈', src: '307099 *label_2914', turns: null, owner: 'Perform.danceTick' },
    18: { name: '分食（蛋糕）', src: '309831 *label_2928', turns: 20, owner: 'Social.tick' },
    19: { name: '説得', src: '308477 *label_2921', turns: 5, owner: 'Social.tick' },
    20: { name: 'ギャグ', src: '308724 *label_2922', turns: 5, owner: 'Social.tick' },
    21: { name: '嘘', src: '308962 *label_2923', turns: 5, owner: 'Social.tick' },
    22: { name: '脅迫', src: '309224 *label_2924', turns: 5, owner: 'Social.tick' },
    23: { name: '歌', src: '309486 *label_2925', turns: 5, owner: 'Social.tick' },
    24: { name: '行为', src: '310708 *label_2931', turns: 11, owner: 'Intimacy.tick' },
    25: { name: '執筆', src: '307072 *label_2913', turns: null, owner: 'Writing.writeTick' },
    26: { name: '仕事（打工）', src: '350477 *label_2927', turns: 100, owner: 'generic' },
    27: { name: '仕事（打工）', src: '350481 *label_2927', turns: 100, owner: 'generic' },
    28: { name: '仕事（打工）', src: '350485 *label_2927', turns: 100, owner: 'generic' },
    29: { name: '物乞い（乞讨）', src: '307386 *label_2915', turns: null, owner: 'generic' },
    30: { name: '飛跳殺法', src: '308104 *label_2918', turns: 5, owner: 'Social.finish' },
    31: { name: '奇襲穿孔', src: '308176 *label_2919', turns: 10, owner: 'Social.finish' },
    32: { name: '脱衣', src: '310317 *label_2930', turns: 25, owner: 'Intimacy.tick' },
    33: { name: '応援', src: '308286 *label_2920', turns: 5, owner: 'Social.tick' },
    107: { name: '收容所劳动', src: '358394 *label_2932', turns: 21, owner: 'Camp.workTick' },
    108: { name: '收容所劳动', src: '358394 *label_2932', turns: 61, owner: 'Camp.workTick' },
  };

  /**
   * 0-FY：中断规则表（604590-604640）。
   *   源码 `var_58(143,0) == 1`（有按键输入）时：
   *     · 140 属于 {17 舞, 1 食事, 2 読書, 3 睡眠, 25 執筆} → gosub *label_2844
   *       弹「○○を中断したほうがいいだろうか？」的 y/n 确认；
   *     · 其余类型 → var_444 = 0，直接中断，不问；
   *     · 13 蓄力 / 16·18 特殊进食 → 604609 明确排除，**不允许中断**；
   *     · 带 buff 65 且 140 属于 {19,20,21,22,23,33} → var_444 = 2，
   *       「この行動は中断できない」（也不中断）。
   *   0-FX 之前本项目把所有 rowact 一律直接中断且没有例外，这里按源码补齐。
   */
  const CONFIRM_INTERRUPT = [1, 2, 3, 17, 25];
  const NO_INTERRUPT = [13, 16, 18];
  const BUFF_PROTECTED = [19, 20, 21, 22, 23, 33];

  const DIRS = {
    1: [-1, 1], 2: [0, 1], 3: [1, 1], 4: [-1, 0], 5: [0, 0],
    6: [1, 0], 7: [-1, -1], 8: [0, -1], 9: [1, -1],
  };

  const Actions = {
    DIRS,
    ROWACT_DEFS,
    F_ROWACT, F_ROWLEFT, F_ROWARG,

    /** var_366 的行动名（中断提示用） */
    rowactName(type) {
      const d = ROWACT_DEFS[type | 0];
      return d ? d.name : '行动';
    },
    defOf(type) { return ROWACT_DEFS[type | 0] || null; },

    /**
     * 0-FX：通用「开始一个持续行动」。
     * 写 var_58(140/141/142)，把完成结算需要的上下文挂到 g.rowActPayload。
     * 原版在 label_2844 里问「要中断吗？」；本项目把「任何新动作」都视为中断，
     * 由 Game.movePlayer / Game.useItem / Game.attack 等入口调 interrupt()。
     */
    begin(g, type, turns, payload) {
      const p = g && g.player;
      if (!p) return { ok: false, reason: 'no-player' };
      if ((p.get(F_ROWACT) | 0) !== 0) {
        return { ok: false, reason: 'busy', message: '你正忙着别的事情。' };
      }
      p.set(F_ROWACT, type | 0);
      p.set(F_ROWLEFT, Math.max(1, turns | 0));
      p.set(F_ROWARG, 0);
      g.rowActPayload = payload || null;
      return { ok: true, type: type | 0, turns: Math.max(1, turns | 0) };
    },

    CONFIRM_INTERRUPT, NO_INTERRUPT, BUFF_PROTECTED,

    /** 中断当前持续行动（不执行完成结算） */
    interrupt(g, why) {
      const p = g && g.player;
      if (!p || (p.get(F_ROWACT) | 0) === 0) return { ok: false };
      const type = p.get(F_ROWACT) | 0;
      p.set(F_ROWACT, 0); p.set(F_ROWLEFT, 0); p.set(F_ROWARG, 0);
      g.rowActPayload = null;
      return { ok: true, type, why: why || 'action', name: this.rowactName(type) };
    },

    /**
     * 0-FY：按 604590-604609 判断「现在这次输入能不能中断当前行动」。
     * @returns {{ok:boolean, reason?:string, confirm:boolean, type:number, name:string}}
     */
    canInterrupt(g) {
      const p = g && g.player;
      const type = p ? (p.get(F_ROWACT) | 0) : 0;
      const name = this.rowactName(type);
      if (!type) return { ok: false, reason: 'idle', confirm: false, type, name };
      if (NO_INTERRUPT.indexOf(type) >= 0) {
        return { ok: false, reason: 'no-interrupt', confirm: false, type, name };
      }
      if (BUFF_PROTECTED.indexOf(type) >= 0 && Elona.Status && Elona.Status.findbuff) {
        try {
          if (Elona.Status.findbuff(p, 65) >= 0) {
            return { ok: false, reason: 'buff', confirm: false, type, name };
          }
        } catch (e) { /* 状态模块缺失时按无 buff 处理 */ }
      }
      return { ok: true, confirm: CONFIRM_INTERRUPT.indexOf(type) >= 0, type, name };
    },

    /**
     * 请求中断 —— 核心层不依赖视图层。
     * 视图层注入 `Elona.rowactInterruptConfirm(g, name, done)`（main.js → Panels.openConfirm）；
     * 没有注入时（node 测试 / 无 UI 的自动化）同步按「确认 = 是」处理，保持旧行为。
     * @param {function} [done] 收到最终中断结果；取消时 {ok:false, reason:'cancel'}
     */
    requestInterrupt(g, why, done) {
      const chk = this.canInterrupt(g);
      if (!chk.ok) { if (done) done(chk); return chk; }
      const finish = (yes) => {
        const r = yes
          ? this.interrupt(g, why || 'action')
          : { ok: false, reason: 'cancel', type: chk.type, name: chk.name };
        if (done) done(r);
      };
      if (chk.confirm && typeof Elona.rowactInterruptConfirm === 'function') {
        Elona.rowactInterruptConfirm(g, chk.name, finish);
        return { ok: true, pending: true, confirm: true, type: chk.type, name: chk.name };
      }
      finish(true);
      // 同步中断时把结果一起返回，方便调用方判断
      return Object.assign({ ok: true, pending: false, confirm: chk.confirm,
        type: chk.type, name: chk.name }, { result: (g.player.get(F_ROWACT) | 0) === 0 });
    },

    /**
     * 0-FY：NPC 的 rowact 中断（604606-604640）。
     * 源码输出「<名字>は<行动>を中断した。」；13/16/18 同样豁免。
     */
    interruptChara(g, c, why) {
      if (!c || (c.get(F_ROWACT) | 0) === 0) return { ok: false };
      const type = c.get(F_ROWACT) | 0;
      if (NO_INTERRUPT.indexOf(type) >= 0) return { ok: false, reason: 'no-interrupt' };
      c.set(F_ROWACT, 0); c.set(F_ROWLEFT, 0); c.set(F_ROWARG, 0);
      const name = this.rowactName(type);
      if (g && g.log) g.log(`${c.name || '对方'}中断了${name}。`);
      return { ok: true, type, why: why || 'action', name, chara: c };
    },

    // ======================================================================
    // 通用小工具
    // ======================================================================

    /** 世界地图（var_126(6)==1）期间禁止绝大多数地图动作 —— 主循环各分支的公共前置 */
    onWorldMap(g) { return !!(g && g.worldMap) || (g.map && g.map.header && (g.map.header[6] | 0) === 1); },

    /** 面前格（按 g.facing：0=北 1=东 2=西 3=南，见 343484-343501） */
    frontCell(g) {
      const p = g.player;
      const FACE = [[0, -1], [1, 0], [-1, 0], [0, 1]];
      const d = FACE[g.facing | 0] || [0, 1];
      return { x: p.x + d[0], y: p.y + d[1], dx: d[0], dy: d[1] };
    },

    /** 视野内的角色（look / 手动目标用）。半径取 20，与原版索敌半径一致 */
    visibleCharas(g, radius) {
      const p = g.player;
      const r = radius || 20;
      const out = [];
      for (const c of g.charas) {
        if (!c || c === p || (c.get(0) | 0) !== 1) continue;
        const d = Math.max(Math.abs(c.x - p.x), Math.abs(c.y - p.y));
        if (d > r) continue;
        out.push({ chara: c, dist: d });
      }
      out.sort((a, b) => a.dist - b.dist);
      return out;
    },

    /** 该角色是否敌对（var_58(9) <= -1，343286-343311） */
    isHostile(c) { return !!c && (c.get(9) | 0) <= -1; },

    /**
     * 正在进行的行动是否允许新行动 —— 原版 rowact（var_58(140)!=0）时会先问
     * 「是否中断」（*label_2844）。这里直接拒绝，并给出提示。
     */
    busy(g) {
      const p = g.player;
      if ((p.get(F_ROWACT) | 0) !== 0) {
        g.log('你正忙着别的事情。');
        return true;
      }
      return false;
    },

    // ======================================================================
    // l —— 查看（*label_2675）
    // ======================================================================
    /**
     * 原版 key_look：先把视野内的目标列成表（var_46 = "com_target" 的画面），
     * 没有目标时提示 "You look around and find nothing."（283824）。
     * 本实现把目标表交给表现层面板渲染（view/panels.js 的 openLook）。
     */
    look(g) {
      const targets = [];
      for (const t of this.visibleCharas(g, 20)) {
        const c = t.chara;
        targets.push({
          kind: 'chara', name: c.name, dist: t.dist, x: c.x, y: c.y,
          hostile: this.isHostile(c), hp: c.hp | 0, hpMax: c.hpMax | 0, level: c.level | 0,
          title: (Elona.NPC && Elona.NPC.roleName) ? Elona.NPC.roleName(Elona.NPC.roleOf(c)) : '',
        });
      }
      // 地面物品与地形特性也一并列出（原版 look 的目标表同样包含这些对象）
      const p = g.player;
      for (const it of g.groundItems) {
        if (!it || (it.f[0] | 0) <= 0) continue;
        const d = Math.max(Math.abs(it.f[5] - p.x), Math.abs(it.f[6] - p.y));
        if (d > 20) continue;
        targets.push({
          kind: 'item', name: Elona.ItemDB.name(it.id), dist: d,
          x: it.f[5], y: it.f[6], count: it.f[0] | 0,
        });
      }
      if (Elona.MapFeat) {
        for (let y = p.y - 8; y <= p.y + 8; y++) {
          for (let x = p.x - 8; x <= p.x + 8; x++) {
            if (!g.map || !g.map.inBounds(x, y)) continue;
            const f = Elona.MapFeat.read(g, x, y);
            if (!f || !f.type) continue;
            if (f.type === Elona.MapFeat.TYPE.TRAP && f.id !== Elona.MapFeat.DISCOVERED) continue; // 未发现的陷阱不可见
            const name = this.featName(f);
            if (!name) continue;
            targets.push({
              kind: 'feat', name, dist: Math.max(Math.abs(x - p.x), Math.abs(y - p.y)), x, y,
            });
          }
        }
      }
      targets.sort((a, b) => a.dist - b.dist);
      if (!targets.length) {
        g.log('你环视四周，什么也没有发现。');   // 283820-283825
        // 源码 283825 `goto *label_4363`（605329）= 不消耗回合；
        //   只有真的选到目标并执行才走行动收尾。
        return { ok: false, reason: 'nothing', targets };
      }
      g.log('你环视四周，仔细查看周围的情况。');
      return { ok: true, targets };
    },

    /** 地形特性 → 显示名（仅列已确认可在画面上看到的类别） */
    featName(f) {
      const T = Elona.MapFeat.TYPE;
      switch (f.type) {
        case T.STAIRS_UP: return '上楼的楼梯';
        case T.STAIRS_DOWN: return '下楼的楼梯';
        case T.TRAP: return f.id === Elona.MapFeat.DISCOVERED ? '陷阱' : '';
        case T.DOOR_OPEN: return '开着的门';
        case T.DOOR_CLOSED: return '关着的门';
        case T.BOARD: return '掲示板';
        case T.MINE: return '矿脉';
        case T.SPRING: return '泉';
        case T.REMAINS: return '遗迹';
        case T.PLANT: return '植物';
        case T.SEED: return (Elona.Farm && Elona.Farm.describePlant) ? Elona.Farm.describePlant(f) : '种着种子。';
        case T.MEDAL: return '小徽章';
        default: return '';
      }
    },

    // ======================================================================
    // s —— 搜索（*label_3009，348054-348232）
    // ======================================================================
    /**
     * 【已确认】流程（348074-348231）：
     *   1. 搜索次数 var_237++，提示 "You search the surroundings carefully."
     *   2. 遍历周围格子：
     *      - 陷阱（type 14）：*label_2218 侦测成功 → cell_featset(id=234) + "You discover a trap."
     *      - 隐藏通路（type 22）：侦测成功 → *label_3011（改成可通行）+ "You discover a hidden path."
     *      - 小徽章（type 32）：站在其上 → 变物品 622 + "You find a small coin!"
     *                             不在其上 → "You sense something." / "You see something shines."
     *   3. 站在已发现陷阱上 → *label_2910 解除
     *   4. 脚下的矿脉/泉/遗迹/植物（type 24..28）→ 转入对应的 rowact（挖掘等）
     * 【推断】扫描半径：源码用固定矩形窗口遍历，本实现取切比雪夫半径 6。
     *
     * 【0-GN / 344141-344645 `*label_2992` / `*label_2993` 的采集点】
     *   344141-344230  var_503(1)=24..35 的落脚提示（「何かが見つかりそうだ」/ 泉 / 残骸 /
     *                  採掘場 / 植物 / 割り箸）→ MapFeat.describe 与 mapfeat.js 的类型名
     *   344231-344400  采集点产物（野菜 / 果物 / ハーブ / 鉱石）→ material.js 的类型表
     *   344401-344645  搜索与采集的回合消耗、成品生成 → Actions.search /
     *                  Actions.tickRowAct / Material.spotYield
     */
    search(g) {
      if (this.onWorldMap(g)) { g.log('在世界地图上无法搜索。'); return { ok: false }; }
      if (this.busy(g)) return { ok: false };
      const p = g.player;
      const M = Elona.MapFeat;
      if (!M) return { ok: false };
      p.set(237, (p.get(237) | 0) + 1);
      g.log('你仔细地搜索了周围。');

      // 348131-348140：`repeat 11` 双层，坐标 `cnt-5` → 以玩家为中心 11×11（±5）
      const R = 5;
      const found = [];
      for (let y = p.y - R; y <= p.y + R; y++) {
        for (let x = p.x - R; x <= p.x + R; x++) {
          if (!g.map.inBounds(x, y)) continue;
          const f = M.read(g, x, y);
          if (f.type === M.TYPE.TRAP && f.id !== 0 && f.id !== M.DISCOVERED) {
            if (M.detect(g, p)) {
              M.reveal(g, x, y);
              found.push({ kind: 'trap', x, y });
              g.log('你发现了陷阱。');                       // 348154
              if (Elona.Stats && Elona.Stats.skillExp && p.get(0) === 1) {
                Elona.Stats.skillExp(p, 159, p.index, 30, 9999, 0, g);   // 探知技能经验（*label_2218 后）
              }
            }
          } else if (f.type === M.TYPE.HIDDEN) {
            if (M.detect(g, p)) {
              // *label_3011：把隐藏通路改成默认地面 var_1471（按地图类型取，见 core/maptileset.js）
              const cell = g.map.cell(x, y);
              if (cell) {
                cell[0] = Elona.MapTileset ? Elona.MapTileset.hiddenGround(g) : 33;
                cell[6] = 0;
              }
              found.push({ kind: 'hidden', x, y });
              g.log('你发现了隐藏的通路。');                 // 348166
            }
          } else if (f.type === M.TYPE.MEDAL) {
            if (x === p.x && y === p.y) {
              M.clear(g, x, y);
              if (Elona.ItemDB) {
                const it = Elona.ItemDB.createItem(622, 1);
                if (it) {
                  it.f[5] = p.x; it.f[6] = p.y; it.f[21] = -1;
                  g.groundItems.push(it);
                  g.refreshGroundCell(p.x, p.y);
                }
              }
              found.push({ kind: 'medal', x, y });
              g.log('你找到了一枚小徽章！');                 // 348178
            } else {
              const d = Math.max(Math.abs(x - p.x), Math.abs(y - p.y));
              g.log(d > 2 ? '这附近似乎藏着什么……' : '你看到什么东西在闪光。');
            }
          }
        }
      }

      // 站在已发现的陷阱上 → 解除（348206-348213）
      const here = M.read(g, p.x, p.y);
      if (here.type === M.TYPE.TRAP && here.id === M.DISCOVERED) {
        if (M.disarm(g, p, here)) {
          M.disarmed(g, p, p.x, p.y, here);
          g.log('你解除了陷阱。');
          found.push({ kind: 'disarmed', x: p.x, y: p.y });
          if (Elona.Quest) {
            const tr = Elona.Quest.onTrapDisarmed && Elona.Quest.onTrapDisarmed(g, here);
            if (tr) g.log(`委托进度：${Elona.Quest.progressText(g, tr.quest)}` + (tr.completed ? '（可以报告了）' : ''));
          }
        } else {
          g.log('解除陷阱失败了。');
        }
      }

      g.endTurn();
      return { ok: true, found };
    },

    // ======================================================================
    // D —— 挖掘（*label_2736 → *label_2942，312997-3130xx）
    // ======================================================================
    /**
     * 【已确认】可挖条件（288716）：
     *   目标格 `attr(7, tile) & 4` 必须非 0（即被阻挡的墙/岩石），
     *   且 `attr(0, tile) != 3`、不能在世界地图、不能在特定地图类型上。
     * 【已确认】rowact：var_58(140)=5、var_58(141)=40（313126-313127）。
     * 【已确认】每回合（313153-313180，见 `tickDig`）：1/5 概率 dmgsp 1、
     *   `rnd(1500) < 筋力 + 採掘×10` 挖穿（硬墙 attr(0)==6 用 rnd(12000)），
     *   且前 `20 - 採掘/2`（硬墙 `30 - 採掘/2`）回合内必不穿。
     * 【已确认】挖满 40 回合仍未穿 → 「背中が痛い…掘るのを諦めた。」（313499-313505）。
     * 【已确认】未挖穿时 `var_58(26) \ 5 == 0` 输出 "*カキン*" 等拟声（313487-313495）。
     * 【已确认】目标格 == 自己脚下 → 立即执行 *label_2942（288709-288714）：
     *   世界地图挖埋藏物（621）、其它地图挖落とし穴 —— 见 `digGround`。
     * 【已确认】其它格：世界地图「それは無理だ」（288716 的 var_126(6)==1）；
     *   地下城里只有 `var_593(7)&4` 的墙可挖（除图块 3 与 552/701/773/776/779）。
     */
    dig(g, dir) {
      if (this.busy(g)) return { ok: false };
      const p = g.player;
      const d = DIRS[dir || 8] || [0, -1];
      // 世界地图上未传方向时直接挖脚下；否则按指定方向（5=脚下）
      if (this.onWorldMap(g) && (!dir || dir === 5)) return this.digGround(g);
      const px = (g.worldMap && typeof g.worldMap === 'object') ? (g.worldMap.x | 0) : (p.x | 0);
      const py = (g.worldMap && typeof g.worldMap === 'object') ? (g.worldMap.y | 0) : (p.y | 0);
      // 未指定方向时用面朝方向
      const dx = dir ? d[0] : this.frontCell(g).dx;
      const dy = dir ? d[1] : this.frontCell(g).dy;
      const tx = px + dx, ty = py + dy;
      // 288709-288714：目标格是**自己脚下** → 立即执行 *label_2942（不进入 rowact）：
      //   世界地图 → 埋藏物 621 判定；其它地图 → 脚下没有 feat 时挖出落とし穴。
      if (tx === px && ty === py) return this.digGround(g);
      if (this.onWorldMap(g)) { g.log('在世界地图上无法挖掘。'); return { ok: false }; }   // 288716 的 var_126(6)==1
      if (!g.map.inBounds(tx, ty)) { g.log('那里挖不到。'); return { ok: false } }
      const cell = g.map.cell(tx, ty);
      const tile = cell[0] | 0;
      const blocked = (g.map.attr(tile, 7) & 4) !== 0;
      const kind = g.map.attr(tile, 0);
      // 288716：除图块 3 外，552/701/773/776/779 也是「挖不动」的特殊图块
      const NO_DIG = [3, 552, 701, 773, 776, 779];
      if (!blocked || NO_DIG.indexOf(tile) >= 0) { g.log('那里不需要挖掘。'); return { ok: false }; }

      p.set(F_ROWACT, 5);                       // 313126：挖墙是 rowact 5
      p.set(F_ROWLEFT, 40);                     // 313127：40 回合上限
      p.set(F_ROWARG, ty * 1000 + tx);          // 记录挖掘目标格
      // 313132 / 313142-313148
      g.log('你开始挖掘墙壁。');
      if (kind === 6) g.log('这堵墙看起来非常坚硬！');
      g.endTurn();
      return { ok: true, started: true, turns: 40, target: { x: tx, y: ty } };
    },

    /**
     * 对脚下的一击挖掘（288709-288714 → *label_2942 直进，非 rowact）。
     *   世界地图（313044-313097）：背包里 `var_99(3)==621` 且 `f[25]/f[26]` 等于
     *   玩家坐标的埋藏物 → 计数 var_65(283)++、收获；否则无事发生。
     *   其它地图（313099-313112）：脚下没有 feat → 挖出落とし穴（type 14 / sub 21）。
     */
    digGround(g) {
      const p = g.player;
      const M = Elona.MapFeat;
      if (this.onWorldMap(g)) {
        const px = (g.worldMap && typeof g.worldMap === 'object') ? (g.worldMap.x | 0) : (p.x | 0);
        const py = (g.worldMap && typeof g.worldMap === 'object') ? (g.worldMap.y | 0) : (p.y | 0);
        g.log('你挖完了地面。');                                   // 313042
        for (const it of (p.inv || [])) {
          if (!it || (it.f[0] | 0) <= 0 || (it.f[3] | 0) !== 621) continue;
          // 313050-313053：源码只判 `var_99(25) != 0` 并与玩家世界坐标比对，
          //   **不校验 f[27] 的大陆编号**（f27 只在读图 318540-318575 时做世界校验）。
          if ((it.f[25] | 0) === 0) continue;                      // 313051：未阅读/无坐标的地图不能挖
          if ((it.f[25] | 0) !== px || (it.f[26] | 0) !== py) continue;
          g.setV65(283, (g.getV65(283) | 0) + 1);                  // 313054 var_65(250+33)
          if (g.playSnd) g.playSnd(23);
          g.log(' *ガチッ* ……有什么东西！');                          // 313060
          if (g.playSnd) g.playSnd(24);
          this.spawnDigLoot(g, p, px, py);
          it.f[0] = (it.f[0] | 0) - 1;                              // 313090
          if ((it.f[0] | 0) <= 0) p.inv[p.inv.indexOf(it)] = null;
          if (g.worldMap && typeof g.advanceClock === 'function') g.advanceClock();
          else g.endTurn();
          return { ok: true, relic: true, x: px, y: py };
        }
        if (g.worldMap && typeof g.advanceClock === 'function') g.advanceClock();
        else g.endTurn();
        return { ok: true, relic: false };
      }
      if (M && g.map && g.map.inBounds(p.x, p.y)) {
        const f = M.read(g, p.x, p.y);
        if (f && ((f.type | 0) !== 0 || (f.id | 0) !== 0)) return { ok: false, reason: 'feat' };   // 313100-313102
        M.write(g, p.x, p.y, 0, M.TYPE.TRAP, 21, p.index | 0);      // 313108
        g.refreshGroundCell(p.x, p.y);
        g.log('挖出了一个陷阱坑。');                                 // 313106
        g.endTurn();
        return { ok: true, pit: true };
      }
      return { ok: false };
    },

    // ======================================================================
    // b —— 撞墙 / 撞树（*label_2737 → *label_2987，342624-342682）
    // ======================================================================
    /**
     * 【已确认】*label_2987 的顺序：
     *   1. 目标格有地面物品且 id=526（果树）：count-- ，掉落 f[26] 的果实；
     *      count<=0 时把该物品改成 592（枯树）（342625-342661）。
     *   2. 目标格有地面物品且 id=578（貯金箱）：无主（`var_99(21) != 5`）时
     *      数量 -1 并在该格散落 f[25] 枚金币（id 54）（342664-342682）。
     *   3. 目标格有角色 → 攻击（走 *label_3006）。
     * 【推断】关着的门：原版由 *label_2991 的开锁/破坏分支处理，本实现直接调用
     *   MapFeat.openDoor（其内部已含开锁判定）。
     */
    bash(g, dir) {
      if (this.onWorldMap(g)) { g.log('在世界地图上无法这么做。'); return { ok: false }; }
      if (this.busy(g)) return { ok: false };
      const p = g.player;
      const d = dir ? (DIRS[dir] || [0, 1]) : [this.frontCell(g).dx, this.frontCell(g).dy];
      const tx = p.x + d[0], ty = p.y + d[1];
      if (!g.map.inBounds(tx, ty)) { g.log('那里什么也没有。'); return { ok: false }; }

      // 0-GL / *label_2989（343030-343052）：压溃或荷车超载两倍时无法行动
      //   0-Z9f：先按当前背包重算负重档位（*label_2225），并要求档位与真实重量
      //   同时成立，避免旧档位把「没超重」的玩家锁死。
      if (Elona.Feat && Elona.Feat.applyWeight) {
        try { Elona.Feat.applyWeight(p, g); } catch (e) { /* 缺表时用旧值 */ }
      }
      const capW = p.get(43) | 0;
      const thrW = p.get(44) | 0;
      if ((p.get(45) | 0) >= 4 && (g.getV65(17) | 0) === 0
        && thrW > 0 && capW > thrW * 2) {
        g.log('被压得动弹不得！');
        return { ok: false, reason: 'crushed' };
      }
      const V = Elona.Vehicle;
      if (V && V.cargoWeight && V.cargoLimit
          && (V.cargoWeight(g) | 0) > (V.cargoLimit(g) | 0) * 2) {
        g.log('货车太重，动不了！');
        return { ok: false, reason: 'cargo' };
      }

      // 1) 目标格的角色（342683-342766）：窒息 / 睡眠 / 普通体当たり
      const chk = g.map.check(tx, ty);
      if (chk.charaIndex >= 0) {
        const target = g.charas[chk.charaIndex];
        if (target && target !== p) return this.bashChara(g, p, target);
      }

      // 2) 果树 / 树（342625-342682）
      const ground = g.groundItems.filter((it) => it && (it.f[0] | 0) > 0 && it.f[5] === tx && it.f[6] === ty);
      const tree = ground.find((it) => it.id === 526);
      if (tree) {
        g.log(`你撞向了 ${Elona.ItemDB.name(tree.id)}。`);
        // 342635：有主（f[21]==5）或果实耗尽都算「没有果实」
        if ((tree.f[21] | 0) === 5 || (tree.f[25] | 0) <= 0) {
          g.log('树上似乎已经没有果实了。');
          g.endTurn();
          return { ok: true };
        }
        tree.f[25] = (tree.f[25] | 0) - 1;
        if ((tree.f[25] | 0) <= 0) {
          // 342646：改的是图像字段 var_99(2)=592（果树→无果枯树），
          // 不是物品 id。Item.id 只有 getter，旧写法 tree.id=592 在严格模式下会抛错。
          tree.f[2] = 592;
          g.refreshGroundCell(tx, ty);
        }
        // 342655：旧存档里的 526 没有 f[26]，按 222101 的 7 种水果随机兜底
        let fid = tree.f[26] | 0;
        if (!fid) {
          const FRUITS_526 = [180, 181, 196, 197, 192, 183, 944];
          fid = FRUITS_526[(g.rng && g.rng.rnd ? g.rng.rnd(FRUITS_526.length) : 0) | 0];
          tree.f[26] = fid;
        }
        const fruit = Elona.ItemDB.createItem(fid, 1);
        if (fruit) {
          // 342649-342652：若下方格可通行，果实落在下方一格
          let fy = ty;
          if (g.map.inBounds(tx, ty + 1) && g.map.walkable(tx, ty + 1)) fy = ty + 1;
          fruit.f[5] = tx; fruit.f[6] = fy;
          fruit.f[21] = -1;
          g.groundItems.push(fruit);
          g.refreshGroundCell(fruit.f[5], fruit.f[6]);
          g.log(`${Elona.ItemDB.name(fruit.id)} 掉了下来。`);
        }
        g.endTurn();
        return { ok: true, action: 'tree' };
      }
      const tree2 = ground.find((it) => it.id === 578);
      if (tree2) {
        const n = tree2.f[25] | 0;
        g.log(`你撞向了 ${Elona.ItemDB.name(tree2.id)}。`);
        // 342674-342679：只有无主（var_99(21) != 5）的貯金箱才会碎，
        //   碎后数量 -1、在**该格**散落 f[25] 枚金币（f[25] 本身不递减）
        if ((tree2.f[21] | 0) !== 5) {
          tree2.f[0] = (tree2.f[0] | 0) - 1;
          const gold = Elona.ItemDB.createItem(54, Math.max(1, n));
          if (gold) {
            gold.f[5] = tx; gold.f[6] = ty; gold.f[21] = -1;
            g.groundItems.push(gold);
            g.refreshGroundCell(tx, ty);
            g.log(`${Elona.ItemDB.name(gold.id)} 散落了一地。`);
          }
        }
        if ((tree2.f[0] | 0) <= 0) g.removeGroundItem(tree2);
        g.endTurn();
        return { ok: true, action: 'bank' };
      }

      // 2.5) 撞自己（*label_2893 按确定键 → var_451/1166 = 玩家坐标）
      //   源码 *label_2987 的角色分支用 `var_704(x,y,1)-1` 取角色，玩家自己那格会取到
      //   var_244 = 0；342703-342766 于是按「对角色体当たり」处理：
      //     窒息（var_58(263)>=15）→ 全力撞击（力量×2 伤害）并「确保了气道」；
      //     其余 → 只打印「你向自己撞了过去」——hostileaction(0, 0) 因目标是玩家直接返回。
      if (tx === (p.x | 0) && ty === (p.y | 0)) {
        const str = p.skill ? (p.skill(10) | 0) : (p.get(10) | 0);
        const asleep = (p.get(251) | 0) !== 0 || (p.get(256) | 0) >= 60;
        if (!asleep && (p.get(263) | 0) >= 15) {
          g.log('你用尽全力撞向自己！');
          if (Elona.Battle && Elona.Battle.applyDamage) {
            Elona.Battle.applyDamage(p, str * 2, g, p, 0, 0);
          }
          if ((p.get(0) | 0) === 1) {
            g.log('你确保了气道。');
            p.set(263, 0);
          }
        } else {
          g.log('你向自己撞了过去。');
        }
        if ((p.get(256) | 0) > 60) p.set(256, 59);
        p.set(251, 0);
        g.endTurn();
        return { ok: true, action: 'bash-self' };
      }

      // 3) 壶（342770-342788：var_503(1)==30 → 清特性 + spillfrag + 随机物品）
      const M = Elona.MapFeat;
      const rnd = (n) => (g.rng ? g.rng.rnd(n) : (Elona.rng ? Elona.rng.rnd(n) : 0));
      if (M) {
        const f = M.read(g, tx, ty);
        if (f.type === M.TYPE.POT) {
          M.clear(g, tx, ty);
          // 342771-342772：`var_704(x,y,6) = 0` → `spillfrag var_451, var_1166, 2`
          //   （陶壶碎片：中心格 + 2 格邻格，走 spillfrag 的十位抬升公式）
          if (Elona.Blood && Elona.Blood.frag) Elona.Blood.frag(g, tx, ty, 2);
          if (g.addParticles) g.addParticles(tx, ty, 2);
          const it = (Elona.ItemDB && Elona.ItemDB.create) ? Elona.ItemDB.create(g, {}) : null;
          if (it) {
            it.f[5] = tx; it.f[6] = ty; it.f[21] = -1;
            g.groundItems.push(it);
            if (g.refreshGroundCell) g.refreshGroundCell(tx, ty);
          }
          g.log('你打碎了壶。');
          // 342783：`snd 45`（陶器碎裂）—— 攻击音 snd 73 由主循环统一播
          if (Elona.Audio && typeof Elona.Audio.playIndex === 'function') {
            try { Elona.Audio.playIndex(45); } catch (e) { /* 无声卡 */ }
          }
          g.endTurn();
          return { ok: true, action: 'pot' };
        }
        // 4) 门（342791-342862）：按门强度与力量判定破坏，失败时肌肉拉伤 / 门裂开
        if (f.type === M.TYPE.DOOR_CLOSED) {
          const str = p.skill ? (p.skill(10) | 0) : (p.get(10) | 0);
          const jail = (g.getV65(20) | 0) === 41;
          const diff = ((f.sub | 0) * 3 + 30) * (jail ? 20 : 1);
          const broke = diff > 0 && rnd(diff) < str && rnd(2) === 1;
          if (broke) {
            if ((f.sub | 0) > str && Elona.Stats && Elona.Stats.skillExp) {
              try { Elona.Stats.skillExp(p, 10, p, ((f.sub | 0) - str) * 15, 1, 0, g); } catch (e) { /* noop */ }
            }
            M.clear(g, tx, ty);
            if (g.refreshGroundCell) g.refreshGroundCell(tx, ty);
            g.log('你把门撞碎了。');
          } else {
            if (jail) g.log('果然牢狱的门很结实。');
            if (rnd(4) === 0) g.log('你拉伤了肌肉。');
            if (rnd(3) === 0 && (f.sub | 0) > 0) {
              M.write(g, tx, ty, -1, -1, (f.sub | 0) - 1, -1);   // 342852-342856
              g.log('门只是裂开了一点。');
            } else {
              const r = M.openDoor(g, p, tx, ty);
              g.log(r.ok ? '你撞开了门。' : '门纹丝不动。');
            }
          }
          g.endTurn();
          return { ok: true, action: 'door', broke: !!broke };
        }
      }
      g.log('你撞了个空。');                       // 342869
      g.endTurn();
      return { ok: false, reason: 'nothing' };
    },

    /**
     * 0-GL / 342683-342766：对角色「体当たり」。
     *   窒息 var_58(263)>=15 → 全力撞击（力量×2 伤害），救回后清 263、好感 +10；
     *   睡眠/眩晕 → 妨碍睡眠、karma -1、var_58(79)=418；
     *   其余 → 普通撞击 + hostileaction（本项目沿用 attackTarget 近似）。
     *   收尾 342762-342765：256>60 → 59，251 清 0。
     */
    bashChara(g, p, t) {
      const str = p.skill ? (p.skill(10) | 0) : (p.get(10) | 0);
      const asleep = (t.get(251) | 0) !== 0 || (t.get(256) | 0) >= 60;
      if (!asleep && (t.get(263) | 0) >= 15) {
        g.log(`你用尽全力撞向 ${t.name}！`);
        if (Elona.Battle && Elona.Battle.applyDamage) {
          Elona.Battle.applyDamage(t, str * 2, g, p, 0, 0);
        }
        if ((t.get(0) | 0) === 1) {
          g.log(`${t.name} 确保了气道。`);
          g.log('「得救了！」');
          t.set(263, 0);
          if ((t.index | 0) !== 0 && Elona.Relation && Elona.Relation.modimp) {
            try { Elona.Relation.modimp(t, 10, g); } catch (e) { /* noop */ }
          }
        }
      } else if (asleep) {
        g.log(`你撞向了 ${t.name}。`);
        g.log(`${t.name} 的睡眠被打扰了。`);
        if (typeof g.modkarma === 'function') g.modkarma(-1);
        t.set(79, 18 + 100 * 4);                 // 590? / 342759 var_58(79)
      } else {
        g.log(`你向 ${t.name} 撞了过去。`);
        g.attackTarget(t);                       // hostileaction 的项目近似
      }
      if ((t.get(256) | 0) > 60) t.set(256, 59);
      t.set(251, 0);
      return { ok: true, action: 'bash-chara', asleep: asleep };
    },

    // ======================================================================
    // R —— 休息（*label_2843 → var_691=50 → *label_2936，312363-312424）
    // ======================================================================
    /**
     * 【已确认】起始（312364-312373）：var_58(140)=4、var_58(141)=50、"You lie down to rest."
     * 【已确认】每回合（312375-312394）对**所有活跃角色**：
     *   - 睡意 var_58(60)：>0 时 -2；减到 100 或 99 时归 0；
     *   - `var_58(141) \ 2 == 0`（剩余回合为偶数）→ healsp 1；
     *   - `var_58(141) \ 3 == 0`（剩余回合为 3 的倍数）→ healhp 1 + healmp 1。
     * 【已确认】结束（312418-312423）："You finished taking a rest."
     * 【推断】中断：原版在怪物靠近时由主循环打断 rowact，这里在敌人 3 格内时中断。
     */
    rest(g) {
      if (this.onWorldMap(g)) { g.log('在世界地图上无法休息。'); return { ok: false }; }
      if (this.busy(g)) return { ok: false };
      const p = g.player;
      p.set(F_ROWACT, 4);
      p.set(F_ROWLEFT, 50);
      g.log('你躺下开始休息。');
      g.endTurn();
      return { ok: true, started: true, turns: 50 };
    },

    /** 每回合推进 rowact（由 Game.endTurn 调用） */
    /**
     * 0-GC：非玩家角色的持续行动推进。
     *   源码 604690-604760 的分派是对 `var_243` 逐个跑的，NPC 也有自己的
     *   `var_58(140/141)`；本项目把 19-23 / 30 / 31 / 33 / 16 / 18 交给
     *   `core/social.js`，其余类型 NPC 不参与，直接返回 null。
     * @returns {object|null} 本回合结果
     */
    tickChara(g, c) {
      if (!c || (c.get(0) | 0) !== 1) return null;
      const type = c.get(140) | 0;
      if (!type) return null;
      // 0-GD：脱衣 / 行為 —— NPC 侧同样逐回合推进，完成段双方一起收尾
      if (Elona.Intimacy && Elona.Intimacy.manages(type)) {
        const left = c.get(141) | 0;
        if (left <= 0) {
          const r = Elona.Intimacy.finishFor(g, c, type);
          return { type, intimacy: r, finished: true };
        }
        const r = Elona.Intimacy.tickFor(g, c, type, left);
        c.set(141, Math.max(0, left - 1));
        return { type, left: left - 1, intimacy: r };
      }
      if (!Elona.Social || !Elona.Social.manages(type)) return null;
      const left = c.get(141) | 0;
      if (left <= 0) {
        const payload = c.rowActPayload || null;
        c.set(140, 0); c.set(141, 0); c.set(142, 0);
        c.rowActPayload = null;
        return Elona.Social.finishFor(g, c, type, payload);
      }
      const r = Elona.Social.tickFor(g, c, type, left);
      c.set(141, Math.max(0, left - 1));
      return { type, left: left - 1, social: r };
    },

    tickRowAct(g) {
      const p = g.player;
      if (!p || (p.hp | 0) <= 0) return null;
      const type = p.get(F_ROWACT) | 0;
      // 0-GV / 194534-194539 rowact_check：受击时置 var_58(143)=1，
      //   下一次推进就打断持续行动（3 = 睡眠不打断）
      if (type !== 0 && type !== 3 && (p.get(143) | 0) !== 0) {
        p.set(143, 0);
        p.set(F_ROWACT, 0);
        p.set(141, 0);
        p.set(142, 0);
        p.rowActPayload = null;
        if (typeof g.log === 'function') g.log('行动被打断了。');
        return { type, interrupted: true };
      }
      // 6 = 演奏（604779-604781 → *label_2912），逻辑全在 core/perform.js
      if (type === 6 && Elona.Perform && Elona.Perform.tick) {
        const r = Elona.Perform.tick(g);
        if (r) for (const m of (r.messages || [])) g.log(m);
        return r;
      }
      // 7 = 钓鱼（604655-604657 → *label_2940），逻辑全在 core/fishing.js
      if (type === 7 && Elona.Fishing && Elona.Fishing.tick) {
        const r = Elona.Fishing.tick(g);
        if (r) for (const m of (r.messages || [])) g.log(m);
        return r;
      }
      // 10 = 偷窃（604751-604776 → *label_2932 var_65(91)==105，0-CP）
      //   0-FY：同一个 10 号也用于 101 建设 / 104 训练（*label_2932 的其它分支）。
      //   这类 payload 带 campMode，跳过偷窃逻辑、落到下面的通用倒计时。
      if (type === 10 && !(g.rowActPayload && g.rowActPayload.campMode) && g.tickSteal) {
        const r = g.tickSteal();
        if (r && r.message) g.log(r.message);
        return r;
      }
      // 0-FZ：同一个 10 号还承载家具/设备行动（*label_2932 的其它 var_65(91) 分支）：
      //   14 伐採 / 103 采摘 / 104 训练 / 102 拉门。每回合效果在 core/camp.js，
      //   这里只播报，剩余回合仍交给下面的通用倒计时递减、到 0 走 completeRowAct。
      if (type === 10 && g.rowActPayload && g.rowActPayload.campMode
        && (p.get(F_ROWLEFT) | 0) > 0
        && Elona.Camp && Elona.Camp.rowactTick) {
        const cr = Elona.Camp.rowactTick(g, g.rowActPayload.campMode, g.rowActPayload);
        if (cr && cr.messages) for (const m of cr.messages) g.log(m);
      }
      // 13 = 充填（604692-604696 → *label_2917，0-EI）：剩余回合先 -1（604684），再判定蓄力完成
      if (type === 13 && Elona.BuffAct) {
        p.set(F_ROWLEFT, Math.max(0, (p.get(F_ROWLEFT) | 0) - 1));
        const r = Elona.BuffAct.chargeTick(g, p);
        if (r) return r;
      }
      // 15 = 説法（604783-604786 → *label_2916，0-EA）：逻辑在 core/preach.js
      if (type === 15 && Elona.Preach && Elona.Preach.tick) {
        const r = Elona.Preach.tick(g);
        if (r) return r;
      }
      // 17 = 舞蹈（604791-604794 → *label_2914，0-ED）：逻辑在 core/perform.js
      if (type === 17 && Elona.Perform && Elona.Perform.danceTick) {
        const r = Elona.Perform.danceTick(g);
        if (r) return r;
      }
      // 25 = 写作（350119 → *label_2913，0-DN）：逻辑在 core/writing.js
      if (type === 25 && Elona.Writing && Elona.Writing.writeTick) {
        const r = Elona.Writing.writeTick(g);
        if (r) {
          if (r.finished) g.log('你写完了。');
          else if (r.produced) g.log('你写好了一份稿件。');
        }
        return r;
      }
      // 107 / 108 = 收容所劳动（358394-358425 → *label_2932 var_65(91)==107/108，0-DB）
      if ((type === 107 || type === 108) && Elona.Camp && Elona.Camp.workTick) {
        const left = p.get(F_ROWLEFT) | 0;
        if (left <= 0) {
          // 311698-311706：结束时提示当前劳动能量
          const st = Elona.Camp.readState(g);
          g.log(`あなたは労働を終えた。[現在の労働エナジー：${st ? st.toilEnergy : 0}]`
            + `（你结束了劳动。当前劳动能量 ${st ? st.toilEnergy : 0}）`);
          p.set(F_ROWACT, 0); p.set(F_ROWLEFT, 0); p.set(F_ROWARG, 0);
          return { finished: true, type };
        }
        const r = Elona.Camp.workTick(g, type);
        p.set(F_ROWLEFT, left - 1);
        return { type, left: left - 1, toilEnergy: r ? r.toilEnergy : 0 };
      }
      // 0-GC：特技型持续行动（19-23 社交 / 33 応援 / 30·31 跳跃系 / 16·18 分食）
      //   源码 604709-604729 / 604745-604753 的 gosub 分派，逻辑在 core/social.js。
      if ((type >= 19 && type <= 23) || type === 33 || type === 30 || type === 31
        || type === 16 || type === 18) {
        if (Elona.Social) {
          const sr = Elona.Social.tick(g, type, g.rowActPayload);
          if (sr) {
            p.set(F_ROWLEFT, Math.max(0, (p.get(F_ROWLEFT) | 0) - 1));
            return { type, left: p.get(F_ROWLEFT) | 0, social: sr };
          }
        }
      }
      // 0-GD：脱衣 / 行為（*label_2929/2930/2931）—— 成对行动，完成段在
      //   core/intimacy.js 内部收尾（双方同时 rowactend），不走通用倒计时。
      if ((type === 11 || type === 24 || type === 32) && Elona.Intimacy) {
        const ir = Elona.Intimacy.tick(g, type, g.rowActPayload);
        if (ir && ir.done) return { finished: true, type, result: ir };
        if (ir) {
          p.set(F_ROWLEFT, Math.max(0, (p.get(F_ROWLEFT) | 0) - 1));
          return { type, left: p.get(F_ROWLEFT) | 0, intimacy: ir };
        }
      }
      // 0-FX：通用倒计时 —— 上表 owner='generic' 的活动（读书/采集/挖矿/调合/
      //   打工/乞讨/NPC 特技…）都走这里。left 减到 0 才把控制权交给
      //   Game.completeRowAct 做完成结算；中途被 interrupt() 清掉就不会到达。
      if (type !== 1 && type !== 3 && type !== 4 && type !== 5 && type !== 9 && ROWACT_DEFS[type]) {
        const left = p.get(F_ROWLEFT) | 0;
        if (left <= 0) {
          const payload = g.rowActPayload || null;
          p.set(F_ROWACT, 0); p.set(F_ROWLEFT, 0); p.set(F_ROWARG, 0);
          g.rowActPayload = null;
          const done = g.completeRowAct ? g.completeRowAct(type, payload) : null;
          return { finished: true, type, result: done };
        }
        // 0-GB：打工 26-28 / 乞讨 29 的每回合判定（*label_2927 / *label_2915）。
        //   只有 left > 0 才会走到这里；Work.tick 返回 interrupted 时直接收尾，
        //   避免下面的通用倒计时把已经清掉的 var_58(141) 又写回去。
        if (type >= 26 && type <= 29 && Elona.Work && Elona.Work.tick) {
          const wr = Elona.Work.tick(g, type, g.rowActPayload);
          if (wr && wr.interrupted) {
            return { interrupted: true, type, reason: wr.reason || 'work' };
          }
        }
        // 0-FY：持续行动的每回合演出。
        //   313032-313045（*label_2942/2943）每 5 回合一次「*ざくっ*」，
        //   281760-281769（*label_2659）调合每回合 1/30「*こねこね*」。
        if ((type === 5 || type === 8) && left % 5 === 0 && g.log) {
          const fx = [' *ざくっ* ', ' *カキン* ', ' *ごつっ* ', ' *じゃり* ', ' *♪* '];
          g.log(fx[g.rng ? g.rng.rnd(fx.length) : 0]);
        }
        if (type === 12 && g.log && g.rng && g.rng.rnd(30) === 0) {
          if (g.txtef) g.txtef(4);
          g.log(g.rng.rnd(2) === 0 ? ' *こねこね* ' : ' *トントン* ');
        }
        // 0-FY：*label_2947 期间每回合都要走一次 *label_2217（313770-313813），
        //   掷失败则 rowactend + 消耗一页，本次阅读不做完成结算。
        if (type === 2 && g.tickReading) {
          const rr = g.tickReading(g.rowActPayload);
          if (rr && rr.failed) {
            p.set(F_ROWACT, 0); p.set(F_ROWLEFT, 0); p.set(F_ROWARG, 0);
            g.rowActPayload = null;
            return { interrupted: true, type, reason: rr.reason || 'reading-failed' };
          }
        }
        p.set(F_ROWLEFT, left - 1);
        return { type, left: left - 1 };
      }
      // 0-Z9g：rowact 3（moving）是世界地图移动，由 Game.worldMove 的旅行循环驱动，
      //   不再走 advanceRowAct；这里只剩休息（4）、挖墙（5）与探索（9）。
      if (type !== 4 && type !== 5 && type !== 9) return null;   // 1=进食由 advanceEating 处理
      const left = (p.get(F_ROWLEFT) | 0);

      // 313126-313180 / 313487-313505：挖墙（rowact 5）。
      //   源码顺序是「先 var_58(141)--，再 gosub *label_2943」，所以这里也先减再判。
      if (type === 5) return this.tickDig(g, p, left);

      if (left <= 0) {
        if (type === 4) {
          // 312396-312416：困意 `var_65(90)` >= 30 时 50%、>= 50 时必定「そのまま眠りにおちた」
          const sleepy = g.getV65(90) | 0;
          const asleep = sleepy >= 50 || (sleepy >= 30 && (g.rng ? g.rng.rnd(2) === 0 : false));
          if (asleep) {
            g.log('你就这样睡着了……');                       // 312410
            p.set(F_ROWACT, 0); p.set(F_ROWLEFT, 0); p.set(F_ROWARG, 0);
            return { finished: true, type, slept: this.finishSleep(g, -1) };
          }
          g.log('你结束了休息。');                             // 312421
        } else if (type === 9) this.finishDig(g, p);
        p.set(F_ROWACT, 0); p.set(F_ROWLEFT, 0); p.set(F_ROWARG, 0);
        return { finished: true, type };
      }

      if (type === 4) {
        // 312375-312394：休息的每回合结算。原版**没有**「敌人靠近就中断」的检查
        // （被打了会被 0-GP 的受击副作用打断），这里照抄不再推断。
        for (const c of g.charas) {
          if (!c || (c.get(0) | 0) !== 1) continue;
          let s = c.get(60) | 0;
          if (s > 0) {
            s -= 2;
            if (s === 100 || s === 99) s = 0;
            c.set(60, s);
          }
          if (Elona.Status) {
            if (left % 2 === 0) Elona.Status.healsp(c, 1);        // var_58(141) \ 2 == 0
            if (left % 3 === 0) {                                // var_58(141) \ 3 == 0
              Elona.Status.healhp(c, 1);
              Elona.Status.healmp(c, 1);
            }
          }
        }
      } else if (type === 9) {
        // 【遗留】rowact 9 是 313008 的「探索」，本项目当前没有入口设置它
        //   （挖墙已改回 rowact 5）。保留这段只为兼容旧存档里的 140=9。
        //   拟声条件按源码 `var_58(26) \ 5 == 0` 用角色回合计数，不再用剩余回合。
        if ((p.get(26) | 0) % 5 === 0) g.log(['*咔嘧*', '*砰*', '*咔嚓*', '*沙沙*'][g.rng.rnd(4)]);
      }
      p.set(F_ROWLEFT, left - 1);
      return { type, left: left - 1 };
    },

    /**
     * 【已移出】*label_2937 不是「打盹」而是**大地图移动**（var_366(3) = moving，
     *   `var_58(140) = 3`）。原来这里实现的 `startSleep` 其实抄的是旅行回合数公式，
     *   且没有任何调用者。0-Z9g 起该公式搬到 `core/travel.js` 的
     *   `planTurns()` / `travelTurnTick()`，由 `Game.worldMove` 驱动，这里不再保留副本。
     */

    /** 脚下地块的 feat 号（原版 `var_704(x, y, 0)`） */
    cellFeat(g, x, y) {
      const M = Elona.MapFeat;
      if (!M || !g.map || !g.map.inBounds(x, y)) return 0;
      try {
        const f = M.read(g, x, y);
        return (f && (f.id | 0)) || 0;
      } catch (e) { return 0; }
    },

    /**
     * 起床结算 —— *label_2935（311809-312226）。
     *   1) 311810-311818：地图 13 / (81 且 var_65(22)==5) 时「想起了重要的事」，睡不成；
     *   2) 311845-311883：全体清状态（250..259 / 445）、HP/MP/SP 回满、healcon 12、healsan 10、拒食症计数递减；
     *   3) 311886-311893：睡 7 + rnd(4) 小时，持有寝具 1094 时为 8；
     *   4) 311947-311949：醒来减少饱腹 1500/(耐饥 feat+1)、水分 750；
     *   5) 311991-312218：有床且床的 `f[25]`（品質 0..200）>0 → 睡眠点数换算潜在能力成长，否则「まあまあの目覚めだ」。
     * @param {object} g
     * @param {number} [bedIdx] 床物品下标；缺省 / -1 = 没有床（原版 `var_58(142,0) == -1`）
     */
    finishSleep(g, bedIdx) {
      const p = g.player;
      const rnd = (n) => (g.rng ? g.rng.rnd(Math.max(1, n | 0)) : 0);
      const S = Elona.Stats;
      // 311810-311818
      const mapId = g.getV65(20) | 0;
      if (mapId === 13 || (mapId === 81 && (g.getV65(22) | 0) === 5)) {
        g.log('但是，你想起了重要的事情，跳了起来。');
        g.setV65(98, 0);
        if (p) { p.set(F_ROWACT, 0); p.set(F_ROWLEFT, 0); p.set(F_ROWARG, 0); }
        return { ok: false, reason: 'urgent' };
      }
      // 311820-311822：附魔 56 的起床神谕。
      if (p && (g.getV65(185) | 0) && Elona.Faith && Elona.Faith.godMessage) {
        Elona.Faith.godMessage(g, p, 10);
      }
      for (const c of (g.charas || [])) {
        if (!c || (c.get(0) | 0) === 0) continue;
        for (let i = 250; i <= 259; i++) c.set(i, 0);
        c.set(445, 0);
        c.hp = Math.max(1, c.hpMax | 0);
        c.mp = Math.max(0, c.mpMax | 0);
        c.set(55, c.get(56) | 0);
        c.set(52, c.get(53) | 0);
        if (Elona.Status) {
          if (Elona.Status.healcon) Elona.Status.healcon(c, 12, 7 + rnd(7));
          if (Elona.Status.healsan) Elona.Status.healsan(c, 10);
          // 311866-311876：拒食症时呕吐计数 93 减 rnd(5)+1，否则减 rnd(2)+1；
          // 减到 <=0 时 cure_anorexia（清 cbit 986）并把计数归零。
          const sick = Elona.Status.cbit ? !!Elona.Status.cbit(c, 986) : false;
          const v93 = (c.get(93) | 0) - (sick ? (rnd(5) + 1) : (rnd(2) + 1));
          c.set(93, v93);
          if (v93 <= 0) {
            if (Elona.Status.cureAnorexia) Elona.Status.cureAnorexia(g, c);
            c.set(93, 0);
          }
          // 311877-311879：睡醒后「大妖精吐种子」的许可位 cbit 974 重新置位
          //   （条件：`cbit(21)` 神仆 / 物种 354 / 物种 261 大妖精）。
          if (Elona.Status.cbitmod
            && (Elona.Status.cbit(c, 21) || (c.get(27) | 0) === 354 || (c.get(27) | 0) === 261)) {
            Elona.Status.cbitmod(c, 974, 1);
          }
        }
      }
      if (Elona.Companion && Elona.Companion.onWake) Elona.Companion.onWake(g);
      else if (p) p.set(433, 10);
      // 时间推进（311886-311896）—— var_2395 = 7 + rnd(4)；持有寝具（1094）时为 8
      let hours = 7 + rnd(4);
      const hasBedding = !!(g.player && (g.player.inv || []).some((it) => it && (it.f[0] | 0) > 0 && (it.id | 0) === 1094));
      if (hasBedding) hours = 8;
      if (g.advanceHours) g.advanceHours(hours);
      else for (let i = 0; i < hours; i++) if (g.advanceClock) g.advanceClock();
      // 312238-312242：醒了 —— `var_65(250+56) = 0`（不再处于睡梦中），
      //   `var_65(250+376) = 当前绝对小时`（睡眠解锁时刻）。`ibit(7)` 物品的
      //   `f[33]`（必须先睡一觉）就是拿它比较的（348781），所以「睡前用过的」
      //   物品在这里解锁。
      if ((g.getV65(306) | 0) === 100) g.setV65(306, 0);
      if (g.nowHours && g.setV65) g.setV65(626, g.nowHours() | 0);
      if (p) { p.set(F_ROWACT, 0); p.set(F_ROWLEFT, 0); p.set(F_ROWARG, 0); }
      // 311919-311945：若与已婚配偶留下遗传因子（var_65(98)!=0 且同伴存在 cbit(962)==1），
      //   醒来时生成新的遗传因子（*label_2859 → Heirloom.save），清 cbit 962，双向 gain_iden。
      if ((g.getV65(98) | 0) !== 0) {
        let spouse = null;
        const list = g.charas || [];
        for (let i = 1; i < Math.min(16, list.length); i++) {
          const c = list[i];
          if (!c || (c.get(0) | 0) !== 1) continue;
          if (Elona.Status && Elona.Status.cbit && (Elona.Status.cbit(c, 962) | 0) === 1) {
            spouse = c;
            break;
          }
        }
        if (spouse) {
          if (Elona.Status && Elona.Status.cbitmod) Elona.Status.cbitmod(spouse, 962, 0);
          if (Elona.Heirloom && Elona.Heirloom.save) Elona.Heirloom.save(g);
          if (Elona.Birth && Elona.Birth.gainIden) {
            try {
              Elona.Birth.gainIden(g, spouse, p, 20);
              Elona.Birth.gainIden(g, p, spouse, 20);
            } catch (e) { /* noop */ }
          }
          const spName = typeof spouse.name === 'function'
            ? (spouse.name('zh') || spouse.name('en') || '配偶')
            : (spouse.name || '配偶');
          g.log(`你与 ${spName} 共度了热情的一夜。生成了新的遗传因子。`);
        }
        g.setV65(98, 0);
      }
      // 311947-311949：醒来后的饱腹 / 水分消耗
      if (p) {
        p.set(22, (p.get(22) | 0) - idiv(1500, (p.get(158) | 0) + 1));
        p.set(446, (p.get(446) | 0) - idiv(1500, 2));
      }
      g.log(`睡了 ${hours} 小时。你感到神清气爽。`);
      // 311990-312000：`var_65(250+427)` 累计睡眠次数，满 3 次 → 命运信标完成度 +1
      if (Elona.Daily && Elona.Daily.onSleep) Elona.Daily.onSleep(g);
      // 311991-312026：床的品質 → 睡眠点数（var_65(92)）
      const bed = (p && bedIdx !== undefined && bedIdx !== null && bedIdx >= 0) ? p.inv[bedIdx] : null;
      const quality = bed ? (bed.f[25] | 0) : 0;
      if (!quality) {
        // 312011-312021：没有床（或床已失效）→「まあまあの目覚めだ」，累计次数上限 9
        g.log('醒来时感觉一般。');
        g.setV65(635, Math.min(9, (g.getV65(635) | 0) + 1));
        return { ok: true, hours, quality: 0 };
      }
      // 312022-312226：潜在能力成长
      let points = idiv(g.getV65(92) | 0, 100) * quality;   // 312025-312026
      const total = points;
      let mainGain = 0, skillGain = 0;
      const list = (g.charas && g.charas.length) ? g.charas : (p ? [p] : []);
      for (let i = 0; i < Math.min(16, list.length); i++) {
        const c = list[i];
        if (!c || !c.get || (c.get(0) | 0) !== 1 || !S) continue;
        // 312035-312039：8 项主能力（10..17）的潜力合计 /6，钳制 10..1000；三次方 /10 = 每次成长所需点数
        let sum = 0;
        for (let s = 10; s <= 17; s++) sum += limit(S.sorg(c, s), 1, 300);
        const base = limit(idiv(sum, 6), 10, 1000);
        const need = Math.max(1, idiv(base * base * base, 10));
        let times = 0;
        while (points >= need && times < 50) {
          points -= need;
          S.modGrowth(c, 10 + rnd(8), c, 3, g);            // 312061
          times++;
          if (i === 0) mainGain += 3;
        }
        // 312175-312194：成长次数（1..10）次，每次把全部已知技能（100..301）潜力 +2
        const n = limit(times, 1, 10);
        for (let k = 0; k < n; k++) {
          for (let s = 100; s <= 301; s++) {
            if (S.sorg(c, s) === 0) continue;
            S.modGrowth(c, s, c, 2, g);
            if (i === 0) skillGain += 2;
          }
        }
      }
      g.setV65(92, 0);
      g.setV65(635, 0);                                    // 312218
      if (g.txtef) g.txtef(2);
      g.log(`睡得很舒服。潜在能力提升了（主能力 ${mainGain}%／技能 ${skillGain}%）。`);
      // 312238-312361：起床后的强制事件链与「相遇纪念日」判定。
      const RE = Elona.RandomEvent;
      const wake = RE ? (RE.onWake ? RE.onWake(g) : { events: RE.wakeChain(g) }) : null;
      if (wake) {
        for (const msg of (wake.messages || [])) g.log(msg);
        if (wake.anniversary) g.log('「今天，对我们来说是个特别的日子吧？」');
      }
      return { ok: true, hours, quality, points: total, mainGain, skillGain, wake };
    },

    /**
     * 在床上睡（使用床 / 寝具）—— 311707-311713：`あなたは眠り込んだ。` → gosub *label_2935。
     * 原版的「寝る仕度」(rowact 10) 在这一步之前，本项目直接进入结算。
     * @param {object} g
     * @param {number} idx 床物品下标
     */
    sleepInBed(g, idx) {
      const p = g.player;
      if (!p) return { ok: false };
      if ((p.get(F_ROWACT) | 0) !== 0) {
        g.log('你正在做别的事情。');
        return { ok: false, reason: 'busy' };
      }
      g.log('你钻进了被窝，沉沉地睡去。');
      // 248082：进入睡梦时 `var_65(250+56) = 100`，醒来由 312240 清 0。
      //   `ibit(7)` 物品在睡梦中使用会把冷却强制推满（348767-348774）。
      g.setV65(306, 100);
      return this.finishSleep(g, idx);
    },

    /**
     * 收容所劳动（358394-358425 → *label_2932 var_65(91)==107/108）。
     * 使用劳动器具（1294 奴隷グルグル / 1293 奴隷バタバタ）在收容所内积累劳动能量。
     * @param {number} itemId 1294 / 1293
     */
    startWork(g, itemId) {
      if (!Elona.Camp || !Elona.Camp.workWithTool) return { ok: false };
      const r = Elona.Camp.workWithTool(g, itemId);
      if (!r.ok) { if (r.message) g.log(r.message); return r; }
      const p = g.player;
      p.set(F_ROWACT, r.mode);
      p.set(F_ROWLEFT, r.turns);
      p.set(F_ROWARG, r.mode);
      g.log(r.message);
      g.endTurn();
      return { ok: true, started: true, mode: r.mode, turns: r.turns };
    },

    /**
     * 挖墙的每回合结算（313153-313180 / 313487-313505）。
     *
     * 源码顺序：`var_58(141)--`（604654）→ `gosub *label_2943`（604661）。
     *   · 141 > 0：`rnd(5)==0` → `dmgsp 1`；`var_2413++`（已挖回合数）；
     *     硬墙 `attr(0)==6` 用 `rnd(12000) < 筋力 + 採掘×10`，否则 `rnd(1500)`；
     *     且 `var_2413 <= 20 - 採掘/2`（硬墙 `30 - 採掘/2`）时强制不穿。
     *   · 141 == 0：放弃（「背中が痛い…掘るのを諦めた。」）。
     *   · 未挖穿：`var_58(26) \ 5 == 0` 时输出拟声。
     */
    tickDig(g, p, left) {
      const newLeft = (left | 0) - 1;
      if (newLeft <= 0) {
        // 313499-313505
        g.log('你挖得腰酸背痛……放弃了挖掘。');
        p.set(F_ROWACT, 0); p.set(F_ROWLEFT, 0); p.set(F_ROWARG, 0);
        return { finished: true, type: 5, gaveUp: true };
      }
      p.set(F_ROWLEFT, newLeft);
      const turns = 40 - newLeft;                 // var_2413：已经挖了几回合

      // 313154-313156：挖掘的体力消耗（1/5 概率 SP -1）
      if (g.rng && g.rng.rnd(5) === 0 && Elona.Status && Elona.Status.dmgsp) {
        try { Elona.Status.dmgsp(p, 1); } catch (e) { /* 表现层失败不影响挖掘 */ }
      }

      const arg = p.get(F_ROWARG) | 0;
      const tx = arg % 1000, ty = idiv(arg, 1000);
      if (!g.map || !g.map.inBounds(tx, ty)) {
        p.set(F_ROWACT, 0); p.set(F_ROWLEFT, 0); p.set(F_ROWARG, 0);
        return { finished: true, type: 5, reason: 'gone' };
      }
      const tile = g.map.cell(tx, ty)[0] | 0;
      const hard = (g.map.attr(tile, 0) | 0) === 6;            // var_593(0, tile) == 6
      const str = p.get(10) | 0;                               // 筋力 var_82(10)
      const mining = p.skill(163) | 0;                         // 採掘 var_82(163)
      const power = str + mining * 10;

      let broke;
      let guard;
      if (hard) {
        broke = (g.rng.rnd(12000) < power);                    // 313160
        guard = 30 - idiv(mining, 2);                          // 313163
      } else {
        broke = (g.rng.rnd(1500) < power);                     // 313171
        guard = 20 - idiv(mining, 2);                          // 313174
      }
      if (guard > 0 && turns <= guard) broke = false;           // 313164-313168 / 313175-313179

      if (broke) {
        const r = this.finishDig(g, p);
        p.set(F_ROWACT, 0); p.set(F_ROWLEFT, 0); p.set(F_ROWARG, 0);
        return { finished: true, type: 5, broke: true, turns, result: r };
      }

      // 313487-313495：还没挖穿，每 5 个自身回合一声拟声
      if ((p.get(26) | 0) % 5 === 0 && g.log) {
        const fx = [' *咔嘧* ', ' *哐* ', ' *咚* ', ' *沙沙* ', ' *♪* '];
        g.log(fx[g.rng ? g.rng.rnd(fx.length) : 0]);
      }
      return { type: 5, left: newLeft, turns };
    },

    /**
     * 挖墙完成结算（rowact 5 挖穿 → 313414-313484）。
     */
    finishDig(g, p) {
      const arg = p.get(F_ROWARG) | 0;
      const tx = arg % 1000, ty = idiv(arg, 1000);
      if (!g.map.inBounds(tx, ty)) return { ok: false };
      const cell = g.map.cell(tx, ty);
      if ((g.map.attr(cell[0], 7) & 4) === 0) return { ok: false };
      // 313414-313419：格子上的 feat（如 22 = 采集点）先结算
      if (Elona.MapFeat && Elona.MapFeat.read) {
        try {
          const f = Elona.MapFeat.read(g, tx, ty);
          if (f && (f.id | 0) === 22 && Elona.MapFeat.onMineWall) {
            Elona.MapFeat.onMineWall(g, tx, ty);
          }
        } catch (e) { /* feat 表缺失时跳过 */ }
      }
      // 挖穿：改成默认地面 var_1471（313420：var_704(x,y,0) = var_1471）
      cell[0] = Elona.MapTileset ? Elona.MapTileset.hiddenGround(g) : 33;
      g.refreshGroundCell(tx, ty);
      // 0-ZA1：313436-313446 —— 碎片 + snd 45 + 「壁を掘り終えた。」
      if (Elona.Blood && Elona.Blood.frag) {
        try { Elona.Blood.frag(g, tx, ty, 2); } catch (e) { /* 表现层失败不影响挖掘 */ }
      }
      if (typeof g.playSnd === 'function') { try { g.playSnd(45); } catch (e) { /* 无声卡 */ } }
      g.log('你挖穿了墙壁。');                 // 313446：只有这一条（「壁を掘り終えた。」）

      // 313448-313458：`var_65(250+0) == 2 & var_65(20) == 7` 时改为掉 208（尸体），
      //   并把 var_65(250+0) 推到 3 —— 这是「矿工的遗骸」类一次性事件。
      let special = false;
      if ((g.getV65 ? (g.getV65(250) | 0) : 0) === 2 && (g.getV65 ? (g.getV65(20) | 0) : 0) === 7) {
        special = true;
        try {
          const it = Elona.ItemDB.createItem(208, 1, g.rng);
          if (it) {
            it.f[17] = -1;                                  // 313451：var_99(17) = -1
            if (Elona.Loot && Elona.Loot.dropGround) Elona.Loot.dropGround(g, it, tx, ty);
            else if (g.groundItems) g.groundItems.push(it);
          }
        } catch (e) { /* 物品表缺失 */ }
        if (g.setV65) g.setV65(250, 3);
        g.log('你在碎石堆里发现了什么东西。');
      }

      // 313482：`var_65(250+46)++` —— 挖掘计数（无论有没有掉东西都加）
      if (g.setV65 && g.getV65) g.setV65(296, (g.getV65(296) | 0) + 1);
      // 313483 `gosub *label_2152` → `skillexp 163, 0, 100`（163 = 採掘）
      if (Elona.Stats && Elona.Stats.skillExp) {
        Elona.Stats.skillExp(p, 163, p.index, 100, 0, 0, g);
      }
      // 313459-313481：按地城类型（var_126(6)）分表的挖墙掉落
      let drop = null;
      if (!special && Elona.DungeonFx && Elona.DungeonFx.digDrop) {
        try { drop = Elona.DungeonFx.digDrop(g, tx, ty); } catch (_) { drop = null; }
        if (drop && drop.item) g.log('从碎石堆里找到了什么东西。');
      }
      return { ok: true, x: tx, y: ty, drop, special };
    },

    /**
     * 313055-313092：埋藏物挖出后的收获 —— 622 小徽章 2+rnd(3) 枚、55 ×(1+rnd(3))、
     *   54 金币 rnd(10000)+2000、1/100 概率 290；再按 calcobjlv(玩家等级+10)、
     *   calcfixlv(3)（第 1 件强制定 var_641=5 奇迹品质）且 var_678=2 掷 4 件随机物品
     *   （var_1513 类别表 → `ItemDB.create`）。
     */
    spawnDigLoot(g, p, wx, wy) {
      const lx = wx !== undefined ? (wx | 0) : (p.x | 0);
      const ly = wy !== undefined ? (wy | 0) : (p.y | 0);
      const onWorld = !!(g.worldMap && typeof g.worldMap === 'object');
      const wid = onWorld ? ((g.getV65 ? (g.getV65(850) | 0) : 0) || 4) : 0;
      const place = (it) => {
        if (!it) return null;
        it.f[5] = lx; it.f[6] = ly; it.f[21] = -1;
        if (onWorld) it._worldId = wid;
        if (g.groundItems) {
          g.groundItems.push(it);
          if (!onWorld && g.refreshGroundCell) g.refreshGroundCell(lx, ly);
        }
        return it;
      };
      const drop = (id, count) => {
        try {
          return place(Elona.ItemDB.createItem(id, count | 0, g.rng));
        } catch (e) { return null; }
      };
      drop(622, 2 + g.rng.rnd(3));
      drop(55, 1 + g.rng.rnd(3));
      drop(54, g.rng.rnd(10000) + 2000);
      if (g.rng.rnd(100) === 0) drop(290, 1);
      // 222063：var_1513 随机装备/道具大类表（313080）
      const CATS_1513 = [10000, 24000, 12000, 16000, 20000, 19000, 18000, 22000, 14000, 32000, 34000, 54000, 59000];
      for (let k = 0; k < 4; k++) {
        try {
          const baseLv = (p.get(38) | 0) + 10;
          const level = Elona.ItemDB.calcObjLv ? Elona.ItemDB.calcObjLv(baseLv, g) : baseLv;
          // 313078-313082：`flt calcobjlv(...), calcfixlv(3)` 每件都掷一次品质，
          //   随后 cnt==0 才把 var_641 覆盖成 5（奇迹）
          let fix = Elona.ItemDB.calcFixLv ? Elona.ItemDB.calcFixLv(3, g) : 3;
          if (k === 0) fix = 5;
          const t638 = CATS_1513[g.rng.rnd(CATS_1513.length)];
          // 313074 的 `var_678 = 2` 在第一次 itemcreate 内部就被清零（28225），
          //   所以只有第 1 件享受「保底 12 条随机附魔」。
          const it = Elona.ItemDB.create(g, { level, fix, t638, var678: k === 0 ? 2 : 0 });
          place(it);
        } catch (e) { /* 生成失败不阻断 */ }
      }
      g.log('有什么东西滚到了脚下。');                              // 313087
    },

    // ======================================================================
    // h —— 跳跃（*label_2842，300577-3006xx）
    // ======================================================================
    /**
     * 【已确认】**只朝面朝方向跳 2 格**（300591-300606 按 var_58(83) 计算目标格）。
     * 【已确认】世界地图上不可用（300578）。
     * 【已确认】目标格用 cell_check 判定，受阻则失败（300609+）。
     */
    hijump(g) {
      if (this.onWorldMap(g)) { g.log('在世界地图上无法跳跃。'); return { ok: false }; }
      if (this.busy(g)) return { ok: false };
      const p = g.player;
      const FACE = [[0, -1], [1, 0], [-1, 0], [0, 1]];
      const d = FACE[g.facing | 0] || [0, 1];
      const tx = p.x + d[0] * 2, ty = p.y + d[1] * 2;
      if (!g.map.inBounds(tx, ty) || !g.map.walkable(tx, ty)) {
        g.log('那里跳不过去。');
        return { ok: false, reason: 'blocked' };
      }
      p.x = tx; p.y = ty;
      g.syncCharaCells();
      g.log('你轻巧地跳了过去。');
      g.onEnterCell(p, tx, ty);
      g.endTurn();
      return { ok: true, x: tx, y: ty };
    },

    // ======================================================================
    // C —— 关门（*label_3004）
    // ======================================================================
    /** 【已确认】label_3004 = MapFeat.closeDoor（足元/面前的开着门）。 */
    closeDoor(g, dx, dy) {
      const M = Elona.MapFeat;
      if (!M) return { ok: false };
      const p = g.player;
      // 0-EO：原版 345579「何を閉める？」→ `*label_2893` 选一格关门。
      //   给了方向就只关那一格；没给则沿用旧行为（脚下 → 面前）。
      if (typeof dx === 'number' && typeof dy === 'number') {
        const tx = p.x + (dx | 0), ty = p.y + (dy | 0);
        if (!g.map.inBounds(tx, ty)) { g.log('那里没有门。'); return { ok: false, reason: 'no-door' }; }
        const dd = M.read(g, tx, ty);
        if (dd.type !== M.TYPE.DOOR_OPEN) { g.log('那里没有开着的门。'); return { ok: false, reason: 'no-door' }; }
        const rr = M.closeDoor(g, p, tx, ty);
        g.log(rr.ok ? '你关上了门。' : '有什么挡住了，门关不上。');
        if (rr.ok) g.endTurn();
        return rr;
      }
      const here = M.read(g, p.x, p.y);
      if (here.type === M.TYPE.DOOR_OPEN) {
        const r = M.closeDoor(g, p, p.x, p.y);
        g.log(r.ok ? '你关上了门。' : '有什么挡住了，门关不上。');
        if (r.ok) g.endTurn();
        return r;
      }
      const f = this.frontCell(g);
      const ff = M.read(g, f.x, f.y);
      if (ff.type === M.TYPE.DOOR_OPEN) {
        const r = M.closeDoor(g, p, f.x, f.y);
        g.log(r.ok ? '你关上了门。' : '有什么挡住了，门关不上。');
        if (r.ok) g.endTurn();
        return r;
      }
      g.log('附近没有开着的门。');
      return { ok: false, reason: 'no-door' };
    },

    // ======================================================================
    // I —— 整理堆叠（*label_2747，289222-289261）
    // ======================================================================
    /**
     * 【已确认】原版先问 y/n（289226「同じアイテムを、鮮度や価値の低いほうにあわせてまとめる？」），
     * 再 `repeat` 遍历背包并调用 `item_stack 0, cnt, 1`（289243-289258）。
     * 视图层注入 `Elona.itemStackConfirm(g, done)`；无视图环境（测试）直接执行。
     * @param {{confirmed?:boolean}} [opts]
     */
    itemStack(g, opts) {
      const p = g.player;
      if (!Elona.ItemDB || !Elona.ItemDB.stack) return { ok: false };
      if (!(opts && opts.confirmed) && typeof Elona.itemStackConfirm === 'function') {
        Elona.itemStackConfirm(g, (yes) => { if (yes) this.itemStack(g, { confirmed: true }); });
        return { ok: true, pending: true, request: 'confirm', merged: 0 };
      }
      let merged = 0;
      for (let i = 0; i < p.inv.length; i++) {
        const it = p.inv[i];
        if (!it || (it.f[0] | 0) <= 0) continue;
        // item_stack 返回合并到的下标，-1 表示未合并（不能用真假判断！）
        if (Elona.ItemDB.stack(p, i) >= 0) merged++;
      }
      g.log(merged ? `你整理了物品，合并了 ${merged} 组。` : '没有可以合并的物品。');
      // 289261 `goto *label_4363`（605329）—— 整理背包不消耗回合。
      return { ok: true, merged };
    },

    // ======================================================================
    // p —— 祈祷（*label_2976）
    // ======================================================================
    /**
     * *label_2976（341861-341870）：
     *   item_find 60002 → 找到且祭坛神 != 信仰 → *label_2609（画面，由 UI 打开）
     *   否则 → *label_2613（祈祷；**没有祭坛也可以祈祷**）
     */
    pray(g) {
      const F = Elona.Faith;
      const p = g.player;
      if (!F) {
        g.log('你向神祈祷。');
        g.endTurn();
        return { ok: false, reason: 'no-faith-module' };
      }
      const altar = F.altarAt ? F.altarAt(g, p.x, p.y) : null;
      const faith = p.get(F.F_GOD) | 0;
      if (altar && ((altar.f[25] | 0) !== faith)) {
        // 祭坛画面（*label_2609）由 UI 打开，这里只报告「需要选择」
        return {
          ok: true, needMenu: true, god: altar.f[25] | 0, faith,
          message: faith === 0
            ? `要信仰 ${F.name(altar.f[25] | 0)} 吗？`
            : `要改宗到 ${F.name(altar.f[25] | 0)} 吗？（现在的神会震怒）`,
        };
      }
      const r = F.pray(g, p);
      for (const m of (r.messages || [])) g.log(m);
      if (!r.ok && r.message) g.log(r.message);
      if (r.ok) g.endTurn();
      return r;
    },

    // ======================================================================
    // * —— 手动选择目标（*label_2670，var_2188=1）
    // ======================================================================
    /**
     * 【已确认】主循环在 key_target 分支设置 var_2188=1 后 gosub *label_2670
     *   （目标选择光标）。本实现改为「循环切换锁定目标」，并把结果写入
     *   g.manualTarget，供 f（射击）/ T（投掷）使用。
     */
    manualTarget(g) {
      const list = this.visibleCharas(g, 20).filter((t) => this.isHostile(t.chara));
      if (!list.length) {
        g.log('视野内没有可以锁定的目标。');
        return { ok: false, targets: [] };
      }
      const cur = g.manualTarget;
      let idx = cur ? list.findIndex((t) => t.chara === cur) : -1;
      idx = (idx + 1) % list.length;
      g.manualTarget = list[idx].chara;
      const t = g.manualTarget;
      g.log(`锁定目标：${t.name}（距离 ${list[idx].dist}，HP ${t.hp}/${t.hpMax}）。`);
      return { ok: true, target: t, index: idx, total: list.length };
    },

    /** 射击：优先使用手动锁定的目标（否则退回最近敌人） */
    fire(g) {
      const t = g.manualTarget;
      if (t && (t.get(0) | 0) === 1 && (t.hp | 0) > 0) {
        const d = Math.max(Math.abs(t.x - g.player.x), Math.abs(t.y - g.player.y));
        if (d > 20) { g.log(`${t.name} 已经不在射程内。`); g.manualTarget = null; return g.fireAtNearest(); }
        return g.fireAtTarget ? g.fireAtTarget(t) : g.fireAtNearest();
      }
      return g.fireAtNearest();
    },

    // ======================================================================
    // g —— 拾取（*label_2819，295890-296063）
    // ======================================================================
    /**
     * 【0-DF 修正】g 键**只拾取无主物品**，对有主物品只提示「那不是你的东西」。
     *
     * 源码 296070-296088：
     *   `if ( var_99(21, var_579) > 0 & var_99(21, var_579) < 3 | var_99(21, var_579) == 5 ) {`
     *     var_99(21) == 2 → 「それは持ち運べない。」（不能搬运）
     *     var_99(21) == 1 / 5 → 「それはあなたの物ではない。」/「盗むなんてとんでもない。」/
     *                           「それは拾えない。」（三选一的随机文案）
     *     `gosub *label_2104 : goto *label_4363` —— 取消行动，**不消耗回合**
     * 偷窃（rowact 10）在源码里只能由 a 键能力窗口的「盗む」发动（311077 起），
     * 0-CI 之前把它接在 g 上，导致踩到城镇预设物品按 g 就直接进入偷窃并卡住。
     */
    get(g) {
      const p = g.player;
      const onWorld = !!(g.worldMap && typeof g.worldMap === 'object');
      const wid = onWorld ? ((g.getV65 ? (g.getV65(850) | 0) : 0) || 4) : 0;
      const cx = onWorld ? (g.worldMap.x | 0) : (p.x | 0);
      const cy = onWorld ? (g.worldMap.y | 0) : (p.y | 0);
      const here = ((g.groundItems || [])).filter((it) => {
        if (!it || (it.f[0] | 0) <= 0) return false;
        if (onWorld) { if ((it._worldId | 0) !== wid) return false; }
        else if (it._worldId) return false;
        return (it.f[5] | 0) === cx && (it.f[6] | 0) === cy;
      });
      // 295891-295948（*label_2819）：脚下**没有物品**、但有植物特性时，
      //   g 键不是「拾取」而是「掐芽 / 收获」。此前只在撞格子（走不进时）处理，
      //   而默认图块集（map1）的作物格是可通行的，玩家站在上面按 g 没有任何反应。
      if (here.length === 0 && !onWorld && Elona.Farm && Elona.Farm.gatherAt) {
        const fr = Elona.Farm.gatherAt(g, cx, cy);
        if (fr) return fr;
      }
      // 0-Z36 / 296010-296020：格子上有**多件**物品时，源码先
      //   `var_486 = 3; snd 100; goto *label_2824` —— 打开「どのアイテムを拾う？」物品窗，
      //   玩家选中一件才走 *label_2978 拿走。此前本项目直接 pickupAt 全拿。
      if (here.length > 1 && Elona.UI && Elona.UI.openInventory) {
        Elona.UI.openInventory(g, 'pickup');
        return { ok: true, opened: 'pickup', count: here.length };
      }
      return this.pickHere(g, here);
    },

    /**
     * 拾取脚下物品的实际结算（*label_2819 的后半段）。
     * @param {object} g
     * @param {object[]} here 要拾取的物品（1 件；多件时由 `get` 先开列表）
     * @param {object} [opts] { keepTurn } —— 从拾取列表里选中时用：
     *   源码 `*label_2978` 在列表里**不结算回合**，窗口把列表取空 / 玩家按 Esc 时
     *   才 `goto *label_4358` 结束一回合（296880-296883、297708-297734）。
     */
    pickHere(g, here, opts) {
      const keepTurn = !!(opts && opts.keepTurn);
      const p = g.player;
      const only = (here && here.length === 1) ? here[0] : null;
      // 只拿有主物品之外的（含作物等无主物）；只选一件时允许它自己转采摘
      const n = g.pickupAt(p, only, only ? { harvest: true } : null);
      // 0-FZ：成熟作物转入 103 采摘，本回合结束（不再走「那不是你的东西」分支）
      if (g.pendingHarvest) {
        g.pendingHarvest = false;
        g.endTurn();
        return { ok: true, harvest: true };
      }
      // 0-GW / 342338：逐件播报改由 pickupAt 承担（「你拾取了◯◯。」），这里不再汇总
      if (n > 0) {
        if (!keepTurn) g.endTurn();
        return { ok: true, count: n };
      }
      // 没拿到东西：若有主物品在脚下，给出原版的三种提示之一
      const owned = here.find((it) => (g.isOwnedItem ? g.isOwnedItem(it)
        : (it.townOwned || (it.f[21] | 0) === 1)));
      if (owned) {
        const LINES = ['那不是你的东西。', '怎么能偷呢。', '这东西不能捡。'];
        const pick = (g.rng && g.rng.rnd) ? g.rng.rnd(LINES.length) : 0;
        g.log(LINES[pick % LINES.length]);
        return { ok: false, reason: 'not-yours', item: owned.id | 0 };
      }
      // 296026-296052：脚下完全没有物品时，若在城镇/野外（var_126(6) == 3 | 2）且
      //   脚下地块属性 0 == 4（雪地），改为「掬雪」：snd 83 →「雪をかきあつめた。」→
      //   `actionsp 0, 10`；失败则「疲労し過ぎて失敗した！」直接结束；
      //   成功则 itemcreate 0, 587（雪球）+ 数量 3，然后回合结束。
      if (here.length === 0 && this.snowTileAt(g, p)) {
        if (Elona.Audio && typeof Elona.Audio.playIndex === 'function') {
          try { Elona.Audio.playIndex(83); } catch (e) { /* 无声卡 */ }
        }
        g.log('掬起了一捧雪。');
        const ok = (Elona.Travel && Elona.Travel.actionsp)
          ? Elona.Travel.actionsp(g, p, 10) : 1;              // 296036 actionsp 0, 10
        if (!ok) {
          g.log('疲劳过度，失败了！');                          // 296041-296044
          g.endTurn();
          return { ok: true, snow: false, exhausted: true };
        }
        if (Elona.ItemDB && Elona.ItemDB.createItem) {
          const it = Elona.ItemDB.createItem(587, 1, g.rng);     // 296046 itemcreate 0, 587
          if (it) {
            it.f[0] = 1; it.f[8] = 3; it.f[17] = 0;              // 296048-296050：数量 3
            p.inv.push(it);
          }
        }
        g.endTurn();
        return { ok: true, snow: true };
      }
      g.log('脚下没有物品。');
      return { ok: false, count: 0 };
    },

    /**
     * 296028-296029：`var_126(6) == 3 | var_126(6) == 2` 且
     *   `var_593(0, var_704(x, y, 0)) == 4`（地块属性 0 == 4，雪地）。
     * header[6] 在静态图上可能为 0（见 game.js 0-M0 的回填说明），
     * 此时回落到 `Sites.field(0, var_65(20))`，与原版 var_132(0, 地图) 同源。
     */
    snowTileAt(g, p) {
      if (!g || !g.map || !p) return false;
      const H = g.map.header || [];
      let mt = H[6] | 0;
      if (!mt && Elona.Sites && Elona.Sites.field) {
        const mapId = (g.getV65 ? (g.getV65(20) | 0) : 0) || (g.mapId | 0);
        if (mapId) mt = Elona.Sites.field(0, mapId, g) | 0;
      }
      if (mt !== 2 && mt !== 3) return false;
      const cell = g.map.cell ? g.map.cell(p.x | 0, p.y | 0) : null;
      if (!cell) return false;
      return (g.map.attr(cell[0] | 0, 0) | 0) === 4;
    },

    // 注：`o`（打开容器）已迁移到 core/container.js + Panels.openContainer。
    // 旧实现在这里按 refitem(id,5) ∈ {64000,62000} 过滤，与源码 296369 的
    // `refitem(id,9) == 72000` 不符，已删除以免两份实现分叉。
  };

  Elona.Actions = Actions;
})(window);
