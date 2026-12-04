'use strict';
/**
 * 赌场 21 点（core/gamble.js）—— カジノ《フォーチュンクッキー》的ブラックジャック
 *
 * 【源码依据 hsp/start.hsp】
 *   25510-25813  牌组 var_605（52 张，洗牌 = 200 次随机交换）、
 *                servecard / trashcard / cpscore / cpcardnum / lastcard / pileremain
 *   271573-271605 赌场入口：首次来店送 10 枚筹码（var_65(250+6)==0 → 1）
 *   271610-271655 规则说明与下注（1 / 5 / 10 / 20 枚）
 *   271656-271705 一「场」（session）开始：**只在第一局扣一次筹码**，
 *                之后连胜会免费继续发牌（cnt==0 才扣）
 *   271666-271704 发牌顺序：庄家 / 玩家 / 庄家（暗牌）/ 玩家；随后庄家自动补牌
 *   271706-271760 开牌与胜负判定（-1 平 / 0 负 / 1 胜），胜场 var_2076++
 *   271730-271745 警戒 Lv = rnd(39)+1+作弊次数²×5；景品 Lv = 赌注 + 胜场×2
 *   271762-271850 玩家选项：停牌 / 要牌（幸运）/ 作弊（灵巧）/ 让过（赌注 -1）
 *   271786-271805 要牌的「坏牌预感」：点数 >=22 且牌堆 >10 时按**幸运**重抽（最多 3 次）
 *   271807-271838 作弊：换掉最后一张 → rnd(灵巧) < rnd(警戒) 被抓 → 胜场清零 + karma -5
 *   271856-271960 景品：1 件随机物品（calcobjlv(rnd(lv+1)+lv)、品质 2/3/4/4/5）
 *                + 逐档固定景品（5/9/11/13/15/17/19/23/25/27/29/31/33/35）
 *   271861         `var_638 = var_645(rnd(14))` —— 随机景品的**物品大类白名单**（222064），
 *                只允许 10000/12000/14000/16000/18000/19000/20000/22000 装备类
 *                + 24000 药水卷轴 / 25000 杖 / 32000 工具 / 34000 食物。
 *                漏传这个过滤会让家具、墙纸、标本、矿石等原版永不出现在赌场的东西掉出来。
 *
 * 【与旧实现的差异（本次修正）】
 *   · 随机景品补上 var_638 白名单（t638）与 `itemcreate -1` 的 container=-1，
 *     否则既有非白名单类目混入，又丢掉「幸运 +1 / 神器 1/2 降为奇迹」的判定（224288-224301）。

 *   · 旧版「每局各扣一次筹码、停牌即结束」→ 源码是「一场只扣一次，赢了免费续局，
 *     输了才结束并结算景品」；「让过」不是退款，而是赌注 -1 后重新发牌。
 *   · 要牌的坏牌预感用 var_82(19)=幸运，旧版误用 var_82(12)=灵巧。
 *   · 爆点后源码**不会**自动结束，仍可继续要牌 / 作弊 / 停牌（旧版直接判负）。
 *   · 景品表补齐 31 / 33 / 35 三档，并接上 var_65(250+6) 的 1→2→3→4 首次转换。
 *   · `var_65(250+347)`（防 S/L 稀有条）按项目既定方针（loot.js 头注 0-FO）不移植，
 *     特殊景品恒为可出。
 *
 * 【筹码】`var_497(1)` = 材料 1「カジノチップ」→ Elona.Material（g.materials[1]）
 */
(function (global) {
  const Elona = global.Elona = global.Elona || {};

  const CHIP_MAT = 1;            // カジノチップ（var_497(1)）
  const BETS = [1, 5, 10, 20];   // 271629-271648
  const HAND_MAX = 5;            // cpcardnum >= 5 不再补牌
  const DECK_SIZE = 52;          // var_607 = 1 → 52 张（无鬼牌）
  const V_FIRSTVISIT = 606;      // var_65(250+6)：0 未到店 / 1 已到店 / 2,3,4 首次景品档位

  /**
   * 固定景品表（271869-271960）。每档都是 `if ( lv >= n )`，所以低档也会一起发。
   * `first` 为该档的「首次领取」分支：var_65(250+6) 等于 from 时改成 to 并发 first 物品，
   * 否则发 again 物品。
   */
  const PRIZES = [
    { lv: 5, items: [729] },                                  // 記念品
    { lv: 9, items: [559] },                                  // 以太抗体药
    { lv: 11, items: [640] },                                 // 独角兽的角
    { lv: 13, items: [878] },                                 // 空白名片
    { lv: 15, items: [431] },                                 // 信仰卷轴
    { lv: 17, items: [1078] },                                // 贤皇药
    { lv: 19, items: [1215] },                                // 黄金蜂蜜酒
    { lv: 23, items: [287] },                                 // 潜力药水
    { lv: 25, items: [1254, 1253] },                          // Su 扩展器 X / Y
    { lv: 27, first: { from: 1, to: 2, items: [1259, 1258, 1257, 1256] }, again: [880] }, // 四张宝牌 → 斩之牌
    { lv: 29, items: [1252] },                                // 强化星维
    { lv: 31, items: [1060] },                                // 名匠的修复工具
    { lv: 33, first: { from: 2, to: 3, items: [890] }, again: [885] },   // 机械饵 → 苏摩
    { lv: 35, first: { from: 3, to: 4, items: [637] }, again: [884] },   // 万能钥匙 → 永生蜜酒
  ];

  function idiv(a, b) { return Math.trunc((a | 0) / (b | 0)); }

  const Gamble = {
    CHIP_MAT, BETS, HAND_MAX, PRIZES,

    // ---------------- 筹码（var_497(1)） ----------------
    chips(g) {
      if (Elona.Material && Elona.Material.get) return Elona.Material.get(g, CHIP_MAT) | 0;
      const inv = g && g.materials;
      return (inv && (inv[CHIP_MAT] | 0)) || 0;
    },

    addChips(g, n) {
      const next = Math.max(0, this.chips(g) + (n | 0));
      if (Elona.Material && Elona.Material.set) Elona.Material.set(g, CHIP_MAT, next);
      else { if (!g.materials) g.materials = new Array(400).fill(0); g.materials[CHIP_MAT] = next; }
      return next;
    },

    /** 271582-271589：首次进店送 10 枚 */
    welcome(g) {
      if ((g.getV65(V_FIRSTVISIT) | 0) === 0) {
        g.setV65(V_FIRSTVISIT, 1);
        this.addChips(g, 10);
        return { ok: true, granted: 10, chips: this.chips(g) };
      }
      return { ok: false, chips: this.chips(g) };
    },

    // ---------------- 牌（var_605） ----------------
    /** 25529：`var_605(0,cnt) = cnt \ 13 + 1` → 点数 1..13（1=A / 11=J / 12=Q / 13=K） */
    cardValue(card) { return ((card | 0) % 13) + 1; },
    /** 25529：`var_605(1,cnt) = cnt / 13` → 花色 0..3 */
    cardSuit(card) { return idiv(card | 0, 13); },

    cardName(card) {
      const v = this.cardValue(card);
      const rank = v === 1 ? 'A' : v === 11 ? 'J' : v === 12 ? 'Q' : v === 13 ? 'K' : String(v);
      return ['♠', '♥', '♦', '♣'][this.cardSuit(card) % 4] + rank;
    },

    /** 25536-25544：洗牌 = 交换 200 次随机两张（不是 Fisher-Yates） */
    newDeck(g) {
      const rng = (g && g.rng) || Elona.rng;
      const deck = [];
      for (let i = 0; i < DECK_SIZE; i++) deck.push(i);
      for (let i = 0; i < 200; i++) {
        const a = rng.rnd(DECK_SIZE), b = rng.rnd(DECK_SIZE);
        const t = deck[a]; deck[a] = deck[b]; deck[b] = t;
      }
      return deck;
    },

    /** cpscore（25756-25779）：A 先按 11，爆点后每个 A 减 10 */
    score(hand) {
      let sum = 0, aces = 0;
      for (const c of (hand || [])) {
        let v = this.cardValue(c);
        if (v >= 10) v = 10;
        if (v === 1) { aces++; v = 11; }
        sum += v;
      }
      for (let i = 0; i < aces; i++) if (sum > 21) sum -= 10;
      return sum;
    },

    /** pileremain（25806-25813）：牌堆剩余（发出去 / 丢掉的牌都不再计入） */
    pileRemain(st) { return DECK_SIZE - (st.pos | 0); },

    /**
     * 271730：`var_2072 = rnd(39) + 1 + 作弊次数²×5`
     * 源码在主循环**每次迭代开头**重算一次（发牌后、每做一个动作后），
     * 侧栏显示的「イカサマ警戒Lv」就是它；作弊时用的也是当前这一份。
     */
    refreshAlert(g) {
      const st = g && g.casino;
      if (!st) return 0;
      const rng = (g && g.rng) || Elona.rng;
      st.alertLv = rng.rnd(39) + 1 + st.cheatCount * st.cheatCount * 5;
      return st.alertLv;
    },

    /** servecard：取牌堆最前面一张 */
    serve(st) {
      if ((st.pos | 0) >= DECK_SIZE) return -1;
      return st.deck[st.pos++];
    },

    // ---------------- 开局 ----------------
    /**
     * 下注开局（271656-271705）。
     * @param {object} g
     * @param {number} bet 1 / 5 / 10 / 20 枚
     */
    start(g, bet) {
      const b = bet | 0;
      if (BETS.indexOf(b) < 0) return { ok: false, reason: 'bad-bet', bets: BETS.slice() };
      const have = this.chips(g);
      if (have < b) return { ok: false, reason: 'no-chip', chips: have };

      this.addChips(g, -b);                    // 271665：只在这一场的第 1 局扣一次
      const st = {
        bet: b, wins: 0, cheatCount: 0,
        deck: [], pos: 0, player: [], dealer: [],
        hidden: true, phase: 'player', result: -1,
        alertLv: 0,
      };
      g.casino = st;
      this.dealHand(g);
      return { ok: true, bet: b, chips: this.chips(g), view: this.view(g) };
    },

    /** 一局发牌（271679-271704）：庄家 / 玩家 / 庄家（暗）/ 玩家，然后庄家自动补牌 */
    dealHand(g) {
      const st = g.casino;
      const rng = (g && g.rng) || Elona.rng;
      st.deck = this.newDeck(g);
      st.pos = 0;
      st.player = [];
      st.dealer = [];
      st.hidden = true;
      st.phase = 'player';
      st.result = -1;
      st.alertLv = 0;

      // 271688-271694：`servecard cnt \ 2` —— 0,2 庄家；1,3 玩家；第 3 张（庄家暗牌）不亮
      for (let i = 0; i < 4; i++) {
        const card = this.serve(st);
        if (card < 0) break;
        if ((i % 2) === 0) st.dealer.push(card);
        else st.player.push(card);
      }

      // 271695-271704：庄家补牌（`if (cpscore(0) < cpscore(1) | cpscore(0) - rnd(5) <= 11)`）
      //   注意 HSP 的 `|` 不短路，rnd(5) 每次判定都会被吃掉，这里先算再判。
      let guard = 0;
      while (st.dealer.length < HAND_MAX && guard++ < 20) {
        const r = rng.rnd(5);
        const ds = this.score(st.dealer);
        const ps = this.score(st.player);
        if (ds < ps || ds - r <= 11) {
          const card = this.serve(st);
          if (card < 0) break;
          st.dealer.push(card);
        } else break;
      }
      this.refreshAlert(g);                   // 271730
      return this.view(g);
    },

    /** 当前状态快照 */
    view(g) {
      const st = g && g.casino;
      if (!st) return null;
      const showDealer = st.phase === 'result' || st.phase === 'over';
      return {
        bet: st.bet, wins: st.wins, chips: this.chips(g),
        player: st.player.map((c) => this.cardName(c)),
        dealer: st.dealer.map((c, i) => ((st.hidden && i >= 1 && !showDealer) ? '??' : this.cardName(c))),
        // 原始牌号（0..51）：供 UI 用 interface.bmp 的牌面/牌背切片绘制
        //   暗牌规则同 `dealer`：第 2 张起在开牌前不亮（271688-271694）
        playerRaw: st.player.slice(),
        dealerRaw: st.dealer.map((c, i) => ((st.hidden && i >= 1 && !showDealer) ? -1 : c)),
        playerScore: this.score(st.player),
        dealerScore: this.score(st.dealer),      // 暗牌也计入（源码 cpscore 同样计入）
        hidden: st.hidden && !showDealer,
        phase: st.phase, result: st.result,
        cheatCount: st.cheatCount, alertLv: st.alertLv,
        remains: this.pileRemain(st),
        rewardLv: this.rewardsLevel(g),
        canOut: st.bet >= 2 && this.pileRemain(st) > 10,   // 271762：选项都嵌在 pileremain > 10 里
        canHit: st.player.length < HAND_MAX && this.pileRemain(st) > 10,
        canCheat: this.pileRemain(st) > 10,
      };
    },

    /**
     * 要牌（271762-271805）。
     * 源码先发牌再加进手牌，然后最多 3 次「坏牌预感」：点数 >=22 且牌堆 >10 时，
     * `rnd(幸运) > 40` 就丢掉这张、重发一张。
     */
    hit(g) {
      const st = g && g.casino;
      if (!st || st.phase !== 'player') return { ok: false, reason: 'not-playing' };
      if (st.player.length >= HAND_MAX) return { ok: false, reason: 'hand-full' };
      const rng = g.rng;
      const luck = Math.max(1, g.player.skill(19) | 0);   // var_82(19) = 幸运

      let card = this.serve(st);
      if (card < 0) return { ok: false, reason: 'deck-empty' };
      st.player.push(card);

      const bad = [];
      for (let i = 0; i < 3; i++) {
        if (this.score(st.player) < 22) continue;
        if (this.pileRemain(st) <= 10) continue;
        if (!(rng.rnd(luck) > 40)) continue;
        bad.push(this.cardName(card));
        st.player.pop();                    // trashcard lastcard(1)
        card = this.serve(st);
        if (card < 0) break;
        st.player.push(card);
      }

      this.refreshAlert(g);                   // 271730：下一轮迭代的警戒 Lv
      const sc = this.score(st.player);
      return {
        ok: true, card: this.cardName(card), score: sc, bad,
        bust: sc > 21, view: this.view(g),
      };
    },

    /** 停牌（271762 + 271706-271728）：亮暗牌 → 判胜负 */
    stay(g) {
      const st = g && g.casino;
      if (!st || st.phase !== 'player') return { ok: false, reason: 'not-playing' };
      st.hidden = false;
      st.phase = 'result';
      const ps = this.score(st.player);
      const ds = this.score(st.dealer);

      let r = -1;
      if (ds <= 21 && (ps > 21 || ds > ps)) r = 0;        // 271710-271714
      if (ps <= 21 && (ds > 21 || ps > ds)) r = 1;        // 271715-271719
      st.result = r;
      if (r === 1) st.wins++;                             // 271747-271749
      return { ok: true, result: r, playerScore: ps, dealerScore: ds, view: this.view(g) };
    },

    /**
     * 让过（271841-271845）：`var_2075--` 后重新发牌。
     * 源码不是退款 —— 筹码在开局时已经扣了，这里只是把「赌注」降 1（影响景品 Lv）。
     */
    out(g) {
      const st = g && g.casino;
      if (!st || st.phase !== 'player') return { ok: false, reason: 'not-playing' };
      if (st.bet < 2) return { ok: false, reason: 'bet-too-low' };
      st.bet -= 1;
      this.dealHand(g);
      return { ok: true, bet: st.bet, view: this.view(g) };
    },

    /**
     * 作弊（271807-271838）：换掉最后一张牌。
     *   警戒 Lv = rnd(39) + 1 + 作弊次数² × 5（当前这一局的 var_2072，在本次行动前算好）
     *   判定 rnd(灵巧) < rnd(警戒) → 被抓：胜场清零、karma -5、这一场立刻结束。
     */
    cheat(g) {
      const st = g && g.casino;
      if (!st || st.phase !== 'player') return { ok: false, reason: 'not-playing' };
      if (this.pileRemain(st) <= 10) return { ok: false, reason: 'pile-low' };
      const rng = g.rng;
      const dex = Math.max(1, g.player.skill(12) | 0);    // var_82(12) = 灵巧

      // 271730：使用本轮迭代开头算好的 var_2072（此时作弊次数还没 +1）
      const alert = st.alertLv || this.refreshAlert(g);

      if (st.player.length) st.player.pop();              // trashcard lastcard(1)
      const card = this.serve(st);
      if (card < 0) return { ok: false, reason: 'deck-empty' };
      st.player.push(card);
      st.cheatCount++;                                    // 271810 var_2074++

      const caught = rng.rnd(dex) < rng.rnd(alert);
      // 主循环下一轮迭代开头才重算 var_2072（次数已 +1）
      const nextAlert = this.refreshAlert(g);
      if (caught) {
        st.phase = 'over';
        st.hidden = false;
        st.result = 0;
        st.wins = 0;                                      // 271824
        if (typeof g.modkarma === 'function') g.modkarma(-5);
        else g.player.set(49, (g.player.get(49) | 0) - 5);
        return { ok: true, caught: true, alertLv: alert, nextAlert, view: this.view(g) };
      }
      return {
        ok: true, caught: false, alertLv: alert, nextAlert, card: this.cardName(card),
        playerScore: this.score(st.player), view: this.view(g),
      };
    },

    /**
     * 一局结束后的「下一步」（271750-271760）：
     *   result == 0（负）→ 本场结束，胜场 >0 时结算景品；
     *   否则（胜 / 平）→ 免费进入下一局（不再扣筹码）。
     */
    afterResult(g) {
      const st = g && g.casino;
      if (!st) return { ok: false, reason: 'no-session' };
      if (st.phase !== 'result' && st.phase !== 'over') return { ok: false, reason: 'not-settled' };
      if (st.phase === 'over' || st.result === 0) {
        const prizes = st.wins > 0 ? this.prize(g) : [];
        return { ok: true, ended: true, prizes, view: this.view(g) };
      }
      this.dealHand(g);
      return { ok: true, ended: false, view: this.view(g) };
    },

    // ==================================================================
    // 自动二十一点（用户新增：程序代替玩家对决，过程不显示）
    //   规则完全复用上面同一套 start / hit / stay / cheat / afterResult，
    //   所以扣筹码、胜负判定、景品 Lv、属性判定（灵巧 / 幸运）全部与手动一致。
    // ==================================================================

    /** 手牌是否「软」：存在一张 A 按 11 计仍不爆 */
    isSoft(hand) {
      let sum = 0, aces = 0;
      for (const c of (hand || [])) {
        let v = this.cardValue(c);
        if (v >= 10) v = 10;
        if (v === 1) { aces++; v = 1; }
        sum += v;
      }
      return aces > 0 && sum + 10 <= 21;
    },

    /** 庄家明牌点数（A 记 11，J/Q/K 记 10；暗牌不参与） */
    dealerUpValue(st) {
      const c = (st && st.dealer) ? st.dealer[0] : undefined;
      if (c === undefined) return 0;
      const v = this.cardValue(c);
      return v === 1 ? 11 : Math.min(10, v);
    },

    /**
     * 出千是否划算（只用玩家属性）：
     *   源码判定 `rnd(灵巧) < rnd(警戒Lv)` 为被抓，灵巧越高越安全。
     *   这里要求 灵巧 >= 警戒 Lv × 1.5 才冒险。
     */
    autoCheatWorth(g) {
      const dex = (g && g.player && g.player.skill) ? Math.max(1, g.player.skill(12) | 0) : 1;
      const alert = Math.max(1, ((g && g.casino && g.casino.alertLv) | 0));
      return dex >= alert * 1.5;
    },

    /**
     * 自动模式的单步决策。
     * 策略 = 「硬牌基本策略 + 软牌简化表 + 劣势出千」：
     *   1) 已 5 张 / 牌堆 <=10          → 停牌（源码 271762 的选项门槛）
     *   2) 硬 17 以上                    → 停牌
     *   3) 软牌（A 记 11）：<=17 要牌，18+ 停牌
     *   4) 硬 5..11                      → 要牌
     *   5) 硬 12..16：庄家明牌 2..6      → 停牌（庄家易爆）
     *                  庄家明牌 7/8/9/10/A → 灵巧够高先出千，否则要牌
     * @returns {'hit'|'cheat'|'stay'}
     */
    autoDecide(g, ctx) {
      const st = g && g.casino;
      if (!st || st.phase !== 'player') return 'stay';
      const hand = st.player || [];
      if (hand.length >= HAND_MAX) return 'stay';
      if (this.pileRemain(st) <= 10) return 'stay';
      const score = this.score(hand);
      const cheated = !!(ctx && ctx.cheated);

      if (this.isSoft(hand)) return score <= 17 ? 'hit' : 'stay';
      if (score >= 17) return 'stay';
      if (score <= 11) return 'hit';
      const up = this.dealerUpValue(st);
      if (up >= 2 && up <= 6) return 'stay';
      if (!cheated && this.pileRemain(st) > 10 && this.autoCheatWorth(g)) return 'cheat';
      return 'hit';
    },

    /**
     * 自动打完整「一场」：一直玩到输掉 / 出千被抓，或连胜 100 局为止。
     * 不产生任何 UI；返回汇总供界面一次性显示。
     *
     * @returns {{ok:boolean, rounds:number, wins:number, caught:boolean,
     *   rewardLv:number, prizes:Array, chips:number, results:number[], bet:number}}
     */
    autoPlay(g, bet) {
      const s = this.start(g, bet);
      if (!s.ok) return s;
      const st = g.casino;
      const results = [];
      let rounds = 0, caught = false, settled = false, prizes = [];

      while (rounds < 100) {
        rounds++;
        let cheated = false;
        let guard = 0;
        while (st.phase === 'player' && guard++ < 40) {
          const act = this.autoDecide(g, { cheated });
          if (act === 'hit') {
            if (!this.hit(g).ok) break;
            continue;
          }
          if (act === 'cheat') {
            cheated = true;
            const r = this.cheat(g);
            if (!r.ok) break;
            if (r.caught) { caught = true; break; }
            continue;
          }
          this.stay(g);
          break;
        }
        if (caught) break;
        if (st.phase !== 'result') break;
        results.push(st.result | 0);
        if ((st.result | 0) === 0) break;          // 输 → 本场结束
        const next = this.afterResult(g);          // 赢/平 → 免费续局
        if (!next.ok) break;
        if (next.ended) { settled = true; prizes = next.prizes || []; break; }
      }

      // 输掉 / 被抓 / 达到 100 局上限后结算：
      //   只要这一场有胜场就发奖（源码 271856 的 `if (var_2076 > 0)`）。
      if (!settled && (st.wins | 0) > 0) {
        prizes = this.prize(g);
        settled = true;
      }

      return {
        ok: true,
        rounds, wins: st.wins | 0, caught,
        bet: st.bet | 0,
        rewardLv: this.rewardsLevel(g),
        prizes, chips: this.chips(g), results,
      };
    },

    /**
     * 景品等级（271731，`var_2073 = var_2075 + var_2076 * 2`）：
     *   var_2075 = **本场的下注筹码数**（`var_2075 = var_444`，271656；「让过」时 -1，271837），
     *   var_2076 = 本场胜场。
     *   注意 wiki 写的「剩余筹码数 + 胜场×2」与 2.33R 源码不符，这里按源码取「下注数」。
     */
    rewardsLevel(g) {
      const st = g && g.casino;
      if (!st) return 1;
      return Math.max(1, (st.bet | 0) + (st.wins | 0) * 2);
    },

    /**
     * 发放景品（271856-271960）。
     *
     * 源码 `itemcreate -1, id, -1, -1, 0` 会走 *label_2297 的地面落点分支
     * （224307-224355）：角色 = -1 表示「掉在地上」。原版赌场地形可走格有限，
     * 实际表现就是落在玩家附近；这里按用户要求**固定落在玩家当前格**，
     * 由 `pushGroundItem` + `refreshGroundCell` 接手（地面满时按源码丢弃并提示）。
     */
    prize(g) {
      const lv = this.rewardsLevel(g);
      const rng = (g && g.rng) || Elona.rng;
      const p = g.player;
      const gx = p ? (p.x | 0) : 0;
      const gy = p ? (p.y | 0) : 0;
      const items = [];
      const give = (it) => {
        if (!it) return;
        if (!it.f) it.f = [];
        it.f[5] = gx;                                   // var_99(5)  地面 x
        it.f[6] = gy;                                   // var_99(6)  地面 y
        if (typeof g.pushGroundItem === 'function') {
          if (!g.pushGroundItem(it)) return;            // 地面已满：物品被破坏
        } else if (g.groundItems) {
          g.groundItems.push(it);
        } else if (p && p.inv) {
          p.inv.push(it);                               // 没有地图时（调试/测试）退回背包
        }
        items.push(it);
      };

      // 271862-271866：随机物品 —— flt calcobjlv(rnd(lv+1)+lv), var_399
      //   品质：<7 普通(2) / 7-13 高品质(3) / 14-27 奇迹(4) / >=28 神器(5)
      //   （源码 >=21 也是 4，与 >=14 同档，不影响结果）
      let fix = 2;
      if (lv >= 7) fix = 3;
      if (lv >= 14) fix = 4;
      if (lv >= 28) fix = 5;
      // 271861：`var_638 = var_645(rnd(length(var_645)))`
      //   ★ 这一行是关键：var_645（222064）= 奖品允许的「物品大类」白名单
      //     [10000,10000,24000,24000,25000,12000,16000,20000,19000,18000,22000,14000,32000,34000]
      //     即 武器/防具/盾/头盔/手套/靴/腰带/戒指/药水卷轴/杖/工具/食物 这十几类。
      //     *label_0598 的候选轮盘会按 var_638 过滤（t638），不在名单里的大类
      //     （家具 60000、地板/墙壁 92000、标本 80000、矿石 77000…）**原版永远不会出**。
      //   之前这里没传 t638，过滤器等于关闭 → 1334 个候选全都可出，
      //   于是赌场会掉出家具、墙纸、标本等「原版不会出现的物品」。
      const cats = (Elona.ItemDB && Elona.ItemDB.CAT_645) || null;
      const cat = cats ? cats[rng.rnd(cats.length)] : 0;
      try {
        // container: -1 对应源码 `itemcreate -1, ...`（var_428 == -1，掉在地上），
        //   *label_2297 224288-224301 的「幸运 +1 / 神器 1/2 打回奇迹」只有 -1|0 时才跑。
        const it = Elona.ItemDB.create(g, {
          level: rng.rnd(lv + 1) + lv, fix, t638: cat, container: -1,
        });
        give(it);
      } catch (e) { /* 生成失败不阻断景品结算 */ }

      // 271869-271960：逐档固定景品
      let flag = g.getV65(V_FIRSTVISIT) | 0;
      for (const row of PRIZES) {
        if (lv < row.lv) continue;
        if (row.first) {
          if (flag === row.first.from) {
            flag = row.first.to;
            g.setV65(V_FIRSTVISIT, flag);
            for (const id of row.first.items) give(this.makeItem(g, id));
          } else {
            for (const id of row.again) give(this.makeItem(g, id));
          }
        } else {
          for (const id of row.items) give(this.makeItem(g, id));
        }
      }
      if (items.length && typeof g.refreshGroundCell === 'function') {
        g.refreshGroundCell(gx, gy);                     // 重建该格的地面物品索引
      }
      return items;
    },

    makeItem(g, id) {
      try {
        if (Elona.ItemDB && Elona.ItemDB.createItem) {
          const it = Elona.ItemDB.createItem(id, 1, g && g.rng);
          if (it) { it.f[0] = 1; it.f[17] = 0; }
          return it;
        }
      } catch (e) { /* ignore */ }
      return null;
    },

    /** 控制台 / 说明文本 */
    ruleText() {
      return 'ブラックジャック：手牌合计尽量接近 21（超过即负）。J/Q/K 记 10，A 记 1 或 11。';
    },
  };

  Elona.Gamble = Gamble;
  if (typeof module !== 'undefined' && module.exports) module.exports = Gamble;
})(typeof window !== 'undefined' ? window : global);
