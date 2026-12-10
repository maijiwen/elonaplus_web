'use strict';
/**
 * 表现层 —— HUD / 消息窗口 / 界面切换
 */
(function (global) {
  const Elona = global.Elona = global.Elona || {};

  // 0-BW：菜单快捷键字母（原版 var_446，start.hsp 597716："a","b",…,"s" 共 19 个；
  //       绘制由 display_key(36940) 完成，按键匹配见 272555-272560）
  const KEY_LETTERS = 'abcdefghijklmnopqrs';

  const UI = {
    el(id) { return document.getElementById(id); },

    show(screenId) {
      for (const s of document.querySelectorAll('.screen')) s.classList.remove('active');
      this.el(screenId).classList.add('active');
    },

    setLoading(on) {
      this.el('loading').classList.toggle('hidden', !on);
    },

    /** 消息历史（由 renderer.drawMessages 折行后绘制，原版保留 31 行缓冲） */
    messages: [],
    msgVersion: 0,

    /**
     * 消息栏唯一显示入口 —— 0-Z32。
     * 源码只有一条通道（var_232 → txt_conv，8100 行统一加 `[时:分] `），
     *   所以任何要显示在下方日志栏的文字都必须先经 `game.log()` 加前缀并存入存档。
     * @param {string} text
     * @param {boolean} [formatted] true = 已经过 game.log 格式化（回调 / 读档重建），直接显示，
     *                              避免 game.log → onMessage → pushMessage 的递归。
     */
    pushMessage(text, formatted) {
      if (!formatted && Elona.game && typeof Elona.game.log === 'function'
          && Elona.game.onMessage) {
        Elona.game.log(String(text));
        return;
      }
      this.messages.push(String(text));
      if (this.messages.length > 31) this.messages.splice(0, this.messages.length - 31);
      this.msgVersion++;
    },

    clearMessages() {
      this.messages.length = 0;
      this.msgVersion++;
    },

    /**
     * HSP `txtmore` 的网页侧落点：把文字接在**最后一条消息**末尾并重绘。
     * 伤害数字 "(N)" 走这里（core/dmgshow.js → game.logAppend）。
     * @param {string} text
     */
    appendLast(text) {
      const s = String(text == null ? '' : text);
      if (!s) return;
      if (!this.messages.length) { this.pushMessage(s, true); return; }
      this.messages[this.messages.length - 1] += s;
      this.msgVersion++;
    },

    rebuildMessages(msgs) {
      this.messages = (msgs || []).slice(-31).map(String);
      this.msgVersion++;
    },

    // ---------- 背包 / 物品选择（Canvas 绘制，见 renderer.drawInventory） ----------
    invOpen: false,
    invMode: 'bag',   // bag | book | identify | throw | offer | equip | equip-pick | use | spell | picker
    invSel: 0,
    /** 0-GU / 297030：物品窗右上角命令页签条（var_993 == 1）与当前命令号（var_486） */
    invCmdBar: false,
    invCmdId: 0,
    /** 0-Z50：共用 X 背包 Canvas 列表的通用物品选择器（替代 DOM .pui-row 窗口） */
    invPicker: null,
    /** 0-Z94：丢弃列表的「连续放置」开关（源码 var_2263，299352-299381） */
    dropContinue: false,
    /**
     * 0-Z95：`o` 容器存取窗的状态（源码 *label_2824 的 var_486 == 22）：
     *   { item: 容器物品实例, tab: 'take' | 'put' }。
     *   take = 容器内物品（取出），put = 自己背包（存入），Tab / 7 / 9 切换。
     */
    invContainer: null,
    _containerTurnPending: false,
    /**
     * 0-Z96：同伴「交出 / 收下物品」窗（源码 *label_2824 的 var_486 == 10 / 25）。
     *   { npc, tab: 'give' | 'take', allowTake, onClose }。
     *   give = 自己背包（交给同伴），take = 同伴背包（收下），Tab / 7 / 9 切换。
     */
    invExchange: null,
    /** 道具的知识窗（*label_2833）：正在看的物品 = var_579；null = 没开 */
    invInfo: null,
    invInfoPage: 0,
    /** 情報切替（var_2251）：列表右栏改为显示各元素耐性 */
    invInfoCols: false,
    /** 装备窗（装備品）当前行；equipSlotN = 正在挑选物品的槽（*label_2815 的 var_1090） */
    equipSel: 0,
    equipSlotN: -1,
    useMode: 0,
    identifyPower: 0,

    toggleInventory(game, mode) {
      const want = mode || 'bag';
      if (this.invOpen && this.invMode === want) { this.closeInventory(); return false; }
      this.openInventory(game, want);
      return true;
    },

    /**
     * 0-Z94：`*` 键 —— 丢弃列表下开启「连续放置」（源码 299373-299381）。
     *   原版只在 var_2263 == 0 时置 1 并提示，再次按 `*` 不再关闭；
     *   退出列表时（299437）才清零。
     */
    toggleDropContinue() {
      if (this.dropContinue) return false;
      this.dropContinue = true;
      this.pushMessage('你可以连续放下物品了。（按 Esc 结束）');
      return true;
    },

    openInventory(game, mode) {
      // 0-DG：同一时间只允许一个窗口 —— 打开物品窗口前关掉信息面板与其它弹窗
      if (Elona.Panels && Elona.Panels.isOpen && Elona.Panels.isOpen()) Elona.Panels.close();
      for (const id of ['npc', 'shop', 'quest']) {
        const el = this.el(id);
        if (el) el.classList.add('hidden');
      }
      this.invMode = mode;
      this.invSel = 0;
      this.invOpen = true;
      // 0-GU / 297030：物品列表窗默认开启右上角命令页签条（var_993 == 1）。
      //   除装备窗（部位表）与魔法咏唱窗（独立 720×438 窗口）外，所有道具列表
      //   都带页签：调查 1 / 放下 2 / 吃 5 / 阅读 7 / 喝 8 / 挥动 9 / 使用 14 /
      //   打开 15 / 调和 17 / 投掷 26（var_486 与 var_553(0) 的十项一致）。
      const MODE_CMD = { bag: 1, throw: 26, book: 7, identify: 13, offer: 19 };
      if (MODE_CMD[mode] !== undefined) {
        this.invCmdBar = true;
        this.invCmdId = MODE_CMD[mode];
        if (Elona.ItemCmd) Elona.ItemCmd.setCurrent(game, this.invCmdId);
      } else if (mode === 'use') {
        this.invCmdBar = true;
        this.invCmdId = (Elona.ItemCmd && Elona.ItemCmd.current(game)) || 14;
      } else {
        this.invCmdBar = false;
        this.invCmdId = 0;
      }
      // 0-Z87：拾取列表的「关窗才结算回合」标记随新窗口重置
      this._pickupTurnPending = false;
      // 0-Z95：容器存取窗同理；切到其它窗口时清掉容器引用
      this._containerTurnPending = false;
      if (mode !== 'container') this.invContainer = null;
      if (mode !== 'exchange') this.invExchange = null;
      this.invalidateInventory();
    },

    /**
     * 0-DG：关掉所有其它窗口（信息面板 / NPC / 商店 / 委托板），保证「一次只开一个窗口」。
     * 物品窗口（Canvas 绘制）由调用方另行 closeInventory()。
     */
    closeOtherWindows() {
      if (Elona.Panels && Elona.Panels.isOpen && Elona.Panels.isOpen()) Elona.Panels.close();
      for (const id of ['npc', 'shop', 'quest']) {
        const el = this.el(id);
        if (el) el.classList.add('hidden');
      }
    },

    /**
     * 0-Z50：所有道具选择窗（Z 挥杖、丢弃、给予、浸泡、献祭、炼成、快捷栏…）
     * 统一复用 X 键背包列表的 Canvas 外观；调用方只提供 filter/decorate/onPick，
     * 各自的筛选逻辑保持原样。
     */
    openItemPicker(game, opt) {
      if (!game || !game.player) return false;
      const o = opt || {};
      const rows = [];
      const inv = game.player.inv || [];
      const cmdId = o.cmdId | 0;
      // 原版 *label_2824（296199-296221）是 repeat 2：第一遍扫脚下格地面物品，
      // 第二遍才扫背包；只有 296202 列出的命令跳过地面。这里的 cmdId 就是 var_486。
      const GROUND_SKIP = [0, 2, 6, 10, 12, 16, 20, 21, 24, 25, 32];
      const wantGround = (o.includeGround !== undefined)
        ? !!o.includeGround
        : !(GROUND_SKIP.indexOf(cmdId) >= 0 || (cmdId === 23 && (o.subMode | 0) !== 14));
      if (Array.isArray(o.rows)) rows.push(...o.rows);
      else {
        if (wantGround) {
          for (const it of this.groundItemsAtPlayer(game)) {
            if (o.filter && !o.filter(it, -1)) continue;
            it._onGround = true;
            rows.push(it);
          }
        }
        for (let i = 0; i < inv.length; i++) {
          const it = inv[i];
          if (!it || (it.f[0] | 0) <= 0) continue;
          if (o.filter && !o.filter(it, i)) continue;
          it._onGround = false;
          rows.push(it);
        }
      }
      // 同 *label_2821：模式 1/13 把已装备物品的排序键减去 99999*1000
      this.sortItemRows(rows, { equippedTop: cmdId === 1 || cmdId === 13 });
      this.closeOtherWindows();
      this.invPicker = {
        title: o.title || '选择物品',
        decorate: o.decorate || null,
        onPick: o.onPick || null,
        onCancel: o.onCancel || null,
        contDrop: !!o.contDrop,        // 0-Z94：丢弃列表允许 `*` 连续放置
        cmdId: o.cmdId | 0,
        rows, done: false,
      };
      this.invMode = 'picker';
      this.invSel = 0;
      this.invOpen = true;
      this.invCmdBar = !!o.cmdBar;
      this.invCmdId = o.cmdId | 0;
      if (this.invCmdBar && this.invCmdId && Elona.ItemCmd) {
        Elona.ItemCmd.setCurrent(game, this.invCmdId);
      }
      this.invInfo = null;
      this.invalidateInventory();
      return true;
    },

    /** 选中通用 picker 的一行：先关窗，再回调（避免回调里重开窗被覆盖） */
    finishItemPicker(game, row) {
      const pk = this.invPicker;
      if (!pk) return;
      pk.done = true;
      const item = (row && typeof row === 'object' && row.item && !row.f) ? row.item : row;
      const inv = game.player.inv || [];
      const idx = (row && typeof row.idx === 'number' && inv[row.idx] === item)
        ? (row.idx | 0) : inv.indexOf(item);
      this.closeInventory();
      if (pk.onPick) pk.onPick(idx, item);
    },

    /** 魔法/能力选择（v 键） */
    openSpells(game) { this.openInventory(game, 'spell'); },
    /**
     * 装备窗（w → *label_2815，「装備品」）。行 = 身体部位（种族 var_121(1) 决定），
     * 回车在空部位上打开该部位可穿的物品列表（var_486 = 6 Wear）。
     */
    openEquip(game) {
      if (Elona.Equipment) Elona.Equipment.ensureSlots(game.player);
      this.equipSlotN = -1;
      this.openInventory(game, 'equip');
      this.equipSel = 0;
    },

    /** 装备窗的行（*label_2815 的 var_484 表） */
    equipmentRows(game) {
      if (!game || !game.player || !Elona.Equipment) return [];
      return Elona.Equipment.slots(game.player);
    },
    /** 使用选择（t/r/q → var_486=14/7/8） */
    openUse(game, modeHint) {
      this.useMode = modeHint || 0;
      // 0-GU：把 useMode 反查成 var_486，供窗口标题 / 命令条使用
      const cmd = { 14: 5, 13: 7, 15: 8 }[this.useMode | 0] || 14;
      if (Elona.ItemCmd) Elona.ItemCmd.setCurrent(game, cmd);
      this.openInventory(game, 'use');
    },

    /**
     * 0-GU / 299322-299344：Tab 切换物品命令。
     *   原版在整组（var_553(0,var_399)）内环绕；cycleItemCmd 保留 IN_WINDOW 子集切换以兼容旧测试，
     *   switchItemCmd 则在整组全部命令窗口（调查/放下/吃/读/喝/挥动/使用/打开/调和/投掷）间切换。
     */
    currentItemCmdId(game) {
      if (this.invMode === 'bag') return 1;
      if (this.invMode === 'throw') return 26;
      if (this.invMode === 'use') {
        const cur = Elona.ItemCmd ? Elona.ItemCmd.current(game) : 0;
        return cur || ({ 14: 5, 13: 7, 15: 8 }[this.useMode | 0] || 14);
      }
      if (this.invCmdId) return this.invCmdId | 0;
      return Elona.ItemCmd ? Elona.ItemCmd.current(game) : 0;
    },

    openItemCmd(game, cmdId) {
      const id = cmdId | 0;
      const IC = Elona.ItemCmd;
      const P = Elona.Panels;
      if (IC) IC.setCurrent(game, id);
      if (id === 1) { this.openInventory(game, 'bag'); return true; }
      if (id === 2) { if (P && P.openDrop) P.openDrop(game, { allowEmpty: true }); return true; }
      if (id === 5) { this.openUse(game, 14); return true; }
      if (id === 7) { this.openUse(game, 13); return true; }
      if (id === 8) { this.openUse(game, 15); return true; }
      if (id === 9) { if (P && P.openZap) P.openZap(game, { allowEmpty: true }); return true; }
      if (id === 14) { this.openUse(game, 0); return true; }
      if (id === 15) { if (P && P.openContainer) P.openContainer(game, { allowEmpty: true }); return true; }
      if (id === 17) { if (P && P.openDip) P.openDip(game, { allowEmpty: true }); return true; }
      if (id === 26) { this.openThrow(game); return true; }
      return false;
    },

    switchItemCmd(game, delta) {
      const IC = Elona.ItemCmd;
      if (!IC) return null;
      const cur = this.currentItemCmdId(game);
      if (cur) IC.setCurrent(game, cur);
      if (this.dropContinue) this.dropContinue = false;
      // 0-GU：用 cycleTab 走页签条上的完整命令列表（调查/放下/吃/阅读/喝/挥动/使用/打开/调和/投掷）
      const r = IC.cycleTab ? IC.cycleTab(game, delta) : IC.cycle(game, delta);
      if (r && r.ok) {
        this.openItemCmd(game, r.id);
      }
      return r;
    },

    cycleItemCmd(game, delta) {
      const IC = Elona.ItemCmd;
      if (!IC) return null;
      if (!IC.current(game)) {
        const cmd = { 14: 5, 13: 7, 15: 8 }[this.useMode | 0] || 14;
        IC.setCurrent(game, cmd);
      }
      const r = IC.cycle(game, delta, IC.IN_WINDOW);
      if (r.ok) {
        const f = IC.useFilter(r.id);
        if (f >= 0) this.useMode = f;
        this.invalidateInventory();
      }
      return r;
    },

    openThrow(game) { this.openInventory(game, 'throw'); },
    openOffer(game) {
      this.openInventory(game, 'offer');
      // 提示可用的第二个命令：祭坛归属神不同时，`c` 进入祭坛画面（改宗 / 舍弃信仰）
      const F = Elona.Faith;
      const p = game && game.player;
      const altar = (F && F.altarAt && p) ? F.altarAt(game, p.x, p.y) : null;
      if (altar && p && (altar.f[25] | 0) !== (p.get(F.F_GOD) | 0)) {
        this.pushMessage('↑↓ 选择供品，回车供奉。按 c 打开祭坛画面（改宗）。');
      }
    },
    openIdentify(game, power) {
      this.identifyPower = power | 0;
      this.openInventory(game, 'identify');
    },

    /**
     * 0-Z95：打开容器存取窗（对应截图里「取る / 入れる」双标签 + 物品列表）。
     * 源码 344802-344832（f[9]!=0 分支 → var_486=22,2）、*label_2824。
     * 原版还有 7/9/Tab 切换菜单，这里用 Tab / 7 / 9 在「取出」「存入」间切换。
     */
    openContainerWindow(game, it) {
      if (!game || !it) return false;
      this.openInventory(game, 'container');
      this.invContainer = { item: it, tab: 'take' };
      this.invSel = 0;
      this.invalidateInventory();
      return true;
    },

    /** 0-Z95：容器窗切换标签页（截图的 7,9,Tab 菜单切换） */
    toggleContainerTab() {
      const c = this.invContainer;
      if (!c) return false;
      c.tab = (c.tab === 'take') ? 'put' : 'take';
      this.invSel = 0;
      this.invalidateInventory();
      return true;
    },

    /**
     * 0-Z96：打开同伴「交出 / 收下物品」窗（源码 *label_2820 → var_486 = 10，
     *   var_553 的 10 / 25 标签组；Tab 在「交出」「收下」间切换）。
     *   与容器窗共用同一套 Canvas 列表外观。
     * @param {object} game
     * @param {object} npc   对话对象
     * @param {boolean} allowTake 是否允许「收下」（只有同伴 / 队友为 true）
     */
    openExchangeWindow(game, npc, allowTake) {
      if (!game || !npc) return false;
      this.openInventory(game, 'exchange');
      this.invExchange = {
        npc,
        tab: 'give',
        allowTake: allowTake !== false,
        // 关窗回到 NPC 操作菜单（原版 Esc 回 *label_3031 的对话菜单）
        onClose: () => {
          if (this.npcOpen && this.npcTarget) this.openActionMenu(game, this.npcTarget);
        },
      };
      this.invSel = 0;
      this.invalidateInventory();
      return true;
    },

    /** 0-Z96：交出 ↔ 收下切换（7 / 9 / Tab） */
    toggleExchangeTab() {
      const ex = this.invExchange;
      if (!ex) return false;
      if (ex.allowTake === false) {
        this.pushMessage('对方没有可以让你收下的物品。');
        return false;
      }
      ex.tab = (ex.tab === 'take') ? 'give' : 'take';
      this.invSel = 0;
      this.invalidateInventory();
      return true;
    },

    closeInventory() {
      // 源码 605336-605339（*label_4363）：装备窗里换过装备会置 var_65(808)，
      //   **关闭窗口时**才播「装備を変更した。」并 goto *label_4358 —— 一次开窗只消耗 1 回合。
      // 网页版原先每次穿/脱都 endTurn，连换 3 件就白走 3 回合，这里改成窗口关闭时结算一次。
      const g = Elona.game;
      if (g && g.player && g.player._equipChanged
        && g.state === Elona.Game.STATE.PLAY) {
        g.player._equipChanged = false;
        if ((g.player.get(269) | 0) === 0) this.pushMessage('你改变了装备。');
        if (g.endTurn) g.endTurn();
      }
      // 0-Z87：拾取列表里拿过东西 → 关窗时统一结算一次回合
      //   （源码 *label_2824 的 var_486 == 3 期间不消耗回合，退出时才 goto *label_4358）
      if (this._pickupTurnPending) {
        this._pickupTurnPending = false;
        if (g && g.endTurn && g.state === Elona.Game.STATE.PLAY) g.endTurn();
      }
      // 0-Z95：容器存取窗里取 / 放过东西 → 关窗时统一结算一次回合
      //   （同 *label_2824：窗口内连续存取不消耗回合，退出时才 goto *label_4358）
      if (this._containerTurnPending) {
        this._containerTurnPending = false;
        if (g && g.endTurn && g.state === Elona.Game.STATE.PLAY) g.endTurn();
      }
      if (this.invMode === 'shop' && Elona.Shop && g) {
        Elona.Shop.close(g);
      }
      const cancelPicker = (this.invMode === 'picker' && this.invPicker
        && !this.invPicker.done) ? this.invPicker.onCancel : null;
      const exAfter = this.invExchange;
      this.invOpen = false;
      this.invMode = 'bag';
      this.invCmdBar = false;
      this.invCmdId = 0;
      this.equipSlotN = -1;
      this.invInfo = null;
      this.invInfoPage = 0;
      this.invPicker = null;
      this.invContainer = null;
      this.invExchange = null;
      this._invRows = null;
      if (typeof cancelPicker === 'function') cancelPicker();
      // 0-Z96：同伴交出/收下窗关闭后回到 NPC 操作菜单
      if (exAfter && typeof exAfter.onClose === 'function') exAfter.onClose();
    },

    // ---------- 道具的知识窗（*label_2833 300264-300330） ----------
    /**
     * 打开道具的知识窗。原版入口有三处：
     *   物品列表里按 x（或 var_486 == 1 的 Examine 模式按回车，297350 `gosub *label_2832`）、
     *   装备窗里按 x（295825 的 `var_138 == var_169`）。
     * @param {object} game
     * @param {object} it 物品实例（装备窗里传槽上的物品）
     */
    openInvInfo(game, it) {
      if (!it) { this.pushMessage('那里没有道具。'); return false; }
      this.invInfo = it;
      this.invInfoPage = 0;
      return true;
    },
    closeInvInfo() { this.invInfo = null; this.invInfoPage = 0; },
    turnInvInfoPage(delta) {
      const n = (this.invInfoPage | 0) + (delta | 0);
      this.invInfoPage = n < 0 ? 0 : n;
    },
    /** 情報切替（var_2251）：z 键切换列表右栏 */
    toggleInvInfoCols() {
      this.invInfoCols = !this.invInfoCols;
      return this.invInfoCols;
    },
    /** 装备窗按 x：取当前槽上的物品 */
    openEquipInfo(game) {
      const eq = this.equipmentRows(game);
      const row = eq[this.equipSel | 0];
      if (!row || !row.item) { this.pushMessage('那里没有装备。'); return false; }
      return this.openInvInfo(game, row.item);
    },
    /** 装备窗按 * ：保持指定（与物品列表同一个 ibit 13） */
    toggleKeep(game) {
      const row = this.inventoryRows(game)[this.invSel | 0];
      if (!row || typeof row !== 'object' || !Elona.ItemDB) return;
      const on = !(Elona.ItemDB.ibit(13, row) | 0);
      Elona.ItemDB.ibitmod(13, row, on);
      this.pushMessage(on ? '指定为「重要物品」（不会误丢/误卖）。' : '解除了「重要物品」的指定。');
    },
    /**
     * 0-Z38 / var_496：施法列表按 `/` 封印当前选中法术（非表示）；再按一次把全部封印解除。
     * 源码 *label_2766（292060-292090）：选中项 → var_496(var_400-400)=2；
     *   无选中项再按 → repeat 492-400 var_496(cnt)==2 全部清 0。
     */
    toggleSpellSeal(game) {
      const p = game && game.player;
      if (!p) return false;
      if (!p.spellSeal) p.spellSeal = new Array(200).fill(0);
      const rows = this.inventoryRows(game);
      const row = rows[this.invSel | 0];
      if (typeof row === 'number' && row >= 400 && row < 600
        && (p.spellStock[row - 400] | 0) > 0) {
        p.spellSeal[row - 400] = 2;
        this.pushMessage(`【${(Elona.Spell && Elona.Spell.name ? Elona.Spell.name(row, 'ch') : '法术 ' + row)}】已设为不显示。`);
        this.invalidateInventory();
        if (this.invSel >= rows.length - 1) this.invSel = Math.max(0, rows.length - 2);
        return true;
      }
      // 无有效选中项 → 解除全部封印（原版第二个 `/` 分支）
      let n = 0;
      for (let i = 0; i < 200; i++) {
        if ((p.spellSeal[i] | 0) === 2) { p.spellSeal[i] = 0; n++; }
      }
      this.pushMessage(n ? '已解除全部法术的不显示设置。' : '当前没有隐藏的法术。');
      this.invalidateInventory();
      return n > 0;
    },

    invalidateInventory() { this._invRows = null; },

    /**
     * 原版物品窗的排序键（*label_2824，start.hsp 296779-296800）：
     *   var_484(1) = refitem(id,5) * 1000 + id
     *   id=544（金钱袋）再 += f[25] + 900（按面额排）
     *   var_486 == 1/13 时已装备物品（var_99(18) != 0）再 -= 99999*1000（置顶）
     *   地面物品（var_450 == 0）再 -= 99999*2000（永远排在背包之前）
     * 原版 *label_2821（296114-296132）按该键冒泡升序，同键保持稳定。
     */
    itemSortKey(it, opts) {
      if (!it || !it.f) return 0;
      const o = opts || {};
      const id = it.id | 0;
      let cat = 0;
      if (Elona.ItemDB && Elona.ItemDB.ref) cat = (Elona.ItemDB.ref(id, 5) | 0);
      let key = cat * 1000 + id;
      if (id === 544) key += (it.f[25] | 0) + 900;
      // 本项目 eqSlot>=0 才是「装备中」（f[18] 不可靠，见 core/loot.js 的说明）
      if (o.equippedTop && it.eqSlot >= 0) key -= 99999 * 1000;
      if (it._onGround) key -= 99999 * 2000;
      return key;
    },

    /** 按原版 *label_2821 的规则原地排序道具行（rows 为物品实例数组） */
    sortItemRows(rows, opts) {
      if (!Array.isArray(rows)) return rows;
      const U = this;
      rows.sort((a, b) => {
        const ia = (a && a.f) ? a : ((a && a.item) ? a.item : null);
        const ib = (b && b.f) ? b : ((b && b.item) ? b.item : null);
        if (!ia || !ib) return 0;
        const ka = U.itemSortKey(ia, opts), kb = U.itemSortKey(ib, opts);
        return (ka - kb) || ((ia.id | 0) - (ib.id | 0));
      });
      return rows;
    },

    /** 构建当前模式下的可见行（缓存，供 renderer.drawInventory 使用） */
    /**
     * 玩家脚下这一格的物品（源码 `inv_getheader -1` 的 5080..5480 区段 +
     * 296259-296271「var_99(5/6) == var_58(1/2, var_243)」的位置过滤）。
     *
     * 原版物品窗是 `repeat 2`：第一次扫**地面**（var_400 = -1），第二次扫
     * 玩家背包（var_400 = var_243）。除少数命令（置く/装備/渡す/売却/料理/
     * 交換/提示/盗む 等，见 296202 的 continue 列表）外，地面物品都会先出现在
     * 列表顶部，所以「站在食物上按 e」也能直接吃。
     */
    groundItemsAtPlayer(game) {
      const out = [];
      if (!game || !game.player) return out;
      const pp = game.player;
      // 世界地图上玩家坐标在 worldMap 里（player.x/y 是地图内坐标）
      const onWorld = !!(game.worldMap && typeof game.worldMap === 'object');
      const wid = onWorld ? (((game.getV65 ? game.getV65(850) : 0) | 0) || 4) : 0;
      const px = onWorld ? (game.worldMap.x | 0) : (pp.x | 0);
      const py = onWorld ? (game.worldMap.y | 0) : (pp.y | 0);
      for (const it of (game.groundItems || [])) {
        if (!it || (it.f[0] | 0) <= 0) continue;
        if (onWorld) { if ((it._worldId | 0) !== wid) continue; }
        else if (it._worldId) continue;
        if ((it.f[5] | 0) !== px || (it.f[6] | 0) !== py) continue;
        out.push(it);
      }
      return out;
    },

    inventoryRows(game) {
      if (this._invRows) return this._invRows;
      const rows = [];
      if (this.invMode === 'picker') {
        rows.push(...((this.invPicker && this.invPicker.rows) || []));
      } else if (this.invMode === 'bag') {
        // 原版 var_486 == 1（背包）不在 296202 的 continue 列表里 → 两遍扫描：
        //   第一遍扫脚下这一格的地面物品，第二遍才扫玩家背包。
        for (const it of this.groundItemsAtPlayer(game)) {
          it._onGround = true;
          rows.push(it);
        }
        for (const it of game.player.inv) {
          if (it && it.f[0] > 0) { it._onGround = false; rows.push(it); }
        }
      } else if (this.invMode === 'identify') {
        // 296199 的 repeat 2：var_486 == 13（鑑定）同样先列脚下这一格的物品；
        //   296358 只排除「已鉴定 3 次以上」（f[8] >= 3）的。
        for (const it of this.groundItemsAtPlayer(game)) {
          if ((it.f[8] | 0) < 3) { it._onGround = true; rows.push(it); }
        }
        for (const it of game.player.inv) {
          if (it && it.f[0] > 0 && (it.f[8] | 0) < 3) { it._onGround = false; rows.push(it); }
        }
      } else if (this.invMode === 'throw') {
        // 296202 的 continue 列表里没有 26（投げる），所以地面物品也进投掷列表。
        const CT = Elona.Throw;
        for (const it of this.groundItemsAtPlayer(game)) {
          if (CT && CT.canThrowItem && CT.canThrowItem(game.player, it).ok) {
            it._onGround = true; rows.push(it);
          }
        }
        for (const it of game.player.inv) {
          if (!it || it.f[0] <= 0) continue;
          if (CT && CT.canThrow(game.player, game.player.inv.indexOf(it)).ok) {
            it._onGround = false; rows.push(it);
          }
        }
      } else if (this.invMode === 'offer') {
        // 296202 的 continue 列表里没有 19（捧げる）→ 地面物品可献祭；
        // 296412 `refitem(id, 12)` 过滤可供奉且为当前信仰神喜爱的物品，296282 排除已装备物品。
        const F = Elona.Faith;
        const can = (it) => !F || !F.canOffer || F.canOffer(game, game.player, it);
        for (const it of this.groundItemsAtPlayer(game)) {
          if (can(it)) { it._onGround = true; rows.push(it); }
        }
        for (const it of game.player.inv) {
          if (it && it.f[0] > 0 && can(it)) { it._onGround = false; rows.push(it); }
        }
      } else if (this.invMode === 'pickup') {
        // 0-Z36 / *label_2824 的 var_486 == 3（拾う）：只列**脚下这一格**的物品。
        // 源码 296247-296260 的过滤是 `var_99(5/6) == var_58(1/2, var_243)`，
        // 不区分有主/无主 —— 有主的在选中后才由 *label_2819 提示「那不是你的东西」。
        const pp = game.player;
        // 0-Z76：世界地图上玩家坐标在 worldMap 里（player.x/y 是地图内坐标），
        //   否则挖宝掉在脚下的物品在拾取列表里看不到。
        const gW = !!(game.worldMap && typeof game.worldMap === 'object');
        const gWid = gW ? (((game.getV65 ? game.getV65(850) : 0) | 0) || 4) : 0;
        const gpx = gW ? (game.worldMap.x | 0) : (pp.x | 0);
        const gpy = gW ? (game.worldMap.y | 0) : (pp.y | 0);
        for (const it of (game.groundItems || [])) {
          if (!it || (it.f[0] | 0) <= 0) continue;
          if (gW) { if ((it._worldId | 0) !== gWid) continue; }
          else if (it._worldId) continue;
          if ((it.f[5] | 0) !== gpx || (it.f[6] | 0) !== gpy) continue;
          rows.push(it);
        }
      } else if (this.invMode === 'container') {
        // 0-Z95：容器存取（*label_2824 的 var_486 == 22）
        //   take = 容器内容物；put = 自己背包（排除装备中的与容器本身）
        const c = this.invContainer;
        const C = Elona.Container;
        if (c && c.item && c.tab === 'put') {
          for (const it of (game.player.inv || [])) {
            if (!it || (it.f[0] | 0) <= 0) continue;
            if (it.eqSlot >= 0) continue;
            if (it === c.item) continue;
            // 0-Z96 / 296726-296727：容器不能放进容器
            if (C && C.isContainer && C.isContainer(it)) continue;
            rows.push(it);
          }
        } else if (c && c.item && C) {
          for (const it of C.contents(c.item)) {
            if (it && (it.f[0] | 0) > 0) rows.push(it);
          }
        }
      } else if (this.invMode === 'exchange') {
        // 0-Z96：同伴交出 / 收下（*label_2824 的 var_486 == 10 / 25）
        //   give = 自己背包（装备中的不列），take = 同伴背包
        const ex = this.invExchange;
        const npc = ex && ex.npc;
        if (npc && ex.tab === 'take') {
          for (const it of (npc.inv || [])) {
            if (it && (it.f[0] | 0) > 0) rows.push(it);
          }
        } else if (npc) {
          for (const it of (game.player.inv || [])) {
            if (!it || (it.f[0] | 0) <= 0) continue;
            if (it.eqSlot >= 0 || (it.f[18] | 0)) continue;
            rows.push(it);
          }
        }
      } else if (this.invMode === 'equip') {
        // 装备窗本身画的是部位表（renderer.drawEquipWindow），不是物品列表
      } else if (this.invMode === 'equip-pick') {
        // 296344：Wear 模式只列「能穿进这个部位」的物品（手↔遠隔 可互换）
        const p = game.player;
        const row = this.equipmentRows(game).find((r) => r.n === (this.equipSlotN | 0));
        const type = row ? row.type : 0;
        if (type && Elona.Equipment) {
          for (const it of Elona.Equipment.candidates(p, type)) rows.push(it);
        }
      } else if (this.invMode === 'use') {
        // 0-DF：脚下的物品优先列出（源码 296199 的 `repeat 2`：cnt=0 = 地图物品，
        //   cnt=1 = 背包）。原版站在床 / 料理器具 / 工具上按 t 时会先出现这些。
        // 0-DG：收录条件改为源码 296364 的判定（usableInList），纯装饰家具不再出现。
        // 0-FF：阅读窗（var_486 == 7）按源码 296304 过滤 —— `refitem(id, 2) != 0` 才是可读物；
        //   站在世界地图上时源码 296253 再收紧为「`refitem(id, 9) == 53100` 或 621」，
        //   产权书（542 畑 / 572 牧場 / 543 倉庫 …）正是 53100 这一档，所以它们只在
        //   世界地图的阅读窗里出现。
        // useMode → 原版命令号 var_486（ItemCmd.USE_FILTER 的反向映射）：
        //   14 吃 → 5、13 读 → 7、15 喝 → 8、0 使用 → 14
        const cmd486 = ({ 14: 5, 13: 7, 15: 8, 0: 14 })[this.useMode | 0] || 14;
        const readMode = cmd486 === 7;
        const worldRead = readMode && !!game.worldMap;
        const readable = (it) => {
          if (!Elona.ItemDB || !Elona.ItemDB.ref) return false;
          if (!(Elona.ItemDB.ref(it.id, 2) | 0)) return false;
          if (worldRead) {
            return (Elona.ItemDB.ref(it.id, 9) | 0) === 53100 || (it.id | 0) === 621;
          }
          return true;
        };
        /*
         * 各命令的收录条件严格照源码（296294-296366）：
         *   5 食べる    `refitem(id,5) == 57000 | 91000 | var_99(24) == 35`
         *   7 読む      `refitem(id,2) != 0`（世界地图再收紧，见 readable）
         *   8 飲む      `refitem(id,4) != 0`
         *   14 使う     296364 的五选一条件（usableInList）
         * 旧实现用 ItemUse.entryOf(id, useMode) 判断，而 itemuse.json 只收录
         * 「有 spell 映射」的物品 —— 普通食物（苹果/面包…）根本不在表里，
         * 结果吃菜单永远是空列表，这是「站在食物上按 e 看不到东西」的根因。
         */
        const useFilter = (it) => {
          if (cmd486 === 5) {
            const cat = (Elona.ItemDB.ref(it.id, 5) | 0);
            return cat === 57000 || cat === 91000 || (it.f[24] | 0) === 35;
          }
          if (cmd486 === 7) return readable(it);
          if (cmd486 === 8) return (Elona.ItemDB.ref(it.id, 4) | 0) !== 0;
          return this.usableInList(it);
        };
        for (const it of this.groundItemsAtPlayer(game)) {
          if (!useFilter(it)) continue;
          it._onGround = true;
          rows.push(it);
        }
        for (const it of game.player.inv) {
          if (!it || it.f[0] <= 0 || it.eqSlot >= 0) continue;
          if (!useFilter(it)) continue;
          it._onGround = false;
          rows.push(it);
        }
      } else if (this.invMode === 'spell') {
        // 0-Z38 / *label_2763（291468-291475）：只列出有库存(var_495>0)且未被
        //   封印(var_496==0)的法术。封印者在施法列表里「非表示」。
        const st = game.player.spellStock || [];
        const seal = game.player.spellSeal || [];
        for (let i = 0; i < 200; i++) {
          if ((st[i] | 0) > 0 && (seal[i] | 0) === 0) rows.push(400 + i);
        }
        // 0-Z87 / *label_2821（296114-296131）：按 var_83(0, id)（关联属性）稳定排序，
        //   咏唱窗里同属性的魔法因此聚在一起（与截图的分组图标一致）。
        rows.sort((a, b) => {
          const fa = Elona.Spell ? (Elona.Spell.field(a, 0) | 0) : 0;
          const fb = Elona.Spell ? (Elona.Spell.field(b, 0) | 0) : 0;
          return (fa - fb) || (a - b);
        });
      } else if (this.invMode === 'shop') {
        const s = game && game.shopSession;
        const keeper = s && s.keeper;
        const buy = this.shopMode === 'buy';
        const src = buy ? (keeper && keeper.inv) : (game && game.player && game.player.inv);
        const mapped = [];
        if (Array.isArray(src)) {
          for (let i = 0; i < src.length; i++) {
            const it = src[i];
            if (!it || (it.f[0] | 0) <= 0) continue;
            if (!buy && it.eqSlot >= 0) continue;
            rows.push(it);
            mapped.push({ it, idx: i });
          }
        }
        this.shopRows = mapped;
      } else {
        // 图鉴：按 id 升序展示全部物品（使用名称表数据，不创建实例）
        const ids = Object.keys(Elona.ItemDB.data).map(Number).sort((a, b) => a - b);
        for (const id of ids) rows.push(id);
      }
      // 原版所有物品窗在绘制前都调用 *label_2821（296879 gosub）按
      // refitem(id,5)*1000+id 升序排序；地面/已装备用负偏移置顶。
      // 法术列表与图鉴的 rows 是数字 id，上面已各自按源码排好，不在此列。
      if (rows.length && rows[0] && rows[0].f) {
        const cmdId = (this.invMode === 'picker' && this.invPicker) ? (this.invPicker.cmdId | 0) : 0;
        const equippedTop = this.invMode === 'bag' || this.invMode === 'identify'
          || cmdId === 1 || cmdId === 13;
        this.sortItemRows(rows, { equippedTop });
        // 商店：shopRows 保存「显示对象 → 库存下标」的映射，必须跟着 rows 一起排序，
        //   否则光标选中第 sel 行显示的是 A 商品，buy()/sell() 却按未排序的第 sel 项
        //   取下标买到 B 商品（表现为「价格 432gp 却提示金币不足」）。
        if (this.invMode === 'shop' && this.shopRows && this.shopRows.length) {
          const idxByItem = new Map();
          for (const e of this.shopRows) idxByItem.set(e.it, e.idx);
          this.shopRows = rows.map((it) => ({ it, idx: idxByItem.has(it) ? idxByItem.get(it) : -1 }));
        }
      }
      this._invRows = rows;
      return rows;
    },

    inventoryPageCount(game) {
      return Math.max(1, Math.ceil(this.inventoryRows(game).length / 16));
    },

    /**
     * `key_set`（config.txt: a..u）→ 选中当前页第 N 行 —— 源码 297387-297392：
     *   `repeat var_884: if (var_138 == var_446(cnt)) { var_400 = var_484(0, var_893*var_894+cnt) }`
     * 物品列表一页 16 行（var_893），装备窗 14 行。越界（本页没有那么多行）返回 false，
     * 让按键继续走别的分支。
     * @returns {boolean} 是否吃掉了这次按键
     */
    selectByHotkey(game, key) {
      const keys = (Elona.Keys && Elona.Keys.menuKeys) || [];
      const n = keys.indexOf(key);
      if (n < 0) return false;
      const isEquip = this.invMode === 'equip';
      const per = isEquip ? 14 : 16;
      const rows = isEquip
        ? (this.equipmentRows ? this.equipmentRows(game) : [])
        : (this.inventoryRows ? this.inventoryRows(game) : []);
      if (!rows.length) return false;
      const cur = isEquip ? (this.equipSel | 0) : (this.invSel | 0);
      const page = Math.floor(cur / per);
      const idx = page * per + n;
      if (idx >= rows.length) return false;
      if (isEquip) this.equipSel = idx; else this.invSel = idx;
      if (this.invalidateInventory) this.invalidateInventory();
      return true;
    },

    moveSelection(game, delta) {
      if (this.invMode === 'equip') {
        const eq = this.equipmentRows(game);
        if (!eq.length) { this.equipSel = 0; return; }
        const n = eq.length;
        let i;
        // 0-Z9a：原版 cursor_check（37166-37200）单项上下移动是**页内循环**：
        //   第一行再按上 → 本页最后一行；最后一行再按下 → 本页第一行。
        //   翻页由 PageUp/PageDown（var_341/342 → var_894）负责。
        if (Math.abs(delta) === 1) {
          const per = 14;                              // 装备页 14 行（var_893）
          const page = Math.floor((this.equipSel | 0) / per);
          const start = page * per;
          const count = Math.min(per, n - start);
          let local = (this.equipSel | 0) - start;
          if (local < 0 || local >= count) local = 0;
          local = (((local + delta) % count) + count) % count;
          i = start + local;
        } else {
          i = (this.equipSel | 0) + delta;
          if (i < 0) i = 0;
          if (i >= n) i = n - 1;
        }
        this.equipSel = i;
        return;
      }
      const rows = this.inventoryRows(game);
      if (!rows.length) { this.invSel = 0; if (this.invMode === 'shop') this.shopSel = -1; return; }
      let i;
      if (Math.abs(delta) === 1) {
        // 0-Z9a：背包/商店同原版 cursor_check —— 页内循环，不跨页（16 行/页）
        const per = 16;
        const page = Math.floor((this.invSel | 0) / per);
        const start = page * per;
        const count = Math.min(per, rows.length - start);
        let local = (this.invSel | 0) - start;
        if (local < 0 || local >= count) local = 0;
        local = (((local + delta) % count) + count) % count;
        i = start + local;
      } else {
        i = (this.invSel | 0) + delta;
        if (i < 0) i = 0;
        if (i >= rows.length) i = rows.length - 1;
      }
      this.invSel = i;
      if (this.invMode === 'shop') this._syncShopCursor();
    },

    /**
     * 0-Z9b：在具体行动列表里按主键盘 0-9，把当前项登记到快捷槽。
     *   源码 288884-288893 / 292040-292049：写入 `var_65(40 + 槽号)`，
     *   同项在其它槽里会被清空（QuickSlot.bind 已处理）。
     *   物品槽 = 使用模式 * 10000 + 物品 id；法术槽 = 法术 id（400..599）。
     * @returns {boolean} 是否处理
     */
    bindQuickFromList(game, slot) {
      const QS = Elona.QuickSlot;
      if (!QS || slot < 0) return false;
      if (this.invMode === 'use') {
        const rows = this.inventoryRows(game);
        const it = rows[this.invSel | 0];
        if (!it || !(it.id > 0)) return false;
        const mode = this.useMode | 0 || 14;
        const value = (mode | 0) * QS.ITEM_BASE + (it.id | 0);
        const r = QS.toggle(game, slot, value);
        const nm = Elona.ItemDB ? Elona.ItemDB.name(it, 'zh') : ('物品 ' + it.id);
        this.pushMessage(r.action === 'unbind'
          ? `已解除快捷槽 ${slot}。`
          : `已将「${nm}」登记到快捷槽 ${slot}。`);
        return true;
      }
      if (this.invMode === 'spell') {
        const rows = this.inventoryRows(game);
        const id = rows[this.invSel | 0];
        if (!(id >= 400 && id < 600)) return false;
        const r = QS.toggle(game, slot, id);
        this.pushMessage(r.action === 'unbind'
          ? `已解除快捷槽 ${slot}。`
          : `已将法术「${QS.labelOf(id)}」登记到快捷槽 ${slot}。`);
        return true;
      }
      return false;
    },

    /** 装备窗里直接按 a..n 跳到第 i 行（原版 display_key + var_138 匹配，i 是当前页内的行号） */
    selectEquipRow(game, i) {
      const eq = this.equipmentRows(game);
      const page = Math.floor((this.equipSel | 0) / 14);       // var_893 = 14
      const n = page * 14 + (i | 0);
      if (n >= 0 && n < eq.length) this.equipSel = n;
    },

    activateSelected(game) {
      if (this.invMode === 'equip') { this.activateEquipSlot(game); return; }
      const rows = this.inventoryRows(game);
      const row = rows[this.invSel | 0];
      if (row === undefined) return;
      this.activateInventoryRow(game, row);
    },

    /**
     * 装备窗的回车（295760-295820）：
     *   有装备 → 卸下；空部位 → 打开该部位的物品列表（var_486 = 6）。
     */
    activateEquipSlot(game) {
      const E = Elona.Equipment;
      if (!E) return;
      const eq = this.equipmentRows(game);
      const row = eq[this.equipSel | 0];
      if (!row) return;
      if (row.itemIdx >= 0) {
        const r = E.unequip(game, row.n);
        if (r.message) this.pushMessage(r.message);
        this.invalidateInventory();
        if (r.ok) this.afterEquipChange(game);
        return;
      }
      const cand = E.candidates(game.player, row.type);
      if (!cand.length) {
        this.pushMessage(`${E.typeName(row.type)}没有可以装备的物品。`);
        return;
      }
      this.equipSlotN = row.n;
      this.invMode = 'equip-pick';
      this.invSel = 0;
      this._invRows = null;
    },

    /** 装备变化后的数值重算（*label_2174 / label_2225） */
    afterEquipChange(game) {
      // 0-HZ：装备变化后走完整的 *label_2174 重算（先「基础值 → 当前值」复位，再叠装备/天赋/增益）。
      //   原来分别调用 applyEquipment + applySkillCorrections，**缺了复位那一步**，
      //   于是每换一次装备，附魔提供的技能加成会再叠一次。
      if (Elona.Stats && Elona.Stats.recalcStats) {
        try { Elona.Stats.recalcStats(game.player, game); } catch (e) { /* 未就绪 */ }
      } else if (Elona.Stats) {
        Elona.Stats.applyEquipment(game.player, game);
        Elona.Stats.applySkillCorrections(game.player, game);
        Elona.Stats.refreshSpeed(game.player, game);
      }
      if (Elona.Feat && Elona.Feat.applyWeight) Elona.Feat.applyWeight(game.player, game);
      // 295769 / 297814：这里只置 var_65(808)；真正的回合消耗在关闭装备窗时
      //   （605336-605339），因此连续换多件也只算一回合。
      if (game && game.player) game.player._equipChanged = true;
    },

    /** 执行选中行（对应原版 cs_list 的确定动作） */
    activateInventoryRow(game, row) {
      if (!row) return;
      if (this.invMode === 'shop') {
        this._syncShopCursor();
        this.shopPrompt(game);
        return;
      }
      // 0-Z76：本函数里多处要用面板层（活武器升级 / 宝物地图 …），
      //   此前直接引用 `P` 而没有声明，运行时会是 ReferenceError。
      const P = Elona.Panels;
      // 0-Z50：通用物品选择器复用 X 列表外观，回车只把行交回调用方
      if (this.invMode === 'picker') { this.finishItemPicker(game, row); return; }
      // 0-Z36：拾取列表（var_486 == 3）—— 只拿选中的这一件；
      //   0-Z87：窗口**不立刻关闭**，同格还有物品就继续列（源码 296880-296883
      //   只在列表取空时 `goto *label_4358`；297708-297734 取完一件后回到 *label_2824 重画）。
      if (this.invMode === 'pickup') {
        const r = Elona.Actions ? Elona.Actions.pickHere(game, [row], { keepTurn: true }) : null;
        if (r && r.harvest) { this._pickupTurnPending = false; this.closeInventory(); return; }
        if (r && r.ok === false && r.reason === 'not-yours') return;   // 窗口留着，玩家可继续挑
        if (r && r.ok) this._pickupTurnPending = true;
        this.invalidateInventory();
        const left = this.inventoryRows(game);
        if (left.length > 0) {
          this.invSel = Math.max(0, Math.min(this.invSel | 0, left.length - 1));
          return;
        }
        this.closeInventory();          // 取空 → 关闭并结算这一回合
        return;
      }
      // 0-Z95：容器存取窗 —— 回车 = 取出 / 存入当前行，窗口保持打开；
      //   回合在关窗时统一结算（同 *label_2824）。
      if (this.invMode === 'container') {
        const c = this.invContainer;
        const C = Elona.Container;
        if (!c || !c.item || !C) { this.closeInventory(); return; }
        let r = null;
        if (c.tab === 'put') {
          const idx = (game.player.inv || []).indexOf(row);
          if (idx >= 0) r = C.put(game, c.item, idx);
        } else {
          const idx = C.contents(c.item).indexOf(row);
          if (idx >= 0) r = C.take(game, c.item, idx);
        }
        if (r && r.message) this.pushMessage(r.message);
        if (!r || !r.ok) return;
        this._containerTurnPending = true;
        this.invalidateInventory();
        const left = this.inventoryRows(game);
        this.invSel = Math.max(0, Math.min(this.invSel | 0, Math.max(0, left.length - 1)));
        return;
      }
      // 0-Z96：同伴交出 / 收下窗 —— 回车 = 交出 / 收下当前行，窗口保持打开
      if (this.invMode === 'exchange') {
        const ex = this.invExchange;
        if (!ex || !ex.npc) { this.closeInventory(); return; }
        let r = null;
        if (ex.tab === 'take') {
          const idx = (ex.npc.inv || []).indexOf(row);
          if (idx >= 0) r = Elona.NPC.perform(game, ex.npc, 'take', idx);
        } else {
          const idx = (game.player.inv || []).indexOf(row);
          if (idx >= 0) r = Elona.NPC.perform(game, ex.npc, 'give', idx);
        }
        if (r && r.message) this.pushMessage(r.message);
        this.invalidateInventory();
        const left = this.inventoryRows(game);
        this.invSel = Math.max(0, Math.min(this.invSel | 0, Math.max(0, left.length - 1)));
        return;
      }
      if (this.invMode === 'spell') {
        const r = game.castPlayerSpell(row);
        // 【A115】方向系（`var_938 == 8000`）法术：源码 315663-315707 先
        //   「どの方向？」（*label_2893 八方向箭头）再取该格角色，邻格没人
        //   则 `var_2421 = 1` 对地发动。此前是自动索敌，现在统一走瞄准。
        if (r && r.reason === 'need-direction' && Elona.DirSel) {
          this.closeInventory();
          const range = Elona.DirSel.rangeOf(row);
          Elona.DirSel.startSpellTarget(game, row, range);
          this.pushMessage('朝哪个方向咏唱？（方向键 / 小键盘 1-9，Esc 取消）');
          return;
        }
        // 类别 7000（造墙/造门/酸/火墙…）：原版走 `*label_2670` 的**全屏光标**
        //   （315731 `gosub *label_2670`），整个视野内任意移动光标，不是八方向一格；
        //   这一支没有射程判定，只有确认时的 fov_los（283740）。
        if (r && r.reason === 'need-tile' && Elona.Aim && Elona.Panels) {
          const f3 = Elona.Spell ? Elona.Spell.field(row, 3) : 0;
          this.closeInventory();
          Elona.Panels.pendingSpell = row | 0;
          Elona.Panels.pendingSpellRange = (f3 % 1000) + 1;
          Elona.Panels.openAimFree(game);
          this.pushMessage('要指定哪一格？（方向键移动光标，回车确认，Esc 取消）');
          return;
        }
        if (r && r.request && Elona.consumeSpellRequest) Elona.consumeSpellRequest(r);
        this.closeInventory();
        return;
      }
      if (this.invMode === 'identify') { this.doIdentify(game, row); return; }
      if (this.invMode === 'throw') {
        // 0-DF：地面物品也能投（源码 26 不在 296202 的跳过列表里）
        const onGround = !!row._onGround && (game.groundItems || []).indexOf(row) >= 0;
        const idx = onGround ? -1 : game.player.inv.indexOf(row);
        const r = game.beginThrow(idx, onGround ? row : undefined);
        if (r && r.ok) {
          this.closeInventory();
          // 0-EP：原版投掷是「用 `*label_2670` 的准星选目标 → 抛物线」，不是点地图格。
          //   这里改成 `*` 键式的自由光标：方向键移动、回车锁定、Esc 取消。
          if (Elona.Panels && Elona.Panels.openAimFree && Elona.Aim) {
            // pendingThrow 只当「有待投掷物」的标记用；真正的物品在 game.throwState 里，
            // 地面物品没有背包下标，用 0 占位（>= 0 即可通过各处判定）。
            Elona.Panels.pendingThrow = onGround ? 0 : idx;
            Elona.Panels.openAimFree(game);
            this.pushMessage('投到哪里？（方向键移动光标，回车锁定，Esc 取消）');
          } else {
            this.pushMessage('请点击地图选择投掷目标（Esc 取消）。');
          }
        } else {
          this.pushMessage(r && r.reason === 'too-heavy' ? '太重了，无法投掷。' : '无法投掷该物品。');
        }
        return;
      }
      if (this.invMode === 'equip-pick') {
        const idx = game.player.inv.indexOf(row);
        const n = this.equipSlotN | 0;
        const r = Elona.Equipment ? Elona.Equipment.equip(game, n, idx) : null;
        if (r && r.message) this.pushMessage(r.message);
        if (r && r.ok) this.afterEquipChange(game);
        // 297855：装好后回到装备窗，光标停在刚才的槽上
        this.invMode = 'equip';
        this.invSel = 0;
        this.equipSlotN = -1;
        this.invalidateInventory();
        const eq = this.equipmentRows(game);
        this.equipSel = Math.max(0, eq.findIndex((x) => x.n === n));
        return;
      }
      if (this.invMode === 'use') {
        // 0-DF：地面物品 → useGroundItem（使用后未消耗则放回原格）
        const onGround = !!row._onGround && (game.groundItems || []).indexOf(row) >= 0;
        const idx = game.player.inv.indexOf(row);
        let r = onGround ? game.useGroundItem(row) : game.useItem(idx, this.useMode || 0);
        // 0-Z48：强化星维有多个活武器候选时，让玩家指定喂养目标（源码 *label_2824）
        if (r && r.reason === 'pick-living-weapon' && P) {
          const cands = (r.candidates || []).map((i) => game.player.inv[i]).filter(Boolean);
          this.closeInventory();
          P.openItemPicker(game, {
            title: '喂养哪一把活武器？',
            filter: (it) => cands.indexOf(it) >= 0,
            onPick: (ii, picked) => {
              const ti = game.player.inv.indexOf(picked);
              game.useItem(idx, 0, { target: ti });
            },
          });
          return;
        }
        // effect 115 药水栓发射器：对非敌对目标原版会弹 y/n（*label_2838）。
        // 背包里「选中并使用」本身就是一次明确操作，这里直接当作确认（差异表 A363）。
        if (r && r.effect === 115 && r.reason === 'confirm') {
          r = game.useItem(idx, this.useMode || 0, { confirm: true });
        }
        // 0-EP：31 个「誰が使用する？」效果 —— 原版**无条件**先 `gosub *label_2893`
        //   （在玩家周围画 8 个箭头，方向键选一格邻格，回车 = 自己，越界/空邻格 = 没有目标）。
        //   `passEmpty` 让「邻格没人」以 `target: null` 传到效果本体（它自己打印提示）。
        if (r && r.reason === 'need-direction' && r.neighbor && Elona.DirSel
            && (idx >= 0 || onGround)) {
          this.closeInventory();
          Elona.DirSel.startItem(game, idx, 1, onGround ? row : null, {
            allowSelf: true,
            passEmpty: true,
          });
          this.pushMessage('对谁使用？（方向键选邻格，回车 = 自己，Esc 取消）');
          return;
        }
        // 0-Z47：活武器升级选项（源码 348630 的 9 项附魔菜单）
        if (r && r.action === 'living-weapon-upgrade' && P) {
          this.closeInventory();
          const opts = (r.options || []).map((o) => ({ label: o.label, value: o.value }));
          P.chooseRow('活武器要获得哪种力量？', opts, (i) => {
            const chosen = opts[i];
            game.chooseLivingUpgrade(chosen ? chosen.value : -1);
          });
          return;
        }
        // 0-Z76：宝物地图（621）阅读成功 → 纸上 7×5 局部世界地图（318499-318648）
        if (r && r.action === 'treasure-map' && P) {
          this.closeInventory();
          P.openTreasureMap(game, r);
          return;
        }
        // 0-EP：效果本体在做完前置判断后，可能要一次 UI（输入 / 确认 / 选部位 / 选元素 / 选镜子）
        if (r && Elona.ItemFxUse && Elona.ItemFxUse.handles(r.effect)
            && (r.reason === 'tag-pick' || r.action)) {
          this.closeInventory();
          this._itemFxFollow(game, r, { idx, onGround, row });
          return;
        }
        // 0-EN/0-EO：原版先用 `*label_2893` 选方向再结算的用法 ——
        //   进化道具 58（360664）、调味料 93（354575）、梳妆台 19（350569）等
        //   「誰に使用する？」效果，以及魔杖的「どの方向に振る？」（315827）。
        //   这里关掉物品窗交给 core/dirsel.js 的 item 档（八方向箭头，按即结算）。
        if (r && r.reason === 'need-direction' && Elona.DirSel
            && (idx >= 0 || onGround)) {
          this.closeInventory();
          Elona.DirSel.startItem(game, idx, 1, onGround ? row : null, {
            allowSelf: !!r.allowSelf,
            allowEmpty: !!r.allowEmpty,
            passEmpty: !!r.passEmpty,
          });
          this.pushMessage(r.allowSelf
            ? '对谁使用？（方向键 / 小键盘 1-9 选人，回车 = 自己，Esc 取消）'
            : '按哪个方向使用？（方向键 / 小键盘 1-9，Esc 取消）');
          return;
        }
        // 0-EN：目标正在骑乘 → 骑乘者 / 坐骑 二选一（360681-360703）
        if (r && r.reason === 'riding' && Elona.Panels) {
          this.closeInventory();
          Elona.Panels.openEvolveRiding(game, onGround ? row : idx, r.target, r.mount);
          return;
        }
        // 0-EL：X框架 → 选瓶塞发射器 + 选机能（effect 138，357364-357430）
        if (r && r.action === 'xframe' && Elona.Panels) {
          this.closeInventory();
          Elona.Panels.openXFrame(game, r.item || row, r);
          return;
        }
        // 书架 → 容器窗口（*label_3016 effect 74，356065-356088）
        // 0-Z95：宝箱类（734 等）直接开锁，其余容器走双标签列表窗
        if (r && r.action === 'container' && Elona.Panels) {
          this.closeInventory();
          Elona.Panels.openContainerByItem(game, r.item);
          return;
        }
        // 坐具 → 坐下菜单（*label_3016 effect 44，349999-350071）
        if (r && r.action === 'sit' && Elona.Panels) {
          this.closeInventory();
          Elona.Panels.openSitMenu(game, r.item);
          return;
        }
        // 0-DN：梳妆台 → 隐藏部位面板（*label_2809，295248；itemfx effect 19）
        if (r && r.action === 'dressup' && Elona.Panels) {
          this.closeInventory();
          Elona.Panels.openDressPanel(game, r.target);
          return;
        }
        // AUD-010：梳妆台对骑乘中的目标 → 二次确认（350582-350596）
        if (r && r.action === 'dressup-ask' && Elona.Panels) {
          Elona.Panels.openConfirm(r.message || '也对坐骑一起整理吗？', (yes) => {
            if (!yes) return;                                  // 350590：取消 → 整次取消
            const t = r.mount || r.target;                     // 350594-350595
            const res = Elona.ItemFx.dressUse(game, r.item, { target: t, mountAsk: true });
            if (res && res.action === 'dressup') {
              this.closeInventory();
              Elona.Panels.openDressPanel(game, res.target);
            }
          });
          return;
        }
        // 0-DN：写作台 → 菜单（350092-350099；itemfx effect 114）
        if (r && r.action === 'writing-desk' && Elona.Panels) {
          this.closeInventory();
          Elona.Panels.openDeskMenu(game, r.item);
          return;
        }
        // 0-FS：自宅的房屋告示板（233240-233300）→ 装修 / 家の情報 / 滞在 / 雇人 …
        if (r && r.action === 'home-board' && Elona.Panels) {
          this.closeInventory();
          Elona.Panels.openHomeBoard(game, r);
          return;
        }
        // 0-DN：留言板 / 家产清单（232969-233030；itemfx effect 8）
        if (r && r.action === 'board' && Elona.Panels) {
          this.closeInventory();
          Elona.Panels.openBoard(game, r.lines || []);
          return;
        }
        // 0-FP：店铺里的收款机 562 → 自营店收款机面板（233240-233265）
        if (r && r.action === 'shop-register' && Elona.Panels) {
          this.closeInventory();
          Elona.Panels.openShopRegister(game, r.siteId);
          return;
        }
        // 0-DO：ヤカテクト积分卡 → 兑换菜单（359211-359469，itemfx 108）
        if (r && r.action === 'yaca' && Elona.Panels) {
          this.closeInventory();
          Elona.Panels.openYaca(game);
          return;
        }
        // 0-FK：能力複合機 → 基因合成（效果 32）
        if (r && r.action === 'gene-machine' && Elona.Panels) {
          this.closeInventory();
          Elona.Panels.openGeneMachine(game, r.item);
          return;
        }
        // 0-DO：如意耳かき → 三项菜单（359534-359570，itemfx 116）
        if (r && r.action === 'mimikaki' && Elona.Panels) {
          this.closeInventory();
          Elona.Panels.openMimikaki(game, r.item, r.target, r.options);
          return;
        }
        // 0-DO：邪成鎌ネクロマンティス → 融合配方（355215-355537，itemfx 91）
        if (r && r.action === 'necro-fuse' && Elona.Panels) {
          this.closeInventory();
          Elona.Panels.openNecroFuse(game);
          return;
        }
        // 0-DQ：烹饪器具 → 选食材（319873-319892；itemfx effect 15）
        if (r && r.action === 'cook' && Elona.Panels) {
          this.closeInventory();
          Elona.Panels.openCook(game, r.tool);
          return;
        }
        // 生产工具 → 打开生产窗口（348854-348859）
        if (r && r.action === 'produce' && Elona.Panels) {
          this.closeInventory();
          Elona.Panels.openProduce(game, r.kit);
          return;
        }
        // 存钱箱 → 银行窗口
        if (r && r.action === 'bank' && Elona.Panels) {
          this.closeInventory();
          Elona.Panels.openBank(game, r.idx);
          return;
        }
        // 【A120】徵税士の納税箱（616）→ 纳付窗口（`var_486 = 24, 2`）
        if (r && r.action === 'taxbox' && Elona.Panels) {
          this.closeInventory();
          Elona.Panels.openTaxBox(game);
          return;
        }
        // 0-CX：深淵魔術書 → 打开深淵法术菜单
        if (r && r.action === 'abyss-book' && Elona.Panels) {
          this.closeInventory();
          Elona.Panels.openAbyssMenu(game);
          return;
        }
        // 0-DB：操作面板（1199）→ 收容所运营面板
        if (r && r.action === 'camp-manage' && Elona.Panels) {
          this.closeInventory();
          Elona.Panels.openCamp(game);
          return;
        }
        // 钓竿 → 先问「钓几小时」（320007-320014）
        if (r && r.action === 'fish-hours' && Elona.Panels) {
          this.closeInventory();
          Elona.Panels.openFishHours(game, r.rodIdx, r.spPaid);
          return;
        }
        // 0-DH / 0-Z51：調教鞭 → 先八方向选邻格对象（355547），再开管教菜单
        if (r && r.action === 'tamer-whip' && Elona.Panels) {
          this.closeInventory();
          if (r.needTarget && Elona.DirSel) {
            Elona.DirSel.startItem(game, r.idx, 1, null, { allowSelf: false });
            this.pushMessage('要管教哪个方向的对象？（↖↑↗/←→/↙↓↘，Esc 取消）');
            return;
          }
          if (r.target) {
            Elona.Panels.openTamerWhip(game, r.target);
            return;
          }
          const list = Elona.Companion.activeAllies(game);
          if (list.length === 1) Elona.Panels.openTamerWhip(game, list[0]);
          else Elona.Panels.openAllySelect(game, '谁需要管教？', list, (c) => {
            Elona.Panels.openTamerWhip(game, c);
          }, 'a~p 选择　Esc 关闭');
          return;
        }
        // 0-DG：指挥旗 → 战术指示（全体同伴的战斗模式）
        if (r && r.action === 'tactical' && Elona.Panels) {
          this.closeInventory();
          Elona.Panels.openTactical(game);
          return;
        }
        // 使用效果若是 UI 请求（如鉴定卷轴 → 411），交给 main.js 消费
        if (r && r.result && r.result.request && Elona.consumeSpellRequest) {
          Elona.consumeSpellRequest(r.result);
        }
        // effect 115：装填与射击都算一次行动（源码统一 goto *label_3017）
        if (r && r.effect === 115 && r.ok) {
          this.closeInventory();
          if (game.endTurn) game.endTurn();
          return;
        }
        this.closeInventory();
        return;
      }
      if (this.invMode === 'offer') {
        // 0-DF：脚下的物品也能献祭（源码 19 不在 296202 的跳过列表里）
        const onGround = !!row._onGround && (game.groundItems || []).indexOf(row) >= 0;
        const idx = onGround ? -1 : game.player.inv.indexOf(row);
        const r = Elona.MapFeat.offer(game, game.player, idx, onGround ? row : undefined);
        if (r && r.ok) {
          if (r.messages && r.messages.length) {
            for (const m of r.messages) this.pushMessage(m);
          } else if (r.failed) {
            this.pushMessage(`${r.name} 没能夺取祭坛。`);
          } else if (r.takenOver) {
            this.pushMessage(`你夺取了祭坛，${r.name} 的虔诚提升了。`);
          } else {
            this.pushMessage(`你把 ${Elona.ItemDB.name(row)} 献给了 ${r.name}。`);
          }
          game.endTurn();
        } else if (r && r.reason === 'no-faith') {
          this.pushMessage(r.message || '你没有信仰任何神。');
        } else {
          this.pushMessage((r && r.message) || '献祭失败。');
        }
        this.closeInventory();
        return;
      }
      // bag / book：查看说明（原版 var_486=1 Examine）
      //   297350：Examine 模式按回车 → `gosub *label_2832` → 道具的知识窗（300264）
      if (this.invMode === 'bag' && typeof row === 'object') {
        this.openInvInfo(game, row);
        return;
      }
      const id = (typeof row === 'number') ? row : row.id;
      const desc = Elona.ItemDB.desc(id);
      this.pushMessage(`${Elona.ItemDB.name(id)}${desc ? ' — ' + desc : ''}`);
    },

    /**
     * 0-EP：`core/itemfx_use.js` 的后续步骤分派。
     *
     * 一次「使用」可能分成好几段：邻格选人 → タッグ二选一 → 输入文本 / 确认 / 选部位 …
     * 每个中间结果都回到这里，用 `Elona.ItemFxUse.resolve` / `resolveTag` 续接。
     *
     * @param {object} game
     * @param {object} r    ItemFxUse 返回的结果
     * @param {object} [ctx] { idx, onGround, row } —— 只有「选完镜子还要选人」时需要
     */
    _itemFxFollow(game, r, ctx) {
      if (!r) return;
      if (r.message) this.pushMessage(r.message);
      for (const m of (r.messages || [])) this.pushMessage(m);
      const P = Elona.Panels;
      const U = Elona.ItemFxUse;
      if (!r.ok && !r.reason && !r.action) return;

      // 还需要一次邻格选择（效果 150 选完镜子之后）
      if (r.reason === 'need-direction' && r.neighbor) {
        if (Elona.DirSel && ctx && (ctx.idx >= 0 || ctx.onGround)) {
          Elona.DirSel.startItem(game, ctx.idx, 1, ctx.onGround ? ctx.row : null, {
            allowSelf: true, passEmpty: true,
          });
          this.pushMessage('对谁使用？（方向键选邻格，回车 = 自己，Esc 取消）');
        }
        return;
      }
      // 搭档二选一
      if (r.reason === 'tag-pick' && P) {
        P.openTagPick(game, r.options, (chara) => {
          this._itemFxFollow(game, U.resolveTag(game, chara), ctx);
        });
        return;
      }
      // 文本输入（种族 59 / 职业 60）
      if ((r.action === 'race-input' || r.action === 'class-input') && P) {
        P.openTextInput(r.title || '输入', '', (text) => {
          this._itemFxFollow(game, U.resolve(game, text), ctx);
        }, { note: r.action === 'race-input' ? '输入新的种族名（留空 = 放弃）。' : '输入新的职业名（留空 = 放弃）。' });
        return;
      }
      // y/n 确认（星光笔 62）
      if (r.action === 'confirm' && P) {
        P.openConfirm(r.title || '发动吗？', (yes) => {
          this._itemFxFollow(game, U.resolve(game, yes), ctx);
        });
        return;
      }
      // 部位 / 元素选择（73 / 85）
      if ((r.action === 'body-pick' || r.action === 'element-pick') && P) {
        // 注意：`chooseRow` 的 onPick 会先 close() 再回调，所以这里不能挂
        // `onClose → abort`（否则回调前就把会话清掉了）。中途取消留下的残状态
        // 由 `ItemFxUse.dispatch` 的「没有 target/resume 就开新会话」规则兜住。
        P.chooseRow(r.title || '选择', r.options || [], (i) => {
          this._itemFxFollow(game, U.resolve(game, i), ctx);
        });
        return;
      }
      // 0-GA：通用选项菜单（*label_2896 / txtselecttc，指挥旗 57 / 存钱箱 99 /
      //   巧克力 64 / 栽培 106 / 佯攻 153 / 撒饵 101）
      if (r.action === 'choice' && P) {
        P.chooseRow(r.title || '选择', r.options || [], (i) => {
          this._itemFxFollow(game, U.resolve(game, i), ctx);
        });
        return;
      }
      // 0-GA：选一件背包道具（*label_2824，78 / 94 / 96 / 129 / 136）
      if (r.action === 'item-pick' && P) {
        P.openItemPicker(game, {
          title: r.title || '选择道具',
          filter: r.filter || null,
          onPick: (ii, it) => {
            this._itemFxFollow(game, U.resolve(game, it), ctx);
          },
          onCancel: () => {
            this._itemFxFollow(game, U.resolve(game, null), ctx);
          },
        });
        return;
      }
      // 镜子选择（150，`var_486 = 23, 33` → 只列 504 号「卡片」）
      if (r.action === 'mirror-pick' && P) {
        P.openItemPicker(game, {
          title: r.title || '要使用哪面镜子？',
          hint: '↑↓ 选择　Esc 取消',
          filter: (it) => (it.id | 0) === 504,
          onPick: (ii, it) => {
            this._itemFxFollow(game, U.resolve(game, it), ctx);
          },
          onCancel: () => {
            this._itemFxFollow(game, U.resolve(game, null), ctx);
          },
        });
        return;
      }
      // 人物信息窗（洞察透镜 72，`gosub *label_2784`）
      if (r.action === 'chara-info' && P) {
        P.openCharaInfo(game, r.target);
        return;
      }
    },

    /** 执行一次鉴定（item_identify(item, -1, var_578)） */
    doIdentify(game, it) {
      if (!it) return;
      const lv = Elona.ItemDB.identify(it, -1, this.identifyPower || 0);
      if (!lv) {
        this.pushMessage('鉴定失败：需要更高的鉴定等级。');
        return;
      }
      this.pushMessage(`鉴定成功：${Elona.ItemDB.name(it.id)}（等级 ${lv}）。`);
      this.invalidateInventory();
      // 鉴定是一次行动
      if (game.endTurn) game.endTurn();
    },

    /**
     * 「使用」列表（t 键，var_486 == 14）的收录条件 —— 忠实实现源码 296363-296366：
     *
     *   条件是「全真才 continue」，即满足任一条件才留在列表里：
     *     var_99(19) != 0        物品实例的使用类型（床/料理器具等放置物）
     *     refitem(id,11) != 0    物品定义的可使用标志（原文 167 种：床/缝纫工具/听诊器…）
     *     ibit(10) / ibit(15)    物品实例位标记
     *     refitem(id,5) == 52000 药水类（52000 是「ポーション」而不是家具，见 A322）
     *
     * 0-DG：0-DF 曾把 60000（家具）当成乐器、把 59000（工具）当成钓竿而一律收录，
     *   导致树/花/雕像/长椅等纯装饰家具出现在使用列表里，选中后「什么也没有发生」。
     */
    usableInList(it) {
      if (!it) return false;
      const id = it.id | 0;
      const DB = Elona.ItemDB;
      if (!DB || !DB.data) return false;
      // 源码条件（顺序与 296364 一致）
      if ((it.f[19] | 0) !== 0) return true;
      if ((DB.ref(id, 11) | 0) !== 0) return true;
      if (DB.ibit && (DB.ibit(10, it) || DB.ibit(15, it))) return true;
      if ((DB.ref(id, 5) | 0) === 52000) return true;
      // 本项目已实现、但定义里没有 var_657 标志的专例（源码走 2947/2948/3080 等专用例程）
      if (this.SPECIAL_USE.has(id)) return true;
      return false;
    },

    /** 有专用使用例程的物品 id（与 Game.useItem 的分派一一对应） */
    SPECIAL_USE: new Set([
      615,    // 請求書（缴税）
      685, 699,   // モンスターボール / リトルボール
      687,    // 解読用石（深淵魔力）
      903,    // 暗之棺
      959,    // <Melodyus> 乐器
      1097,   // ヤカテクトの預金箱
      1174,   // 作物管理セット
      920,    // 有機肥料（効果 65 → Farm.fertilize）
      682,    // クミロミの活性化の宝玉（効果 31 → Farm.reviveOrGrow）
      1199,   // 操作面板（收容所）
      1249,   // 深淵魔術書
      521, 1296, 522, 542, 543, 572, 712, 909,   // 产权书（就地建造）
      344, 897,                                  // 0-FS：家の権利書 / 引越しの権利書
    ]),

    /** 原有的宽松判定（保留给其它入口，不用于 t 键列表） */
    hasAnyUse(id) {
      if (Elona.ItemDB) {
        const cat = Elona.ItemDB.ref(id, 5);
        if (cat === 57000 || cat === 91000 || Elona.ItemDB.ref(id, 24) === 35) return true;
        if (Elona.ItemDB.produceKitType(id) > 0) return true;   // 生产工具
        if (cat === 56000) return true;                         // 魔杖（342598 的 *label_2986）
        if (cat === 59000) return true;                         // 工具类（钓竿等）
        if (cat === 60000 || id === 959) return true;           // 乐器
        if (Elona.Farm && Elona.Farm.isSeed({ id, f: [] })) return true;   // 种子（*label_3020）
        if (id === 1174) return true;                           // 作物管理セット
        if (id === 1097) return true;                           // ヤカテクトの預金箱
        if (id === 615) return true;                            // 請求書（缴税）
      }
      if (!Elona.ItemUse) return false;
      return !!(Elona.ItemUse.entryOf(id, 13) || Elona.ItemUse.entryOf(id, 14) || Elona.ItemUse.entryOf(id, 15));
    },

    /** 装备槽位名称（顺序来自种族数据 var_121: 頭|首|体|背|手|手|指|指|腕|腰|足） */
    SLOT_NAMES: ['', 'head', 'neck', 'body', 'back', 'hand', 'hand2', 'finger', 'arm', 'finger2', 'waist', 'leg'],
    equipLocName(loc) { return loc ? (this.SLOT_NAMES[loc] || ('slot' + loc)) : ''; },

    esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); },

    // ---------- 商店 ----------
    shopMode: 'buy',
    shopSel: -1,
    /** 0-EU：每页 8 行（原版 `*label_2978` 的列表窗口一屏也是 8 行） */
    SHOP_PAGE_SIZE: 8,
    /** 当前页码（0 起） */
    shopPage: 0,
    /** 光标在**本页**内的行号 */
    shopCursor: 0,
    /** 当前模式的完整行（`idx` 是容器下标：购买=店主背包 / 出售=玩家背包） */
    shopRows: [],

    /** 同步 Canvas 商店光标（invSel ↔ shopPage/shopCursor/shopSel） */
    _syncShopCursor() {
      const rows = this.shopRows || [];
      if (!rows.length) {
        this.invSel = 0;
        this.shopPage = 0;
        this.shopCursor = 0;
        this.shopSel = -1;
        return;
      }
      const sel = Math.max(0, Math.min(rows.length - 1, this.invSel | 0));
      this.invSel = sel;
      this.shopPage = Math.floor(sel / 16);
      this.shopCursor = sel % 16;
      this.shopSel = rows[sel].idx;
    },

    /**
     * 打开商店窗口（0-Z92：参照 x 键物品列表重做为 640×432 Canvas 窗口）。
     * @param {string} [mode] 'buy'（默认）/ 'sell'
     */
    openShop(game, keeper, mode) {
      if (!Elona.Shop) return;
      const s = Elona.Shop.open(game, keeper);
      if (!s) return;
      // 0-Z71：1016 米拉尔工房只有奖章兑换，没有卖出/投资
      const medalShop = Elona.Shop.roleOf(keeper) === 1016;
      this.shopMode = (!medalShop && mode === 'sell') ? 'sell' : 'buy';
      this.shopSel = -1;
      this.shopPage = 0;
      this.shopCursor = 0;
      const shopPanel = this.el('shop');
      if (shopPanel) shopPanel.classList.add('hidden');
      this.invOpen = true;
      this.invMode = 'shop';
      this.invSel = 0;
      this.invInfo = null;
      this.invInfoPage = 0;
      this.invInfoCols = false;
      this._invRows = null;
      this.renderShop(game);
    },

    closeShop(game) {
      this.closeInvInfo();
      const shopPanel = this.el('shop');
      if (shopPanel) shopPanel.classList.add('hidden');
      if (this.invOpen && this.invMode === 'shop') {
        this.invOpen = false;
        this.invMode = 'bag';
        this._invRows = null;
      }
      if (Elona.Shop) Elona.Shop.close(game);
    },

    renderShop(game) {
      const s = game && game.shopSession;
      if (!s) return;
      this.invalidateInventory();
      this.inventoryRows(game);
      this._syncShopCursor();
    },

    /** 当前页的行（rows 的切片） */
    shopPageRows() {
      const per = 16;
      const from = (this.shopPage | 0) * per;
      return (this.shopRows || []).slice(from, from + per);
    },

    /** 0-HO：R 键刷新商店库存（本次库存未买过东西时可用） */
    shopRefresh(game) {
      const s = game && game.shopSession;
      if (!s || !Elona.Shop) return;
      const r = Elona.Shop.refresh(game, s.keeper);
      if (!r.ok) {
        this.pushMessage(r.reason === 'bought'
          ? '这次进货的商品已经买过了，只能等店家下次进货。'
          : '现在无法刷新商品。');
        return;
      }
      this.invSel = 0;
      this.shopPage = 0;
      this.shopCursor = 0;
      this.shopSel = -1;
      this.pushMessage('店家重新整理了货架。');
      this.renderShop(game);
    },

    /** 键盘 ↑↓：在当前页内循环移动（翻页用 ←→ / PageUp/Down） */
    moveShopSel(game, d) {
      this.moveSelection(game, d | 0);
    },

    /** 键盘 ←→：翻页（按 16 行/页） */
    changeShopPage(game, d) {
      this.moveSelection(game, (d | 0) * 16);
    },

    /**
     * 0-HO：商店列表按 x —— 查看当前选中商品的知识窗（*label_2832）。
     * 原版商店的物品窗同样是 `*label_2824` 的列表，按 key_info（x）时
     * `var_486 == 1`（Examine）就 gosub *label_2832 打开「アイテムの知識」。
     * 本项目把商店列表复用成 Canvas 的 invMode='shop'，知识窗仍共用 UI.invInfo，
     * 由 renderer.drawInventory 末尾的 drawItemKnowledge 盖在列表上。
     *
     * 已打开时再按 x → 关闭返回列表（与背包 window 的 x 行为一致）。
     */
    toggleShopInfo(game) {
      // 已经在看知识窗 → 关闭返回商店列表
      if (this.invInfo) { this.closeInvInfo(); return true; }
      const rows = this.inventoryRows ? this.inventoryRows(game) : [];
      const sel = this.invSel | 0;
      const it = rows[sel];
      if (!it || typeof it !== 'object' || !(it.f)) {
        this.pushMessage('那里没有商品。');
        return false;
      }
      return this.openInvInfo(game, it);
    },

    /** 键盘 Tab：在购买 / 出售之间切换（1016 奖章兑换没有出售，忽略） */
    toggleShopMode(game) {
      if (game && game.shopSession && (game.shopSession.role | 0) === 1016) {
        this.pushMessage('这里只接受小奖章交换，没有卖出。');
        return;
      }
      this.shopMode = this.shopMode === 'buy' ? 'sell' : 'buy';
      this.invSel = 0;
      this.shopPage = 0;
      this.shopCursor = 0;
      this.renderShop(game);
    },

    /**
     * 商店选中商品后的交互流程（对齐原版 `start.hsp:297611-297695`）：
     *   · 堆叠数量 == 1 → 直接弹出 y/n 确认弹窗；
     *   · 堆叠数量 > 1  → 先弹出数字计数器弹窗（←/→ 调整数量），确定后再弹 y/n 确认弹窗；
     *   · 确认弹窗选「是」后，才执行 `shopAct` 完成交易。
     */
    shopPrompt(game) {
      this._syncShopCursor();
      const s = game && game.shopSession;
      if (!s || this.shopSel < 0) { this.pushMessage('请先选择一件物品。'); return; }
      const kind = this.shopMode === 'buy' ? 'buy' : 'sell';
      const src = kind === 'buy' ? (s.keeper && s.keeper.inv) : (game.player && game.player.inv);
      const it = src && src[this.shopSel];
      if (!it || (it.f[0] | 0) <= 0) { this.pushMessage('物品不存在。'); return; }
      const maxCount = Math.max(1, it.f[0] | 0);
      const medalShop = (s.role | 0) === 1016;
      const itemName = Elona.ItemDB ? Elona.ItemDB.name(it, 'zh', 1) : ('物品 ' + it.id);
      const P = Elona.Panels;

      const askConfirm = (qty) => {
        const q = Math.max(1, Math.min(maxCount, qty | 0));
        if (!P || !P.openConfirm) {
          this.shopAct(game, kind, q);
          return;
        }
        let promptMsg;
        if (medalShop && kind === 'buy') {
          const unit = Elona.Shop && Elona.Shop.exchangePrice ? Elona.Shop.exchangePrice(it) : 1;
          promptMsg = `确定要用 ${unit * q} 枚小奖章兑换 ${itemName} ×${q} 吗？`;
        } else {
          const unit = Elona.Shop && Elona.Shop.unitPrice
            ? Elona.Shop.unitPrice(game, it, kind === 'buy' ? 0 : 1)
            : 0;
          const verb = kind === 'buy' ? '购买' : '出售';
          promptMsg = `确定要以 ${unit * q} gp ${verb} ${itemName} ×${q} 吗？`;
        }
        P.openConfirm(promptMsg, (yes) => {
          if (yes) this.shopAct(game, kind, q);
        }, { keepInv: true });
      };

      if (maxCount > 1 && P && P.openNumberInput) {
        const title = kind === 'buy'
          ? `要购买几个 ${itemName}？(1～${maxCount})`
          : `要出售几个 ${itemName}？(1～${maxCount})`;
        P.openNumberInput(title, 1, maxCount, maxCount, (qty) => {
          if (qty && qty >= 1) askConfirm(qty);
        }, { keepInv: true });
      } else {
        askConfirm(1);
      }
    },

    shopAct(game, kind, count) {
      this._syncShopCursor();
      if (!game.shopSession || this.shopSel < 0) { this.pushMessage('请先选择一件物品。'); return; }
      const medalShop = (game.shopSession.role | 0) === 1016;
      const r = (kind === 'buy')
        ? (medalShop
          ? Elona.Shop.exchange(game, this.shopSel, count)
          : Elona.Shop.buy(game, this.shopSel, count))
        : Elona.Shop.sell(game, this.shopSel, count);
      if (!r.ok) {
        const msg = {
          money: '金币不足。', medals: '小奖章不够。', full: '背包已经没有空位。',
          'shop-money': '店主没有足够的金币。',
          equipped: '装备中的物品不能出售。',
          artifact: '店主不收购黑星物品。',
          rotten: '店主不收购腐烂的食物。',
          'no-item': '物品不存在。',
        }[r.reason] || '交易失败。';
        this.pushMessage(msg);
      } else if (medalShop && kind === 'buy') {
        this.pushMessage(`兑换了 ${Elona.ItemDB.name(r.item)} ×${r.item.f[0]}`
          + `（-${r.price} 枚，余 ${r.medals} 枚）。`);
      } else {
        this.pushMessage(kind === 'buy'
          ? `买入 ${Elona.ItemDB.name(r.item)} ×${r.item.f[0]}（${r.price} gp）。`
          : `卖出 ${Elona.ItemDB.name(r.item)} ×${r.item.f[0]}（${r.price} gp）。`);
      }
      this.renderShop(game);
    },

    // ---------- NPC 交互（*label_2749 / *label_3031 / 415343+） ----------
    npcOpen: false,
    npcTarget: null,
    npcText: '',
    /** 菜单光标（原版 `*label_2896` 的选择行）；方向键 ↑/↓ 移动，回车确定 */
    npcSel: 0,
    /** 自身互动菜单（`var_244 == 0`，289682-289733） */
    npcSelf: false,
    /** 窗口种类：'action' = i 键的操作弹窗（var_487 菜单）；null = 对话/服务菜单 */
    npcMode: null,
    /* 固定 NPC 对话脚本会话（core/dialogue.js，源 367818-410727） */
    npcSession: null,
    npcDialog: null,
    /* 0-Z22：二级选择菜单（原版 label_3068 的对话内 a-p 选项）。
     *   原版所有「选一项再执行」都在同一个对话窗里用 a-p 键完成，不弹浮层；
     *   这里把选项临时挂成 npcDialog 项，复用 renderTalkActions 的同一套 UI。
     *   { items: [{label,arg,...}], onPick: function(arg), allowEsc: bool } */
    npcPick: null,

    openNPC(game, npc) {
      if (!Elona.NPC || !npc) return;
      // A404：道场（地图 67）的师范（物种 519）→ 387244-387738 的入門/特訓菜单
      if (Elona.School && Elona.School.isTeacher && Elona.School.isTeacher(game, npc)
        && Elona.Panels && Elona.Panels.openSchool) {
        Elona.Panels.openSchool(game);
        return;
      }
      // A404：寄放在道场/廃モンスター牧場的同伴（cbit 960）→ 收回队伍窗口
      if (Elona.School && Elona.School.isStayerAt && Elona.School.isStayerAt(game, npc)
        && Elona.Panels && Elona.Panels.openStayer) {
        Elona.Panels.openStayer(game, npc);
        return;
      }
      // 0-FO：牧场里的家畜（cbit 960）走 289600-289616 的干涉菜单，
      // 不是普通 NPC 对话；梳理/榨奶/挖残骸/带出来/献祭都在那个窗口里。
      if (Elona.Ranch && Elona.Ranch.isRanch && Elona.Ranch.isRanch(game)
        && Elona.Status && Elona.Status.cbit && Elona.Status.cbit(npc, 960) === 1
        && Elona.Panels && Elona.Panels.openLivestockMenu) {
        Elona.Panels.openLivestockMenu(game, npc);
        return;
      }
      // 0-ES：第一次对话时给 NPC 定信仰（365651 → *label_2605）
      if (Elona.Faith && Elona.Faith.assignNpcFaith) Elona.Faith.assignNpcFaith(game, npc);
      this.npcTarget = npc;
      this.npcGame = game;          // 0-BW：快捷键触发时需要 game 上下文
      this.npcSelf = false;
      this.npcMode = null;          // 交谈之后回到「对话/服务」菜单
      this.npcSel = 0;
      // 固定 NPC（种族在 talkscripts 表里）→ 走原版脚本，而不是通用问候
      // 0-DT：NPC 有一次性服务对话（`cbit 982` + `var_58(150)`）时走服务链 *label_3033
      const svc = !!(Elona.Dialogue && Elona.Dialogue.ready
        && Elona.Dialogue.canTalkService && Elona.Dialogue.canTalkService(npc));
      if (Elona.Dialogue && Elona.Dialogue.ready && (svc || Elona.Dialogue.canTalk(npc))) {
        const s = Elona.Dialogue.start(game, npc, {
          // 汉化：talkscripts.json 的台词在 `ch` 字段，日文档（lang !== 'en'）读它；
          // 传 'jp' 即「中文显示」，英文档（'en'）仍读 en。
          player: game.player, lang: 'jp', chain: svc ? 'service' : 'topic',
        });
        if (s) {
          this.npcSession = s;
          this.npcText = '';
          this.npcDialog = null;
          this.npcOpen = true;
          this.el('npc').classList.remove('hidden');
          this.el('npc-train').classList.add('hidden');
          this.el('npc-give').classList.add('hidden');
          this.el('npc-feelings').classList.add('hidden');
          this.wireNPC(game);
          this.advanceTalk(game);
          return;
        }
      }
      this.npcSession = null;
      this.npcDialog = null;
      this.npcText = Elona.NPC.talk(game, npc);
      this.npcOpen = true;
      this.el('npc').classList.remove('hidden');
      this.el('npc-train').classList.add('hidden');
      this.el('npc-give').classList.add('hidden');
      this.el('npc-feelings').classList.add('hidden');
      this.wireNPC(game);
      this.renderNPC(game);
    },

    /**
     * 推进对话脚本一步（*label_3068 的「说一句 + 等选择」）
     *  - say  ：只显示台词，继续跑
     *  - menu ：显示台词 + 选项，等玩家点
     *  - end  ：会话结束，回到通用服务菜单
     *  - blocked：脚本里出现了尚未移植的外部子程序，如实告知
     */
    advanceTalk(game) {
      const s = this.npcSession;
      if (!s) return;
      let ev = s.step();
      let guard = 0;
      while (ev.kind === 'say' && guard++ < 40) {
        this.pushMessage(ev.text);
        this.npcText = ev.text;
        ev = s.step();
      }
      if (ev.kind === 'menu') {
        this.npcText = ev.text;
        this.npcDialog = { items: ev.items, allowEsc: ev.allowEsc };
        this.renderNPC(game);
        return;
      }
      // 0-DS：选目标 / 选物品（gosub *label_2683 / *label_2824 的原生替代）
      if (ev.kind === 'pick_chara' || ev.kind === 'pick_item') {
        this.npcText = ev.text || '';
        this.npcDialog = {
          items: ev.items || [], allowEsc: true, pick: ev.kind === 'pick_chara' ? 'chara' : 'item',
        };
        this.renderNPC(game);
        return;
      }
      if (ev.kind === 'blocked') {
        this.npcDialog = null;
        this.npcText = `${ev.text || ''}（这段对话还没移植：gosub *label_${ev.label || ev.why}）`;
        this.npcSession = null;
        this.renderNPC(game);
        return;
      }
      // end：本 NPC 的脚本走完了 —— 若还有通用服务，接着显示
      // 0-GB：*label_4358 的收尾要消耗一个回合；*label_2459 是剧情场景切换
      if (ev.endTurn && game && game.endTurn) game.endTurn();
      if (ev.exitScene) this.pushMessage('（剧情推进：场景切换）');
      // A49：诺恩等剧情 NPC 通过改写 var_65(850) 切换世界地图
      const destWorld = s.worldChanged | 0;
      // 支线/剧情 NPC 通过 var_2208 = 1 + var_65(64/65) 触发的地图切换（罗缇/基尔巴德/阿诺路德等）
      const mapTrans = s.mapTransition || ev.mapTransition || null;
      this.npcDialog = null;
      this.npcSession = null;
      if (destWorld && game && game.travelToWorld) {
        game.travelToWorld(destWorld).catch(() => { });
        this.closeNPC();
        return;
      }
      if (mapTrans && game && game.applyDialogueMapTransition) {
        game.applyDialogueMapTransition(mapTrans).catch(() => { });
        this.closeNPC();
        return;
      }
      if (game && game.applyQuestMapFeats) game.applyQuestMapFeats();
      if (!this.npcText || !this.npcText.trim()) {
        this.npcText = Elona.NPC.talk(game, this.npcTarget);
      }
      this.renderNPC(game);
    },

    /** 选择某个对话选项 */
    answerTalk(game, item) {
      // 0-Z22：二级选择菜单（label_3068 的对话内 a-p 选项）复用同一套 .npc-action 行
      if (item && item.__pick) { this.pickFromMenu(game, item); return; }
      const s = this.npcSession;
      if (!s) return;
      s.answer(item.v);
      this.advanceTalk(game);
    },

    /**
     * 0-Z22：原版「选一项再执行」的对话框渲染（*label_3068，425380-425419）。
     *   原版把 var_484/var_485 的选项画在同一对话窗，用 display_key(a-p) + cs_list：
     *   ① 魔法实习 75（422572-422595）、② 竞技场确认 21/22（417075-417082）、
     *   ③ 宠物战确认 40/41/49（417190-417197）、④ 护卫 50（421312-421335）、
     *   ⑤ 魔法库存交换 158/159（422475-422551）等，全部走这里。
     *   替代旧的 .npc-give 浮层（那个带边框/滚动/取消按钮，视觉上是「下拉框」）。
     * @param {object} opts { onPick(arg), allowEsc=true, header=提示语 }
     */
    showPickMenu(game, header, entries, onPick, allowEsc) {
      if (!entries || !entries.length) return false;
      const items = entries.map((e, i) => ({
        __pick: true, v: i, arg: e.arg, label: e.label, meta: e.meta,
      }));
      this.npcText = header || '';
      // renderTalkActions 不写 npc-text（那是 renderNPC 的职责），这里手动同步提示语
      const textEl = this.el('npc-text');
      if (textEl) textEl.textContent = this.npcText;
      this.npcDialog = { items, allowEsc: allowEsc !== false, pick: true };
      this.npcPick = { onPick: onPick || null, items };
      this.npcSel = 0;
      // 浮层容器全部收起，避免同时出现「对话菜单 + 下拉框」
      for (const id of ['npc-give', 'npc-train', 'npc-feelings']) {
        const el = this.el(id); if (el) el.classList.add('hidden');
      }
      this.renderTalkActions(game);
      return true;
    },

    /** 二级菜单选中一行：交回注册的回调（回调里负责执行 NPC.perform 或重开列表） */
    pickFromMenu(game, item) {
      const pick = this.npcPick;
      this.npcPick = null;
      this.npcDialog = null;
      if (pick && typeof pick.onPick === 'function') pick.onPick(item.arg, item);
      else this.renderNPC(game);
    },

    /** 对话中按「再见」= Esc（var_134 / var_2612） */
    cancelTalk(game) {
      const s = this.npcSession;
      if (!s) { this.closeNPC(); return; }
      s.cancel();
      this.advanceTalk(game);
    },

    closeNPC() {
      this.npcOpen = false;
      // A395：立绘属于这一次互动的演出，互动窗关掉就不再画
      if (Elona.Interact && Elona.Interact.clearFaces) Elona.Interact.clearFaces();
      this.npcTarget = null;
      this.npcGame = null;
      this.npcActions = null;
      this.npcSelf = false;
      this.npcMode = null;
      this.npcSel = 0;
      this.npcSession = null;
      this.npcDialog = null;
      this.npcPick = null;
      this.el('npc').classList.add('hidden');
      this.el('npc-train').classList.add('hidden');
      this.el('npc-give').classList.add('hidden');
      this.el('npc-feelings').classList.add('hidden');
    },

    wireNPC(game) {
      if (this.npcWired) return;
      this.npcWired = true;
      // 0-Z21：原版没有下拉框——训练/学技能走 Panels.openSkillTraining，
      //   说心里话走 renderPickList 的 a-p 键列表，旧的 select + 按钮已移除。
      void game;
    },

    /**
     * 0-W0：对话窗的两栏排版（用户提供的原版截图）。
     *   · 标题「名字 性别」、左侧头像 + 好感两行 + 興趣蓝条 + 記念日
     *   · i 键操作弹窗（npcMode === 'action'）不加 .npc-dialog，仍是单列竖排菜单
     * 字段由 core/npc.js 的 dialogInfo() 按 426462-426647 组装，本方法只负责写 DOM。
     */
    renderNPCSide(game, npc) {
      const root = this.el('npc');
      if (!root) return null;
      const isDialog = this.npcMode !== 'action';
      root.classList.toggle('npc-dialog', isDialog);
      if (!isDialog) return null;
      const info = (Elona.NPC && Elona.NPC.dialogInfo)
        ? Elona.NPC.dialogInfo(npc, game) : null;
      if (!info) return null;
      const title = this.el('npc-title');
      if (title) title.textContent = info.title;
      const face = this.el('npc-face');
      if (face) {
        // 0-Z29：先摆内置图集那一格，再异步问用户目录有没有覆盖图。
        //   425517-425530  var_58(13) < 0  → user\graphic\faceN.bmp（自定义脸）
        //   289363-289411  var_58(431) > 0 → user\graphic2\faceN_<表情>.bmp（高清立绘）
        face.style.backgroundImage = `url('assets/graphic/${info.face.img}')`;
        face.style.backgroundPosition = `-${info.face.x | 0}px -${info.face.y | 0}px`;
        face.style.backgroundSize = '';
        const G = Elona.GraphicOverride;
        const wantHigh = info.face.highRes && G && G.highResFaceUrl;
        const wantFace = !info.face.highRes && info.face.customPath && G && G.faceUrl;
        if ((wantHigh || wantFace) && Elona.UserDir) {
          const token = (this._faceToken | 0) + 1;
          this._faceToken = token;
          const p = wantHigh
            ? G.highResFaceUrl(info.face.picNo, info.face.mood)
            : G.faceUrl(info.face.portrait);
          Promise.resolve(p).then((u) => {
            // 期间可能已经换了对话对象，别把旧图贴到新窗口
            if (!u || this._faceToken !== token) return;
            face.style.backgroundImage = `url('${u}')`;
            face.style.backgroundPosition = '0 0';
            face.style.backgroundSize = '100% 100%';
          }).catch(() => { });
        }
      }
      const l1 = this.el('npc-imp-1'), l2 = this.el('npc-imp-2');
      const anniv = this.el('npc-anniversary');
      if (l1) l1.textContent = info.impLine;
      if (l2) l2.textContent = info.itLine;
      if (anniv) anniv.textContent = info.anniversary;
      const bar = this.el('npc-interest');
      if (bar) {
        // 0-Z27 / 426639-426645：原版按 `repeat var_58(14) / 5 + 1` 画竖条
        //   （兴趣 100 → 21 条；兴趣 0 也留 1 条）。此前用的是 var_58(433)，恒满。
        const total = Math.max(0, info.interest | 0);
        const n = Math.min(Math.floor(total / 5) + 1, 22);
        bar.innerHTML = '<i></i>'.repeat(n);
      }
      return info;
    },

    renderNPC(game) {
      const npc = this.npcTarget;
      if (!npc) return;
      this.renderNPCSide(game, npc);
      if (this.npcMode === 'action') { this.renderActionMenu(game); return; }
      // 0-W0：标题由 dialogInfo 写成「名字 性别」（426462-426500），不再挂职业名。
      this.el('npc-text').textContent = this.npcText || '';
      if (this.npcDialog) { this.renderTalkActions(game); return; }
      const wrap = this.el('npc-actions');
      wrap.innerHTML = '';
      // 0-BW：原版样式 —— 竖排菜单项，左侧为快捷键字母（display_key 绘制）
      const services = this.npcSelf ? this.selfServices(game) : Elona.NPC.services(npc, game);
      this.npcActions = services;
      // 光标范围：最后一项「再见」也算一行
      this.npcCloseRow = true;
      const total = services.length + 1;
      if (!(this.npcSel >= 0 && this.npcSel < total)) this.npcSel = 0;
      services.forEach((s, i) => {
        const row = document.createElement('div');
        row.className = 'npc-action' + (i === this.npcSel ? ' sel' : '');
        const key = KEY_LETTERS[i] || '';
        row.innerHTML = `<span class="npc-key">${key}</span><span class="npc-label"></span>`;
        row.querySelector('.npc-label').textContent = s.label;
        row.onclick = () => { this.npcSel = i; this.runNPCAction(game, s); };
        wrap.appendChild(row);
      });
      const close = document.createElement('div');
      close.className = 'npc-action npc-close' + (this.npcSel === services.length ? ' sel' : '');
      const closeKey = KEY_LETTERS[services.length] || '';
      close.innerHTML = `<span class="npc-key">${closeKey}</span><span class="npc-label">再见</span>`;
      close.onclick = () => this.closeNPC();
      wrap.appendChild(close);
      this.keepSelVisible();
    },

    /**
     * 自身互动菜单（原版 `var_244 == 0` 的分支，289682-289733）。
     * 源码里玩家自己能用的项按顺序为：
     *   289690 立ち姿を変える（27） / 289692 アイテム画像の付与（23）
     *   289711 タッグ編成（16） / 289627 口調を変える（10）
     *   289724 名前をつける（3） / 289731 情報（6）
     */
    selfServices() {
      return [
        { id: 'self-tatie', label: '改变站姿' },       // 27
        { id: 'self-itemimg', label: '赋予道具图像' },  // 23
        { id: 'self-tag', label: '编成搭档' },          // 16
        { id: 'self-tone', label: '改变口吻' },         // 10
        { id: 'self-name', label: '起名' },             // 3
        { id: 'self-info', label: '信息' },             // 6
      ];
    },

    /** 打开自身互动菜单（Interact.confirm → 这里）：原版就是同一张 var_487 表 */
    openSelfMenu(game) {
      const p = game && game.player;
      if (!p) return;
      this.openActionMenu(game, p);
    },

    /**
     * 0-※：i 键「操作弹窗」—— *label_2749（289481 的标题 + 289551-289766 的选项表）。
     * 选项由 `Elona.NPC.actionMenu()` 按源码条件生成，玩家自己（index 0）也走同一张表。
     */
    openActionMenu(game, npc) {
      if (!npc) return;
      this.npcTarget = npc;
      this.npcGame = game;
      this.npcSelf = (npc.index | 0) === 0;
      this.npcMode = 'action';
      this.npcSession = null;
      this.npcDialog = null;
      this.npcText = '';
      this.npcSel = 0;
      this.npcOpen = true;
      this.el('npc').classList.remove('hidden');
      this.el('npc-train').classList.add('hidden');
      this.el('npc-give').classList.add('hidden');
      this.el('npc-feelings').classList.add('hidden');
      this.wireNPC(game);
      this.renderNPC(game);
    },

    /** 操作弹窗的排版（与对话菜单同一套 .npc-action 行） */
    renderActionMenu(game) {
      const npc = this.npcTarget;
      if (!npc) return;
      const self = (npc.index | 0) === 0;
      this.el('npc').classList.remove('npc-dialog');   // 0-W0：操作弹窗保持单列窄窗
      this.el('npc-title').textContent = self ? `${npc.name}（自己）` : npc.name;
      // 289481：`name + "に何をする？"`；结算后 npcText 里是这一手的播报，优先显示
      this.el('npc-text').textContent = this.npcText
        || (self ? '要做什么？' : `要对 ${npc.name} 做什么？`);
      this.el('npc-train').classList.add('hidden');
      this.el('npc-give').classList.add('hidden');
      this.el('npc-feelings').classList.add('hidden');
      const wrap = this.el('npc-actions');
      wrap.innerHTML = '';
      const list = (Elona.NPC && Elona.NPC.actionMenu) ? Elona.NPC.actionMenu(npc, game) : [];
      this.npcActions = list;
      this.npcCloseRow = true;                  // 最后一行固定是「取消」
      const total = list.length + 1;
      if (!(this.npcSel >= 0 && this.npcSel < total)) this.npcSel = 0;
      list.forEach((s, i) => {
        const row = document.createElement('div');
        row.className = 'npc-action' + (i === this.npcSel ? ' sel' : '');
        const key = KEY_LETTERS[i] || '';
        row.innerHTML = `<span class="npc-key">${key}</span><span class="npc-label"></span>`;
        row.querySelector('.npc-label').textContent = s.label;
        row.onclick = () => { this.npcSel = i; this.runNPCAction(game, s); };
        wrap.appendChild(row);
      });
      const close = document.createElement('div');
      close.className = 'npc-action npc-close' + (this.npcSel === list.length ? ' sel' : '');
      const closeKey = KEY_LETTERS[list.length] || '';
      close.innerHTML = `<span class="npc-key">${closeKey}</span><span class="npc-label">取消</span>`;
      close.onclick = () => this.closeNPC();
      wrap.appendChild(close);
      this.keepSelVisible();
    },

    /**
     * 操作弹窗的结算 —— 289772-290760 的 `var_400 == n` 分派。
     * 已接通的交给各自系统；依赖尚未移植子程序的项如实提示（不静默失败）。
     */
    runActionAct(game, s) {
      const npc = this.npcTarget;
      if (!npc) return;
      const P = Elona.Panels;
      const st = Elona.Status;
      const act = s.act | 0;
      // 从子面板（改名 / 人物卡 / 站姿…）回到操作弹窗：确定与取消都必须回来，
      // 否则 Panels.open() 把 #npc 藏掉以后玩家就卡在没有窗口的状态里。
      //   · 改名窗走 close() → onClose；文本/确认窗会先把 onClose 置空再 close()，
      //     只靠 onClose 会漏。所以统一在宏任务里收尾：谁先跑都行，后一次带消息
      //     的重建覆盖前一次的空重建（同一帧内完成，看不到闪动）。
      const reopen = (msg) => setTimeout(() => {
        if (!this.npcOpen) return;
        this.openActionMenu(game, npc);          // 重建菜单（内部会清 npcText）
        if (msg) { this.npcText = msg; this.renderActionMenu(game); }
      }, 0);
      /** 打开子面板后挂上「关闭即回操作弹窗」的收尾（需在 openXxx 之后调用） */
      const afterPanel = () => {
        if (!P) return;
        const prev = P.onClose;
        P.onClose = () => {
          if (prev) prev();                      // 面板自己的收尾（如立绘还原）
          reopen();
        };
      };
      /** 在地面（x,y）生成一件物品 —— itemcreate -1, id, x, y 的等价 */
      const dropAt = (x, y, id) => {
        if (!Elona.ItemDB || !Elona.ItemDB.createItem) return null;
        let it = null;
        try { it = Elona.ItemDB.createItem(id, 1, game.rng); } catch (e) { it = null; }
        if (!it) return null;
        it.f[5] = x | 0; it.f[6] = y | 0;
        if (!Array.isArray(game.groundItems)) game.groundItems = [];
        game.groundItems.push(it);
        if (game.refreshGroundCell) game.refreshGroundCell(x | 0, y | 0);
        return it;
      };
      const say = (msg) => {
        if (msg) this.pushMessage(msg);
        this.npcText = msg || '';
        this.renderNPC(game);
      };
      const cb = (n) => ((st && st.cbit) ? (st.cbit(npc, n) | 0) : 0);
      const setCb = (n, v) => { if (st && st.cbitmod) st.cbitmod(npc, n, v ? 1 : 0); };
      const pending = (what, why) => say(why
        ? `「${what}」还没能移植：${why}`
        : `「${what}」还没有移植到本项目（源码子程序未接）。`);

      switch (act) {
        // 0 話しかける → *label_3031（对话脚本 / 服务菜单）
        case 0:
          this.npcMode = null;
          this.npcSel = 0;
          this.openNPC(game, npc);
          return;

        // 1 攻撃する → *label_3006（Battle.attackSeq，由 attackTarget 负责播报与结束回合）
        case 1:
          this.closeNPC();
          if (game.attackTarget) game.attackTarget(npc);
          return;

        // 2 / 4 何かを渡す（4 是「渡す/もらう」；0-Z96 起都用同一套双标签道具窗）
        case 2:
          this.openExchangeWindow(game, npc, false);
          return;
        case 4:
          this.openExchangeWindow(game, npc, true);
          return;

        // 3 名前をつける → *label_2750（改名窗关闭后回操作弹窗）
        case 3:
          if (!P || !P.openRename) { pending('起名'); return; }
          P.openRename(game, npc, (r) => {
            if (r && r.message) { this.pushMessage(r.message); reopen(r.message); }
          });
          afterPanel();
          return;

        // 5 連れ出す（289803-289825）：牧场/学校寄放的同伴带回队伍
        case 5: {
          // 289804：cbit 985（吊るされたまま）→ 不能带走
          if (cb(985)) { say('吊在那里的状态是带不出去的。'); return; }
          const slot = (Elona.Party && Elona.Party.freeAlly)
            ? (Elona.Party.freeAlly(game) | 0) : -1;
          if (slot === 0) { say('同伴人数已达上限，带不出去了。'); return; }
          const r = (Elona.Party && Elona.Party.joinChara)
            ? Elona.Party.joinChara(game, npc) : null;
          if (!r || !r.ok) { say((r && r.message) || '带不出去。'); return; }
          npc.set(80, 0);                        // 289823：var_58(80) = 0（不再寄放）
          say(`${npc.name}跟着你一起走了。`);
          return;
        }

        // 6 / 28 情報 / 能力の開示 → *label_2784（人物卡）
        case 6:
        case 28:
          if (!P || !P.openCharaInfo) { pending('查看信息'); return; }
          P.openCharaInfo(game, npc);
          afterPanel();
          return;

        // 7 言葉を教える（289837-289860）：教它一句自由文本 → var_63(4) = 文本，cbit 989 = 0。
        //   之后过回合时它会按 rnd(30) 随机把这句说给消息栏（源码 592841-592855）。
        //   【与「改变口吻」区分】口吻是给 `var_63(4)` 一个 user/talk 文件名、cbit 989 = 1。
        case 7: {
          if (!P || !P.openTextInput) { pending('教它说话'); return; }
          P.openTextInput('教它说话', (npc.talkText || ''), (v) => {
            if (v === null) { reopen(); return; }
            const text = String(v || '').trim();
            // 289846：教说话不置 cbit 989；var_63(4) 与口吻文件名互斥，先清 talkFile
            npc.talkText = text || null;
            npc.talkFile = null;
            if (Elona.Status && Elona.Status.cbitmod) Elona.Status.cbitmod(npc, 989, false);
            if (!text) { reopen(`${npc.name}不再说话了。`); return; }
            if (game.log) game.log(`${npc.name}「${text}」`);
            reopen(`${npc.name}学会了「${text}」。`);
          }, { note: '输入一句想让它重复的话。留空则清除。' });
          afterPanel();
          return;
        }

        // 8 着替えさせる（*label_2803，294968-295245）：PCC 部件 / 肖像编辑器
        case 8:
          if (!P || !P.openDress) { pending('换装'); return; }
          P.openDress(game, npc);
          afterPanel();
          return;

        // 9 縄を解く（290030-290039）：清 cbit 985 并在地上留下绳子(733)
        case 9: {
          setCb(985, 0);
          try {
            const it = Elona.ItemDB.createItem(733, 1, game.rng);
            if (it) { it.f[0] = 1; game.player.inv.push(it); }
          } catch (e) { /* 物品表未加载时只清状态 */ }
          say(`解开了${npc.name}的绳子。`);
          return;
        }

        // 10 口調を変える（*label_2751，291097-291205）：从台词文件里挑一个
        case 10: {
          const files = (Elona.Talk && Elona.Talk.fileNames) ? Elona.Talk.fileNames() : [];
          if (!files.length) { say('还没有可以使用的口吻（user/talk 里没有台词文件）。'); return; }
          this.renderToneList(game, files);
          return;
        }

        // 11 帰ってもらう（290365-290450）：离队并从地图上消失
        case 11: {
          if (Elona.Party && Elona.Party.dismiss) Elona.Party.dismiss(game, npc);
          npc.set(0, 0);
          if (game.syncCharaCells) game.syncCharaCells();
          say(`${npc.name}回去了。`);
          return;
        }

        // 12 / 15 巧克力的两个季节事件（289744-289753 入口 / 290452、290579 分派）
        case 12: {
          const r = (Elona.Love && Elona.Love.begChocolate)
            ? Elona.Love.begChocolate(game, npc) : null;
          if (!r || !r.ok) { pending('讨要巧克力'); return; }
          say(r.message);                 // 已生成手作りチョコ(889) 并清 var_65(505)
          return;
        }
        case 15: {
          const r = (Elona.Love && Elona.Love.giftSelf)
            ? Elona.Love.giftSelf(game, npc) : null;
          if (!r || !r.ok) { pending('把自己当作礼物'); return; }
          say(r.message);                 // 好感 < 100 时按源码 modimp 扣分
          return;
        }

        // 13 棺に戻す（290483-290544）：死灵使役体 → 暗之棺，落到脚下
        case 13: {
          if (!Elona.Necro || !Elona.Necro.recall) { pending('放回棺材'); return; }
          const r = Elona.Necro.recall(game, npc);
          say((r && r.message) || `${npc.name}回到了棺里。`);
          return;
        }

        // 14 姿を変える（*label_2800，294768-294965）：全屏外形选择器
        case 14:
          if (!P || !P.openShape) { pending('改变外形'); return; }
          P.openShape(game, npc);
          afterPanel();
          return;

        // 16 タッグ編成（290686+）：源码 `tag_begin var_244, var_2226` ——
        //   当前操作对象（玩家自己或选中的同伴）当 base，再选一名未组队同伴当追随者。
        case 16: {
          const C = Elona.Companion;
          if (!C || !C.tagBegin) { say('搭档功能没有加载。'); return; }
          const cand = C.tagCandidates(game, npc);
          if (!cand.length) {
            say('现在没有可以组队的同伴（要在场，且双方都还没有搭档）。');
            return;
          }
          const rows = cand.map((c) => ({
            label: `${c.name}（Lv ${c.get(38) | 0}）`,
            pick: () => {
              const r = C.tagBegin(game, npc, c);
              this.openActionMenu(game, npc);
              this.npcText = r.message;
              this.renderActionMenu(game);
            },
          }));
          if (!P || !P.chooseRow) { say('选择窗口不可用。'); return; }
          P.chooseRow(`为 ${npc.name} 选择搭档`, rows.map((row) => row.label), (i) => {
            if (rows[i]) rows[i].pick();
          });
          return;
        }

        // 17 タッグ解散
        case 17: {
          if (!Elona.Companion || !Elona.Companion.tagEnd) { say('搭档功能没有加载。'); return; }
          const r = Elona.Companion.tagEnd(game, npc);
          say(r.message);
          return;
        }

        // 18-22 骨/心臓/目玉/体液/皮（290794-290919 ハーベスト）
        case 18: case 19: case 20: case 21: case 22: {
          const PART = { 18: 341, 19: 340, 20: 339, 21: 338, 22: 337 };   // 290818/28/38/48/58
          const LABEL = { 18: '骨头', 19: '心脏', 20: '眼球', 21: '体液', 22: '皮' };
          const harvest = (force) => {
            const p = game.player;
            const it = dropAt(p.x | 0, p.y | 0, PART[act]);
            if (it && Elona.Loot && Elona.Loot.remainMake) Elona.Loot.remainMake(it, npc);
            if (force) {
              // 290916-290917：强行采集 → 按最大 HP 造成伤害（基本必死）+ 生命力(skill 2) 扣 3/4
              if (Elona.Battle && Elona.Battle.applyDamage) {
                Elona.Battle.applyDamage(npc, npc.get(51) | 0, game, null, 0, 0);
              } else {
                npc.set(50, 0);
              }
              if (Elona.Stats && Elona.Stats.skillMod) {
                const lv = (Elona.Stats.sorg) ? (Elona.Stats.sorg(npc, 2) | 0) : 0;
                Elona.Stats.skillMod(npc, 2, npc, -Math.trunc(lv * 3 / 4) * 1000, game);
              }
            }
            say(force ? `强行取出了${npc.name}的${LABEL[act]}。`
              : `取出了${npc.name}的${LABEL[act]}。`);
          };
          // 290795：`sorg(2)`（生命力，不是解剖学）< 4 → 先问「やめておこうか？」
          const anat = (Elona.Stats && Elona.Stats.sorg) ? (Elona.Stats.sorg(npc, 2) | 0) : 0;
          if (anat >= 4) { harvest(false); return; }
          if (!P || !P.openConfirm) { pending('采集身体部位'); return; }
          // 源码：y = 停手（var_444 == 0 → 直接返回），n = 继续强行采集
          P.openConfirm('强行采集的话它可能会死。要停手吗？', (stop) => {
            if (stop) { reopen(); return; }
            harvest(true);
          }, { yes: '停手', no: '强行采集', title: '采集身体部位' });
          afterPanel();
          return;
        }

        // 23-26 アイテム画像（脚下道具图标）
        //   23 付与（290111-290115 → label_2824 模式 32）／24 削除（290117-290124）
        //   25 移動（label_2791）／26 サイズ調整（label_2794）—— 0-W0 起接到
        //   Panels.openItemMark 的画布内拖拽编辑器，字段改了主循环每帧实时重画。
        case 24:
          npc.set(447, 0);
          say(`删除了${npc.name}的道具图像。`);
          return;
        case 23: {
          const list = (Elona.Select && Elona.Select.itemList)
            ? Elona.Select.itemList(game, 32, 0, {}) : null;
          if (!list) { pending('赋予道具图像'); return; }
          if (!list.length) { say('背包里没有可以当作图像的东西。'); return; }
          this.renderItemMarkList(game, list);
          return;
        }
        case 25:
          if (!P || !P.openItemMark) { pending('移动道具图像'); return; }
          P.openItemMark(game, npc, 'move');
          afterPanel();
          return;
        case 26:
          if (!P || !P.openItemMark) { pending('调整道具图像'); return; }
          P.openItemMark(game, npc, 'adjust');
          afterPanel();
          return;

        // 27 立ち姿を変える → *label_2797
        case 27:
          if (!P || !P.openTatie) { pending('改变站姿'); return; }
          P.openTatie(game, npc);
          afterPanel();
          return;

        // 29 気持ちを伝える（txtselectkimoti0/1/2）
        case 29:
          this.npcMode = null;
          this.runNPCAction(game, { id: 'feelings' });
          return;

        // 30 檻から解き放つ（290546-290577）
        case 30: {
          if (Elona.Camp && Elona.Camp.release) {
            const r = Elona.Camp.release(game, npc);
            say(r.message);
            return;
          }
          pending('从牢笼中释放');
          return;
        }

        // 31 変化後のランク（290044-290066，txtselect txt變化後rank）
        case 31: {
          if (!P || !P.openTextInput) { pending('变更卡片等级'); return; }
          P.openTextInput('变化后的等级是？（0-13）', String(npc.get(214) | 0), (v) => {
            if (v === null) { reopen(); return; }
            let rank = parseInt(String(v).trim(), 10);
            if (!(rank > 0)) { reopen(); return; }
            if (rank > 13) rank = 13;
            npc.set(214, rank);
            reopen(`${npc.name}变成了等级 ${rank}。`);
          }, { note: '输入 1-13 的数字（0 或取消则不变化）。' });
          afterPanel();
          return;
        }
        case 32: case 33: case 34: case 35: {
          const ids = { 32: 1127, 33: 1128, 34: 1129, 35: 1130 };
          const kinds = { 32: '黑桃・战士', 33: '梅花・羽毛', 34: '方块・眼', 35: '红心・魔女' };
          npc.set(27, ids[act]);
          say(`${npc.name}的效果发动。这张卡片精灵被当作「${kinds[act]}」。`);
          return;
        }

        // 36 黙らせる / 喋らせる（289862-289883）
        case 36: {
          if (cb(965)) {
            setCb(965, 0);
            say(`${npc.name}抱住了你。`);
          } else {
            setCb(965, 1);
            say(`${npc.name}沉默了……`);
          }
          return;
        }

        // 37 大事な仲間に指定 / 解除（289884-289917）
        case 37: {
          if (cb(1053)) {
            setCb(1053, 0);
            say(`${npc.name}显得有些绝望……`);
          } else {
            setCb(1053, 1);
            const fav = npc.get(17) | 0;
            if (fav >= 150) say(`${npc.name}得意地挺起了胸膛。`);
            else if (fav >= 100) say(`${npc.name}有点不好意思。`);
            else if (fav >= 0) say(`${npc.name}有点吃惊。`);
            else say(`${npc.name}厌恶地咂了咂嘴。`);
          }
          return;
        }

        // 38 足元のアイテム我慢 / 解除（289954-289975）
        case 38:
          if (cb(1032)) { setCb(1032, 0); say(`告诉${npc.name}，不必再忍耐脚下的物品了。`); }
          else { setCb(1032, 1); say(`指示${npc.name}忍耐脚下的物品。`); }
          return;

        // 39 街で待機させる（289976-290011）
        case 39: {
          if (Elona.Party && Elona.Party.dismiss && Elona.Party.isAlly && Elona.Party.isAlly(npc)) {
            Elona.Party.dismiss(game, npc);
          }
          npc.set(80, game.getV65 ? (game.getV65(20) | 0) : 0);
          setCb(960, 1);
          npc.set(9, -1);
          npc.set(69, -1);
          npc.set(0, 7);                        // 离开当前地图（var_58(0) = 7）
          if (game.syncCharaCells) game.syncCharaCells();
          say(`你吩咐${npc.name}在城里待命。`);
          return;
        }

        default:
          pending(s.label || '这个操作');
          return;
      }
    },

    /**
     * 0-V0：列表比面板高时把光标行滚进可视区。
     * 原版 289766 的 `var_428 = var_1239, var_1240, 225, 1` 就是「条数、光标、高 225」的
     * 滚动列表；同伴的各种开关全开时操作弹窗能到 20 项，不滚会顶到消息栏外面。
     */
    keepSelVisible() {
      const wrap = this.el('npc-actions');
      if (!wrap || wrap.scrollHeight <= wrap.clientHeight) return;
      const sel = wrap.querySelector('.npc-action.sel');
      if (!sel) return;
      const wr = wrap.getBoundingClientRect();
      const sr = sel.getBoundingClientRect();
      if (sr.top < wr.top) wrap.scrollTop -= (wr.top - sr.top);
      else if (sr.bottom > wr.bottom) wrap.scrollTop += (sr.bottom - wr.bottom);
    },

    /** 方向键移动菜单光标（原版 `*label_2896` 的选择行） */
    moveNPCSel(d) {
      // 0-FT：末尾的「再见」行不一定存在（对话脚本自带再见时不再补）
      const n = (this.npcActions ? this.npcActions.length : 0) + (this.npcCloseRow ? 1 : 0);
      if (n <= 0) return;
      this.npcSel = ((this.npcSel | 0) + (d | 0) + n) % n;
      this.renderNPC(this.npcGame);
    },

    /** 回车确定光标所在项 */
    activateNPCSel() {
      const list = this.npcActions || [];
      const i = this.npcSel | 0;
      if (i === list.length && this.npcCloseRow) {          // 「再见」/ 二级菜单「取消」
        const isPick = !!(this.npcDialog && this.npcDialog.pick && this.npcPick);
        if (isPick) { this.npcPick = null; this.npcDialog = null; this.renderNPC(this.npcGame); }
        else if (this.npcDialog) this.cancelTalk(this.npcGame);
        else this.closeNPC();
        return;
      }
      if (i < 0 || i >= list.length) return;
      this.runNPCAction(this.npcGame, list[i]);
    },

    /**
     * 0-BW：执行 NPC 互动菜单的某一项（点击与快捷键共用）
     */
    /** 对话脚本的选项列表（*label_3068 的 var_484/var_485） */
    renderTalkActions(game) {
      const wrap = this.el('npc-actions');
      wrap.innerHTML = '';
      const items = (this.npcDialog && this.npcDialog.items) || [];
      this.npcActions = items.map((it) => ({ id: 'dlg', label: it.label, v: it.v, dlg: it }));
      const allowEsc = !!(this.npcDialog && this.npcDialog.allowEsc);
      // 0-FT：脚本自己已经给了「再见」（356/357 `さようなら。`）时不再补那一行，
      //   否则菜单尾部会出现两个「再见」（截图反馈的问题）。Esc 依旧可以取消
      //   （标题栏右侧一直提示「Esc 关闭」），所以不会卡住。
      const hasFarewell = items.some((it) => /^(\u518d\u89c1|\u3055\u3088\u3046\u306a\u3089|Bye)/.test((it && it.label) || ''));
      const showClose = allowEsc && !hasFarewell;
      this.npcCloseRow = showClose;
      const total = items.length + (showClose ? 1 : 0);
      if (!(this.npcSel >= 0 && this.npcSel < total)) this.npcSel = 0;
      const isPick = !!(this.npcDialog && this.npcDialog.pick);
      items.forEach((it, i) => {
        const row = document.createElement('div');
        row.className = 'npc-action' + (i === this.npcSel ? ' sel' : '');
        const key = KEY_LETTERS[i] || '';
        row.innerHTML = `<span class="npc-key">${key}</span><span class="npc-label"></span>`
          + (isPick && it.meta ? `<span class="npc-meta"></span>` : '');
        row.querySelector('.npc-label').textContent = it.label;
        if (isPick && it.meta) row.querySelector('.npc-meta').textContent = it.meta;
        row.onclick = () => { this.npcSel = i; this.answerTalk(game, it); };
        wrap.appendChild(row);
      });
      if (showClose) {
        const close = document.createElement('div');
        close.className = 'npc-action npc-close' + (this.npcSel === items.length ? ' sel' : '');
        const key = KEY_LETTERS[items.length] || '';
        close.innerHTML = `<span class="npc-key">${key}</span><span class="npc-label"></span>`;
        close.querySelector('.npc-label').textContent = isPick ? '取消' : '再见';
        close.onclick = () => {
          if (isPick && this.npcPick) { this.npcPick = null; this.npcDialog = null; this.renderNPC(game); }
          else this.cancelTalk(game);
        };
        wrap.appendChild(close);
      }
      this.keepSelVisible();
    },

    async runNPCAction(game, s) {
      const npc = this.npcTarget;
      if (!npc || !s) return;
      if (this.npcMode === 'action') { this.runActionAct(game, s); return; }
      if (selfAction(this, game, s)) return;
      // 对话脚本的选项（*label_3068 的 var_484/var_485）：字母键与回车都走这里
      if (s.id === 'dlg') { this.answerTalk(game, s.dlg || s); return; }
      {
          if (s.id === 'quest-accept') {
            // 0-Z49 / *label_3063：委托人先展示详细委托正文，再给「接受/取消」，
            // 不再一点菜单就接取；掲示板传送过来也走同一个对话入口。
            const q = (game.quests || []).find((x) => x && x.id === s.questId);
            if (!q) { this.pushMessage('这份委托已经不在了。'); this.renderNPC(game); return; }
            this.openQuestClientDialogue(game, npc, q);
            return;
          }
          if (s.id === 'quest-report') {
            const qr = Elona.Quest.report(game, s.questId);
            this.pushMessage(qr.message);
            this.npcText = qr.message;
            this.renderNPC(game);
            return;
          }
          // 0-FC：剧情传送（主线 / 支线任务接取后传送到固定地图）
          if (s.id === 'story-warp') {
            if (!Elona.StoryWarp) return;
            const ok = await Elona.StoryWarp.warp(game, s);
            if (ok) { this.closeNPC(); return; }
            this.renderNPC(game);
            return;
          }
          if (s.id === 'feelings') {
            const npc = this.npcTarget;
            if (!npc || !Elona.Relation) return;
            // 0-Z21：原版 290141-290156 用 txtselectkimoti + *label_2896 的
            //   a-p 键列表，不是下拉框；复用通用选择列表，回调走 Relation.talk。
            const entries = Elona.Relation.menu(npc, game)
              .map((m) => ({ label: m.jp || m.en, arg: m.id }));
            this.renderPickList(game, 'feelings', '说点心里话', entries, (choice) => {
              const r = Elona.Relation.talk(game, npc, choice | 0);
              const msgs = (r && r.messages) || [];
              if (!r || !r.ok) {
                const why = r && r.reason === 'cooldown' ? `对方还需要 ${r.wait} 小时才愿意再听你说话。`
                  : (r && r.reason === 'vigor' ? '你已经没有力气说话了。' : '现在说不出口。');
                this.pushMessage(why);
                this.npcText = why;
              } else {
                for (const m of msgs) this.pushMessage(m);
                this.npcText = msgs.length ? msgs[msgs.length - 1] : this.npcText;
              }
              this.renderNPC(game);
            });
            return;
          }
          // 0-Z21：训练 / 学新技能 —— 原版 416880/417286 打开与人物信息窗共用的
          //   角色表窗口（能力訓練 / 能力の習得），不是只露出一个下拉框。
          if (s.id === 'train' || s.id === 'learn') {
            if (!Elona.Panels || !Elona.Panels.openSkillTraining) return;
            this.el('npc-give').classList.add('hidden');
            await Elona.Panels.openSkillTraining(game, s.id === 'learn' ? 3 : 2, this.npcTarget);
            return;
          }
          // 0-CA：装备解咒（原版菜单 62）
          if (s.id === 'uncurse') {
            const r2 = Elona.NPC.perform(game, npc, 'uncurse');
            this.pushMessage(r2.message);
            this.npcText = r2.message;
            this.renderNPC(game);
            return;
          }
          // 0-DI：武具店（1000/1001）—— 强化 / 充填 / 轻量化 / 重量化（415329-415341）
          if (s.id === 'enhance' || s.id === 'lighten' || s.id === 'heavify') {
            this.renderEquipList(game, s.id);
            return;
          }
          // 0-HU（A201d）：护卫与宠物购买改为「先看报价 / 目录，再选一项结算」。
          //   源码 421314-421331 只列付得起的期限；424921-424945 是 A/B/C 目录与「我付钱」。
          if (s.id === 'hire-guard') {
            const o = Elona.NPC.guardOptions(game, npc);
            if (!o.entries.length) {
              this.pushMessage(`雇佣 3 天需要 ${Math.floor(o.adv / 2)} gold，钱不够。`);
              return;
            }
            this.renderPickList(game, 'hire-guard', o.header, o.entries);
            return;
          }
          if (s.id === 'buy-slave' || s.id === 'buy-horse') {
            const r = Elona.NPC.perform(game, npc, s.id);
            if (r.reopenList) this.renderPickList(game, 'slave-offer', r.header, r.entries || []);
            else this.pushMessage(r.message || '…');
            return;
          }
          if (s.id === 'reload') {
            const r = Elona.NPC.perform(game, npc, 'reload');
            this.pushMessage(r.message);
            this.npcText = r.message;
            this.renderNPC(game);
            return;
          }
          if (s.id === 'special-meal' || s.id === 'special-drink') {
            const r = Elona.NPC.perform(game, npc, s.id);
            this.pushMessage(r.message);
            this.npcText = r.message;
            this.renderNPC(game);
            return;
          }
          // 0-DI：情报屋（8）—— 冒险者一览 / 传话 / 生日
          if (s.id === 'intel') {
            const r = Elona.NPC.perform(game, npc, 'intel');
            if (r.action === 'adventurer-info' && r.list && r.list.length) {
              this.renderAdventurerList(game, 'intel', r.list);
            } else {
              this.pushMessage(r.message || '…');
              this.npcText = r.message || this.npcText;
            }
            return;
          }
          if (s.id === 'adventurer-message') {
            const r = Elona.NPC.perform(game, npc, 'adventurer-message');
            if (r.action && r.list) this.renderAdventurerList(game, 'message', r.list);
            else { this.pushMessage(r.message || '…'); }
            return;
          }
          if (s.id === 'birthday') {
            if (Elona.Panels) Elona.Panels.openBirthday(game, () => this.renderNPC(game));
            return;
          }
          if (s.id === 'reserve-book') {
            const st = game.player.spellStock || [];
            const entries = [];
            const nameOf = (Elona.Spell && Elona.Spell.actionName) ? Elona.Spell.actionName : null;
            for (let i = 0; i < st.length; i++) {
              if ((st[i] | 0) <= 0) continue;
              const sid = 400 + i;
              const nm = nameOf ? nameOf(sid) : null;
              const label = nm ? (typeof nm === 'string' ? nm : (nm.jp || nm.en || ('spell ' + sid))) : ('spell ' + sid);
              entries.push({ label, meta: `库存 ${st[i] | 0}`, arg: sid });
            }
            if (!entries.length) { this.pushMessage('你还没有解读过任何魔法书。'); return; }
            this.renderPickList(game, 'reserve-book', '预订哪本魔法书（下次盘点进货）', entries);
            return;
          }
          // 0-Z96：「给予物品」也走双标签道具窗（非同伴只开「交出」页）
          if (s.id === 'give') { this.openExchangeWindow(game, npc, false); return; }
          // 0-CM：万圣节 Trick-or-Treat —— 先弹菜单（事件 1025）
          if (s.id === 'trick-or-treat') {
            const tr = Elona.NPC.perform(game, npc, 'trick-or-treat');
            if (tr.ok && tr.action === 'trick-or-treat') {
              this.renderPickList(game, 'trick-choice', tr.title, tr.options);
            } else {
              this.pushMessage(tr.message || '…');
            }
            return;
          }
          // 0-CB：鉴定一件（14）/ 调查（16）—— 先选物品
          if (s.id === 'identify-one' || s.id === 'investigate') {
            this.renderIdentifyList(game, s.id);
            return;
          }
          // 0-CC：需要先选目标的三项
          if (s.id === 'practice') {
            // 0-HT：原版 422630 的费用随「已持有魔法的技能等级之和」变化，且单位是白金币，
            //   所以列表里逐项显示报价，而不是写死 900 gold。
            const P = Elona.NPC;
            const entries = P.PRACTICE.map((x) => {
              const q = P.practiceQuote ? P.practiceQuote(game.player, x.id) : null;
              return { label: x.label,
                meta: q ? `${q.cost} 白金币 · ${q.spells.length} 种` : '',
                arg: x.id };
            });
            this.renderPickList(game, 'practice', '选择实习种类（按库存计费 · 白金币）', entries);
            return;
          }
          if (s.id === 'stock-exchange') {
            const st = game.player.spellStock || [];
            const nameOf = (Elona.Spell && Elona.Spell.actionName) ? Elona.Spell.actionName : null;
            const entries = [];
            for (let i = 0; i < st.length; i++) {
              if ((st[i] | 0) < 200) continue;
              const sid = 400 + i;
              const nm = nameOf ? nameOf(sid) : null;
              const label = nm ? (typeof nm === 'string' ? nm : (nm.jp || nm.en || ('spell ' + sid))) : ('spell ' + sid);
              entries.push({ label, meta: `库存 ${st[i] | 0}`, arg: sid });
            }
            if (!entries.length) { this.pushMessage('没有可交换的魔法库存（至少 200）。'); return; }
            this.renderPickList(game, 'stock-exchange', '选择要交换的魔法（库存减半换魔力）', entries);
            return;
          }
          if (s.id === 'barter') { this.renderBarterList(game); return; }
          // 0-HV：竞技场决斗 / 乱斗 —— 原版先报价再让玩家选「挑戦する / やめる」
          if (s.id === 'arena-duel' || s.id === 'arena-rumble') {
            const r = Elona.NPC.perform(game, npc, s.id);
            if (r && r.reopenList) {
              this.renderPickList(game, s.id, r.header, r.entries);
              return;
            }
            this.pushMessage(r.message);
            this.npcText = r.message;
            this.renderNPC(game);
            return;
          }
          // 0-CD：宠物战 —— 先选出战宠物（417214-417219 gosub *label_2683）
          //   选完再走「报价 → 确认」，与决斗同一套 arenaStep。
          if (s.id === 'pet-duel' || s.id === 'pet-team' || s.id === 'pet-ex') {
            const pets = (Elona.Party && Elona.Party.pets) ? Elona.Party.pets(game) : [];
            if (!pets.length) {
              this.pushMessage('你还没有可以出战的宠物（可向奴隶商/马屋购买，或用捕获玉收服）。');
              return;
            }
            this.renderPickList(game, s.id, '选择出战的宠物',
              pets.map((c) => ({
                label: c.name,
                meta: `Lv${c.get(38) | 0}　战力 ${Elona.Party.petPower(c)}`,
                arg: c.index,
              })));
            return;
          }
          const r = Elona.NPC.perform(game, npc, s.id, s.questId);
          if (r.enterMap && game.enterQuestMap) {
            this.closeNPC();
            game.enterQuestMap(r.quest).catch(() => { });
            return;
          }
          // C-5：商队偷渡关所（421666-421683）→ 换到另一侧关所地图
          if (r.action === 'caravan-go' && Elona.StoryWarp) {
            if (r.message) this.pushMessage(r.message);
            this.closeNPC();
            Elona.StoryWarp.caravanTravel(game, r.dest).catch(() => { });
            return;
          }
          // 0-Z97 / 源码 *label_3066（425236-425316）：店主报价后给出两个投资档位。
          //   买不起的档位不显示（对应 425239 / 425244 的持金判定）。
          if (r.action === 'invest-menu') {
            const S = Elona.Shop;
            const p = game.player;
            const gold = p.get(30) | 0;
            const cost1 = S.investValue(game, r.keeper, p, 1);
            const cost2 = S.investValue(game, r.keeper, p, 20);
            const entries = [];
            if (gold >= cost1) entries.push({ label: `投资（${cost1} gold）`, meta: '店规模 +2~+3', arg: 1 });
            if (gold >= cost2) entries.push({ label: `50 规模投资（${cost2} gold）`, meta: '店规模 +50', arg: 2 });
            entries.push({ label: '取消', arg: 0 });
            this.renderPickList(game, 'invest', r.message, entries, (kind) => {
              if (!kind) { this.renderNPC(game); return; }
              const res = Elona.NPC.perform(game, r.keeper, 'invest', kind);
              this.pushMessage(res.message);
              this.npcText = res.message;
              this.renderNPC(game);
            });
            return;
          }
          if (r.action === 'shop') {
            this.closeNPC();
            this.openShop(game, r.keeper, r.shopMode);
            return;
          }
          if (r.action === 'aside') {                 // 0-BX / 0-HX：动作 106（换位）
            if (r.message) this.pushMessage(r.message);
            this.npcText = r.message || '';
            this.closeNPC();
            return;
          }
          if (r.action === 'awaken') {                 // 0-CQ：「力の覚醒」
            this.closeNPC();
            if (Elona.Panels) Elona.Panels.openAwaken(game, 0);
            return;
          }
          if (r.action === 'camp-manage') {            // 0-DB：收容所运营面板
            this.closeNPC();
            if (Elona.Panels) Elona.Panels.openCamp(game);
            return;
          }
          // 0-DH：evochat（同伴互动：心情 / 心の開錠 / じゃれあう）
          if (r.action === 'evochat') {
            this.closeNPC();
            if (Elona.Panels) Elona.Panels.openEvochat(game, r.target);
            return;
          }
          // 0-Z28：109 组合evochat —— 三人世界，进 var_2697 == 1 的菜单
          if (r.action === 'evochat-tag') {
            this.closeNPC();
            const ti = r.target.get(Elona.Companion.TAG_PARTNER_SLOT) | 0;
            const tg = ti && game.charas ? game.charas[ti] : null;
            this.pushMessage(tg
              ? `你和${r.target.name}与${tg.name}进入了只有三个人的世界。`
              : '对方没有搭档。');
            if (Elona.Panels) Elona.Panels.openEvochat(game, r.target, 'main', { tag: ti });
            return;
          }
          // 0-Z28：110 听听组合间的对话（两拍台词后回 evochat 主菜单）
          if (r.action === 'evochat-watch') {
            this.closeNPC();
            if (Elona.Panels) Elona.Panels.playWatch(game, r.target);
            return;
          }
          // 0-DH：一緒に食事（先选食物，再两人分食）
          if (r.action === 'share-meal') {
            this.closeNPC();
            if (Elona.Panels) Elona.Panels.openMealSelect(game, r.target);
            return;
          }
          // 0-DG：同伴指示
          if (r.action === 'companion-menu') {
            this.closeNPC();
            if (Elona.Panels) Elona.Panels.openCompanionMenu(game, r.target);
            return;
          }
          // 0-DG：调酒师的同伴服务
          if (r.action === 'ally-revive') {
            this.closeNPC();
            if (Elona.Panels && r.list) {
              Elona.Panels.openAllySelect(game, '誰を呼び戻す？', r.list, (c) => {
                const cost = Elona.Companion.reviveCost(c);
                // 417457-417465：先报费用，钱够才给「呼び戻す / やめる」二选一（*label_3068）。
                // 项目里用已有的 y/n 确认窗承载这个二选一，保持「先确认再扣钱」的顺序。
                const gold = game.player.get(30) | 0;
                if (gold < cost) {
                  this.pushMessage(`「要把它叫回来的话需要 ${cost} gold。」（你只有 ${gold} gold）`);
                  return;
                }
                // Z90：源码 417456-417477 用 *label_3068 的两行菜单（数字键 1/2），
              //   而非 y/n 确认窗。var_122 先报费用；var_484(0,0)=1「呼び戻す」仅在
              //   钱够时追加，随后追加 var_484(0,1)=0「やめる」；var_506==1 才扣钱+snd 12。
              const opts = [];
              if (gold >= cost) opts.push({ text: '呼び戻す', value: 1 });
              opts.push({ text: 'やめる', value: 0 });
              Elona.Panels.openChoiceList(
                `「そいつを呼び戻すには、${cost} gold 必要だ。」`,
                opts,
                (sel) => {
                  if (sel !== 1) { this.pushMessage('「冷やかし？」'); return; }   // 417476 var_506==0
                  const rr = Elona.Companion.revive(game, c);                       // 扣钱+复活由 revive 内部完成
                  if (rr && rr.ok && game.playSnd) game.playSnd(12);               // 417469 snd 12
                  this.pushMessage(rr.message || '');
                },
                { title: '調酒師' });
              }, 'a~p 选择　Esc 关闭',
              // 284372-284374 / 286767-286770：额度用尽时人物窗标注「切换地图前无法复活」
              (c) => ((c.get(Elona.Companion.REVIVE_FLAG) | 0) <= 0
                ? '(マップ切替えるまで復活不能)' : ''));
            }
            return;
          }
          if (r.action === 'ally-wait') {
            this.closeNPC();
            if (Elona.Panels && r.list) {
              Elona.Panels.openAllySelect(game, '谁在这里待命？', r.list, (c) => {
                const rr = Elona.Companion.wait(game, c);
                this.pushMessage(rr.message || '');
              }, 'a~p 选择　Esc 关闭');
            }
            return;
          }
          if (r.action === 'ride') {                   // 0-DC：骑乘面板（乗る / 乗せる）
            this.closeNPC();
            if (Elona.Panels) Elona.Panels.openRide(game, r.target);
            return;
          }
          // 0-EU：查看状态 → 完整人物信息窗（对 NPC 也能看技能/耐性/魔法）
          if (r.action === 'chara-info') {
            this.closeNPC();
            if (Elona.Panels && Elona.Panels.openCharaInfo) {
              Elona.Panels.openCharaInfo(game, r.target || npc);
            }
            return;
          }
          // 0-HY：脚本驱动的服务项（98 Boss 情报 / 74 街道管理）。
          //   perform() 返回 { session }，交给对话解释器跑源码那一段，
          //   菜单、收费、参数改动都由 talkscripts.json 承载。
          if (r && r.session) {
            this.npcSession = r.session;
            this.npcDialog = null;
            this.npcText = '';
            this.advanceTalk(game);
            return;
          }
          if (r.message) {
            this.pushMessage(r.message);
            this.npcText = r.message;
          }
          this.renderNPC(game);
      }
    },

    /**
     * 0-BW：快捷键触发（第 index 项 = 菜单顺序，对应原版 var_446 的字母）
     * @returns {boolean} 是否命中
     */
    triggerNPCAction(index) {
      const services = this.npcActions || [];
      if (index < 0 || index >= services.length) return false;
      this.runNPCAction(this.npcGame, services[index]);
      return true;
    },

    /**
     * 0-※：口調一覧 —— `*label_2751`（291110-291205）。
     * 首行「デフォルトの口調」对应 var_484 = -999（清 cbit 989 与 var_63(4)），
     * 其余行是 user/talk/*.txt 的文件名。
     */
    renderToneList(game, files) {
      const rows = [{ key: '', label: '默认口吻' }]
        .concat(files.map((k) => ({ key: k, label: k })));
      const entries = rows.map((r, i) => ({ label: r.label, arg: i }));
      this.showPickMenu(game, '口吻一览', entries, (i) => {
        const npc = this.npcTarget;
        if (!npc) return;
        const row = rows[i | 0];
        if (Elona.Talk && Elona.Talk.bind) Elona.Talk.bind(npc, row.key || '');
        this.npcText = `${npc.name}的口吻好像变了。`;
        this.pushMessage(this.npcText);
        this.renderNPC(game);
      });
    },

    /**
     * 0-※：道具图像（脚下图标）的物品选择 —— 297871-297881 的 `var_486 == 32`：
     *   `var_58(447) = var_99(2)`（物品的图像号）、`var_58(54) = var_99(22)`。
     */
    renderItemMarkList(game, list) {
      const valid = list.filter((r) => game.player.inv[r.v | 0]);
      const entries = valid.map((r) => ({ label: r.label, arg: r.v | 0 }));
      if (!entries.length) return;
      this.showPickMenu(game, '用哪件物品的图像？', entries, (idx) => {
        const npc = this.npcTarget;
        if (!npc) return;
        const it = game.player.inv[idx | 0];
        if (!it) return;
        npc.set(447, it.f[2] | 0);
        npc.set(54, it.f[22] | 0);
        this.npcText = `给${npc.name}赋予了道具图像。`;
        this.pushMessage(this.npcText);
        this.renderNPC(game);
      });
    },

    /**
     * 0-CC：通用「选一项然后执行」列表。
     * 0-Z22：改为原版 label_3068 的对话内 a-p 菜单，不再用 npc-give 浮层。
     */
    renderPickList(game, action, header, entries, onPick) {
      const choose = (arg) => {
        // 0-Z21：心情等不走 NPC.perform 的选项用回调（原版 *label_2896 列表选择）
        if (typeof onPick === 'function') { onPick(arg); return; }
        const r = Elona.NPC.perform(game, this.npcTarget, action, arg);
        // 0-HU：目录换档会返回新的报价列表，保持列表打开而不是关掉对话
        if (r && r.reopenList) {
          this.showPickMenu(game, r.header || header, r.entries || [], choose);
          return;
        }
        // 0-HV：竞技场确认后换到 arena_1 / arena_2
        if (r && r.enterMap && game.enterArenaMap) {
          this.pushMessage(r.message || '');
          this.closeNPC();
          game.enterArenaMap(r.enterMap).catch(() => { });
          return;
        }
        this.pushMessage(r.message);
        this.npcText = r.message;
        this.renderNPC(game);
      };
      this.showPickMenu(game, header, entries, choose);
    },

    /**
     * 0-DI：武具店的装备选择（原版 var_486 = 23，296430 的过滤：
     *   类别 < 50000 或 = 60000 的物品才算「装备」）。
     * @param {string} action 'enhance' | 'lighten' | 'heavify'
     */
    renderEquipList(game, action) {
      const p = game.player;
      const choices = [];
      const inv = p.inv || [];
      for (let i = 0; i < inv.length; i++) {
        const it = inv[i];
        if (!it || (it.f[0] | 0) <= 0) continue;
        const cat = Elona.ItemDB.ref(it.id, 5);
        if (!(cat < 50000 || cat === 60000)) continue;
        choices.push({ it, idx: i });
      }
      const entries = [];
      for (const { it, idx } of choices) {
        const name = Elona.ItemDB ? Elona.ItemDB.name(it) : ('item ' + it.id);
        const wt = ((it.f[7] | 0) / 1000).toFixed(1);
        if (action === 'enhance') {
          const cost = Elona.NPC.enhanceCost(it);
          entries.push({ label: `${name} +${it.f[20] | 0}`, meta: `强化费 ${cost} gold`, arg: idx });
        } else {
          const unit = action === 'lighten' ? 12000 : 4000;
          for (const [u, label] of [[1, '0.1s'], [10, '1.0s']]) {
            entries.push({ label: `${name}（${wt}s）`, meta: `${label} / ${unit * u} gold`, arg: [idx, u] });
          }
        }
      }
      if (!entries.length) { this.pushMessage('没有可以处理的装备。'); return; }
      const header = action === 'enhance' ? '强化哪件装备？'
        : (action === 'lighten' ? '轻量化哪件装备？' : '重量化哪件装备？');
      this.showPickMenu(game, header, entries, (arg) => {
        const r = Elona.NPC.perform(game, this.npcTarget, action, arg);
        this.pushMessage(r.message);
        this.npcText = r.message;
        this.renderNPC(game);
      });
    },

    /**
     * 0-DI：冒险者一览（*label_2720）。mode = 'intel'（100 gold 看详情）或
     * 'message'（2000 gold 传话，选中后进入讯息选择）。
     */
    renderAdventurerList(game, mode, list) {
      const entries = list.map((c) => ({
        label: `${c.name} Lv${c.level}`,
        meta: `名声 ${c.get(34) | 0}　好感 ${c.get(17) | 0}`,
        arg: c.index,
      }));
      const header = mode === 'intel' ? '冒险者的情报（每位 100 gold）' : '给谁传话？（2000 gold）';
      this.showPickMenu(game, header, entries, (idx) => {
        if (mode === 'intel') {
          const r = Elona.NPC.perform(game, this.npcTarget, 'adventurer-info', idx);
          this.pushMessage(r.message);
          this.npcText = r.message;
          this.renderNPC(game);
        } else {
          const c = list.find((x) => x.index === idx);
          const msgs = Elona.NPC.ADV_MESSAGES.map((label, i) => ({ label, arg: [idx, i] }));
          this.showPickMenu(game, `对 ${c ? c.name : '冒险者'} 说什么？`, msgs, (arg) => {
            const r = Elona.NPC.perform(game, this.npcTarget, 'message-send', arg);
            this.pushMessage(r.message);
            this.npcText = r.message;
            this.renderNPC(game);
          });
        }
      });
    },

    /** 0-CC：以物易物 —— 列出背包中非装备物品 */
    renderBarterList(game) {
      const inv = game.player.inv || [];
      const entries = [];
      for (let i = 0; i < inv.length; i++) {
        const it = inv[i];
        if (!it || (it.f[0] | 0) <= 0) continue;
        if (it.eqSlot >= 0) continue;
        const name = Elona.ItemDB ? Elona.ItemDB.name(it) : ('item ' + it.id);
        entries.push({ label: name, meta: `×${it.f[0] | 0}`, arg: i });
      }
      if (!entries.length) { this.pushMessage('背包里没有可以交换的物品。'); return; }
      this.renderPickList(game, 'barter', '选择要交出的物品（换回一件随机物品）', entries);
    },

    /**
     * 0-CB：鉴定屋的「鉴定一件 / 调查」物品选择（复用 npc-give 列表容器）
     * @param {string} action 'identify-one'（强度 250）或 'investigate'（强度 1000）
     */
    renderIdentifyList(game, action) {
      const p = game.player;
      // 296202 没有把 13（鑑定）列入跳过表 → 脚下一格的未鉴定物品同样可鉴定，
      //   且排序时地面物品（var_450==0）带负偏移，排在最前。
      const ground = this.groundItemsAtPlayer(game)
        .filter((it) => ((it.f[8] | 0) < 3))
        .map((it) => { it._onGround = true; return it; });
      const bag = (Elona.NPC.unknownItems ? Elona.NPC.unknownItems(p) : []);
      const unknown = ground.concat(bag);
      const kind = action === 'investigate' ? 2 : 0;
      const cost = Elona.NPC.calcIdentifyValue ? Elona.NPC.calcIdentifyValue(p, kind) : 0;
      const entries = unknown.map((it) => ({
        label: (it._onGround ? '〔地面〕' : '')
          + (Elona.ItemDB ? Elona.ItemDB.name(it.id) : ('item ' + it.id)),
        meta: `×${it.f[0] | 0}　难度 ${it.f[29] | 0}`,
        arg: it,
      }));
      if (!entries.length) { this.pushMessage('没有未鉴定的物品。'); return; }
      const header = `${action === 'investigate' ? '调查' : '鉴定'}（每件 ${cost} gold）`;
      this.showPickMenu(game, header, entries, (idx) => {
        const r = Elona.NPC.perform(game, this.npcTarget, action, idx);
        this.pushMessage(r.message);
        this.npcText = r.message;
        this.renderNPC(game);
      });
    },

    // ---------- 掲示板 / 委托（*label_2704） ----------
    questOpen: false,
    questPage: 0,
    questIndex: 0,          // 可接委托列表中的全局选中项（翻页不改变）
    questConfirm: null,     // 「要去找委托人吗？」二次确认（源码 286467-286479）

    openQuestBoard(game) {
      if (!Elona.Quest) return;
      // 0-Z49 / 246395-246402：非城镇地图不生成、也不显示掲示板委托
      if (!Elona.Quest.isQuestTown(game)) {
        this.pushMessage('这里没有可接委托的掲示板。');
        return;
      }
      // 0-Z49：board.txt 只在日记窗打开时按需加载，掲示板需要详细正文时主动取一次
      if (Elona.Journal && Elona.Journal.load && !Elona.Journal.ready()) {
        Elona.Journal.load().then(() => {
          if (this.questOpen) this.renderQuestBoard(game);
        }).catch(() => { });
      }
      Elona.Quest.ensure(game);
      this.questOpen = true;
      this.questConfirm = null;
      this.questIndex = 0;
      this.el('quest').classList.remove('hidden');
      this.renderQuestBoard(game);
    },

    closeQuestBoard() {
      this.questOpen = false;
      this.questConfirm = null;
      this.el('quest').classList.add('hidden');
    },

    /** 掲示板翻页（原版 var_341 / var_342） */
    changeQuestPage(game, delta) {
      // 0-U0：委托板翻页首尾循环
      const pages = Math.max(1, this.questPages | 0);
      this.questPage = ((((this.questPage | 0) + (delta | 0)) % pages) + pages) % pages;
      // 0-Z49：翻页时选中项跟着该页第一项，避免光标停在不可见行
      const size = Elona.Quest ? Elona.Quest.PAGE_SIZE : 4;
      const n = this.questCount | 0;
      if (n) {
        const i = this.questPage * size;
        this.questIndex = i < n ? i : Math.max(0, n - 1);
      }
      this.renderQuestBoard(game);
    },

    /**
     * 0-Z99：掲示板上下键在**当前页内**循环选择。
     *   原版光标移出本页第一行/最后一行时只在页内绕回，不会翻到上下页
     *   （例如在第 2 页第一行按上 → 停在第 2 页最后一行）。
     */
    moveQuestSel(game, delta) {
      if (this.questConfirm) return;
      const n = this.questCount | 0;
      if (!n) return;
      const size = Elona.Quest ? Elona.Quest.PAGE_SIZE : 4;
      const page = this.questPage | 0;
      const start = page * size;
      const count = Math.min(size, n - start);
      if (count <= 0) return;
      let local = (this.questIndex | 0) - start;
      if (local < 0 || local >= count) local = 0;
      local = (((local + (delta | 0)) % count) + count) % count;
      this.questIndex = start + local;      // 页码不变，只在页内循环
      this.renderQuestBoard(game);
    },

    /** 确认键：选中一行 → 「要去找委托人吗？」（源码 286457-286479） */
    activateQuestSel(game) {
      if (!this.questOpen || !Elona.Quest) return;
      if (this.questConfirm) { this.answerQuestConfirm(game, this.questConfirmSel | 0); return; }
      const all = Elona.Quest.available(game);
      const q = all[this.questIndex | 0];
      if (!q) return;
      this.questConfirm = q;
      this.questConfirmSel = 0;
      this.questGame = game;
      this.renderQuestBoard(game);
    },

    /** 二次确认的 y/n 选择（上下键循环，y/n 直达，Esc 返回列表） */
    moveQuestConfirm(delta) {
      this.questConfirmSel = ((((this.questConfirmSel | 0) + (delta | 0)) % 2) + 2) % 2;
      this.renderQuestBoard(this.questGame || Elona.game);
    },

    answerQuestConfirm(game, choice) {
      const q = this.questConfirm;
      if (!q) return;
      this.questConfirm = null;
      if (choice !== 0) { this.renderQuestBoard(game); return; }
      const client = (game.charas || []).find((c) => c && c.index === q.clientIndex);
      if (!client) {
        this.pushMessage('委托人已经不在这里了。');
        this.renderQuestBoard(game);
        return;
      }
      // 源码 286482-286490：var_396=619 → *label_2960 传送到委托人身边，
      // 然后 var_2207=1 → *label_3031 打开委托人对话（接受 / 取消）。
      this.closeQuestBoard();
      if (game.teleportNextTo && !game.teleportNextTo(client)) {
        this.pushMessage('委托人身边没有可以落脚的地方。');
        return;
      }
      this.openQuestClientDialogue(game, client, q);
    },

    /**
     * 委托人对话里的接取确认（*label_3063）：先展示详细委托正文，
     * 选项是「接受（I will take the job.）」/「取消（Not now.）」，
     * 只有选接受才调用 Quest.accept。掲示板传送过来与直接和委托人交谈共用此入口。
     */
    openQuestClientDialogue(game, npc, q) {
      if (!game || !npc || !q || !Elona.Quest) return false;
      this.npcTarget = npc;
      this.npcGame = game;
      this.npcSelf = false;
      this.npcMode = null;
      this.npcSession = null;
      this.npcOpen = true;
      this.npcSel = 0;
      this.el('npc').classList.remove('hidden');
      this.el('npc-train').classList.add('hidden');
      this.el('npc-give').classList.add('hidden');
      this.el('npc-feelings').classList.add('hidden');
      this.wireNPC(game);
      const text = Elona.Quest.boardTalkText(game, q, 1);
      this.showPickMenu(game, text, [
        { label: '接受（受諾する）', arg: 'accept' },
        { label: '取消（やめる）', arg: 'cancel' },
      ], (arg) => {
        this.npcPick = null;
        this.npcDialog = null;
        if (arg !== 'accept') {
          this.npcText = '你婉拒了这份委托。';
          this.renderNPC(game);
          return;
        }
        const r = Elona.Quest.accept(game, q.id);
        this.pushMessage(r.message);
        this.npcText = r.message;
        if (!r.ok) { this.renderNPC(game); return; }
        // *label_3064：接取后再问一次是否立刻前往委托地点
        if (r.enterMap && game.enterQuestMap) { this.askEnterQuestMap(game, r.quest); return; }
        this.renderNPC(game);
      }, false);
      this.renderNPC(game);
      return true;
    },

    /** *label_3064 的「要现在前往吗？」确认 */
    askEnterQuestMap(game, q) {
      this.showPickMenu(game, '要现在前往委托地点吗？', [
        { label: '去（是）', arg: 'go' },
        { label: '不去（否）', arg: 'stay' },
      ], (arg) => {
        this.npcPick = null;
        this.npcDialog = null;
        if (arg === 'go' && game.enterQuestMap) {
          this.closeNPC();
          game.enterQuestMap(q).catch(() => { });
        } else this.renderNPC(game);
      }, false);
      this.renderNPC(game);
    },

    /** 掲示板难度星颜色（源码 286407-286426：按玩家等级与难度差着色） */
    _questStarClass(game, q) {
      const lv = game && game.player ? (game.player.get(38) | 0) : 1;
      const diff = q.difficulty | 0;
      if (lv * 2 < diff) return 'star-red';
      if (lv * 3 / 2 < diff) return 'star-orange';
      if (lv < diff) return 'star-blue';
      return 'star-green';
    },

    renderQuestBoard(game) {
      const Q = Elona.Quest;
      if (!Q) return;
      Q.ensure(game);

      // 进行中的委托（原版不在掲示板上报告，必须与委托人对话）
      const abox = this.el('quest-active');
      abox.innerHTML = '';
      const actives = Q.activeQuests(game);
      if (actives.length) {
        const head = document.createElement('div');
        head.innerHTML = `<b>进行中（${actives.length}/${Q.MAX_ACTIVE}）</b>`;
        abox.appendChild(head);
        for (const a of actives) {
          const div = document.createElement('div');
          div.className = 'quest-active-row';
          div.textContent = `${a.clientName}：${Q.describe(a)}　${Q.progressText(game, a)}` +
            `　期限 ${Q.daysText(a)}` + (Q.isComplete(game, a) ? '　★ 可以报告' : '');
          if (a.status === 1 && Q.QUEST_MAP_TYPES.indexOf(a.type) >= 0 && game.enterQuestMap) {
            const b = document.createElement('button');
            b.textContent = '前往委托地';
            b.style.marginLeft = '8px';
            b.onclick = () => {
              this.closeQuestBoard();
              game.enterQuestMap(a).catch(() => { });
            };
            div.appendChild(b);
          }
          abox.appendChild(div);
        }
      }

      // 可接取列表：4 条/页，Page N/M（286339-286443）
      const all = Q.available(game);
      const pageSize = Q.PAGE_SIZE;
      const pages = Math.max(1, Math.ceil(all.length / pageSize));
      this.questPages = pages;
      this.questCount = all.length;
      this.questIndex = (((this.questIndex | 0) % Math.max(1, all.length)) + Math.max(1, all.length)) % Math.max(1, all.length);
      this.questPage = Math.floor(this.questIndex / pageSize);
      if (this.questPage >= pages) this.questPage = pages - 1;
      const start = this.questPage * pageSize;
      const rows = all.slice(start, start + pageSize);

      const list = this.el('quest-list');
      list.innerHTML = '';
      if (!rows.length) {
        const empty = document.createElement('div');
        empty.className = 'q-sub';
        empty.textContent = all.length ? '本页没有委托。' : '新的委托还没有张贴出来。';
        list.appendChild(empty);
      }
      // 0-Z48：按源码 label_2706（286360-286449）的掲示板布局复刻：
      // 字母键 / 放大镜图标(deco_board.bmp) / 委托名 / 难度星(按等级差着色) /
      // 期限(N日) / 委托人 / 描述(talk_conv 折行)。源码每条高 120px、4 条/页。
      rows.forEach((q, i) => {
        const idx = start + i;
        const selected = idx === (this.questIndex | 0);
        const letter = String.fromCharCode(97 + i);  // a/b/c/d，源码 display_key
        const row = document.createElement('div');
        row.className = 'quest-row' + (selected ? ' sel' : '');
        if (selected) row.dataset.selected = '1';

        const head = document.createElement('div');
        head.className = 'q-head';
        // 0-Z99：字母键 / 放大镜 / 委托名放进 .q-title，选中时在它外面画红色方框
        //   （原版截图：红框只围住标题，不罩住整行）。
        const title = document.createElement('span');
        title.className = 'q-title';
        const key = document.createElement('span');
        key.className = 'q-key';
        key.textContent = letter;
        title.appendChild(key);
        const icon = document.createElement('span');
        icon.className = 'q-icon';
        icon.title = Q.TYPE_NAMES[q.type] || '委托';
        title.appendChild(icon);
        const name = document.createElement('span');
        name.className = 'q-name';
        name.textContent = Q.boardName ? Q.boardName(game, q) : Q.describe(q);
        title.appendChild(name);
        head.appendChild(title);
        // 选中光标：原版在红色标题框右侧紧跟一个灰色小三角（截图所示）。
        if (selected) {
          const cursor = document.createElement('span');
          cursor.className = 'q-cursor';
          cursor.textContent = '▾';
          head.appendChild(cursor);
        }
        const stars = document.createElement('span');
        stars.className = 'q-stars ' + this._questStarClass(game, q);
        stars.textContent = Q.stars(q);
        head.appendChild(stars);
        const deadline = document.createElement('span');
        deadline.className = 'q-deadline';
        deadline.textContent = q.daysLeft < 0 ? '（即時）' : `（${q.daysLeft}日）`;
        head.appendChild(deadline);
        const client = document.createElement('span');
        client.className = 'q-client';
        client.textContent = q.clientName || '';
        head.appendChild(client);
        row.appendChild(head);

        const desc = document.createElement('div');
        desc.className = 'q-desc';
        desc.textContent = Q.boardTalkText
          ? Q.boardTalkText(game, q, 0)
          : (Q.questText ? Q.questText(q) : (Q.detailText ? Q.detailText(q) : ''));
        row.appendChild(desc);

        const foot = document.createElement('div');
        foot.className = 'q-foot';
        const reward = document.createElement('span');
        reward.className = 'q-reward';
        reward.textContent = Q.rewardText(q);
        foot.appendChild(reward);
        // 0-Z49：原版掲示板没有「接受」按钮。选中后按确认键，
        // 经「去见委托人？」→ 传送 → 委托人对话「接受/取消」才真正接取。
        const hint = document.createElement('span');
        hint.className = 'q-move-hint';
        hint.textContent = selected ? '按 Enter 查看' : '↑↓ 选择';
        foot.appendChild(hint);
        row.appendChild(foot);
        row.onclick = () => { this.questIndex = idx; this.renderQuestBoard(game); };
        row.ondblclick = () => { this.questIndex = idx; this.activateQuestSel(game); };
        list.appendChild(row);
      });

      // 二次确认：源码 286467-286479 的 txt_select「依頼主に会う？」
      if (this.questConfirm) {
        const box = document.createElement('div');
        box.className = 'quest-confirm';
        const t = document.createElement('div');
        t.className = 'qc-text';
        t.textContent = '要去找委托人吗？';
        box.appendChild(t);
        ['是，去见委托人（y）', '否，返回列表（n）'].forEach((label, i) => {
          const opt = document.createElement('div');
          opt.className = 'qc-row' + ((this.questConfirmSel | 0) === i ? ' sel' : '');
          opt.textContent = (i === 0 ? 'a  ' : 'b  ') + label;
          opt.onclick = () => this.answerQuestConfirm(game, i);
          box.appendChild(opt);
        });
        list.appendChild(box);
      }

      const info = this.el('quest-page-info');
      if (info) info.textContent = `Page ${this.questPage + 1}/${pages}`;
      const prev = this.el('quest-prev');
      const next = this.el('quest-next');
      if (prev) {
        prev.disabled = pages <= 1;          // 0-U0：多页时首尾循环，不再在两端禁用
        prev.onclick = () => this.changeQuestPage(game, -1);
      }
      if (next) {
        next.disabled = pages <= 1;
        next.onclick = () => this.changeQuestPage(game, 1);
      }
    },

    // ---------- 世界地图 ----------
    openWorldMap(game) {
      const town = Elona.Towns && game.map ? Elona.Towns.byName(game.map.name) : null;
      this.el('wm-info').textContent =
        `当前位置：${town ? (Elona.Towns.labelOf ? Elona.Towns.labelOf(town) : town.label) : (game.map ? game.map.name : '未知')}　回合 ${game.turn}`;
      const box = this.el('wm-dest');
      if (box) {
        box.innerHTML = '';
        if (game.dungeonDepth > 0 || game.questMap) {
          const tip = document.createElement('div');
          tip.className = 'q-sub';
          tip.textContent = '只能在地表的城镇之间移动。';
          box.appendChild(tip);
        } else if (Elona.Towns) {
          for (const t of Elona.Towns.LIST) {
            const b = document.createElement('button');
            b.textContent = Elona.Towns.labelOf ? Elona.Towns.labelOf(t) : t.label;
            b.disabled = town && town.name === t.name;
            b.onclick = () => {
              this.closeWorldMap();
              if (game.travelToTown) game.travelToTown(t.name).catch(() => { });
            };
            box.appendChild(b);
          }
        }
        // 0-DB：丢弃陆上载具、改为徒步（422722-422745，源码里是队商对话的选项）
        if (Elona.Vehicle && Elona.Vehicle.landLevel(game) > 0) {
          const b = document.createElement('button');
          b.textContent = '乗り物を破棄して徒歩に戻る（Discard vehicle and walk）';
          b.onclick = () => {
            const r = Elona.Vehicle.discardLand(game);
            if (r && r.message) this.pushMessage(r.message);
            this.closeWorldMap();
          };
          box.appendChild(b);
        }
      }
      this.el('worldmap').classList.remove('hidden');
    },

    closeWorldMap() { this.el('worldmap').classList.add('hidden'); },

    /** 世界地图步行模式的调试直达栏（城镇按钮列表） */
    showWorldDebug(game) {
      const box = this.el('wm-walk');
      const dest = this.el('wm-walk-dest');
      if (!box || !dest || !Elona.Towns) return;
      box.classList.remove('hidden');
      dest.innerHTML = '';
      const cur = game.map ? game.map.name : null;
      for (const t of Elona.Towns.LIST) {
        const b = document.createElement('button');
        b.textContent = Elona.Towns.labelOf ? Elona.Towns.labelOf(t) : t.label;
        b.disabled = cur === t.name;
        b.onclick = () => {
          game.leaveWorldMap();
          this.hideWorldDebug();
          if (t.name !== cur && game.travelToTown) game.travelToTown(t.name).catch(() => { });
        };
        dest.appendChild(b);
      }
    },

    hideWorldDebug() {
      const box = this.el('wm-walk');
      if (box) box.classList.add('hidden');
    },
  };

  /**
   * 自身互动菜单的六个动作（`var_244 == 0`，289682-289733）。
   * 返回 true 表示已消费。
   */
  function selfAction(ui, game, s) {
    const id = s && s.id ? s.id : '';
    if (id.indexOf('self-') !== 0) return false;
    const p = game && game.player;
    if (!p) return true;
    switch (id) {
      case 'self-info':
        ui.closeNPC();
        if (Elona.Panels && Elona.Panels.openCharaInfo) Elona.Panels.openCharaInfo(game);
        return true;
      case 'self-name':
        if (Elona.Panels && Elona.Panels.openRename) {
          Elona.Panels.openRename(game, p, (r) => {
            // Panels.open 会先把 #npc 关掉，改完名要把自身菜单开回来
            ui.openSelfMenu(game);
            ui.npcText = (r && r.ok) ? (r.message || '改好了名字。') : '';
            ui.renderNPC(game);
          });
        }
        return true;
      case 'self-tag':
        selfTag(ui, game, p);
        return true;
      case 'self-tatie':
        // A395：动作 27 是「口調を変える / Change Tatie」= 选角色的站立立绘，
        //   原版 `gosub *label_2797`（294664-294780）在 0..40 之间左右切换。
        if (Elona.Panels && Elona.Panels.openTatie) {
          Elona.Panels.openTatie(game, p);
        }
        return true;
      case 'self-itemimg':
        ui.npcText = '「赋予道具图像」要在角色脚下追加一个道具图标（原版 var_58(447)）。'
          + '本项目的地图渲染没有这层附加图标，做出选择也看不到效果。';
        ui.renderNPC(game);
        return true;
      case 'self-tone':
        ui.npcText = '「改变口吻」影响的是原版固定 NPC 台词库的措辞；'
          + '本项目的中文台词是逐句写死的，没有可以替换的口吻表。';
        ui.renderNPC(game);
        return true;
      default:
        return false;
    }
  }

  /** 编成搭档（タッグ編成，290690-290757）：选一个在场同伴做追随者 */
  function selfTag(ui, game, p) {
    const C = Elona.Companion;
    if (!C || !C.tagCandidates) { ui.npcText = '搭档功能没有加载。'; ui.renderNPC(game); return; }
    const cand = C.tagCandidates(game, p).filter((c) => c !== p);
    if (!cand.length) {
      ui.npcText = '现在没有可以编成搭档的同伴（要在场、且双方都还没有搭档）。';
      ui.renderNPC(game);
      return;
    }
    const rows = cand.map((c) => ({
      c,
      label: `${c.name}（Lv ${c.get(38) | 0}）`,
      pick: () => {
        const r = C.tagBegin(game, p, c);
        ui.openSelfMenu(game);          // 选择窗关掉了 #npc，这里开回来
        ui.npcText = r.message;
        ui.renderNPC(game);
      },
    }));
    if (!Elona.Panels || !Elona.Panels.chooseRow) { ui.npcText = '选择窗口不可用。'; ui.renderNPC(game); return; }
    Elona.Panels.chooseRow('選擇搭檔 / Tag', rows.map((r) => r.label), (i) => {
      if (rows[i]) rows[i].pick();
    });
  }

  Elona.UI = UI;
})(window);
