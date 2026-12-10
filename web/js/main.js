'use strict';
/**
 * 入口 —— 界面流程与输入处理
 *
 * 输入分派顺序（与原版主循环 605500-607200 的结构一致）：
 *   1. 已打开的面板 / 弹窗优先消费按键（对应原版各窗口内部的 key 循环）
 *   2. 世界地图步行模式（var_126(6)==1）
 *   3. 移动（数字小键盘 1-9 / 方向键；5 = 原地等待）
 *   4. 其余按键交给 core/keys.js 的绑定表 → 动作 id → 具体实现
 *
 * 键位一律取自 original/config.txt（见 core/keys.js 的 ACTIONS 表），
 * 按键到原版分派标签的对照见 docs/03-keymap.md。
 */
(function (global) {
  const Elona = global.Elona;
  const A = Elona.ATTR;
  const STATE = Elona.Game.STATE;

  const game = new Elona.Game();
  const renderer = new Elona.Renderer(document.getElementById('screen'));
  Elona.renderer = renderer;      // 0-Z29：用户目录面板要重置图集覆盖标记
  const UI = Elona.UI;
  let animationHandle = null;
  let titleScreen = null;

  // ---------- 渲染循环 ----------
  // 长时间行动（rowact）自动过回合：
  //   源码 *label_2616 在 `var_58(140,0) != 0` 时直接 return（273430-273436），
  //   主循环因此**不等按键**、连续推进回合，直到行动完成或被打断。
  //   网页版没有阻塞式主循环，这里用渲染帧计时补上同样的行为：
  //   有弹窗 / 瞄准 / 背包时不推进（让玩家处理 UI），关闭后自动继续。
  const ROWACT_TURN_MS = 90;
  let rowactNextAt = 0;
  function rowactActive() {
    return game.state === STATE.PLAY && !!game.player
      && (game.player.get(140) | 0) !== 0
      && (game.player.hp | 0) > 0;
  }
  function maybeRowactTurn(now) {
    if (!rowactActive()) { rowactNextAt = 0; return; }
    if (!rowactNextAt) { rowactNextAt = now + ROWACT_TURN_MS; return; }
    if (now < rowactNextAt) return;
    if (modalOpen() || (Elona.Aim && Elona.Aim.active)
      || (Elona.DirSel && Elona.DirSel.active)
      || (Elona.Interact && Elona.Interact.active)) {
      rowactNextAt = now + ROWACT_TURN_MS;
      return;
    }
    game.endTurn();
    renderer.lastMove = performance.now();
    rowactNextAt = now + ROWACT_TURN_MS;
  }
  Elona.rowactActive = rowactActive;
  // 供自动化脚本（tools/smoke_fixes.js）在绕过创建界面时启动渲染/推进循环
  Elona.startLoop = startLoop;

  function startLoop() {
    if (animationHandle) return;
    const tick = () => {
      // 死亡后仍要画一帧，让「你倒下了……」留在消息窗里；
      // 随后由 handleDeath 自动读档 / 回标题（0-HD）。
      // 0-Z83：换图是异步的（loadMap 里要 await 地图 JSON）。worldMap 标志先清、
      // game.map 却在 await 之后才换，若不门控，rAF 会在这段窗口里用旧地图现画一帧，
      // 表现为「进 B 之前先闪一下 A」。过渡期间保留上一帧，等地图就绪再整帧重绘。
      if ((game.state === STATE.PLAY || game.state === STATE.DEAD) && game.map && !game.transitioning) {
        game.updateEffects(performance.now());
        renderer.clear();
        if (game.worldMap) renderer.drawWorldMap(game);
        else renderer.drawMap(game);   // 地图 + HUD + 消息窗
        if (game.state === STATE.PLAY) {
          maybeRowactTurn(performance.now());
        } else if (!deathHandled) {
          deathHandled = true;
          handleDeath().catch(() => { deathHandled = false; });
        }
      }
      animationHandle = requestAnimationFrame(tick);
    };
    animationHandle = requestAnimationFrame(tick);
  }

  // ---------- 键盘 ----------
  const KEYMAP = {
    // 小键盘 / 主键盘方向
    'Numpad1': 1, 'Numpad2': 2, 'Numpad3': 3, 'Numpad4': 4, 'Numpad5': 5,
    'Numpad6': 6, 'Numpad7': 7, 'Numpad8': 8, 'Numpad9': 9,
    'ArrowLeft': 4, 'ArrowRight': 6, 'ArrowUp': 8, 'ArrowDown': 2,
  };
  // 原版 config 的移动键只有数字（key_north..key_wait）与小键盘。
  // 这里不再把 hjkl 等字母当移动键，否则会占用 key_look/key_journal 等功能键。
  const CHARMAP = {
    '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9,
  };
  function moveDirForKey(e, keyStr) {
    if (e && KEYMAP[e.code]) return KEYMAP[e.code];
    const k = keyStr !== undefined ? keyStr : (e ? e.key : '');
    const custom = Elona.Keys && Elona.Keys.moveCharMap;
    if (custom) return custom[k] || 0;
    return CHARMAP[k] || 0;
  }

  const panelOpen = (id) => {
    const el = document.getElementById(id);
    return !!(el && !el.classList.contains('hidden'));
  };

  /**
   * 0-FZ / A33：`key_check`（7800-7809）里 `repeat 10, 48` 扫主键盘 '0'..'9'，
   *   `var_186 = cnt - 48 + (Shift)*10` → `var_138="sc"` → *label_2735 使用
   *   `var_65(40 + var_186)` 这个槽。小键盘（Numpad0-9）不在此列，仍是移动键。
   *   浏览器恰好能用 `e.code` 区分 DigitX 与 NumpadX，按原版分流。
   */
  const quickSlotFromKey = (e) => {
    const code = e.code || '';
    if (/^Numpad/.test(code)) return -1;
    const dm = /^Digit([0-9])$/.exec(code);
    if (dm) {
      const d = Number(dm[1]);
      // 正常数字键：e.key 就是该数字。Shift+数字时 e.key 变成 '!' '@' 等符号，
      // 但按 7802 仍算 Shift 槽（10..19）；两者都不是时不占用，
      // 以免把模拟 '*'（Digit8 + 无 Shift）误当快捷槽。
      if (e.key === String(d)) return d + (e.shiftKey ? 10 : 0);
      return e.shiftKey ? d + 10 : -1;
    }
    if (!code && /^[0-9]$/.test(e.key || '')) return Number(e.key) + (e.shiftKey ? 10 : 0);
    return -1;
  };
  // 面板（能力/广域能力列表）绑定数字键时复用同一套换算，避免两处规则漂移
  if (Elona.QuickSlot) Elona.QuickSlot.slotFromKey = quickSlotFromKey;
  const useQuickSlotKey = (e) => {
    const n = quickSlotFromKey(e);
    if (n < 0 || modalOpen()) return false;
    e.preventDefault();
    if (Elona.Panels && Elona.Panels.useQuick) Elona.Panels.useQuick(game, n);
    else if (Elona.QuickSlot) {
      const r = Elona.QuickSlot.use(game, n);
      if (r && r.message) UI.pushMessage(r.message);
    }
    return true;
  };

  /**
   * 是否有阻塞式窗口正开着。
   *   原版的窗口都是阻塞循环（`*label_2896` 等），模态期间按键只属于窗口；
   *   网页版把窗口拆成了 DOM/Canvas 两种，这里统一判定，供「按键不得穿透到地图」用。
   */
  const modalOpen = () => (
    (Elona.Panels && Elona.Panels.isOpen && Elona.Panels.isOpen())
    || !!UI.invOpen
    || panelOpen('npc') || panelOpen('shop') || panelOpen('quest') || panelOpen('worldmap')
    || (Elona.Modifier && Elona.Modifier.isOpen && Elona.Modifier.isOpen())
    || (game.shopSession && !!UI.invInfo)   // 0-HP：商店收起后画布上的道具情报窗
    || !!game.throwState
    || (Elona.SceneView && Elona.SceneView.isActive && Elona.SceneView.isActive())
  );

  /** 进入 world.bmp 世界地图步行模式（调试按钮由 UI.showWorldDebug 显示） */
  async function startWorldMap() {
    if (!game.enterWorldMap) return;
    const ok = await game.enterWorldMap();
    if (ok) UI.showWorldDebug(game);
  }

  /**
   * 处理 spell.js type 0 的 request（428 Return / 411 Identify / 1162 World map）。
   * @returns {boolean} 是否已消费
   */
  function consumeSpellRequest(r) {
    if (!r || !r.request) return false;
    if (r.request === 'worldmap') { startWorldMap(); return true; }
    if (r.request === 'identify') { UI.openIdentify(game, r.power | 0); return true; }
    if (r.request === 'wish') {
      if (r.noPower) { UI.pushMessage('願いの女神の力も、ここに届かないようだ…。'); return true; }
      Elona.Panels.openWish(game);
      return true;
    }
    if (r.request === 'return') {
      if (r.blocked) { UI.pushMessage('不可思议的力量阻止了归还。'); return true; }
      if (r.travel) game.returnToTown();
      return true;
    }
    // 454 自己の変容：改别名（*label_2725 的输入窗，320265-320271）
    if (r.request === 'alias') {
      if (Elona.Panels && Elona.Panels.openAlias && game.player) {
        Elona.Panels.openAlias(game, game.player);
      }
      return true;
    }
    // 463 四次元ポケット：打开临时口袋（340393-340428）
    if (r.request === 'pocket') {
      if (Elona.Panels && Elona.Panels.openPocket) Elona.Panels.openPocket(game);
      return true;
    }
    // 0-HB：魔力充填（630）/ 魔力抽取（629）—— 326463-326651，选一个物品后结算
    if (r.request === 'recharge' && Elona.Panels && Elona.Recharge) {
      const mode = r.mode === 'drain' ? 'drain' : 'fill';
      const Rc = Elona.Recharge;
      Rc.load().then(() => {
        Elona.Panels.openItemPicker(game, {
          title: mode === 'drain' ? '要毁掉哪件物品来抽取魔力？' : '要给哪件物品充填？',
          hint: '↑↓ 选择　Esc 取消',
          decorate: (it) => (mode === 'fill'
            ? `充填 ${it.f[9] | 0}/${Rc.maxOf(it.id) | 0}`
            : `可抽出 ${Rc.maxOf(it.id) | 0 ? '魔力' : '—'}`),
          onPick: (idx, it) => {
            const rr = (mode === 'drain') ? Rc.drain(game, game.player, it) : Rc.fill(game, game.player, it);
            if (rr && rr.message) UI.pushMessage(rr.message);
            if (rr && rr.ok && game.endTurn) game.endTurn();
          },
        });
      });
      return true;
    }
    // 0-Z16 / 328182-328200 暴力开锁 757：源码 var_486=23,14 的物品选择窗，
    //   只列未开且上锁的容器（f[25]!=0 且 f[26]>0），选中后 forceUnlock 结算。
    if (r.request === 'force-unlock-pick' && Elona.Panels && Elona.DungeonFx) {
      const list = (r.candidates || []).filter(Boolean);
      if (!list.length) return true;
      Elona.Panels.openItemPicker(game, {
        title: '要破坏哪个箱子的锁？',
        hint: '↑↓ 选择　Esc 取消',
        cmdId: 23, subMode: 14, includeGround: true,   // 296202：23,14 要扫地面
        filter: (it) => list.indexOf(it) >= 0,
        onPick: (idx, it) => {
          const rr = Elona.DungeonFx.forceUnlock(game, game.player, it);
          if (rr && rr.reason === 'impossible') UI.pushMessage('不论如何也打不开这把锁。');
          else if (rr && rr.reason === 'fail') UI.pushMessage('破坏了锁，但失败了！');
          else if (rr && rr.ok) UI.pushMessage('你成功破坏了锁！');
          if (rr && rr.ok && game.endTurn) game.endTurn();
        },
      });
      return true;
    }
    // 炼成雨（751）/ 液体操纵弹（826）：打开「只列可用药水」的选择窗（var_486=23,11）
    if (r.request === 'potion-pick') {
      if (Elona.Panels && Elona.Panels.openPotionPick) {
        Elona.Panels.openPotionPick(game, r.kind || 'rain');
      }
      return true;
    }
    // 0-GB：事务所打工登记簿（350459-350568 的 txtsetwork 8）
    if (r.request === 'work-menu' && Elona.Panels && Elona.Work) {
      Elona.Panels.chooseRow('要选择哪项工作？', r.options || Elona.Work.menu(), (i) => {
        const rr = Elona.Work.begin(game, i);
        if (rr && rr.message) UI.pushMessage(rr.message);
        if (rr && rr.ok && rr.turns) UI.pushMessage(`开始工作（${rr.turns} 回合）。`);
      });
      return true;
    }
    // 0-DG：呼び寄せ／待機（能力 684）—— 打开同伴列表（原版 gosub *label_2683）
    if (r.request === 'ally-select' && Elona.Panels && Elona.Companion) {
      const list = Elona.Companion.allies(game).filter((c) => c.index !== 0 && (c.get(0) | 0) !== 6);
      Elona.Panels.openAllySelect(game, '誰を呼び戻す？', list, (c) => {
        const rr = Elona.Ability.use(game, 684, { target: c });
        if (rr && rr.message) UI.pushMessage(rr.message);
      });
      return true;
    }
    // 0-GT / 340470-340545 个别指导（能力 840）：选目标 → *label_2972
    if (r.request === 'teach' && Elona.Panels && Elona.Teach) {
      const list = (Elona.Companion ? Elona.Companion.allies(game)
        : (game.charas || [])).filter((c) => c && c.index !== 0 && (c.get(0) | 0) === 1);
      Elona.Panels.openAllySelect(game, '要指导谁？', list, (c) => {
        const rr = Elona.Teach.teach(game, game.player, c);
        for (const m of (rr.messages || [])) UI.pushMessage(m);
        if (rr.ok) game.endTurn();
      });
      return true;
    }
    // A398 / 320531：復活（461）的选人窗。核心（core/spellutil.js）在候选 > 1 时
    // 返回 'revive-select'，只有一名候选时已直接复活；这里补上原版 *label_2707 的选人。
    if (r.request === 'revive-select' && Elona.Panels && Elona.SpellUtil) {
      const list = (r.candidates || []).filter((c) => c && (c.get(0) | 0) === 6);
      Elona.Panels.openAllySelect(game, '復活させるのは誰？', list, (c) => {
        const fin = Elona.SpellUtil.finishRevive(game, game.player, c);
        if (fin) {
          UI.pushMessage(`${c.name || '同伴'}复活了！`);
          if (game.endTurn) game.endTurn();
        }
      }, 'a~p 选择　Esc 关闭');
      return true;
    }
    // 0-Z9n / 743 ネクロフォース（332786-333076）：能力列表里由 openAbilities 直接开菜单，
    //   但快捷栏（quickslot.js）走的是 useAbility → 请求这条链，之前没人消费 → 按了没反应。
    if (r.request === 'necro-menu' && Elona.Panels && Elona.Panels.openNecroMenu) {
      Elona.Panels.openNecroMenu(game);
      return true;
    }
    // 0-Z9n / 678 战术指示（338868 → `goto *label_2973`）：
    //   先选同伴（`gosub *label_2683`），有指挥旗 1016 时 `var_2514 = 100` → 无视射程；
    //   再开 `txtsettactical 12` 的菜单。菜单本体与结算已由 Panels.openTactical 实现
    //   （Companion.setMode / switchAmmo），这里只补「选人 + 射程」这一层。
    if (r.request === 'order' && Elona.Panels && Elona.Panels.openTactical) {
      const P = game.player;
      const inv = (P && P.inv) || [];
      const hasFlag = inv.some((it) => it && (it.id | 0) === 1016 && (it.f[0] | 0) > 0);
      const range = (Elona.DirSel && Elona.DirSel.rangeOf) ? Elona.DirSel.rangeOf(678) : 1;
      const list = ((Elona.Companion && Elona.Companion.allies(game)) || [])
        .filter((c) => c && (c.index | 0) !== 0 && (c.get(0) | 0) === 1);
      if (!list.length) { UI.pushMessage('附近没有可以指示的同伴。'); return true; }
      const go = (c) => {
        if (!hasFlag) {                                  // 339052-339062：範囲外だ。
          const d = Math.max(Math.abs((c.x | 0) - (P.x | 0)), Math.abs((c.y | 0) - (P.y | 0)));
          if (d > range) { UI.pushMessage('范围外。'); return; }
        }
        Elona.Panels.openTactical(game, c);
      };
      // 已经通过瞄准/锁定选定了同伴时直接进菜单，否则开选人窗
      const preset = r.target && (r.target.index | 0) !== 0 && (r.target.get(0) | 0) === 1
        ? r.target : null;
      if (preset) go(preset);
      else {
        Elona.Panels.openAllySelect(game, '要向谁下达指示？', list, go,
          hasFlag ? 'a~p 选择　Esc 关闭（指挥旗：无视射程）' : 'a~p 选择　Esc 关闭');
      }
      return true;
    }
    // 0-Z9n / 877 姿态选择（328661 `txtsetstance 17`）：写 `var_58(200)`，
    //   intimacy.js 的演出（310088/310018-310090）会按这个值挑文本与判定属性。
    if (r.request === 'stance' && Elona.Panels && Elona.Panels.openStance) {
      Elona.Panels.openStance(game);
      return true;
    }
    // 0-Z9n / 791 超认知（318870 → `gosub *label_2692`）：开「状態分析」窗，
    //   列出目标身上生效中的祝福/诅咒（285005-285045）。
    if (r.request === 'examine' && Elona.Panels && Elona.Panels.openStatusAnalysis) {
      Elona.Panels.openStatusAnalysis(game, r.target || game.player);
      return true;
    }
    // 0-Z9n / 848 构造改变（328803-328900）：先选物品（`var_486 = 23,28` 的道具窗），
    //   再开 `txtsetcustom 7`（取消 + 6 种构造）。选中项写进 `var_99(31)`，
    //   与 X框架（itemfx.xframeUse，357364-357430）共用同一套编号与「重复机能」判定。
    if (r.request === 'reconstruct' && Elona.Panels && Elona.Panels.openItemPicker) {
      const MODES = ['取消', '旋转之脚', '威猛膀臂', '双核', '高速服务器', '头部狙击', '迷乱飞驰'];
      const inv = (game.player && game.player.inv) || [];
      // 原版的道具窗只列「机械类」物品；这里按药水栓发射器 1200-1203 过滤，
      // 其余物品的 f[31] 在结算里根本不会被读，列出来只会误导。
      const list = inv.filter((it) => it && (it.f[0] | 0) > 0
        && (it.id | 0) >= 1200 && (it.id | 0) <= 1203);
      if (!list.length) { UI.pushMessage('没有可以改造的物品。'); return true; }
      Elona.Panels.openItemPicker(game, {
        title: '要改造哪件物品？',
        hint: '↑↓ 选择　Esc 取消',
        filter: (it) => list.indexOf(it) >= 0,
        onPick: (idx, it) => {
          Elona.Panels.chooseRow('要换成哪种构造？', MODES, (i) => {
            if (i <= 0 || !it) return;                        // 328825-328827：取消
            const cur = Math.trunc((it.f[27] | 0) / 100);
            if (cur === i) { UI.pushMessage('那是重复的机能……。'); return; }  // 328821-328825
            it.f[31] = i;                                      // 328831
            UI.pushMessage(`X形态变换！【${MODES[i]}】`);        // 328827-328876
          });
        },
      });
      return true;
    }
    // 0-Z9n / 843 直接輸血的「源 → 受」两次选人（330810-330838）。
    //   结算在 Ability0.transfuse（dmgcon 源 → hostileaction → healcon 受 → gain_iden）。
    if (r.request === 'transfuse' && Elona.Panels && Elona.Ability0 && Elona.Ability0.transfuse) {
      const list = (game.charas || []).filter((c) => c && (c.get(0) | 0) === 1);
      if (list.length < 2) { UI.pushMessage('没有可以输血的对象。'); return true; }
      Elona.Panels.openAllySelect(game, '输血源选谁？', list, (src) => {
        Elona.Panels.openAllySelect(game, '要输给谁？', list, (dst) => {
          const rr = Elona.Ability0.transfuse(game, game.player, src, dst);
          if (rr && rr.message) UI.pushMessage(rr.message);
        }, 'a~p 选择　Esc 取消');
      }, 'a~p 选择　Esc 取消');
      return true;
    }
    // 0-Z9n / 696 押送（338587-338601）：条件已在 core（T[696]）判完，这里只做
    //   `var_65(64) = 41, 1` + `var_1777 = 2` 之后的重进地图。
    //   源码的 41 号是「気まぐれな時の管理者」的随机目的地标记（604147），
    //   项目等价成「随机挑一个当前世界的城镇后回城」。
    if (r.request === 'join') {
      UI.pushMessage('你被按住了……。');                                // 338587
      if (game.setV65) { game.setV65(64, 41); game.setV65(65, 1); }
      const wid = (game.getV65 ? (game.getV65(850) | 0) : 0) || 4;
      const towns = (Elona.Towns && Elona.Towns.ofWorld)
        ? Elona.Towns.ofWorld(wid) : [];
      const dest = towns.length
        ? towns[(game.rng ? game.rng.rnd(towns.length) : 0) % towns.length] : null;
      if (dest && game.returnToTown) {
        game.pendingMap = dest.name;
        game.returnToTown();
      }
      return true;
    }
    return false;
  }
  Elona.consumeSpellRequest = consumeSpellRequest;

  /**
   * 0-ZAa：数字快捷槽发动后的「继续选一次」接线（label_2950/2958 → label_2893/2670）。
   *
   * 原版按数字键后 `*label_2735` 直接 gosub `*label_2770`（法术）或
   * `*label_2738`（能力），方向/目标/菜单都在同一个阻塞流程里完成。网页版把这些
   * 中间层拆成了 DirSel / Aim / 面板，快捷槽以前只消费 request，却在碰到
   * need-direction、need-tile、need-steal-direction 等返回值时直接判成「发动失败」，
   * 于是消息栏有提示、法术和特殊能力却没有真正发动。
   *
   * @returns {boolean} 是否已经接手（true 时调用方不要再打印「发动失败」）
   */
  function resolveQuickResult(g, r, ctx) {
    if (!r || !ctx) return false;
    const id = ctx.id | 0;
    const kind = ctx.kind;
    const P = Elona.Panels;
    const DS = Elona.DirSel;

    if (kind === 'spell') {
      if (r.reason === 'need-direction' && DS) {
        const sid = r.spell || id;
        DS.startSpellTarget(g, sid, DS.rangeOf(sid));
        UI.pushMessage('朝哪个方向咏唱？（方向键 / 小键盘 1-9，Esc 取消）');
        return true;
      }
      if (r.reason === 'need-tile' && P) {
        P.pendingSpell = id;
        P.pendingSpellRange = (Elona.Spell && Elona.Spell.field)
          ? ((Elona.Spell.field(id, 3) | 0) % 1000) + 1 : 1;
        P.openAimFree(g);
        UI.pushMessage('要指定哪一格？（方向键移动光标，回车确认，Esc 取消）');
        return true;
      }
      // castPlayerSpell 内部已消费 r.request，这里不再重复弹窗
      return false;
    }

    if (kind !== 'ability' && kind !== 'skill') return false;

    if (r.reason === 'need-ride-direction' && Elona.Riding && Elona.Riding.startDirection) {
      const s = Elona.Riding.startDirection(g);
      UI.pushMessage((s && s.prompt) || '骑乘哪个方向？（方向键，Esc 取消）');
      return true;
    }
    if (r.reason === 'need-target' && r.aimChara && P) {
      P.pendingAbility = id;
      P.openAim(g);
      return true;
    }
    if (r.reason === 'need-direction' && DS) {
      DS.start(g, id, { allowSelf: !!(r.allowSelf || r.neighbor), analyze: !!r.analyze });
      UI.pushMessage(r.allowSelf
        ? '对谁使用？（方向键 / 小键盘 1-9 选人，回车 = 自己，Esc 取消）'
        : '哪个方向？（方向键 / 小键盘 1-9，Esc 取消）');
      return true;
    }
    if (r.reason === 'need-steal-direction' && DS && P) {
      DS.startCmd(g, '窃盗', (gg, dx, dy) => {
        const p = gg.player;
        const x = (p.x | 0) + (dx | 0), y = (p.y | 0) + (dy | 0);
        const r2 = gg.useAbility(300, { tile: { x, y }, resume: true });
        if (r2 && r2.message) UI.pushMessage(r2.message);
        if (!r2 || !r2.ok) return r2 || { ok: false };
        if (r2.action === 'steal-select') {
          P.openStealSelectAt(gg, x, y, r2.npc || null);
          return { ok: true, action: 'steal-select' };
        }
        return r2;
      }, { allowSelf: true });
      UI.pushMessage('偷哪个方向？（方向键 / 小键盘 1-9 选格子，回车 = 脚下，Esc 取消）');
      return true;
    }
    if (r.reason === 'tag-pick' && P) {
      P.openTagPick(g, r.options, (chara) => {
        const r2 = g.useAbility(r.aid || id, { target: chara, resume: true, tagPicked: true });
        if (r2 && r2.request === 'analyze' && r2.target) P.openAnalyze(g, r2.target);
        else {
          if (r2 && r2.message) UI.pushMessage(r2.message);
          for (const m of ((r2 && r2.messages) || [])) UI.pushMessage(m);
        }
      }, { note: r.note, title: r.title, leftHint: r.leftHint, rightHint: r.rightHint });
      return true;
    }
    if (r.request === 'analyze' && r.target && P) {
      P.openAnalyze(g, r.target);
      return true;
    }
    if (r.request) return consumeSpellRequest(r);
    return false;
  }
  Elona.resolveQuickResult = resolveQuickResult;

  // 0-EW：超量施法确认（314562-314582「マナが足りないが、それでも詠唱を試みる？」）。
  // castPlayerSpell 在 MP 不足时回调本钩子；选「是」→ 带 overcast 标记重放施法
  //（MP 扣成负值 → 触发魔力反噬）。核心不直接依赖视图层，走这个注入点。
  Elona.overcastConfirm = (g, spellId, done) => {
    const nm = (Elona.Spell && Elona.Spell.actionName) ? Elona.Spell.actionName(spellId) : null;
    const label = nm ? (nm.ch || nm.en || nm.jp || ('#' + spellId)) : ('#' + spellId);
    if (Elona.Panels && Elona.Panels.openConfirm) {
      Elona.Panels.openConfirm(`MP 不足，仍要尝试咏唱 ${label} 吗？`, done);
    } else done(false);
  };

  // *label_2838（300397）：对非敌对目标施放攻击性法术前的确认
  Elona.attackConfirm = (g, target, done) => {
    if (Elona.Panels && Elona.Panels.openConfirm && target) {
      Elona.Panels.openConfirm(`真的要攻击 ${target.name} 吗？`, done);
    } else done(true);
  };

  // 0-FY：*label_2844（300691-300700）——「読書を中断したほうがいいだろうか？」。
  //   核心层 core/actions.js 只发请求，这里接到 y/n 面板；选「否」等于继续当前行动。
  Elona.rowactInterruptConfirm = (g, name, done) => {
    if (Elona.Panels && Elona.Panels.openConfirm) {
      Elona.Panels.openConfirm(`要中断「${name}」吗？`, done, {
        title: '中断行动', yes: '是，中断', no: '继续行动',
      });
    } else done(true);
  };

  // 0-GY：*label_2747（289226）—— 整理堆叠前的 y/n 确认。
  Elona.itemStackConfirm = (g, done) => {
    if (Elona.Panels && Elona.Panels.openConfirm) {
      Elona.Panels.openConfirm('把相同物品按鲜度与价值较低的一方合并？', done, {
        title: '整理堆叠', yes: '整理', no: '取消',
      });
    } else done(true);
  };

  /** 移动后消费 game.pendingInteraction（撞 NPC / 掲示板） */
  function consumePending() {
    const pi = game.pendingInteraction;
    if (!pi) return;
    game.pendingInteraction = null;
    if (pi.action === 'npc') UI.openNPC(game, pi.npc);
    else if (pi.action === 'shop') UI.openShop(game, pi.keeper);
    else if (pi.action === 'questBoard') UI.openQuestBoard(game);
  }

  /** 楼梯（< / > 与 Enter 共用 game.useStairs） */
  function doStairs(up) {
    const r = game.useStairs(up);
    if (r && r.ok && Elona.Audio) Elona.Audio.play('door');
    return r;
  }

  /** Enter / Space / i 的地形交互（原版 label_2749 / label_4364） */
  function doInteract() {
    const r = game.interact();
    if (!r) return r;
    if (r.action === 'shop') UI.openShop(game, r.keeper);
    else if (r.action === 'npc') UI.openNPC(game, r.npc);
    else if (r.action === 'questBoard') UI.openQuestBoard(game);
    else if (r.action === 'altar' && Elona.Panels) Elona.Panels.openAltar(game);
    else if (r.action === 'offer') UI.openOffer(game);
    // 0-FU：井水喝出了愿望（*label_2954 → 效果 441）
    else if (r.action === 'wish' && Elona.Panels) Elona.Panels.openWish(game);
    return r;
  }

  /**
   * i 键 —— 原版 `*label_2749`：先问「操作する対象の方向は？」，
   * 玩家周围 8 格出现方向箭头，方向键选定目标格的角色，回车 = 自身互动菜单。
   * （Enter 的地形交互仍走 doInteract。）
   */
  function doInteractDir() {
    if (!Elona.Interact) { doInteract(); return null; }
    const r = Elona.Interact.start(game);
    renderer.lastMove = performance.now();
    UI.pushMessage(r.prompt);
    return r;
  }

  /**
   * 动作分派 —— 键位表见 core/keys.js，具体实现在 core/actions.js 与 view/panels.js。
   * 返回 true 表示已处理。
   */
  /**
   * 瞄准模式的按键（`*label_2672` 的 `key_check` 段）。
   *   方向键 / 小键盘 → 移动光标（283644-283693）
   *   PageUp / PageDown（`var_341` / `var_342`）→ 自由模式下跳到上一个/下一个角色，
   *                                             角色模式下翻页（283713 / 283934）
   *   `+` / `-` 同 PageUp / PageDown（原版 `cursor_check` 的滚轮同源）
   *   回车（`var_144`）→ 确认（283738）
   *   Esc（`var_150`）/ Shift（`var_144` 的另一种绑定）→ 取消（283802）
   * @returns {boolean} 是否消费了这个按键
   */
  /**
   * 0-EP：能力方向选择结算后的后续动作。
   *   626 精神分析：`*label_2893` 选完邻格之后
   *     · 目标在タッグ编成中 → 318832 的 `txtselecttc 2` 二选一
   *     · 否则 → `gosub *label_2688`（分析窗）
   */
  function afterDirSelAbility(r) {
    if (!r) return;
    if (r.reason === 'tag-pick' && Elona.Panels) {
      Elona.Panels.openTagPick(game, r.options, (chara) => {
        const r2 = game.useAbility(r.aid, { target: chara, resume: true, tagPicked: true });
        if (r2 && r2.request === 'analyze' && Elona.Panels) {
          Elona.Panels.openAnalyze(game, r2.target);
          return;
        }
        if (r2 && r2.message) UI.pushMessage(r2.message);
        for (const m of ((r2 && r2.messages) || [])) UI.pushMessage(m);
      }, {
        // 8000 类骑乘二选一（315684-315698）自带 note/左右提示；626 沿用默认
        note: r.note, title: r.title,
        leftHint: r.leftHint, rightHint: r.rightHint,
      });
      return;
    }
    if (r.request === 'analyze' && r.target && Elona.Panels) {
      Elona.Panels.openAnalyze(game, r.target);
    }
    // 0-Z51：調教鞭选中邻格对象后打开 txtsettamer 管教菜单（355547 → 355600）
    if (r.action === 'tamer-whip' && r.target && Elona.Panels) {
      Elona.Panels.openTamerWhip(game, r.target);
    }
  }

  function handleAimKey(e) {
    const Aim = Elona.Aim;
    const k = e.key;
    let mud = false;

    const step = moveDirForKey(e, k);
    if (step) {
      const dir = { 1: [-1, 1], 2: [0, 1], 3: [1, 1], 4: [-1, 0], 5: [0, 0],
        6: [1, 0], 7: [-1, -1], 8: [0, -1], 9: [1, -1] }[step];
      if (dir) mud = Aim.move(dir[0], dir[1]);
    } else if (k === 'ArrowLeft' || k === 'ArrowRight' || k === 'ArrowUp' || k === 'ArrowDown') {
      const dx = k === 'ArrowLeft' ? -1 : (k === 'ArrowRight' ? 1 : 0);
      const dy = k === 'ArrowUp' ? -1 : (k === 'ArrowDown' ? 1 : 0);
      mud = Aim.move(dx, dy);
    } else if (k === 'PageUp' || k === '+') {
      mud = Aim.nextChara(-1);
    } else if (k === 'PageDown' || k === '-') {
      mud = Aim.nextChara(1);
    } else if (k === 'Enter' || k === ' ' || k === '5') {
      const r = Aim.confirm(game);
      if (r.needPick && Elona.Panels && Elona.Panels.openRidePickTarget) {
        Elona.Panels.openRidePickTarget(game, r);
      } else {
        if (Elona.Panels) Elona.Panels.close();
        if (r.message) UI.pushMessage(r.message);          // 283774 / 283784
        // 0-HM：房屋告示板「移动留在这的人」（*label_2439）光标确认
        const pendMove = (Elona.Panels && Elona.Panels.pendingHomeMove) || null;
        if (pendMove && Elona.Home && Elona.Home.moveStayer) {
          Elona.Panels.pendingHomeMove = null;
          const tile = r.tile || (r.kind === 'ground' ? { x: r.x, y: r.y } : null);
          const tx = tile ? tile.x : game.player.x;
          const ty = tile ? tile.y : game.player.y;
          const res = Elona.Home.moveStayer(game, pendMove, tx, ty);
          UI.pushMessage(res.message || '');
          if (!res.ok) {
            // 233701-233704：位置无效时重新回到光标选择（记忆当前坐标）
            Elona.Panels.pendingHomeMove = pendMove;
            if (Elona.Aim && Elona.Aim.start) {
              Elona.Aim.start(game, {
                free: true, skipLos: true, noLock: true, startX: tx, startY: ty,
              });
            }
          } else {
            // 移动成功 → 回到告示板菜单（*label_2441）
            if (Elona.Panels && Elona.Panels.openHomeBoard) Elona.Panels.openHomeBoard(game);
          }
        }
        // 从能力窗口进来时（Aim.openAim 前记下了 id），确认后接着发动
        const pend = (Elona.Panels && Elona.Panels.pendingAbility) | 0;
        if (r.ok && pend) {
          Elona.Panels.pendingAbility = 0;
          const res = game.useAbility(pend);
          if (res && res.message) UI.pushMessage(res.message);
          for (const m of ((res && res.messages) || [])) UI.pushMessage(m);
        }
        // 0-EO：地面指定魔杖（类别 7000：造墙 / 火墙 / 酸海 / 造门 / 蛛网）—— 光标确认后按该格挥杖
        const pendWand = (Elona.Panels && Elona.Panels.pendingWand) || null;
        if (r.ok && pendWand) {
          Elona.Panels.pendingWand = null;
          const tile = r.tile || (r.kind === 'ground' ? { x: r.x, y: r.y } : null);
          const res2 = pendWand.onGround
            ? game.useGroundItem(pendWand.item, tile ? { tile } : {})
            : game.useItem(pendWand.idx, 0, tile ? { tile } : {});
          if (res2 && res2.request && Elona.consumeSpellRequest) Elona.consumeSpellRequest(res2);
          else if (res2 && res2.message) UI.pushMessage(res2.message);
        }
        // 0-EO：地面指定法术（类别 7000）—— 光标确认后按该格咏唱
        const pendSpell = (Elona.Panels && Elona.Panels.pendingSpell) | 0;
        if (r.ok && pendSpell) {
          Elona.Panels.pendingSpell = 0;
          const tile = r.tile || (r.kind === 'ground' ? { x: r.x, y: r.y } : null);
          const res2 = game.castPlayerSpell(pendSpell, tile ? { tile } : {});
          if (res2 && res2.message) UI.pushMessage(res2.message);
          for (const m of ((res2 && res2.messages) || [])) UI.pushMessage(m);
        }
        // 0-EP：投掷 —— 光标锁定后按该格投出（原版「选目标 → 抛物线」）
        const pendThrow = (Elona.Panels && Elona.Panels.pendingThrow) | 0;
        if (r.ok && pendThrow >= 0) {
          Elona.Panels.pendingThrow = -1;
          const tile = r.tile || (r.kind === 'ground' ? { x: r.x, y: r.y } : null);
          if (tile && game.map && game.map.inBounds(tile.x, tile.y)) {
            const res3 = game.throwAt(tile.x, tile.y);
            // 0-Z9r：game.throwAt 内部已逐条 this.log(r.messages)，这里再 push
            // 会让同一条落地文案出现两次（截图中 shatter 连出两行）。只保留
            // throwAt 未输出的单条 message 兜底。
            if (res3 && res3.message) UI.pushMessage(res3.message);
          } else {
            game.throwState = null;
            UI.pushMessage('那里无法投掷。');
          }
        }
      }
      renderer.lastMove = performance.now();
      return true;
    } else if (k === 'Escape') {
      const r = Aim.cancel();
      if (Elona.Panels) {
        // 0-EP：取消投掷时把「待投掷物品」与 throwState 一起清掉
        if (Elona.Panels.pendingThrow >= 0) {
          Elona.Panels.pendingThrow = -1;
          game.throwState = null;
        }
        // 0-EO：取消地面指定魔杖时清掉待挥记录
        if (Elona.Panels.pendingWand) Elona.Panels.pendingWand = null;
        Elona.Panels.close();
      }
      if (r.message) UI.pushMessage(r.message);
      return true;
    } else if (k === 'Shift') {
      shiftPending = !!Elona.Keys.shiftAsEsc;
      return true;
    } else {
      // 其它键在瞄准中一律忽略（原版只认上面的几个）
      return true;
    }

    if (mud && Elona.Panels && Elona.Panels.aimRefresh) Elona.Panels.aimRefresh(game);
    return true;
  }

  function dispatchAction(action) {
    const Act = Elona.Actions;
    const P = Elona.Panels;
    switch (action) {
      // ---- 探索 / 地形 ----
      case 'look': P.openLook(game); return true;
      case 'search': Act.search(game); return true;
      // 0-EO：原版「どの方向を掘る？」（*label_2736 → *label_2893）
      case 'dig':
        // 0-Z76：世界地图上方向光标默认停在自己脚下（288696-288714 的 var_428=0），
        //   回车即 `*label_2942` 挖脚下；选到邻格反而提示「それは無理だ」。
        //   网页版没有方向光标，这里直接按「挖脚下」处理。
        if (game.worldMap) { Act.dig(game, 5); return true; }
        if (Elona.DirSel) { Elona.DirSel.startCmd(game, '挖掘', (gg, dx, dy) => Act.dig(gg, Elona.DirSel.keyOf(dx, dy)), { allowSelf: true }); UI.pushMessage('挖哪个方向？（方向键 / 小键盘 1-9，回车=脚下，Esc 取消）'); return true; }
        Act.dig(game, 0); return true;
      // 0-EO：原版「どの方向に体当たりする？」（*label_2737）
      case 'bash':
        // 0-Z87：源码 *label_2893 按确定键时 var_451/1166 = 玩家坐标（305161-305166），
        //   b 键因此可以「撞自己」（*label_2987 的角色分支取到 var_244 = 0）。
        if (Elona.DirSel) { Elona.DirSel.startCmd(game, '撞', (gg, dx, dy) => Act.bash(gg, Elona.DirSel.keyOf(dx, dy)), { allowSelf: true }); UI.pushMessage('撞哪个方向？（方向键 / 小键盘 1-9，回车=自己，Esc 取消）'); return true; }
        Act.bash(game, 0); return true;
      case 'rest': Act.rest(game); return true;
      case 'hijump': Act.hijump(game); return true;
      // 0-EO：原版「何を閉める？」（*label_3004）
      case 'close':
        if (Elona.DirSel) { Elona.DirSel.startCmd(game, '关门', (gg, dx, dy) => Act.closeDoor(gg, dx, dy)); UI.pushMessage('关哪个方向的门？（方向键 / 小键盘 1-9，Esc 取消）'); return true; }
        Act.closeDoor(game); return true;
      case 'goUp': doStairs(true); return true;
      case 'goDown': doStairs(false); return true;
      case 'interact': doInteractDir(); return true;
      // Space / Enter（key_enter）—— 原版这两个键同样走地形交互（label_4364）
      case 'enter': doInteract(); return true;
      case 'target': P.openAim ? P.openAim(game) : Act.manualTarget(game); return true;
      // `[`（key_alter）在原版不是独立动作：它是**瞄准时的光标修饰键**
      // （7613 `if (var_160(cnt) == var_161) var_155 = 1` → 之后方向键移动光标而不是角色）。
      // 本项目的目标选择是自动/列表式的，用不到这个修饰键，故只给提示。
      case 'alter': UI.pushMessage('[ 在原版是瞄准时的光标修饰键；本项目目标选择为自动/列表式，无需使用。'); return true;
      case 'material': P.openMaterials(game); return true;

      // ---- 物品 ----
      case 'get': Act.get(game); return true;
      case 'drop':
        // 0-Z94：每次从主界面按 `d` 开新窗口时，连续放置开关从关闭开始（var_2263=0）
        UI.dropContinue = false;
        P.openDrop(game); return true;
      case 'inventory': UI.toggleInventory(game, 'bag'); return true;
      case 'quickinv': UI.toggleInventory(game, 'bag'); return true;
      case 'eat': UI.openUse(game, 14); return true;      // var_486=5 → 食物
      case 'read': UI.openUse(game, 13); return true;     // var_486=7 → 卷轴/书
      case 'drink': UI.openUse(game, 15); return true;    // var_486=8 → 药水
      case 'use': UI.openUse(game, 0); return true;       // var_486=14 → 全部
      case 'zap': P.openZap(game); return true;           // var_486=9
      case 'open': P.openContainer(game); return true;    // var_486=15
      case 'dip': P.openDip(game); return true;           // var_486=17
      case 'offer': P.openOfferAtAltar(game); return true; // var_486=19
      case 'throw': UI.openThrow(game); return true;      // var_486=26
      case 'wear': UI.openEquip(game); return true;
      case 'wipe': P.openSkills(game, 2); return true;    // label_2743（技能第 3 页）
      case 'itemstack': Act.itemStack(game); return true;
      // 0-EO：原版「どの方向に？」（*label_2748）选一个相邻的人
      case 'give':
        if (Elona.DirSel) { Elona.DirSel.startCmd(game, '给东西', (gg, dx, dy) => P.openGive(gg, Elona.DirSel.keyOf(dx, dy))); UI.pushMessage('给哪个方向的人？（方向键 / 小键盘 1-9，Esc 取消）'); return true; }
        P.openGive(game); return true;
      case 'pray': P.openAltar(game); return true;   // label_2976：祭坛前祈祷/改宗

      // ---- 战斗 / 技能 ----
      case 'fire': Act.fire(game); return true;
      case 'cast': UI.openSpells(game); return true;
      // 0-CL：a 键 = key_apply → 能力の発動（原版 *label_2739 的 ability 段）
      case 'skill': P.openAbilities(game); return true;
      case 'quickslot': P.openQuickSlots(game); return true;
      case 'ammo': game.cycleAmmo(); return true;

      // ---- 信息面板 ----
      case 'charainfo': P.openCharaInfo(game); return true;
      case 'journal': P.openJournal(game); return true;
      case 'trait': P.openTraits(game); return true;
      case 'msglog':
        // 0-Z36：/ 不再另开窗口，而是把下方消息区向上加高（4 → 20 行），
        //   再按 / 复原；Esc 也可复原（见下面的 case 'esc'）。
        if (Elona.Hud && Elona.Hud.toggleMsgExpand) {
          const n = Elona.Hud.toggleMsgExpand();
          // UI.pushMessage(n > 0
          //   ? `消息栏加高到 ${Elona.Hud.MSG_BASE_LINES + n} 行（再按 / 或 Esc 复原）。`
          //   : '消息栏恢复原来的高度。');
        }
        return true;
      case 'help': P.openHelp(); return true;

      // ---- 系统 ----
      case 'save': P.openSaveSlots(); return true;
      case 'esc':
        // 0-Z36：消息栏加高状态下，Esc 先复原高度（与 / 同效），不弹菜单
        if (Elona.Hud && Elona.Hud.isMsgExpanded && Elona.Hud.isMsgExpanded()) {
          Elona.Hud.setMsgExpanded(false);
          // UI.pushMessage('消息栏恢复原来的高度。');
          return true;
        }
        P.openMenu(); return true;
      case 'cancel': P.close(); return true;
      default: return false;
    }
  }

  // key_sCancel：按用户要求取消主界面单独按 Shift 打开游戏菜单（仅保留 Esc 键打开游戏菜单）
  let shiftPending = false;
  window.addEventListener('keyup', (e) => {
    if (e.key !== 'Shift') return;
    if (!shiftPending) return;
    shiftPending = false;
    if (game.state !== STATE.PLAY) return;
    if (Elona.Aim && Elona.Aim.active) {
      const r = Elona.Aim.cancel();
      if (Elona.Panels) Elona.Panels.close();
      if (r.message) UI.pushMessage(r.message);
      return;
    }
  });

  /**
   * 0-HD：F1 快速存档 / F2 快速读档。
   * 0-HM：F3 打开许愿输入框（原版「願い事」窗口，由魔法/道具触发，
   *   网页版给一个直接入口，便于调试与自由游玩）。
   * 0-Z39：F4 改为打开修改器弹窗（原先的消息栏高度循环已由 `/` 承担）。
   *   单独用「捕获阶段」注册，避免被其它窗口的 keydown（stopPropagation）吞掉；
   *   同时判断 e.key 与 e.code（个别键盘 / 输入法只给其中一个）。
   *   注：笔记本若把 F1/F2 设成媒体键，需要按 Fn+F1 / Fn+F2，浏览器收不到 F1/F2。
   */
  const isFnKey = (e, name) => e.key === name || e.code === name;
  window.addEventListener('keydown', (e) => {
    if (!isFnKey(e, 'F1') && !isFnKey(e, 'F2') && !isFnKey(e, 'F3') && !isFnKey(e, 'F4')) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    if (isFnKey(e, 'F4')) {
      // 修改器是独立模态：即使输入框正在编辑也能用 F4 收起。
      if (game.state === STATE.PLAY && Elona.Modifier && Elona.Modifier.toggle) {
        Elona.Modifier.toggle(game);
      }
      return;
    }
    const t = e.target;
    if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
    if (isFnKey(e, 'F1')) {
      if (game.state === STATE.PLAY) doSave('quick');
    } else if (isFnKey(e, 'F2')) {
      if (game.state === STATE.PLAY || game.state === STATE.DEAD) doLoad('quick', true);
    } else if (game.state === STATE.PLAY && !modalOpen() && Elona.Panels) {
      Elona.Panels.openWish(game, null);
    }
  }, true);

  window.addEventListener('keydown', (e) => {
    if (game.state !== STATE.PLAY) return;
    // 投掷等带飞行动作的招式：动画播完前不接受新的输入，
    // 否则玩家能在「物品还在飞」时再走一步，回合顺序会乱。
    if (game.isTurnLocked && game.isTurnLocked()) return;

    if (e.key === 'Shift') { shiftPending = !!Elona.Keys.shiftAsEsc; return; }
    shiftPending = false;

    // ---------- 0.1) 修改器（F4）：模态期间只处理弹窗自身按键 ----------
    //   表单里的输入必须放行，否则 window 的 preventDefault 会让数字打不进去；
    //   其余按键（方向键、i、g…）一律吞掉，不能穿透到地图。
    if (Elona.Modifier && Elona.Modifier.isOpen && Elona.Modifier.isOpen()) {
      if (Elona.Modifier.handleKey && Elona.Modifier.handleKey(e)) { e.preventDefault(); return; }
      const tag = e.target && e.target.tagName;
      if (/^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(tag)) return;
      e.preventDefault();
      return;
    }

    // ---------- 0) 瞄准 / 锁定（*label_2670，283536-283808）----------
    //    原版是阻塞式循环，这里逐键驱动 Elona.Aim 的状态机。
    if (Elona.Aim && Elona.Aim.active) {
      if (handleAimKey(e)) { e.preventDefault(); return; }
    }

    // ---------- 0.5) 近距离能力的方向选择（315670「どの方向？」）----------
    //    按方向键 / 小键盘 1..9 立即发动；Esc 取消。
    if (Elona.DirSel && Elona.DirSel.active) {
      e.preventDefault();
      if (e.key === 'Escape') {
        Elona.DirSel.cancel();
        // 0-EP：清掉「誰が使用する？」的会话，避免下次使用时还带着上一次的镜子/目标
        if (Elona.ItemFxUse) Elona.ItemFxUse.abort();
        UI.pushMessage('发动中止。');
        return;
      }
      // 0-EO：道具档按回车 / 5 = 对自己（原版准星按 Esc 时 var_244 保持 0 的语义）
      if ((e.key === 'Enter' || e.key === ' ' || e.key === '5') && Elona.DirSel.allowSelf) {
        const r0 = Elona.DirSel.commitSelf(game);
        if (r0 && r0.message) UI.pushMessage(r0.message);
        for (const m of ((r0 && r0.messages) || [])) UI.pushMessage(m);
        // 0-EP：效果本体可能还要一次 UI（タッグ二选一 / 输入 / 确认 …）
        if (r0 && Elona.ItemFxUse && Elona.ItemFxUse.handles(r0.effect)
            && (r0.reason === 'tag-pick' || r0.action)) {
          UI._itemFxFollow(game, r0, null);
        } else {
          afterDirSelAbility(r0);
        }
        renderer.lastMove = performance.now();
        return;
      }
      if (Elona.DirSel.dirOfKey(e.key)) {
        // 0-EN：道具档要先记住「用的是哪一件」（pick 之后 itemIdx / groundItem 会被清）
        const useIdx = Elona.DirSel.itemIdx;
        const useGround = Elona.DirSel.groundItem;
        const r = Elona.DirSel.pick(game, e.key);
        // 目标正在骑乘 → 骑乘者 / 坐骑 二选一（360681-360703，紧跟准星之后）
        if (r && r.reason === 'riding' && Elona.Panels) {
          Elona.Panels.openEvolveRiding(game, useGround || useIdx, r.target, r.mount);
        }
        if (r && r.message) UI.pushMessage(r.message);
        for (const m of ((r && r.messages) || [])) UI.pushMessage(m);
        // 0-EP：タッグ二选一 / 后续 UI 请求
        if (r && Elona.ItemFxUse && Elona.ItemFxUse.handles(r.effect)
            && (r.reason === 'tag-pick' || r.action)) {
          UI._itemFxFollow(game, r, null);
        } else {
          afterDirSelAbility(r);
        }
        renderer.lastMove = performance.now();
      }
      return;
    }

    // ---------- 0.6) 对目标方向的操作（*label_2749，289330-289357）----------
    //    i → 周围 8 格出现方向箭头；方向键选定目标格的角色，回车 = 自身互动窗口。
    if (Elona.Interact && Elona.Interact.active) {
      e.preventDefault();
      if (e.key === 'Escape') {
        Elona.Interact.cancel();
        UI.pushMessage('取消了方向选择。');
        return;
      }
      if (e.key === 'Enter' || e.key === ' ' || e.key === '5') {
        Elona.Interact.confirm(game);
        UI.openSelfMenu(game);
        return;
      }
      if (Elona.Interact.dirOfKey(e.key)) {
        const r = Elona.Interact.pick(game, e.key);
        if (r && r.ok && r.npc) {
          // 0-Z1：289443 —— 该格角色有组队搭档（var_58(167) > 0）时先弹
          //   `txtselecttc 2`「タッグ左側 / タッグ右側」成员选择窗；
          //   选到谁就以谁为操作对象，再开操作弹窗（289481）。
          //   注意坐骑走的是 var_65(183) / txtselectride 2，与这里不是一回事。
          if (r.partner && Elona.Panels && Elona.Panels.openTagPick) {
            const nm = (c) => (c && (c.name || c.cname)) || '？';
            const C = Elona.Companion;
            const pair = (C && C.tagPairOf) ? C.tagPairOf(game, r.npc) : null;
            const left = pair ? pair.base : r.npc;
            const right = pair ? pair.follower : r.partner;
            Elona.Panels.openTagPick(game, [
              { label: `${nm(left)}（组队左侧）`, chara: left },
              { label: `${nm(right)}（组队右侧）`, chara: right },
            ], (chara) => {
              // 0-※：方向确定后先开「操作弹窗」（289481），选「解散」才解散
              UI.openActionMenu(game, chara);
            }, {
              title: '组队成员选择',
              note: '这一格有两名组队的同伴（源码 289443 的 txtselecttc 2）。要操作哪一位？',
              leftHint: '队长 / base',
              rightHint: '追随者',
              onCancel: () => Elona.Interact.clearFaces(),
            });
          } else {
            UI.openActionMenu(game, r.npc);
          }
          renderer.lastMove = performance.now();
        } else if (r && r.message) {
          UI.pushMessage(r.message);
        }
        return;
      }
      return;
    }

    // ---------- 1) 信息面板优先 ----------
    if (Elona.Panels && Elona.Panels.handleKey(e)) { e.preventDefault(); return; }

    // ---------- 1.5) 0-FS：自宅的装修模式（*label_2444 / *label_2670） ----------
    //   操作与源码一致（233370 的提示文本）：
    //     左键 = 铺当前地砖（可按住拖动连铺）/ 右键 = 取光标下的地砖 /
    //     方向键 = 移动屏幕 / 回车 = 可用地砖一览 / Esc = 退出
    if (Elona.Home && Elona.Home.design && Elona.Home.design.active) {
      const D = Elona.Home.design;
      if (e.key === 'Escape') {
        e.preventDefault();
        D.cancel();
        // 233398-233411：店铺装修结束重扫地面样本柜台（tile 37 → ibit 21）
        if (Elona.Property && Elona.Property.currentSite && Elona.ShopManage && Elona.ShopManage.markSamples) {
          const curSite = Elona.Property.currentSite(game);
          if (curSite && (curSite.type | 0) === 102) Elona.ShopManage.markSamples(game);
        }
        UI.pushMessage('结束了装修。');
        renderer.lastMove = performance.now();
        return;
      }
      // 233370 / 283618-283621：决定键 → `*label_2679` 可用地砖一览
      if (e.key === 'Enter' || e.key === ' ' || e.key === '5' || e.key === 't' || e.key === 'T') {
        e.preventDefault();
        Elona.Panels.openTilePalette(game, D.page | 0);
        return;
      }
      // 283644-283664：方向键移动**屏幕**（`var_58(1/2,0) += var_2181/2182`）
      const ddir = moveDirForKey(e);
      if (ddir) {
        e.preventDefault();
        const d = (Elona.Game && Elona.Game.DIRS) ? Elona.Game.DIRS[ddir] : null;
        if (d) D.moveScreen(d[0], d[1]);
        renderer.lastMove = performance.now();
        return;
      }
      e.preventDefault();
      return;
    }

    // ---------- 2) 世界地图步行模式 ----------
    //   0-FF：有模态窗口（背包 / 阅读窗 / NPC 菜单…）时**不**进这一段，
    //     否则在世界地图上打开背包后，方向键会被当成移动光标。
    if (game.worldMap && !modalOpen()) {
      if (useQuickSlotKey(e)) return;      // 主键盘数字 → 快捷槽（小键盘仍是移动）
      // 0-ZAt：原版在世界地图按 `var_167`（key_target）也走 `*label_2670` 的查看模式：
      //   主循环 605915 `if (var_138 == var_167) { var_2188 = 1; gosub *label_2670 }`
      //   与普通过地图锁定目标**是同一个键**。此前这里硬编码了 '*'，config.txt 把
      //   key_target 改成 '.' 后，普通地图用 '.'、世界地图却还要按 '*'。
      //   现在统一走 `Elona.Keys.actionFor(e) === 'target'`。
      const lookKey = (Elona.Keys && Elona.Keys.text)
        ? Elona.Keys.text('target') : '*';
      if (Elona.Keys && Elona.Keys.actionFor(e) === 'target') {
        e.preventDefault();
        const on = game.worldLookToggle();
        UI.pushMessage(on ? `查看模式：方向键移动光标，${lookKey} 或 Esc 退出。`
          : '退出查看模式。');
        renderer.lastMove = performance.now();
        return;
      }
      let wdir = moveDirForKey(e);
      if (game.worldLook) {
        if (wdir) {
          e.preventDefault();
          game.worldLookMove(wdir);
          renderer.lastMove = performance.now();
          return;
        }
        if (e.key === 'Enter' || e.key === ' ' || e.key === '5' || e.key === 'Escape') {
          e.preventDefault();
          game.worldLookToggle();
          UI.pushMessage('退出查看模式。');
          renderer.lastMove = performance.now();
          return;
        }
        if (e.key === 'M' || e.key === 'm') {
          e.preventDefault();
          game.leaveWorldMap();
          UI.hideWorldDebug();
          return;
        }
        e.preventDefault();
        return;
      }
      if (wdir) {
        e.preventDefault();
        game.worldMoveDir(wdir);
        if (!game.worldMap) UI.hideWorldDebug();
        return;
      }
      // 0-DG：站在 site 入口格上按回车进入（原版确认键 var_577 == 6）
      if (e.key === 'Enter' || e.key === ' ' || e.key === '5') {
        e.preventDefault();
        if (game.worldEnter && game.worldEnter()) { UI.hideWorldDebug(); }
        if (!game.worldMap) UI.hideWorldDebug();
        return;
      }
      // 0-HM：M 仍可离开世界地图（网页版直达入口的配套），
      //   Esc 交给下面的通用动作分派（打开菜单），不再「退回上一张地图」。
      if (e.key === 'M' || e.key === 'm') {
        e.preventDefault();
        game.leaveWorldMap();
        UI.hideWorldDebug();
        return;
      }
      // 0-FF：世界地图上仍要能打开背包(x/X)与阅读窗(r) —— 产权书正是
      //   「站在世界地图的空格上按 r 读」（232703 的「只能在世界地图使用」）。
      // 0-Z76：宝物地图挖宝 —— 原版在世界地图上按 key_dig(D) 挖脚下（*label_2736），
      //   挖出的物品按 key_get(g) 拾取。这两个键必须放行到动作分派。
      //   其余按键照旧吞掉，避免误触地图上的其它动作。
      if (!(e.key === 'x' || e.key === 'X' || e.key === 'r' || e.key === 'R'
        || e.key === 'D' || e.key === 'g' || e.key === 'G'
        || e.key === 'Escape')) return;
    }

    // ---------- 3) 其它弹窗 ----------
    if (panelOpen('npc')) {
      if (e.key === 'Escape' || e.key === 'o' || e.key === 'O') {
        e.preventDefault();
        // 0-Z22：二级选择菜单（label_3068）按 Esc 只取消当前层、回到上层对话
        if (UI.npcPick) {
          UI.npcPick = null;
          if (UI.npcDialog && UI.npcDialog.pick) UI.npcDialog = null;
          UI.renderNPC(game);
        } else UI.closeNPC();
        return;
      }
      // 方向键上下移动光标，回车确定（原版 `*label_2896` 的菜单光标）
      if (e.key === 'ArrowUp' || e.key === '8') {
        e.preventDefault(); UI.moveNPCSel(-1);
        return;
      }
      if (e.key === 'ArrowDown' || e.key === '2') {
        e.preventDefault(); UI.moveNPCSel(1);
        return;
      }
      if (e.key === 'Enter' || e.key === ' ' || e.key === '5') {
        e.preventDefault(); UI.activateNPCSel();
        return;
      }
      // 0-BW：菜单快捷键（原版 var_446 = "a".."s"，按键匹配见 272555-272560）
      if (e.key.length === 1 && /[a-s]/.test(e.key)) {
        const idx = 'abcdefghijklmnopqrs'.indexOf(e.key);
        if (idx >= 0 && UI.triggerNPCAction(idx)) { e.preventDefault(); return; }
      }
      return;
    }
    if (panelOpen('quest')) {
      // 0-Z49 / *label_2704：掲示板没有「接受」按钮 —— ↑↓ 在整个列表循环选择，
      // Enter 确认；二次确认里 ↑↓ 切换 y/n，y/n 也可直达，Esc 返回列表/关闭。
      if (e.key === 'Escape') {
        e.preventDefault();
        if (UI.questConfirm) UI.answerQuestConfirm(game, 1);
        else UI.closeQuestBoard();
      } else if (UI.questConfirm) {
        if (e.key === 'ArrowUp' || e.key === '8' || e.key === 'ArrowDown' || e.key === '2') {
          e.preventDefault();
          UI.moveQuestConfirm(e.key === 'ArrowUp' || e.key === '8' ? -1 : 1);
        } else if (e.key === 'y' || e.key === 'Y') {
          e.preventDefault(); UI.answerQuestConfirm(game, 0);
        } else if (e.key === 'n' || e.key === 'N') {
          e.preventDefault(); UI.answerQuestConfirm(game, 1);
        } else if (e.key === 'Enter' || e.key === ' ' || e.key === '5') {
          e.preventDefault(); UI.activateQuestSel(game);
        }
      } else if (e.key === 'ArrowUp' || e.key === '8') {
        e.preventDefault(); UI.moveQuestSel(game, -1);
      } else if (e.key === 'ArrowDown' || e.key === '2') {
        e.preventDefault(); UI.moveQuestSel(game, 1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault(); UI.changeQuestPage(game, -1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault(); UI.changeQuestPage(game, 1);
      } else if (e.key === 'Enter' || e.key === ' ' || e.key === '5') {
        e.preventDefault(); UI.activateQuestSel(game);
      } else if (e.key.length === 1 && /[a-dA-D]/.test(e.key)) {
        const i = 'abcd'.indexOf(e.key.toLowerCase());
        if (i >= 0) {
          e.preventDefault();
          UI.questIndex = (UI.questPage | 0) * (Elona.Quest ? Elona.Quest.PAGE_SIZE : 4) + i;
          UI.renderQuestBoard(game);
        }
      }
      return;
    }
    if (panelOpen('shop')) {
      // 0-EU：商店列表支持键盘操作（此前只有鼠标点击）
      //   ↑↓ 选择　←→ 翻页　Tab 切换买卖　Enter/空格 = 买/卖 1 个　T/Esc 关闭
      e.preventDefault();
      // 0-HO：商品列表按 x 打开的道具知识窗（与主界面共用 invInfo）
      //   打开时按键只用于翻页 / 关闭，不再移动商品光标。
      if (UI.invInfo) {
        if (e.key === 't' || e.key === 'T') {
          UI.closeInvInfo();
          UI.closeShop(game);
          return;
        }
        if (e.key === 'Escape' || e.key === 'x' || e.key === 'X' || e.key === 'Enter'
          || e.key === ' ' || e.key === '5') {
          UI.closeInvInfo();
          UI.el('shop').classList.remove('hidden');   // 回到商品列表
          return;
        }
        // 源码 300313-300325：情报窗翻页用左右键（key_pageup / key_pagedown）
        if (e.key === 'ArrowRight' || e.key === '+' || e.key === 'PageDown' || e.key === '2') {
          UI.turnInvInfoPage(1); return;
        }
        if (e.key === 'ArrowLeft' || e.key === '-' || e.key === 'PageUp' || e.key === '8') {
          UI.turnInvInfoPage(-1); return;
        }
        return;
      }
      if (e.key === 'Escape' || e.key === 't' || e.key === 'T') { UI.closeShop(game); return; }
      if (e.key === 'ArrowUp' || e.key === '8') { UI.moveShopSel(game, -1); return; }
      if (e.key === 'ArrowDown' || e.key === '2') { UI.moveShopSel(game, 1); return; }
      if (e.key === 'ArrowLeft' || e.key === '4' || e.key === 'PageUp' || e.key === '+') {
        UI.changeShopPage(game, -1); return;
      }
      if (e.key === 'ArrowRight' || e.key === '6' || e.key === 'PageDown' || e.key === '-') {
        UI.changeShopPage(game, 1); return;
      }
      if (e.key === 'Tab') { UI.toggleShopMode(game); return; }
      // 0-HO：x = 查看当前商品详情　r = 刷新货架（只在商品列表打开时生效，不触发读书）
      if (e.key === 'x' || e.key === 'X') { UI.toggleShopInfo(game); return; }
      if (e.key === 'r' || e.key === 'R') { UI.shopRefresh(game); return; }
      if (e.key === 'Enter' || e.key === ' ' || e.key === '5') {
        if (UI.shopPrompt) UI.shopPrompt(game);
        else UI.shopAct(game, UI.shopMode === 'buy' ? 'buy' : 'sell', 1);
        return;
      }
      return;
    }
    if (panelOpen('worldmap')) {
      if (e.key === 'Escape' || e.key === 'M' || e.key === 'm') {
        e.preventDefault(); UI.closeWorldMap();
      }
      return;
    }
    // 背包 / 装备 / 图鉴 / 鉴定 / 投掷选择 / 献祭（canvas 物品窗口）
    if (UI.invOpen) {
      const mode = UI.invMode;
      const nav = { ArrowUp: -1, '8': -1, k: -1, ArrowDown: 1, '2': 1, j: 1 };
      // ---- 道具的知识窗（*label_2833）：只有翻页与关闭 ----
      if (UI.invInfo) {
        if (e.key === 'Escape' || e.key === 'X' || e.key === 'x' || e.key === 'Shift'
          || e.key === 'Enter' || e.key === ' ' || e.key === '5') {
          e.preventDefault(); UI.closeInvInfo(); return;
        }
        // 源码 300313-300325：情报窗翻页用左右键（key_pageup / key_pagedown）
        if (e.key === 'ArrowRight' || e.key === '+' || e.key === 'PageDown' || e.key === '2') {
          e.preventDefault(); UI.turnInvInfoPage(1); return;
        }
        if (e.key === 'ArrowLeft' || e.key === '-' || e.key === 'PageUp' || e.key === '8') {
          e.preventDefault(); UI.turnInvInfoPage(-1); return;
        }
        e.preventDefault();
        return;
      }
      // 299352-299371：`var_2216`（config.txt 的 **key_mode2**，默认 "*"）在**道具列表**里
      //   切换 ibit(13)「大事なもの」——不会被误放下的锁定标记；
      //   在**丢弃列表**（var_486==2）里则是 299373-299381 的连续放置开关。
      // 299387-299395：`var_348`（key_mode，默认 "z"）切换 var_2251 情報切替。
      //   注意：源码是**直接比较按键**（`var_138 == var_2216`），优先级高于主循环的动作
      //   分派。所以即使 key_mode2 与别的动作同键（例如 key_search 也设成 ","），
      //   在道具列表里也要先生效 —— 不能走 actionFor 的全局优先级。
      const listKey = Elona.Keys.keyName(e);
      const boundTo = (id) => ((Elona.Keys.bindings && Elona.Keys.bindings[id]) || []).indexOf(listKey) >= 0;
      if (boundTo('lockitem')) {
        e.preventDefault();
        const dropPicker = mode === 'picker' && UI.invPicker && UI.invPicker.contDrop;
        if (mode === 'drop' || dropPicker) UI.toggleDropContinue();
        else UI.toggleKeep(game);
        return;
      }
      if (boundTo('quickslot')) {
        e.preventDefault();
        UI.toggleInvInfoCols();
        return;
      }
      if (mode === 'equip-pick') {
        // 296430：物品列表按 Esc 退回装备窗（不关窗）
        if (e.key === 'Escape' || e.key === 'w' || e.key === 'X') {
          e.preventDefault();
          UI.invMode = 'equip';
          UI.invSel = 0;
          UI.equipSlotN = -1;
          UI.invalidateInventory();
          return;
        }
      }
      if (mode === 'shop' && (e.key === 'x' || e.key === 'X')) {
        e.preventDefault();
        UI.toggleShopInfo(game);
        return;
      }
      if (mode === 'offer' && (e.key === 'c' || e.key === 'C')) {
        // 源码里「神に祈る」(var_2794) 与「神に捧げる」(var_2807) 是两个命令：
        //   祭坛归属神 ≠ 自己信仰时，祈祷会进入 *label_2609 祭坛画面（改宗 / 舍弃信仰）。
        //   Enter 直接开供奉列表（用户指定），改宗走这里的 `c`。
        e.preventDefault();
        UI.closeInventory();
        if (Elona.Panels && Elona.Panels.openAltar) Elona.Panels.openAltar(game);
        return;
      }
      if (e.key === 'x') {
        e.preventDefault();
        if (mode === 'equip') {
          UI.openEquipInfo(game);
        } else {
          const rows = UI.inventoryRows ? UI.inventoryRows(game) : [];
          const row = rows[UI.invSel | 0];
          if (row && typeof row === 'object' && row.f) UI.openInvInfo(game, row);
          else UI.pushMessage('那里没有道具。');
        }
        return;
      }
      if (e.key === 'Escape' || (e.key === 'X')
        || (mode === 'shop' && (e.key === 't' || e.key === 'T'))
        || (mode === 'throw' && (e.key === 'T'))
        || (mode === 'equip' && (e.key === 'w'))
        || (mode === 'equip-pick' && (e.key === 'w'))
        || (mode === 'spell' && (e.key === 'v'))) {
        e.preventDefault();
        UI.dropContinue = false;      // 299437：退出列表时清零 var_2263
        UI.closeInventory();
      } else if ((mode === 'use' || mode === 'spell') && quickSlotFromKey(e) >= 0) {
        // 0-Z9b：物品 / 法术列表里按主键盘 0-9 → 把当前项登记到快捷槽
        //   （源码 288884-288893 / 292040-292049）
        const slot = quickSlotFromKey(e);
        if (UI.bindQuickFromList(game, slot)) { e.preventDefault(); return; }
      } else if (mode === 'shop' && e.key === 'Tab') {
        e.preventDefault(); UI.toggleShopMode(game);
      } else if (mode === 'container' && (e.key === 'Tab' || e.key === '7' || e.key === '9')) {
        // 0-Z95：容器存取窗 —— 7 / 9 / Tab 在「取出」「存入」两个标签间切换（截图提示）
        e.preventDefault(); UI.toggleContainerTab();
      } else if (mode === 'exchange' && (e.key === 'Tab' || e.key === '7' || e.key === '9')) {
        // 0-Z96：同伴交出 / 收下窗 —— 7 / 9 / Tab 在「交出」「收下」间切换
        e.preventDefault(); UI.toggleExchangeTab();
      } else if (mode === 'shop' && (e.key === 'r' || e.key === 'R')) {
        e.preventDefault(); UI.shopRefresh(game);
      } else if (nav[e.key] !== undefined) {
        // ↑↓ / 8·2 / k·j = 上下移动光标（cursor_check 的 var_171/var_173 之外的主轴）
        e.preventDefault(); UI.moveSelection(game, nav[e.key]);
      } else if (e.key === 'PageUp' || e.key === '+' || e.key === 'ArrowLeft' || e.key === '4') {
        e.preventDefault(); UI.moveSelection(game, -16);
      } else if (e.key === 'PageDown' || e.key === '-' || e.key === 'ArrowRight' || e.key === '6') {
        e.preventDefault(); UI.moveSelection(game, 16);
      } else if (UI.selectByHotkey && UI.selectByHotkey(game, e.key)) {
        // 297387-297392：`repeat var_884 / if (var_138 == var_446(cnt))` ——
        //   config.txt 的 `key_set`（a..u）直接选中当前页第 cnt 行（物品 16 行/页、装备 14 行/页）。
        e.preventDefault();
      } else if (e.key === 'Enter' || e.key === ' ' || e.key === '5') {
        e.preventDefault(); UI.activateSelected(game);
      }
      return;
    }
    // 投掷目标选择：等待地图点击
    if (game.throwState) {
      if (e.key === 'Escape' || e.key === 'T' || e.key === 't') {
        e.preventDefault();
        game.throwState = null;
        UI.pushMessage('取消了投掷。');
      }
      return;
    }

    // ---------- 3.5) F2 技能监视（F4 已改作修改器；消息栏展开仍按 `/`） ----------
    if (e.key === 'F2') {
      e.preventDefault();
      if (Elona.Hud) {
        const on = Elona.Hud.toggleSkillMonitor();
        UI.pushMessage(on ? '技能監視：表示' : '技能監視：非表示');
      }
      return;
    }

    // ---------- 3.9) 窗口打开时按键不得穿透到地图 ----------
    //   `Panels.handleKey` 只吃掉窗口真正用到的键（↑/↓/回车…），←/→ 与空列表时的
    //   ↑/↓ 会漏到下面；不在这里拦住，角色就会在弹窗背后走掉。
    if (modalOpen()) { e.preventDefault(); return; }

    // ---------- 3.92) 异常状态导致的行动阻断（start.hsp 604432）----------
    //   窒息>=15 / 睡眠 / 麻痹(1/2) / 気絶 / 行動不能 / buff57(1/10) 时跳过本次行动，
    //   但仍消耗一回合（goto *label_4358）。放在弹窗检查之后，避免影响菜单操作。
    if (game.state === STATE.PLAY && Elona.Status && Elona.Status.actionBlocked) {
      const b = Elona.Status.actionBlocked(game, game.player);
      if (b.blocked) {
        e.preventDefault();
        const MSG = {
          dyspnea: '你喘不过气来，什么也做不了。',
          sleep: '你睡得很沉……',
          paralysis: '你的身体不听使唤。',
          unconscious: '你失去了意识。',
          incapacitated: '你动弹不得。',
          buff57: '你被定在原地。',
        };
        UI.pushMessage(MSG[b.reason] || '你无法行动。');
        game.endTurn();
        return;
      }
    }

    // ---------- 3.95) 宠物竞技场观战 ----------
    // 0-Z24 / 605200-605288（*label_4360）：原版观战循环里
    //   · ←/→ 在存活的出战宠物之间切换镜头（var_1334，snd 5）；
    //   · **除 Esc 以外的任意键** → `gosub *label_2104`，跑一个正常回合
    //     （宠物和怪物都走常规 AI，胜负由 605150-605199 判定）；
    //   · Esc →「試合を放棄する？」→ 是 → var_1845=2（判负）→ 结算并离场。
    if (Elona.Arena && Elona.Arena.isWatching && Elona.Arena.isWatching(game)) {
      const A = Elona.Arena;
      // 放弃确认（605265-605280）：Y = 放弃，N / Esc = 继续
      if (game.arena && game.arena.forfeitAsk) {
        e.preventDefault();
        if (e.key === 'y' || e.key === 'Y' || e.key === 'Enter') {
          const r = A.watchForfeit(game);
          if (r && r.message && UI.pushMessage) UI.pushMessage(r.message);
          renderer.lastMove = performance.now();
        } else if (e.key === 'n' || e.key === 'N' || e.key === 'Escape') {
          game.arena.forfeitAsk = false;
          if (UI.pushMessage) UI.pushMessage('比赛继续。');
        }
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        game.arena.forfeitAsk = true;
        if (UI.pushMessage) UI.pushMessage('要放弃比赛吗？（Y 放弃 / N 继续）');
        return;
      }
      e.preventDefault();
      // ←/→ 先切镜头，再和别的键一样走一个回合（605247-605250）
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') A.watchCycle(game, -1);
      else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') A.watchCycle(game, 1);
      const r = A.watchTick(game);
      if (r && r.message && UI.pushMessage) UI.pushMessage(r.message);
      // 焦点宠物被击倒后可能换成别的宠物，镜头每帧由 renderer 重新取
      renderer.lastMove = performance.now();
      return;
    }

    // ---------- 4) 载具鸣笛（产权书说明：s 键，仅音效，无实际作用） ----------
    if ((e.key === 's' || e.key === 'S') && Elona.Vehicle && Elona.Vehicle.horn) {
      const r = Elona.Vehicle.horn(game);
      if (r && r.ok) {
        e.preventDefault();
        if (r.message) UI.pushMessage(r.message);
        return;
      }
    }

    // ---------- 4) 快捷槽 / 移动 ----------
    // 0-FZ / A33：主键盘数字先按原版走快捷槽；小键盘数字与方向键才是移动。
    if (useQuickSlotKey(e)) return;
    let dir = moveDirForKey(e);
    if (dir) {
      e.preventDefault();
      if (game.movePlayer(dir)) {
        renderer.lastMove = performance.now();
        consumePending();
      }
      return;
    }

    // ---------- 5) 动作分派 ----------
    // M：世界地图（原版由 428 归返/道具进入，网页版保留 M 作为直达入口）
    if (e.key === 'M') { e.preventDefault(); startWorldMap(); return; }

    const action = Elona.Keys.actionFor(e);
    if (!action) return;
    e.preventDefault();
    dispatchAction(action);
  });

  // ---------- 0-FS：装修模式的鼠标操作（*label_2670） ----------
  //   283642-283643：光标 = 鼠标所在格（`var_803 = limit(mousex-var_807,0,var_216)/48`），
  //     所以只要移动鼠标，预览框就跟着走，不需要点击；
  //   283630-283641：右键 = 取光标下的地砖；
  //   233375-233389：左键（按住不放也一样）= 把光标格铺成当前地砖。
  //     原版是每帧铺一格，快速拖动会漏格，这里把两次鼠标位置之间的格子补齐。
  const designActive = () => !!(Elona.Home && Elona.Home.design && Elona.Home.design.active);
  const designCellAt = (ev) => {
    const canvas = document.getElementById('screen');
    const rect = canvas.getBoundingClientRect();
    // 283642-283643：`limit(mousex - var_807, 0, var_216)` —— 鼠标超出地图区域时
    //   钳在边界上，而不是落到消息窗下面的格子。
    const sx = Math.max(0, Math.min((ev.clientX - rect.left) * (800 / rect.width), 799));
    const sy = Math.max(0, Math.min((ev.clientY - rect.top) * (600 / rect.height), 511));
    return renderer.screenToCell(game, sx, sy);
  };
  let designDrag = null;          // 上一次铺过的格子（拖动时用来补线）

  document.getElementById('screen').addEventListener('mousemove', (ev) => {
    if (!designActive()) return;
    const D = Elona.Home.design;
    const c = designCellAt(ev);
    if (!game.map || !game.map.inBounds(c.x, c.y)) return;
    if (designDrag) {
      D.paintPath(game, designDrag.x, designDrag.y, c.x, c.y);
      designDrag = { x: c.x, y: c.y };
      D.moveTo(c.x, c.y);
      renderer.lastMove = performance.now();
      return;
    }
    if (D.moveTo(c.x, c.y)) renderer.lastMove = performance.now();
  });

  document.getElementById('screen').addEventListener('mousedown', (ev) => {
    if (!designActive()) return;
    const D = Elona.Home.design;
    const c = designCellAt(ev);
    if (!game.map || !game.map.inBounds(c.x, c.y)) return;
    if (ev.button !== 0) return;          // 右键交给 contextmenu 处理
    ev.preventDefault();
    D.moveTo(c.x, c.y);
    D.paint(game);
    designDrag = { x: D.x | 0, y: D.y | 0 };
    renderer.lastMove = performance.now();
  });

  window.addEventListener('mouseup', () => { designDrag = null; });
  document.getElementById('screen').addEventListener('mouseleave', () => { designDrag = null; });

  // 画布点击：物品窗口行选择 / 投掷目标格
  document.getElementById('screen').addEventListener('click', (ev) => {
    // 飞行动画未播完时忽略点击（与键盘入口同一把锁）
    if (game.isTurnLocked && game.isTurnLocked()) return;
    // 0-FS：装修模式的点击已在 mousedown 里处理（要支持按住拖动）
    if (designActive()) return;
    const canvas = ev.currentTarget;
    const rect = canvas.getBoundingClientRect();
    const sx = (ev.clientX - rect.left) * (800 / rect.width);
    const sy = (ev.clientY - rect.top) * (600 / rect.height);

    if (UI.invOpen) {
      // 道具的知识窗：点窗口外/内都关闭（cursor_check 的「左键=确定」）
      if (UI.invInfo) { UI.closeInvInfo(); return; }
      // 0-GU / 297030：点击右上方命令页签栏切换道具窗口 / 标签
      if (sy >= 10 && sy <= 62 && sx >= 306 && sx <= 781) {
        if (UI.invMode === 'shop' && game.shopSession && (game.shopSession.role | 0) !== 1016) {
          const ti = Math.floor((sx - 326) / 44);
          if (ti === 0 && UI.shopMode !== 'buy') { UI.toggleShopMode(game); return; }
          if (ti === 1 && UI.shopMode === 'buy') { UI.toggleShopMode(game); return; }
        } else if (UI.invMode === 'container' && UI.invContainer) {
          const ti = Math.floor((sx - 326) / 44);
          if (ti === 0 && UI.invContainer.tab !== 'take') { UI.toggleContainerTab(); return; }
          if (ti === 1 && UI.invContainer.tab !== 'put') { UI.toggleContainerTab(); return; }
        } else if (UI.invMode === 'exchange' && UI.invExchange && UI.invExchange.allowTake !== false) {
          const ti = Math.floor((sx - 326) / 44);
          if (ti === 0 && UI.invExchange.tab !== 'give') { UI.toggleExchangeTab(); return; }
          if (ti === 1 && UI.invExchange.tab !== 'take') { UI.toggleExchangeTab(); return; }
        } else if (UI.invCmdBar && Elona.ItemCmd) {
          // 0-GU：点击页签 → 切到对应道具窗口（列表与绘制同一套 ItemCmd.tabs）
          const cmds = Elona.ItemCmd.tabs ? Elona.ItemCmd.tabs(game)
            : Elona.ItemCmd.commands(Elona.ItemCmd.group(game));
          const ti = Math.floor((sx - 326) / 44);
          if (ti >= 0 && ti < cmds.length && cmds[ti] !== UI.currentItemCmdId(game)) {
            if (UI.dropContinue) UI.dropContinue = false;
            UI.openItemCmd(game, cmds[ti]);
            return;
          }
        }
      }
      // 装备窗：点行 = 选中 + 确认（cs_list 的鼠标分支）
      if (UI.invMode === 'equip') {
        const eq = UI.equipmentRows(game);
        const EX = 80, EY = 84, EH = 19, EN = 14;
        if (sx >= EX + 26 && sx <= EX + 618
          && sy >= EY + 60 && sy < EY + 60 + EN * EH) {
          const i = Math.floor((sy - (EY + 60)) / EH);
          const page = Math.floor((UI.equipSel | 0) / EN);
          const idx = page * EN + i;
          if (idx >= 0 && idx < eq.length) {
            UI.equipSel = idx;
            UI.activateSelected(game);
          }
        }
        return;
      }
      const rows = UI.inventoryRows(game);
      const INV_X = 80, INV_Y = 84, ROW_H = 19, ROWS = 16;
      const pages = Math.max(1, Math.ceil(rows.length / ROWS));
      const page = Math.min(pages - 1, Math.floor((UI.invSel | 0) / ROWS));
      if (sx >= INV_X + 70 && sx <= INV_X + 710
        && sy >= INV_Y + 60 && sy <= INV_Y + 60 + ROWS * ROW_H) {
        const i = Math.floor((sy - (INV_Y + 60)) / ROW_H);
        const idx = page * ROWS + i;
        if (idx >= 0 && idx < rows.length) {
          UI.invSel = idx;
          UI.activateSelected(game);
        }
      }
      return;
    }

    // 瞄准中：点击地图 = 把光标挪到那一格（原版 `cursor_check` 的鼠标分支，283642）
    if (Elona.Aim && Elona.Aim.active) {
      const c = renderer.screenToCell(game, sx, sy);
      if (Elona.Aim.moveTo(c.x, c.y) && Elona.Panels) Elona.Panels.aimRefresh(game);
      return;
    }

    if (game.state !== STATE.PLAY || !game.throwState) return;
    const tc = renderer.screenToCell(game, sx, sy);
    if (game.map && game.map.inBounds(tc.x, tc.y)) game.throwAt(tc.x, tc.y);
  });

  // 0-FS：装修模式下的右键 = 取光标处的地砖（*label_2670「右クリックでタイルの取得」）
  document.getElementById('screen').addEventListener('contextmenu', (ev) => {
    if (!designActive()) return;
    ev.preventDefault();
    const D = Elona.Home.design;
    const c = designCellAt(ev);
    if (game.map && game.map.inBounds(c.x, c.y)) {
      D.moveTo(c.x, c.y);
      D.pick(game);
      UI.pushMessage(`取到了地砖 ${D.tile}。`);
    }
  });

  // 物品窗口滚轮翻页
  document.getElementById('screen').addEventListener('wheel', (ev) => {
    if (!UI.invOpen) return;
    ev.preventDefault();
    UI.moveSelection(game, ev.deltaY > 0 ? 16 : -16);
  }, { passive: false });

  // ---------- 存档 ----------
  async function doSave(slot) {
    const id = slot || 'slot1';
    // 0-Z40：存档槽名（slot1/slot2…）映射到基因槽位，基因/遗产随存档保存。
    game._geneSlotForSave = Math.max(0, Math.min(7, (parseInt(String(id).replace(/\D/g, ''), 10) || 1) - 1));
    try {
      await Elona.Save.save(id, game.serialize(), {
        // 0-Z40：异槽保存且旧缓存档尚未落盘时，必须由玩家手动选择文件夹授权，
        // 否则拒绝另存（不能丢掉旧存档）。
        onNeedFolder: () => UI.pushMessage('另存到新槽位前，需要选择本地 saves/ 文件夹以保存当前缓存中的旧存档。'),
        promptFolder: () => Elona.Save.connectFolder(),
      });
      if (Elona.Save.mode === 'both') {
        UI.pushMessage(`已保存到存档槽 ${id}（浏览器缓存 + 磁盘 saves/${id}/）。`);
      } else {
        UI.pushMessage(`已保存到存档槽 ${id}（浏览器缓存；未连接 saves/ 文件夹）。`);
      }
      return true;
    } catch (err) {
      UI.pushMessage('保存失败: ' + err.message);
      return false;
    }
  }

  /**
   * 读档。
   * @param {string} slot 槽位
   * @param {boolean} quiet true = 失败时写进消息窗（用于快捷键 / 自动读档），不弹 alert
   */
  async function doLoad(slot, quiet) {
    const id = slot || 'slot1';
    if (titleScreen) titleScreen.stop();
    UI.setLoading(true);
    try {
      let data = null;
      try {
        data = await Elona.Save.load(id);
      } catch (errLoad) {
        // F2 快速读档：没有 quick 档就只提示「没有快速存档」，不自动读别的槽位。
        if (id === 'quick') { UI.pushMessage('没有快速存档。'); return false; }
        throw errLoad;
      }
      // 读档会替换整份游戏状态，先把上一个存档留下的窗口全部关掉
      UI.closeInventory();
      if (Elona.Panels) Elona.Panels.close();
      await game.deserialize(data);
      await renderer.loadSheet(game.map.tileset);
      await renderer.loadCharacterSheet();
      UI.clearMessages();
      UI.rebuildMessages(game.messages);
      UI.show('game');
      renderer.lastMove = performance.now();
      // 读档后把 BGM 切到存档所在地图（与 onMapChange 一致）
      if (Elona.Audio) Elona.Audio.bgm((game.dungeonDepth | 0) > 0 ? 'field' : 'town');
      deathHandled = false;
      deathToken++;          // 取消尚未执行的死亡自动读档
      startLoop();
      return true;
    } catch (err) {
      if (quiet) UI.pushMessage('读档失败: ' + err.message);
      else alert('读档失败: ' + err.message);
      return false;
    } finally {
      UI.setLoading(false);
    }
  }
  Elona.loadGame = doLoad;
  Elona.saveGame = doSave;

  // 0-HD：玩家死亡 —— 有存档自动读最新的一份，没有存档回标题画面
  let deathHandled = false;
  let deathToken = 0;
  async function handleDeath() {
    const my = ++deathToken;
    // 先让死亡消息留在消息窗里，再读档，避免瞬间闪回
    await new Promise((r) => setTimeout(r, 1200));
    // 期间玩家自己按 F2 / 读档了 → 放弃这次自动读档
    if (my !== deathToken) return;
    if (!Elona.Save) { toMenu(); return; }
    const slot = await Elona.Save.latest().catch(() => null);
    if (my !== deathToken) return;
    if (!slot) {
      UI.pushMessage('没有可读取的存档，返回标题画面。');
      toMenu();
      return;
    }
    UI.pushMessage(`自动读取最新存档（${slot}）……`);
    const ok = await doLoad(slot, true);
    if (!ok || game.state !== STATE.PLAY) toMenu();
  }

  // ---------- 界面流程 ----------
  function toMenu() {
    game.state = STATE.MENU;
    UI.closeInventory();
    if (Elona.Panels) Elona.Panels.close();
    if (Elona.Audio) Elona.Audio.stopBgm();
    UI.show('menu');
    if (titleScreen) titleScreen.start();
  }
  Elona.toTitle = toMenu;

  let raceClassData = null;
  let profileData = null;
  let skillNames = {};
  let featTable = null;
  let createState = null;      // 0-FG：由 view/charcreate.js 持有，通过 bindState 回传

  function rollProfile() {
    return Array.from({ length: 5 }, () => 1 + game.rng.rnd(45));
  }

  function escHtml(s) {
    return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  /** 0-FG：8 步向导用的"薄适配层"——只做数据读写，UI 全在 view/charcreate.js */
  /** 0-FH：经历改为中文短句（profiletext.js），未收录时回退英文原句 */
  function profileText(profile) {
    if (Elona.ProfileText) return Elona.ProfileText.lines(profile, profileData);
    return (profile || []).map((v, i) => (profileData.groups[i] || [])[v] || '—');
  }
  /** 角色 → 中文经历（c 键人物信息窗用） */
  function profileOf(c) {
    if (Elona.ProfileText) return Elona.ProfileText.of(c, profileData);
    return [];
  }
  function raceName(k, lang) {
    const jp = (raceClassData.races[k] || {}).jpName;
    if (lang === 'jp') return jp || k;
    if (lang === 'ch') return (Elona.RaceName ? Elona.RaceName.zh(k) : jp) || k;
    return k;
  }
  function classNameOf(k, lang) {
    const jp = (raceClassData.classes[k] || {}).jpName;
    if (lang === 'jp') return jp || k;
    if (lang === 'ch') return (Elona.RaceName ? Elona.RaceName.classZh(k) : jp) || k;
    return k;
  }
  /**
   * 0-FH：天赋的多级名称 / 中文说明。
   * feats.json 的 `levels[lv-1].ch` 是每一级的名字（幸运者 → 罕见幸运 → 幸运女神的宠爱），
   * `nameCh` 是一级名，`ranks[0].ch` 是取得时的说明——全部取中文字段，不显示日文。
   */
  function featName(id, lv) {
    const f = featTable && featTable.feats[String(id)];
    if (!f) return '天赋 ' + id;
    const n = Math.max(0, ((lv | 0) || 1) - 1);
    const byLevel = f.levels && f.levels[n];
    // 【A24】B4 语言切换：英文模式取原版英文名、日文模式取日文原名
    const cur = (Elona.Lang && Elona.Lang.current) ? Elona.Lang.current() : 'ch';
    if (cur === 'en') return (byLevel && byLevel.en) || f.name || f.nameCh || ('天赋 ' + id);
    if (cur === 'jp') return (byLevel && byLevel.jp) || f.name || f.nameCh || ('天赋 ' + id);
    const byLevelCh = byLevel && byLevel.ch;
    return byLevelCh || f.nameCh || (f.ranks && f.ranks[0] && f.ranks[0].ch)
      || f.name || ('天赋 ' + id);
  }
  function featDesc(id) {
    const f = featTable && featTable.feats[String(id)];
    if (!f) return '';
    const r = (f.ranks && f.ranks[0]) || {};
    // 【A24】英文 / 日文模式取原版对应字段，中文模式保持汉化名
    const cur = (Elona.Lang && Elona.Lang.current) ? Elona.Lang.current() : 'ch';
    if (cur === 'en') return r.en || f.name || f.nameCh || '';
    if (cur === 'jp') return r.jp || f.name || f.nameCh || '';
    return r.ch || f.nameCh || r.jp || f.name || '';
  }
  /** var_92(2)：该天赋的最高等级（285809「これ以上取得できない」） */
  function featMax(id) {
    if (Elona.Feat && Elona.Feat.maxLevelOf) return Elona.Feat.maxLevelOf(id) | 0;
    const f = featTable && featTable.feats[String(id)];
    return f ? ((f.maxLevel | 0) || 1) : 1;
  }
  /** skills.json 的 skillNames[id].ch（0-FH：创建流程统一中文） */
  function skillName(id) {
    const r = skillNames[String(id)] || {};
    return r.ch || r.jp || ('技能 ' + id);
  }

  /**
   * 进入角色创建页：载入数据，启动 8 步向导。
   * @param {object} [createOpts] { inherit?:boolean } —— 从主菜单「冒险者的传承」进入时预设继承开关
   */
  async function initCreate(createOpts) {
    raceClassData = await Elona.Data.table('race_class');
    profileData = await Elona.Data.table('profile');
    if (Elona.Feat) await Elona.Feat.loadTable();
    const st = await Elona.Data.table('skills');
    skillNames = (st && st.skillNames) || {};
    try { featTable = await Elona.Data.table('feats'); } catch (_) { featTable = null; }
    await Elona.CharCreate.start({
      root: document.getElementById('cc-root'),
      inherit: !!(createOpts && createOpts.inherit),
      data: { raceClass: raceClassData, profile: profileData, skills: st, feats: featTable },
      api: {
        /**
         * 0-FI：*label_3103 被调用两次（var_428=0 普通 / var_428=1 额外），
         * 所以候选顺序是「11 个普通种族 → 65 个隐藏种族」，隐藏项加 (extra) 标记。
         */
        races: () => {
          const l = raceClassData.raceList;
          return l.filter(r => r[1] === 0).map(r => r[0])
            .concat(l.filter(r => r[1] !== 0).map(r => r[0]));
        },
        isHiddenRace: (k) => {
          const row = raceClassData.raceList.find(r => r[0] === k);
          return !!(row && row[1] !== 0);
        },
        classes: () => raceClassData.classList.map(c => c[0]),
        raceName, className: classNameOf,
        /** 0-FH/0-FI：说明取中文；隐藏种族按初始技能生成中文说明 */
        descText: (raceKey, classKey, withClass) => {
          if (!Elona.RaceName) return '';
          if (withClass) return Elona.RaceName.classDesc(classKey);
          const t = Elona.RaceName.trait(raceKey);
          if (t) return t;
          const rec = raceClassData.races[raceKey] || {};
          const ids = Object.keys(rec.skills || {}).map(Number)
            .filter(id => id >= 100 && (rec.skills[String(id)] | 0) !== 0)
            .slice(0, 8);
          const nms = ids.map(id => (skillNames[String(id)] || {}).ch).filter(Boolean);
          return `隐藏种族「${Elona.RaceName.zh(raceKey)}」。`
            + (nms.length ? `初始习得：${nms.join('、')}。` : '')
            + '装备部位与成长方向与普通种族不同，请谨慎选择。';
        },
        /** 0-FI：中文别名 / 游戏模式 */
        // 用独立 RNG，避免 16 个别名的随机消耗扰动 game.rng（后续世界地图/掉落序列）
        rollAliases: () => (Elona.TitleText
          ? Elona.TitleText.list(new Elona.RNG((Date.now() ^ (Math.random() * 1e9)) | 0), 16)
          : ['流浪者', '无名氏']),
        modes: () => (Elona.GameMode ? Elona.GameMode.MODES : []),
        modeByValue: (v) => (Elona.GameMode
          ? Elona.GameMode.byValue(v) : { zh: '本质', key: 'Essential', value: 0 }),
        // A132：是否存在上一代遗产（决定「冒险家的传承」开局项是否可用）
        hasLegacy: () => !!(Elona.Heirloom && Elona.Heirloom.has && Elona.Heirloom.has()),
        heirloomInfo: () => {
          const H = Elona.Heirloom;
          if (!H || !H.load) return null;
          try { return H.load(); } catch (e) { return null; }
        },
        profileText, profileOf, rollProfile,
        rng: () => game.rng,
        bindState: (s) => { createState = s; },
        build: async (state, reroll) => { await rebuildPreview(state, reroll); return state.player; },
        featCandidates,
        featName, featDesc, featMax, skillName,
        preview: drawPreview,
        ensurePcc: (p) => { if (Elona.PCC) Elona.PCC.ensure(p, game.rng); },
        refreshPcc: (p) => { if (Elona.PCC) Elona.PCC.preload(p).catch(() => {}); },
        randomLook: (state) => {
          const p = state.player;
          if (!p || !Elona.PCC) return;
          p.pcc = null;
          Elona.PCC.ensure(p, game.rng);
          Elona.PCC.preload(p).catch(() => {});
        },
        done: doCreate,
        cancel: () => { UI.show('menu'); if (titleScreen) titleScreen.start(); },
      },
    });
  }

  /**
   * 重建预览角色（*label_3103 / *label_3104 的种族+职业应用）。
   * reroll=true 时按原版 221282-221287 对未锁定的 8 项属性做随机下调。
   */
  async function rebuildPreview(state, reroll) {
    const name = state.name || 'Elona';
    const raceKey = state.race, classKey = state.class;
    const gender = state.gender | 0;
    const prev = state.player;
    const p = await game.buildPlayer(name, raceKey, classKey,
      { gender, profile: state.profile });
    if (prev && prev.pcc) p.pcc = prev.pcc.slice();

    if (reroll && prev) {
      for (let id = 10; id <= 17; id++) {
        const base = p.potential[id] | 0;
        if (state.locked.has(id)) {
          const v = prev.skill(id);
          p.potential[id] = v * 1000000 + (base % 1000000);
          p.setSkill(id, v);
        } else {
          const red = game.rng.rnd(Math.floor(base / 2000000) + 1) * 1000000;
          p.potential[id] = Math.max(1000000, base - red);
          p.setSkill(id, Math.floor(p.potential[id] / 1000000));
        }
      }
    }

    if (Elona.PCC) {
      try { await Elona.PCC.loadPalette(); } catch (_) { /* 无图时跳过 */ }
      if (!p.pcc) Elona.PCC.ensure(p, game.rng);
      Elona.PCC.preload(p).catch(() => {});
    }
    const st = Elona.Stats.calcMaxStats(p, { creatureId: 0 });
    p.hpMax = st.hpMax; p.mpMax = st.mpMax; p.spMax = st.spMax;
    p.hp = p.hpMax; p.mp = p.mpMax; p.sp = p.spMax;
    p.set(13, state.portrait | 0);
    if (state.height) p.set(19, state.height | 0);
    if (state.weight) p.set(20, state.weight | 0);
    if (state.age) p.set(21, (game.year | 0) - (state.age | 0));
    if (Elona.AP && Elona.AP.snapshot) {
      p.set(160, 0); p.set(198, 0); p.set(199, 0);
      Elona.AP.snapshot(p);
    }
    state.player = p;
    return p;
  }

  /** 把 PCC 合成帧画到任意尺寸的 canvas（兼容旧 #pc-preview 与向导里的预览框） */
  function drawPreview(p, cv, opts) {
    if (!p || !cv || !Elona.PCC) return;
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, cv.width, cv.height);
    if (opts && opts.portrait) return;
    const fr = Elona.PCC.frame(p, 0);
    if (fr) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(fr, 0, 0, 32, 48, 0, 0, cv.width, cv.height);
    }
  }

  /**
   * 天赋候选（*label_2697 → `gosub *label_0043` 的说明模式）：
   *   `Feat.available` 已按 `catOf(id) === 0` 与 `textStat === 1` 过滤。
   * 0-FH：源码**不**按等级过滤，因为已满级 / 已取得的天赋仍在「可取得」段里，
   *   玩家可反复选同一项升到下一级（285802-285837）。等级上限由向导按 maxLevel 判定。
   */
  function featCandidates(p) {
    if (!Elona.Feat || !p) return [];
    return Elona.Feat.available(p, game) || [];
  }

  async function doCreate(state) {
    const cs = state || createState;
    if (!cs || !cs.player) return;
    const p = cs.player;
    p.name = cs.name || 'Elona';
    p.set(13, cs.portrait | 0);
    // 0-FI：220533-220610 的别名（var_63(1)）与 221624-221644 的模式（var_65(273)）
    p.alias = cs.alias || '';
    p.title = cs.alias || '';
    p.cname = cs.alias ? `${p.name}「${cs.alias}」` : p.name;
    if (Elona.GameMode) Elona.GameMode.set(game, cs.mode | 0, false);
    UI.setLoading(true);
    try {
      await game.startGame(p, p.className, {
        feats: (cs.feats || []).slice(),
        skill: cs.skill | 0,
        inherit: !!cs.inherit,     // A132：冒险家的传承（var_1481 非空 → *label_2857）
        age: cs.age | 0,
        height: cs.height | 0,
        weight: cs.weight | 0,
      });
      await renderer.loadSheet(game.map.tileset);
      await renderer.loadCharacterSheet();
      UI.clearMessages();
      for (const m of game.messages) UI.pushMessage(m, true);
      UI.show('game');
      startLoop();
      if (Elona.Audio) Elona.Audio.bgm('town');
      // 开场剧情：源码 602926-602928（新游戏 var_577==5 → var_1877=0 → gosub *label_4295）
      if (Elona.SceneView) {
        await Elona.SceneView.play(game, 0, {
          auto: !!(Elona.Options && Elona.Options.values.sceneAuto),
        }).catch(() => { /* 剧本缺失时不阻塞进入游戏 */ });
      }
      // ロミアスの秘密の経験（717）继承者：源码 413800-413928 的开场洞穴剧情
      //   （拉纳依尔/罗米阿斯对话 + (28,6) 溅血 + ★《乞丐的项链》705）
      if (game._lomiasLegacy && typeof game.startLomiasLegacyScene === 'function') {
        game.startLomiasLegacyScene();
        game._lomiasLegacy = false;
        renderer.lastMove = performance.now();
      }
      // 开场之后紧接着跑一次触发链：vernis（地图 5）在主任务状态 <9 时播区块 1
      if (Elona.Story) {
        await Elona.Story.onMapEnter(game, {
          auto: !!(Elona.Options && Elona.Options.values.sceneAuto),
        }).catch(() => {});
      }
      // 0-Z9y：源码 247786-247795 —— 过场播完之后才把「ペットとの再会」压进队列
      if (game && typeof game.checkStoryEvents === 'function') game.checkStoryEvents();
    } catch (err) {
      alert('创建失败: ' + err.message);
    } finally {
      UI.setLoading(false);
    }
  }

  // ---------- 启动 ----------
  async function boot() {
    // 启动时读取项目根目录 config.txt（若不存在则保持默认配置）
    if (Elona.Config && Elona.Config.loadAndApply) {
      await Elona.Config.loadAndApply();
    }
    // 舞台缩放（0-FR）：画布保持 800×600 分辨率，只放大显示到 1.25 倍；
    // 窗口装不下时自动收小，避免被裁掉边框/消息窗。
    fitStage();
    // 窗口底色（原版 interface.bmp 的 144×96 纹理）先准备好：
    //   NPC/商店/掲示板这些 DOM 面板也用它，不能等到第一次开 Panels 才设 --pui-tile。
    if (Elona.Panels && Elona.Panels.paperTile) Elona.Panels.paperTile();
    // ---------- 启动预加载 ----------
    // 原来每个数据表都是「第一次用到才读」，首次进商店/施法/打开调合会卡一下。
    // 这里按 data/index/manifest.json 一次性读进内存（Data.fetchJson 自带缓存）。
    const bootEl = document.getElementById('boot-loading');
    if (Elona.Data && Elona.Data.preload) {
      try {
        const r = await Elona.Data.preload((d, t) => {
          if (bootEl) bootEl.textContent = `载入数据 ${d} / ${t} …`;
        });
        console.log(`[启动] 预加载 ${r.count} 个数据文件（约 ${(r.bytes / 1024).toFixed(0)} KB）`);
        if (r.failed.length) console.warn('[启动] 预加载失败:', r.failed);
      } catch (e) {
        // 清单缺失时不阻塞启动，退回原来的懒加载
        console.warn('[启动] 预加载跳过:', e.message);
      }
    }
    // 世界地图 site 表（var_132）：fish 的专属鱼池、牧场/农场判定都用它
    if (Elona.Sites) {
      await Elona.Sites.load();
      if (Elona.Towns && Elona.Towns.syncCoords) Elona.Towns.syncCoords();
      const st = Elona.Sites.stats();
      if (st) console.log(`[启动] site 表 ${st.count} 条 / ${st.worlds.length} 个世界地图 / ${st.names} 个名称`);
    }
    // 剧情推进表（check_quest 的 15 条规则）
    if (Elona.QuestCheck) {
      await Elona.QuestCheck.load();
      const qp = Elona.QuestCheck.table;
      if (qp) console.log(`[启动] 剧情推进规则 ${qp.count} 条`);
    }
    // 魔杖效果表（`*label_1934` 的 var_59 == 14 分支）
    if (Elona.Wand) {
      await Elona.Wand.load();
      const wt = Elona.Wand.table;
      if (wt) console.log(`[启动] 魔杖表 ${wt.count} 条`);
    }
    // 神谕台词表（#deffunc txtgod，22413-23784）
    if (Elona.Faith && Elona.Faith.loadTxtgod) {
      const tg = await Elona.Faith.loadTxtgod();
      if (tg) console.log(`[启动] 神谕台词 ${Object.keys(tg.contexts).length} 个语境`);
    }
    // 文本变量表（{player} / {ある} / {seOk} …）：`*label_0258` 的替换数据
    if (Elona.TextVar) {
      try {
        await Elona.TextVar.load();
        const vt = Elona.TextVar.data;
        console.log(`[启动] 文本变量表 ${vt.meta.funcCount} 个语气函数 / ${vt.meta.phraseCount} 条短语 / ${Object.keys(vt.se).length} 个音效标记`);
      } catch (e) {
        console.warn('[启动] 文本变量表加载失败:', e.message);
      }
    }
    // 书本正文 / 书名表（*label_2759 与 itemname 30115-30117 的 var_725）：
    //   物品名（「题为《…》的书」）是同步渲染的，必须在开局就把表读进内存。
    if (Elona.BookText) {
      try {
        const bt = await Elona.BookText.load();
        if (bt) console.log(`[启动] 书本正文 ${Object.keys(bt.books || {}).length} 本`);
      } catch (e) {
        console.warn('[启动] 书本正文表加载失败:', e.message);
      }
    }
    // 物品使用效果表（*label_3016 的 147 个 effect 分支）
    if (Elona.ItemFx) {
      try {
        await Elona.ItemFx.load();
        const fx = Elona.ItemFx.stats();
        if (fx) console.log(`[启动] 物品使用效果 ${fx.total} 种 / ${fx.lines} 行；已实现 ${fx.done} 种`);
      } catch (e) {
        console.warn('[启动] 物品效果表加载失败:', e.message);
      }
    }
    // 同伴进化规则表（effect 58，360661-364083 的 167 条匹配规则）
    if (Elona.Evolution) {
      try {
        await Elona.Evolution.load();
        console.log(`[启动] 进化规则 ${Elona.Evolution.count()} 条`);
      } catch (e) {
        console.warn('[启动] 进化规则表加载失败:', e.message);
      }
    }
    // 用户自定义目录（原版 `user\`）—— 0-Z29
    //   先尝试无弹窗地恢复上次授权的目录；授权 / 断开时把各功能模块重读一遍。
    if (Elona.UserDir) {
      const reloadUser = async (why) => {
        if (Elona.Talk) { Elona.Talk.invalidate(); await Elona.Talk.preloadAll(); }
        if (Elona.ItemPlan) { Elona.ItemPlan.invalidate(); await Elona.ItemPlan.preloadAll(); }
        if (Elona.Audio && Elona.Audio.refreshUserAssets) {
          const r = await Elona.Audio.refreshUserAssets();
          console.log(`[用户目录] 自定义音效 ${r.sfx} 个 / 自定义 BGM ${r.music} 首`);
        }
        if (Elona.GraphicOverride) Elona.GraphicOverride.invalidate();
        if (Elona.CustomNpc) Elona.CustomNpc.invalidate();
        if (Elona.LastWords) { Elona.LastWords.invalidate(); await Elona.LastWords.preload(); }
        console.log(`[用户目录] ${why} → ${Elona.UserDir.state}`
          + (Elona.UserDir.dirName ? `（${Elona.UserDir.dirName}）` : ''));
      };
      Elona.UserDir.onChange((e) => { reloadUser(e.type); });
      try {
        const ok = await Elona.UserDir.restore();
        if (!ok) await reloadUser('startup');
      } catch (e) { /* 没有目录就只用内置包 */ }
    }

    // NPC 自定义对话（user/talk/*.txt → data/talk/*.json）
    if (Elona.Talk) {
      const tk = await Elona.Talk.preloadAll();
      if (tk.count) console.log(`[启动] 自定义对话 ${tk.count} 份：${tk.files.join(', ')}`);
    }
    // 自定义物品（user/item/plan1-33.txt）—— 0-Z29
    if (Elona.ItemPlan) {
      try {
        const n = await Elona.ItemPlan.preloadAll();
        if (n) console.log(`[启动] 自定义物品描述 ${n} 份`);
      } catch (e) { /* 内置包缺失时静默 */ }
    }
    // 遗言（user/lastwords.txt）—— 0-Z29，死亡是同步流程，所以启动时先读进内存
    if (Elona.LastWords) {
      try {
        const n = await Elona.LastWords.preload();
        if (n) console.log(`[启动] 遗言 ${n} 句`);
      } catch (e) { /* 忽略 */ }
    }
    // 固定 NPC 对话脚本（*label_3035..3038，172 个种族分支）
    // 表有 2.8MB，不参与启动等待 —— 后台下载，首次搭话前大概率已就绪；
    // 没就绪时 openNPC 会退回通用问候。
    if (Elona.Dialogue) {
      Elona.Data.table('talkscripts').then((t) => {
        if (Elona.Dialogue.setTable(t)) {
          const bs = t.branches || [];
          const run = bs.filter((b) => b.runnable).length;
          console.log(`[启动] 固定 NPC 对话 ${bs.length} 个分支 / ${t.meta.instrCount} 条指令；`
            + `可直接运行 ${run} 个，依赖未移植子程序 ${bs.length - run} 个`);
        }
      }).catch((e) => console.warn('[启动] 固定 NPC 对话表加载失败:', e.message));
    }
    if (bootEl) bootEl.remove();

    /** 进入角色创建向导（inherit = 是否带上一代遗产） */
    async function enterCreate(inherit) {
      titleScreen.stop();
      UI.show('create');
      try {
        await initCreate({ inherit: !!inherit });
      } catch (e) {
        alert('角色创建数据加载失败: ' + e.message);
        UI.show('menu');
        titleScreen.start();
      }
    }

    /**
     * 主菜单「冒险者的传承」（源码 *label_2886/2887 的 Gene Selection，304776-304867）：
     *   列出已有的遗传因子记录供选择，无记录时显示 "No gene files found" 等价提示；
     *   选定后写回 activeIdx 并带 inherit=true 进入创角（对应 var_1481 非空 → *label_2246）。
     */
    function openIncarnate() {
      const H = Elona.Heirloom;
      if (!H || !H.list) { titleScreen.setHint('遗传因子模块未加载。'); return; }
      let list = [];
      try { list = H.list() || []; } catch (e) { list = []; }
      if (!list.length) {
        titleScreen.setHint('没有找到遗传因子：请先在游戏中与配偶留下遗传因子，再睡一觉生成。');
        return;
      }
      titleScreen.active = false;
      const rows = list.map((r) => ({
        text: `${r.owner || '无名冒险者'}　Lv.${r.level}　${r.race || ''} ${r.className || ''}　遗产 ${r.itemCount} 件`,
        value: r.slot,
      }));
      if (!Elona.Panels || !Elona.Panels.openChoiceList) {
        titleScreen.active = true;
        H.select(0);
        enterCreate(true);
        return;
      }
      Elona.Panels.openChoiceList('你想继承哪一份遗传因子？', rows, (slot) => {
        titleScreen.active = true;
        if (slot < 0 || slot === undefined || slot === null) { titleScreen.setHint(''); return; }
        H.select(slot);
        enterCreate(true);
      }, { title: '遗传因子选择' });
    }

    titleScreen = new Elona.TitleScreen(document.getElementById('title-canvas'), {
      hasSave: async () => !!(await Elona.Save.latest()),
      onNew: async () => { await enterCreate(false); },
      onIncarnate: () => openIncarnate(),
      onLoad: async () => {
        const slot = await Elona.Save.latest();
        if (slot) doLoad(slot);
      },
    });
    titleScreen.start();

    // 消息 → 消息窗（game.log 的回调；行已带 `[时:分] ` 前缀，直接显示不再过 log）
    game.onMessage = (text) => UI.pushMessage(text, true);
    // 0-ZAe：txtmore —— 伤害数字接在最后一条消息末尾（game.logAppend）
    game.onAppend = (text) => UI.appendLast(text);
    // 地图切换后重载图块表 + 切换环境音
    game.onMapChange = (map) => {
      renderer.loadSheet(map.tileset).catch(() => { });
      if (Elona.Audio) {
        if (game.dungeonDepth > 0) Elona.Audio.bgm('field');
        else Elona.Audio.bgm('town');
      }
    };
    // 选项应用（音量/音效开关等）
    if (Elona.Options) Elona.Options.apply();

    Elona.game = game;
    Elona.renderer = renderer;
    // 0-FS：告示板的「タイルグループ変更」换图块组后要重新载入 map<N>.bmp
    Elona.reloadTilesetSheet = (n) => {
      const p = renderer.loadSheet(n | 0);
      if (p && p.then) p.then(() => { renderer.lastMove = performance.now(); }).catch(() => { });
      return p;
    };
  }

  /**
   * 0-FR：舞台缩放。原版窗口固定 800×600，这里不改画布分辨率，
   * 只用 CSS transform 放大到 `--stage-scale`（默认 1.25 倍），
   * 同时把「面板 / 物品窗 / 消息栏」一起放大（它们都在 .stage 里）。
   * 若浏览器窗口小于放大后的尺寸，则按可用空间收小，避免画面被裁。
   */
  const STAGE_BASE = 1.25;
  /** B5：基准缩放来自 config 的 windowW/windowH（800×600 为 1.0 倍） */
  function stageBase() {
    const o = Elona.Options;
    const w = o && o.values ? (o.values.windowW | 0) : 0;
    if (w >= 400) return Math.max(0.5, Math.min(3, w / 800));
    return STAGE_BASE;
  }
  function fitStage() {
    const w = (typeof window !== 'undefined' && window.innerWidth) || 0;
    const h = (typeof window !== 'undefined' && window.innerHeight) || 0;
    const base = stageBase();
    let s = base;
    if (w > 0 && h > 0) s = Math.min(base, w / 800, h / 600);
    s = Math.max(0.5, Math.min(3, s));
    if (typeof document !== 'undefined' && document.documentElement
      && document.documentElement.style && document.documentElement.style.setProperty) {
      document.documentElement.style.setProperty('--stage-scale', String(s));
    }
    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) ? window.devicePixelRatio : 1;
    if (renderer && renderer.syncBackingScale) {
      renderer.syncBackingScale(Math.max(1, Math.min(3, dpr)) * s);
    }
  }
  // B5：选项面板改窗口大小后立即生效
  Elona.applyStageScale = fitStage;
  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('resize', fitStage);
  }

  document.addEventListener('DOMContentLoaded', boot);
})(window);
