'use strict';
/**
 * 栽培（農業 / 栽培）系统 —— 在地图上「种下 → 照料 → 成长 → 收获」。
 *
 * 源码依据（hsp/start.hsp）：
 *   364910-364957  *label_3020  播种：`cell_featset(x, y, 247, 29, 种子字段24, care)`
 *   364958-364972  *label_3021  每日成长：care--，`care \ 50 == 0` 时枯死或晋级
 *   364973-365008  *label_3022  care 重算 + 栽培技能判定（失败 → care += 50）
 *   364492-364490  var_1302==31 手入れ（5 种照料方式）
 *   364292-364334  var_1302==65 施肥（248 → 253）
 *   365009-365522  *label_3023/3025  收获（判定 + 按组/季节选产物）
 *   249264-249294  地图刷新时按「经过天数」推进成长
 *
 * 特性编码（地图特性 type 29 = 植物）：
 *   id    247 刚种下 / 248 成长中 / 249 成熟 / 250 枯死 / 253 已施肥
 *   sub   作物种类（种子的 `var_99(24)`；照料时 `+= 选择*10`，可升到 40 段以上）
 *   arg3  care（照料余力，`4+rnd(5)` 起，失败 +50 → 枯死）
 *
 * 种子 = `refitem(id, 9) == 58500`（417 蔬菜 / 418 水果 / 419 草药 / 420 不明 /
 *        421 神器 / 553 宝石 / 554 魔法），字段 24 = 作物种类（36..42）。
 *
 * 未移植（如实记录）：
 *   · 收获只在**地图类型 103（自家农场）**成立（365043），本项目用地图名 `farm*`/`ranch*`
 *     或显式 `map.mapType` 近似；其它地图上收获会让植株消失（与源码一致）
 *   · `var_2602`（神器种子的类别表）未找到静态定义，走 `var_1522` 的缺省类别
 *   · `var_132(16)==103` 的温室/天候细分分支、`var_65(17)` 天气值的来源见 weather.js
 */
(function (global) {
  const Elona = global.Elona = global.Elona || {};
  const idiv = (a, b) => (b === 0 ? 0 : ((a / b) | 0));
  const limit = (v, a, b) => (v < a ? a : (v > b ? b : v));

  const TYPE_PLANT = 29;      // 植物特性的 type
  const ST = { PLANTED: 247, GROWING: 248, RIPE: 249, WITHERED: 250, FERTILIZED: 253 };
  const SEED_CAT = 58500;     // refitem(id, 9)：种子
  const SKILL = 180;          // 栽培
  const MAP_TYPE_FARM = 103;  // var_132(16)：自家农场
  const FERTILIZER = 920;     // 有機肥料（效果 65）
  const JEWEL = 682;          // クミロミの活性化の宝玉（效果 31）
  const KUMIROMI_PLUSHIE = 1099;  // くみろみぐるみ（610945 `allitemfind(1099)`）
  const ARTIFACT_SEED = 421;      // アーティファクトの種（610947 `itemcreate 421`）

  /** 610949-610976：带くみろみぐるみ时，被击倒的那只野兽的 4 句嘟囔（var_1454 = rnd(4)） */
  const BEAST_LINES = [
    '「害獣…許さない」（くみろみぐるみ的嘟囔）',
    '「悪い虫は…殺さなきゃ…」（くみろみぐるみ的嘟囔）',
    '「早く…駆除…しないと…」（くみろみぐるみ的嘟囔）',
    '「ずっと…見守ってあげるからね…？」（くみろみぐるみ的嘟囔）',
  ];

  const TEXT = {
    notSeed: '这不是种子。',
    inDungeon: '这里不能种植。',           // 364912-364918
    occupied: '这里已经有什么东西了。',     // 364922-364928
    planted: '你种下了',                   // 364945
    noPlant: '这里没有作物。',              // 364501
    notPlantHere: '那必须在种下种子的地方使用。',   // 364497（`var_503(1) != 29`）
    grownFull: '这个作物已经完全长成了。',   // 364509
    revived: '枯萎的植物恢复了生机。',       // 364519
    grew: '植物成长了。',                   // 364527
    // 364398-364461：晴天（var_65(17) >= 3）与雨天（< 3）两套照料文案，
    //   顺序与 txtsetplant / txtsetplantr 的 5 个选项一一对应。
    tendDry: ['你放了防虫剂，免得生虫。', '你修补了伤口，免得生病。', '你立起支柱撑住了茎。',
      '你松了松土，改善了透气性。', '你把土推到根部，改善了排水性。'],
    tendRain: ['你拔掉了抢营养的杂草。', '你剪掉多余的叶子，让风更通畅。',
      '你盖上薄膜保温。', '你摘掉侧芽，让营养集中。', '你让它吸收魔力，促进生长。'],
    tendOptDry: ['放防虫剂', '修补伤口', '立支柱', '松土', '培土'],
    tendOptRain: ['拔杂草', '剪去多余的叶子', '盖上薄膜', '摘掉侧芽', '吸收魔力'],
    tendGrowOnly: '那是成长途中的作物才能使用。',   // 364354
    tendTired: '想稍微休息一下…',                  // 364370
    noMore: '看起来不需要再照料了。',        // 364481
    fertilized: '作物迅速成长起来！',        // 364334
    noFertilizeHere: '田以外不能施肥。',     // 364301
    noFertilize: '这里只能给成长中的作物施肥。',
    harvested: '你收获了',
    harvestFail: '收获失败了，植株枯萎了。',
    withered: '作物枯萎了。',
  };

  const Farm = {
    data: null,
    async load() {
      if (this.data) return this.data;
      this.data = await Elona.Data.table('farm');
      return this.data;
    },
    table() {
      if (!this.data && Elona.Data && Elona.Data.tableSync) {
        const t = Elona.Data.tableSync('farm');
        if (t) this.data = t;
      }
      return this.data;
    },

    // ------------------------------------------------------------------
    // 判定与工具
    // ------------------------------------------------------------------
    isSeed(it) {
      if (!it || !Elona.ItemDB) return false;
      return Elona.ItemDB.ref(it.id, 9) === SEED_CAT;
    },

    /** 作物种类（种子字段 24） */
    speciesOf(it) { return it ? (it.f[24] | 0) : 0; },

    /** 地块是否是「畑」（var_593(0, tile) == 2） */
    isField(g, x, y) {
      const cell = g.map && g.map.cell(x, y);
      if (!cell) return false;
      return (g.map.attr(cell[0], 0) | 0) === 2;
    },

    /** 地图类型：自家农场（var_132(16) == 103，见 core/sites.js） */
    mapType(g) {
      if (!g || !g.map) return 0;
      if (g.map.mapType) return g.map.mapType | 0;             // 显式指定（控制台/测试）
      const S = Elona.Sites;
      if (S && typeof S.ready === 'function' && S.ready()) {
        const t = S.typeOf(g.getV65 ? (g.getV65(20) | 0) : 0, { mapName: g.map.name }, g);
        if (t) return t;
      }
      // 表未加载时的兜底：crop_1 / farm_* 是畑（ranch 是牧场，不能算）
      return /^(crop|farm)/i.test(g.map.name || '') ? MAP_TYPE_FARM : 0;
    },

    /** 该格的植物特性（没有则 null） */
    plantAt(g, x, y) {
      if (!Elona.MapFeat || !Elona.MapFeat.read) return null;
      const f = Elona.MapFeat.read(g, x, y);
      if (!f || (f.type | 0) !== TYPE_PLANT) return null;
      return f;
    },

    /** 阶段名（供 UI 显示） */
    stageName(f) {
      if (!f) return '';
      const id = f.id | 0;
      if (id === ST.PLANTED) return '刚种下';
      if (id === ST.GROWING) return '成长中';
      if (id === ST.RIPE) return '已成熟';
      if (id === ST.WITHERED) return '已枯萎';
      if (id === ST.FERTILIZED) return '已成熟（施过肥）';
      return '未知';
    },

    /**
     * 作物阶段描述 —— 源码 `*label_2992`（344180-344235）。
     * 按 `var_503(2) \ 10`（即 `sub % 10`，种类个位）区分 7 类，
     * 再按 `var_503`（247..253）输出对应的阶段句子。
     * @param {{id:number, sub:number}} f
     * @returns {string}
     */
    describePlant(f) {
      if (!f) return '';
      const MOD_NAMES = {
        6: '蔬菜', 7: '水果', 8: '草药', 9: '奇异植物',
        0: '神器', 1: '宝石', 2: '魔法之木',
      };
      const sub = (f.sub | 0);
      const kind = MOD_NAMES[sub % 10] || '植物';
      const id = f.id | 0;
      if (id === ST.PLANTED) return `种着${kind}的种子。`;
      if (id === ST.GROWING) return `${kind}正在成长。`;
      if (id === ST.RIPE || id === ST.FERTILIZED) return `${kind}结出了果实。`;
      if (id === ST.WITHERED) return `${kind}已经枯萎了…`;
      return `种着${kind}。`;
    },

    // ------------------------------------------------------------------
    // 播种（*label_3020）
    // ------------------------------------------------------------------
    canPlant(g, x, y, idx) {
      const it = g.player.inv[idx];
      if (!this.isSeed(it)) return { ok: false, reason: 'not-seed', message: TEXT.notSeed };
      if (g.map.header && ((g.map.header[6] | 0) === 1 || (g.map.header[6] | 0) === 2 || (g.map.header[6] | 0) === 3)) {
        return { ok: false, reason: 'dungeon', message: TEXT.inDungeon };
      }
      const f = Elona.MapFeat.read(g, x, y);
      if (f && (f.type | 0) !== 0) return { ok: false, reason: 'occupied', message: TEXT.occupied };
      return { ok: true };
    },

    /**
     * 播种。玩家脚边/指定的格子种下 1 颗种子（消耗 1 个）。
     * @returns {{ok:boolean, feat?:object, message?:string}}
     */
    plant(g, idx, x, y) {
      const p = g.player;
      const it = p.inv[idx];
      const px = x === undefined ? p.x : x;
      const py = y === undefined ? p.y : y;
      const chk = this.canPlant(g, px, py, idx);
      if (!chk.ok) { g.log(chk.message); return { ok: false, reason: chk.reason }; }

      const species = this.speciesOf(it);
      const field = this.isField(g, px, py);
      // 364937 / 364953：`var_503 = var_1611, 29, 种`,  `cell_featset(..., var_1611, 29, ...)`
      //   —— 无论是不是畑，刚种下的都是 **var_1611 = 247（种子期）**。
      //   0-ZAk 修正：此前畑上直接写成 ST.GROWING(248)，新苗一出土就显示成长期贴图。
      const st = { id: ST.PLANTED, isField: field, species, care: 0 };
      this.careCheck(g, p, st);                          // gosub *label_3022（内部设 care = 4+rnd(5)）
      Elona.MapFeat.write(g, px, py, st.id, TYPE_PLANT, species, st.care);

      const nm = Elona.ItemDB.name(it);                    // 先取名字（归零后要置空槽位）
      it.f[0] = (it.f[0] | 0) - 1;                       // 364952 removeitem
      if ((it.f[0] | 0) <= 0) p.inv[idx] = null;         // removeitem 用尽即删除该槽
      g.log(field ? `你把 ${nm} 种在了田里。` : `你埋下了 ${nm}。`);   // 364945
      return { ok: true, feat: { id: st.id, type: TYPE_PLANT, sub: species, arg3: st.care }, species, care: st.care };
    },

    // ------------------------------------------------------------------
    // care 重算（*label_3022，364973-365008）
    // ------------------------------------------------------------------
    /**
     * @param {object} g
     * @param {object} c 播种者（玩家）
     * @param {object} st { id, species, isField, care }
     */
    careCheck(g, c, st) {
      const R = (n) => g.rng.rnd(Math.max(1, n | 0));
      st.care = 4 + R(5);                                // 364977：care = 4 + rnd(5)
      // 365013-365033：`var_503(2) \ 10` —— HSP 的 `\` 是**取余**，
      //   所以这里是「种类个位」（6 蔬菜 / 7 水果 / 8 草药 / 9 奇异 / 0 铭器 /
      //   1 宝石 / 2 魔法木）。旧实现写成整除（恒为 3）→ 每种作物都按基础难度 10 判定。
      const grp = (st.species | 0) % 10;
      let diff = 10;                                     // 365010 起：基础难度
      if (grp === 1) diff = 15;
      if (grp === 2) diff = 25;
      if (grp === 8) diff = 30;
      if (grp === 9) diff = 25;
      if (grp === 0) diff = 40;
      if (!st.isField) diff = idiv(diff * 3, 2);         // 364994-364996
      else diff = idiv(diff, 2);                          // 364997-364999
      if ((st.id | 0) === ST.PLANTED && (g.getV65(17) | 0) < 3) diff *= 2;   // 365000-365003 天气差
      const skill = c.skill(SKILL) | 0;
      const fail = (skill < R(diff + 1)) || (R(20) === 0);   // 365005
      if (fail) st.care = (st.care | 0) + 50;
      return st;
    },

    // ------------------------------------------------------------------
    // 每日成长（*label_3021，364958-364972）
    // ------------------------------------------------------------------
    /**
     * @param {boolean} [field] 显式的 `var_428`（刷新时口径是「畑 且 地图 103」；
     *   播种/照料时只看图块）。省略时按图块判定。
     */
    growTick(g, x, y, field) {
      const f = this.plantAt(g, x, y);
      if (!f) return null;
      const isField = field === undefined ? this.isField(g, x, y) : !!field;
      const st = { id: f.id | 0, species: f.sub | 0, isField, care: f.arg3 | 0 };
      if (st.id === ST.FERTILIZED) return { skipped: 'fertilized' };    // 364959-364961
      st.care -= 1;                                                     // 364962
      if (st.care % 50 === 0) {                                         // 364963 `var_503(3) \ 50 == 0`（`\` 为取余）
        if (st.care >= 50) {
          st.id = ST.WITHERED;                                          // 364964-364966
        } else {
          st.id += 1;                                                   // 364968
          this.careCheck(g, g.player, st);                               // 364969
        }
      }
      Elona.MapFeat.write(g, x, y, st.id, TYPE_PLANT, st.species, st.care);
      return { id: st.id, care: st.care, withered: st.id === ST.WITHERED };
    },

    /**
     * 地图刷新时的作物更新 —— `*label_2467`（renew）的 249205-249294 段，
     * 农田（`var_132(16) == 103`）专属行为有三处：
     *   1. 只在 `now >= var_126(16)`（上次刷新 + 24 小时）时才跑；
     *   2. 每株推进 `var_1823 = (now - 上次)/24 + 1` 步，**农田再 ×2**（249216）；
     *   3. 刷新前先数一遍场上的害獣（物种 1133 +5 / 1134 +1 / 1136 +3，
     *      跳过 cbit 985 与队伍槽 <16），每点吃掉一株作物（清特性 + snd 18）。
     * 这些都只在**进入地图**时发生（源码在 `*label_2462` 的 map_init 之后
     * `gosub *label_2467`），不是每天在后台长——所以离开农田期间作物不动，
     * 回来一次按天数补上。
     * @returns {{steps:number, grown:number, eaten:number, wait?:number}}
     */
    refreshOnEnter(g) {
      if (!g || !g.map || !g.player) return { steps: 0, grown: 0, eaten: 0 };
      const isFarm = this.mapType(g) === MAP_TYPE_FARM;
      const W = g.map.width | 0, H = g.map.height | 0;
      const plants = [];
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          if (this.plantAt(g, x, y)) plants.push([x, y]);
        }
      }
      const now = this.absHour(g);
      if (!g.farmMinor) g.farmMinor = {};
      const key = 'map:' + (g.getV65(20) | 0);
      const next = g.farmMinor[key] | 0;                       // var_126(16)
      if (next && now < next) return { steps: 0, grown: 0, eaten: 0, wait: next - now };
      // 249339 的 `var_126(16) = now + 24` 在刷新末尾**无条件**写，
      //   即使场上没有作物也要记，否则「没作物时每次进出都算刷新」。
      if (!plants.length) {
        g.farmMinor[key] = now + 24;
        return { steps: 0, grown: 0, eaten: 0 };
      }
      let steps = 1;                                           // 249209：首次进入按 1 步
      if (next) steps = idiv(now - next, 24) + 1;               // 249212
      if (next && isFarm) steps *= 2;                          // 249216

      // 249241-249267：害獣啃食点数（只在农田累积）
      let beasts = 0;
      if (isFarm) {
        const C = Elona.Status && Elona.Status.cbit;
        for (const c of (g.charas || [])) {
          if (!c || (c.get(0) | 0) !== 1) continue;
          if (C && C(c, 985)) continue;
          if ((c.index | 0) < 16) continue;
          const sp = c.get(27) | 0;
          if (sp === 1136) beasts += 3;
          else if (sp === 1134) beasts += 1;
          else if (sp === 1133) beasts += 5;
        }
      }

      let grown = 0, eaten = 0;
      const msgs = [];
      for (const [x, y] of plants) {
        if (beasts > 0) {                                     // 249268-249273
          beasts--;
          if (g.playSnd) { try { g.playSnd(18); } catch (e) { /* 无声卡 */ } }
          Elona.MapFeat.clear(g, x, y);
          eaten++;
          msgs.push(`(${x},${y}) 的作物被野兽吃掉了。`);
          continue;
        }
        for (let k = 0; k < steps; k++) {
          const cur = this.plantAt(g, x, y);
          if (!cur || (cur.id | 0) >= ST.RIPE) break;          // 249278-249280
          const cell = g.map.cell(x, y);
          const field = isFarm && !!cell && (g.map.attr(cell[0], 0) | 0) === 2;   // 249283-249287
          const r = this.growTick(g, x, y, field);
          if (r && !r.skipped) grown++;
        }
        const fin = this.plantAt(g, x, y);
        if (fin && (fin.id | 0) === ST.WITHERED) msgs.push(`(${x},${y}) 的作物枯萎了。`);
      }
      g.farmMinor[key] = now + 24;                              // 249339：var_126(16) = now + 24
      for (const m of msgs.slice(0, 4)) g.log(m);
      return { steps, grown, eaten, messages: msgs };
    },

    /** 供测试/工具使用：直接推进 n 步（不经过刷新计时） */
    tickDay(g, days) {
      const n = Math.max(1, days | 0);
      const res = { grown: 0, withered: 0, messages: [] };
      const W = g.map.width, H = g.map.height;
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const f = this.plantAt(g, x, y);
          if (!f) continue;
          for (let k = 0; k < n; k++) {
            if ((this.plantAt(g, x, y).id | 0) >= ST.RIPE) break;        // 249278-249280
            const r = this.growTick(g, x, y);
            if (r && r.withered) { res.withered++; res.messages.push(`(${x},${y}) 的作物枯萎了。`); }
          }
          res.grown++;
        }
      }
      return res;
    },

    // ------------------------------------------------------------------
    // 照料（效果 106，364336-364490）
    // ------------------------------------------------------------------
    /**
     * 作物管理套装（1174，效果 106）。
     *   364342-364348  不是植物 → 「那必须在种下种子的地方使用。」
     *   364350-364356  `var_503 != 248` → 「那是成长途中的作物才能使用。」（枯萎/种子期都不行）
     *   364358-364364  `care <= 1` → 「看起来不需要再照料了。」（在扣 SP 之前）
     *   364366-364372  SP < 0 → 「想稍微休息一下…」+ snd 27
     *   364374-364378  天气：`var_65(17) < 3`（雨天）用 txtsetplantr 的 5 个选项，否则 txtsetplant
     *   364396 `var_58(52) -= 10` + snd 55
     *   364398-364470  5 种手法的消息（雨天/晴天两套文本）
     *   364472-364487  care 上限 50 → 减半；`species <= 45` 时 `species += 手法*10` 并给 300 栽培经验
     * @param {number} choice 1..5（对应菜单第几项）
     * @param {boolean} [rain] 强制天气（测试用）；省略时读 `var_65(17) < 3`
     */
    tend(g, x, y, choice, rain) {
      const p = g.player;
      const px = x === undefined ? p.x : x;
      const py = y === undefined ? p.y : y;
      const f = this.plantAt(g, px, py);
      if (!f) { g.log(TEXT.notPlantHere); return { ok: false, reason: 'no-plant' }; }
      const st = { id: f.id | 0, species: f.sub | 0, isField: this.isField(g, px, py), care: f.arg3 | 0 };

      // 364350：只有「成长期（248）」能用作物管理
      if ((st.id | 0) !== ST.GROWING) {
        g.log(TEXT.tendGrowOnly);
        return { ok: false, reason: 'not-growing' };
      }
      if ((st.care | 0) <= 1) { g.log(TEXT.noMore); return { ok: false, reason: 'care-low' }; }
      if ((p.get(52) | 0) < 0) {
        if (g.playSnd) { try { g.playSnd(27); } catch (e) { /* 无声卡 */ } }
        g.log(TEXT.tendTired);
        return { ok: false, reason: 'tired' };
      }

      const ch = limit(choice | 0, 1, 5);
      if (Elona.Status && Elona.Status.dmgsp) Elona.Status.dmgsp(p, 10);   // 364396
      if (g.playSnd) { try { g.playSnd(55); } catch (e) { /* 无声卡 */ } }
      const isRain = rain === undefined ? ((g.getV65(17) | 0) < 3) : !!rain;
      const set = isRain ? TEXT.tendRain : TEXT.tendDry;
      g.log(set[ch - 1]);                                                   // 364398-364470

      if ((st.care | 0) >= 50) st.care = 50;                              // 364472-364474
      st.care = idiv(st.care, 2);                                          // 364475
      if (st.care <= 1) { st.care = 1; g.log(TEXT.noMore); }               // 364476-364483
      // 364484-364487：种类 < 45 时按照料方式升种 + 栽培经验（每株只第一次给经验）
      if ((st.species | 0) <= 45) {
        st.species = (st.species | 0) + ch * 10;
        if (Elona.Stats && Elona.Stats.skillExp) Elona.Stats.skillExp(p, SKILL, p, 300, 0, 0, g);
      }
      Elona.MapFeat.write(g, px, py, st.id, TYPE_PLANT, st.species, st.care);
      return { ok: true, species: st.species, care: st.care, rain: isRain };
    },

    /** 作物管理菜单的 5 个选项（按天气切换文案，364374-364378 的 txtsetplant / txtsetplantr） */
    tendOptions(g) {
      const isRain = ((g && g.getV65 ? (g.getV65(17) | 0) : 0) < 3);
      return (isRain ? TEXT.tendOptRain : TEXT.tendOptDry).slice();
    },

    // ------------------------------------------------------------------
    // 施肥（364292-364334）
    // ------------------------------------------------------------------
    fertilize(g, x, y) {
      const p = g.player;
      const px = x === undefined ? p.x : x;
      const py = y === undefined ? p.y : y;
      // 364296：源码判定的是**玩家脚下**那一格是不是畑（`var_58(1,0)`），不是目标格
      if (!this.isField(g, p.x, p.y)) { g.log(TEXT.noFertilizeHere); return { ok: false, reason: 'not-field' }; }
      const f = this.plantAt(g, px, py);
      if (!f) { g.log(TEXT.notPlantHere); return { ok: false, reason: 'no-plant' }; }
      // 364304：只有成长期（248）能施肥；349 的「已成熟」分支因前一条已排除而不可达
      if ((f.id | 0) !== ST.GROWING) { g.log(TEXT.tendGrowOnly); return { ok: false, reason: 'not-growing' }; }
      Elona.MapFeat.write(g, px, py, ST.FERTILIZED, TYPE_PLANT, f.sub | 0, f.arg3 | 0);   // 364331
      g.log(TEXT.fertilized);                                                             // 364334
      if (g.effects && typeof g.effects.push === 'function') {                             // 364335 animeload 8
        const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
        g.effects.push({ kind: 'anime', t: now, id: 8, x: px, y: py, dur: 50 * 12 });
      }
      return { ok: true };
    },

    // ------------------------------------------------------------------
    // 库米罗妮宝玉（var_1302 == 31，364492-364534）
    // ------------------------------------------------------------------
    /**
     * 站在作物上使用「クミロミの活性化の宝玉」（682，效果 31）：
     *   没有植物（`var_503(1) != 29`）→ 拒绝（364495-364503）
     *   成熟（249 / 253）→ 拒绝（364505-364511）
     *   枯萎（250）→ 复苏到成长期 248（364513-364521）
     *   其余 → 成长一级（247→248→249，364523）
     * 冷却不在这里处理：`ibit(7)` 的通用冷却闸门在 `Game.itemCooldownGate`
     *   （348766-348798，`f[9]` 绝对时刻 / `f[27]` 时长 / `f[33]` 睡眠前置），
     *   且源码把它排在效果本体**之前**，所以用失败也会上冷却。
     * @returns {{ok:boolean, id?:number, reason?:string}}
     */
    reviveOrGrow(g, x, y, item) {
      const p = g.player;
      const px = x === undefined ? p.x : x;
      const py = y === undefined ? p.y : y;
      const f = this.plantAt(g, px, py);
      if (!f) { g.log(TEXT.notPlantHere); return { ok: false, reason: 'no-plant' }; }
      const id = f.id | 0;
      if (id === ST.RIPE || id === ST.FERTILIZED) {
        g.log(TEXT.grownFull);                        // 364509
        return { ok: false, reason: 'ripe' };
      }
      const st = { id, species: f.sub | 0, isField: this.isField(g, px, py), care: f.arg3 | 0 };
      if (id === ST.WITHERED) {                       // 364513-364519
        st.id = ST.GROWING;
        this.careCheck(g, p, st);
        g.log(TEXT.revived);
      } else {
        st.id = id + 1;                               // 364523-364527
        g.log(TEXT.grew);
      }
      Elona.MapFeat.write(g, px, py, st.id, TYPE_PLANT, st.species, st.care);
      // 364529 `animeload 8, 0` —— 在玩家所在格播第 8 号动画
      if (g.effects && typeof g.effects.push === 'function') {
        const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
        g.effects.push({ kind: 'anime', t: now, id: 8, x: px, y: py, dur: 50 * 12 });
      }
      void item;
      return { ok: true, id: st.id };
    },

    // ------------------------------------------------------------------
    // 堆肥箱（249018-249042）
    // ------------------------------------------------------------------
    /**
     * 进入农田时把堆肥箱上的可堆肥物品变成有机肥料（920）。
     *   堆肥箱 = 图块属性 `var_593(0) == 11`；
     *   可转化 = 食材材质（f[24]==35）或指定的食物/垃圾类物品 id；
     *   每次地图更新**只转化一个**（249029-249037 的 `break`）。
     * @returns {{converted:number, x?:number, y?:number}}
     */
    compostTick(g) {
      if (!g || !g.map || this.mapType(g) !== MAP_TYPE_FARM) return { converted: 0 };
      // 249021-249037 的 12 个可堆肥物品 id（与源码逐项一致）
      const TRASH = [43, 45, 51, 52, 220, 221, 222, 301, 330, 575, 704, 1115];
      const list = g.groundItems || [];
      const W = g.map.width | 0, H = g.map.height | 0;
      let converted = 0;
      const done = new Set();
      // 源码按格子双层循环（`repeat var_126(1) / repeat var_126(0)`），
      //   每个堆肥箱格各自 `break` 一次 —— 即「每个箱子每次刷新转化一个」。
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const cell = g.map.cell(x, y);
          if (!cell) continue;
          if ((g.map.attr(cell[0], 0) | 0) !== 11) continue;                 // 不是堆肥箱
          const key = y * 1000 + x;
          if (done.has(key)) continue;
          for (let i = 0; i < list.length; i++) {
            const it = list[i];
            if (!it || (it.f[0] | 0) <= 0) continue;
            if ((it.f[5] | 0) !== x || (it.f[6] | 0) !== y) continue;
            const ok = (it.f[24] | 0) === 35 || TRASH.indexOf(it.id | 0) >= 0;
            if (!ok) continue;
            it.f[0] = (it.f[0] | 0) - 1;                                     // 249032
            let fert = null;
            try { fert = Elona.ItemDB.createItem(FERTILIZER, 1); } catch (_) { fert = null; }
            if (fert) {
              fert.f[5] = x; fert.f[6] = y;
              if (g.pushGroundItem) g.pushGroundItem(fert);
              else list.push(fert);                                          // 249034
            }
            if ((it.f[0] | 0) <= 0) {
              const k = list.indexOf(it);
              if (k >= 0) list.splice(k, 1);
            }
            if (g.refreshGroundCell) g.refreshGroundCell(x, y);
            g.log('堆肥箱里积起了肥料。');
            converted++;
            done.add(key);
            break;                                                           // 每个箱子只转化一个
          }
        }
      }
      return { converted };
    },

    // ------------------------------------------------------------------
    // 野兽灾害（`var_1302 == 44` 的 `var_132(16, var_65(20)) == 103` 分支）
    // ------------------------------------------------------------------
    /**
     * 触发判定 —— 250 号段 249058（日付更新里）：
     *   `if ( rnd(var_82(180,0)+1) > 20 + var_82(180,0)/2 ) evadd 44`
     *   概率随栽培等级上升（作物多 → 引来野兽），栽培 0 时几乎不会发生。
     */
    raidChance(g) {
      const skill = (g && g.player && g.player.skill) ? (g.player.skill(SKILL) | 0) : 0;
      return g.rng.rnd(skill + 1) > 20 + idiv(skill, 2);
    },

    /**
     * 野兽灾害本体 —— **事件 44 的 103 分支，610933-610980**。
     *
     *   610933 `if ( var_132(16, var_65(20)) == 103 )`
     *   610934   `var_400 = limit(rnd((var_82(180,0)+1)/20+1), 1, 5)`      ← 只数 1..5
     *   610936   `flt calcobjlv((var_82(180,0)+1)/3+1), 2`                ← 等级 (栽培+1)/3+1
     *   610939   `fltn "wild"`                                            ← 只取 wild 标签
     *   610940   `characreate -1, var_60, -3, 0`                          ← 随机落点
     *   610941   `cbitmod 964`                                            ← 标记「灾害生成」
     *   610945 `if ( allitemfind(1099) != (-1) )`                          ← 带着くみろみぐるみ
     *   610947   `itemcreate -1, 421, …`                                  ← 最后一只脚下掉「アーティファクトの種」
     *   610949-610976 随机 4 句呢喃（「害獣…許さない」等）
     *   610977   `if ( var_581 > 16 ) dmghp var_581, 99999, -11`          ← 非队伍成员随即被击倒
     *
     * @returns {{count:number, monsters:Array<object>, seed:object|null, line:string|null}}
     */
    beastRaid(g) {
      const out = { count: 0, monsters: [], seed: null, line: null };
      if (!g || !g.player || !g.map || !Elona.CharaFactory) return out;
      const skill = g.player.skill ? (g.player.skill(SKILL) | 0) : 0;
      const n = limit(g.rng.rnd(idiv(skill + 1, 20) + 1), 1, 5);      // 610934
      const lv = idiv(skill + 1, 3) + 1;                              // 610936 calcobjlv
      for (let i = 0; i < n; i++) {
        let id = 0;
        try { id = Elona.CharaFactory.pick(g, lv, { tagName: 'wild' }); } catch (_) { id = 0; }
        if (!id) { try { id = Elona.CharaFactory.pick(g, lv, {}); } catch (_) { id = 0; } }
        if (!id) continue;
        let x = g.player.x, y = g.player.y;
        if (Elona.Encounter && Elona.Encounter.freeTile) {
          const spot = Elona.Encounter.freeTile(g);
          x = spot.x; y = spot.y;
        }
        try {
          const c = Elona.CharaFactory.create(g, id, lv, x, y);
          if (!c) continue;
          c.set(9, -3);                       // 灾害生成标记（249037 的 `var_58(9) == -3` 清理用）
          c.set(201, 30);
          if (Elona.Status && Elona.Status.cbitmod) Elona.Status.cbitmod(c, 964, 1);
          out.monsters.push(c);
          out.count++;
        } catch (_) { /* 单只失败不影响 */ }
      }
      if (out.count) g.log('田地被野兽糟蹋了！');
      // 610945-610979：带着「くみろみぐるみ」(1099) 时，最后一只会掉落神器之种
      if (out.count && this.holdingPlushie(g)) {
        const last = out.monsters[out.monsters.length - 1];
        let seed = null;
        try { seed = Elona.ItemDB.createItem(ARTIFACT_SEED, 1); } catch (_) { seed = null; }
        if (seed) {
          seed.f[5] = last.x | 0;
          seed.f[6] = last.y | 0;
          seed.f[17] = -1;                       // 610946 `var_99(17, var_579) = -1`（诅咒的铭器之种）
          if (g.groundItems) g.groundItems.push(seed);
          if (g.map && g.map.cell) {
            const cell = g.map.cell(seed.f[5], seed.f[6]);
            if (cell) cell[4] = 1;
          }
          out.seed = seed;
        }
        out.line = BEAST_LINES[g.rng.rnd(BEAST_LINES.length)] || null;
        if (out.line) g.log(out.line);
        if ((last.index | 0) > 16) {
          // 610977：非队伍成员（索引 > 16）随即被抹去
          last.hp = 0;
          last.set(0, 0);
          const cells = g.map && g.map.cells;
          if (cells && cells[last.y] && cells[last.y][last.x]) cells[last.y][last.x][1] = 0;
          out.count--;
        }
      }
      return out;
    },

    /** `allitemfind(1099)`：背包或脚下是否有くみろみぐるみ */
    holdingPlushie(g) {
      const has = (it) => it && (it.id | 0) === KUMIROMI_PLUSHIE && (it.f[0] | 0) > 0;
      if (g.player && g.player.inv && g.player.inv.some(has)) return true;
      if (g.groundItems && g.groundItems.some((it) => has(it)
        && (it.f[5] | 0) === (g.player.x | 0) && (it.f[6] | 0) === (g.player.y | 0))) return true;
      return false;
    },

    /** 绝对小时数（年 12 月 × 30 日 × 24 时），用于 renew 间隔判定 */
    absHour(g) {
      const V = (n) => (g && g.getV65 ? (g.getV65(n) | 0) : 0);
      return (((V(10) * 12 + (V(11) || 1) - 1) * 30) + ((V(12) || 1) - 1)) * 24 + V(13);
    },

    /**
     * `renew_major`（*label_2467）的间隔闸门。
     *   249265-249267：`var_132(16) == 31 | 103 | 105` 时 `var_126(3) = now + 120`，
     *   即牧场 / 农田 / 收容所每 120 小时（5 天）刷新一次。
     * @param {string} key 地图标识（同一张农田各自计时）
     * @returns {boolean} 本次是否该刷新
     */
    renewDue(g, key, hours) {
      if (!g) return false;
      const span = hours === undefined ? 120 : (hours | 0);
      const now = this.absHour(g);
      if (!g.farmRenew) g.farmRenew = {};
      const last = g.farmRenew[key] | 0;
      // 首次进入（last == 0）也要刷新一次 —— 源码 var_126(3) 初值 0（237958）
      if (last && now - last < span) return false;
      g.farmRenew[key] = now || 1;
      return true;
    },

    // ------------------------------------------------------------------
    // 收获（*label_3023 / *label_3025）
    // ------------------------------------------------------------------
    /**
     * @returns {{ok:boolean, items?:Array, message?:string, removed?:boolean}}
     */
    harvest(g, x, y) {
      const p = g.player;
      const px = x === undefined ? p.x : x;
      const py = y === undefined ? p.y : y;
      const f = this.plantAt(g, px, py);
      if (!f) { g.log(TEXT.noPlant); return { ok: false, reason: 'no-plant' }; }
      if ((f.id | 0) < ST.RIPE) { g.log('还没有成熟。'); return { ok: false, reason: 'not-ripe' }; }

      const R = (n) => g.rng.rnd(Math.max(1, n | 0));
      const species = f.sub | 0;
      const grp = species % 10;                          // `var_503(2) \ 10` = 取余
      const field = this.isField(g, px, py);

      // 【注记】365009-365046 的难度判定属于**再生**（*label_3023），
      //   源码调用顺序是 `gosub *label_3025`（产物）→ `gosub *label_3023`（再生/枯死），
      //   所以产物先生成、再判定植株是否消失（神器种也照样出产）。
      const skill = p.skill(SKILL) | 0;

      // 365090-365496：按 组 × 季节 选产物（*label_3025，先于再生判定）
      const tbl = this.table() || {};
      const base = (tbl.groupBase && tbl.groupBase[String(grp)]) || 0;
      const month = g.getV65(11) | 0;
      const season = this.seasonOf(month);
      const gd = tbl.groups && tbl.groups[String(grp)];
      const sd = gd && gd.seasons && gd.seasons[season];
      let prodId = 0;
      let category = 0;
      let quality = 0;
      let rareHit = false;
      if (gd) {
        // 覆盖表：`var_503(2) == X + 组基` → X = 种类 - 组基（作物管理的 5 种手法 = +10..+50）
        const over = Object.assign({}, gd.over || {}, (sd && sd.over) || {});
        const key = String(species - base);
        if (over[key] !== undefined) prodId = over[key];
        else if (sd && sd.list && tbl.lists && tbl.lists[sd.list]) {
          const list = tbl.lists[sd.list];
          prodId = list[R(list.length)];
        }
        if (sd && sd.rare && R(sd.rare.chance) === 0) { prodId = sd.rare.id; rareHit = true; }
        if (sd && sd.category) category = sd.category;
        if (gd.category) category = gd.category;
        if (gd.quality) quality = gd.quality;
      }

      const items = [];
      let it = null;
      try {
        if (prodId) {
          it = Elona.ItemDB.createItem(prodId, 1);
          it.genLevel = idiv(skill + 1, 2) + 15;                    // 365095 flt
        } else {
          // 产物 id 为 0 → 按类别随机（原版 itemcreate 用 var_639 / var_638 类别）
          it = Elona.ItemDB.create(g, {
            t639: category, level: idiv(skill + 1, 2) + 15, fix: 2, container: 0,
          });
        }
      } catch (e) { it = null; }

      // 365498-365510：**作物加值**（写 f[20]，不是数量）
      //   管理过（种类 > 45）→ +3；栽培等级 → +0..7；施过有机肥料（253）→ +5（合计上限 +15）
      // 365498 `if (var_2601 != 0)`：只有 蔬菜(6)/水果(7)/迷物(9) 的**普通产物**才有加值；
      //   迷物的第 5 手法（随机食物）与稀有产物（以太抗体药 559）在源码里把 var_2601 归 0。
      const noValue = (grp !== 6 && grp !== 7 && grp !== 9)
        || (grp === 9 && (species - base) === 50) || rareHit;
      let value = 0;
      if (it) {
        // 365175-365186 等：名器组（`sub % 10 == 0`）的产物 `var_641 = 4`（奇迹品质）。
        //   品质写在 f[4]，`genFix` 只是给后续 `ItemDB.create` 的提示，不能替代实物字段。
        if (quality) { it.f[4] = quality | 0; it.genFix = quality; }
        if (noValue) value = 0;
        else {
          if ((species | 0) > 45) value += 3;
          value += limit(R(idiv(skill + 1, 20) + 2), 0, 7);
          if ((f.id | 0) === ST.FERTILIZED) value += 5;
        }
        it.f[20] = (it.f[20] | 0) + value;
        if (Elona.ItemDB && Elona.ItemDB.stack) {
          p.inv.push(it);
          Elona.ItemDB.stack(p, p.inv.length - 1);
        }
        items.push(it);
        const nm = Elona.ItemDB.instanceName(it);
        g.log(`${TEXT.harvested} ${nm}${value ? `（加值 +${value}）` : ''}。`);   // 365087
      }
      // 365092：收获经验
      if (Elona.Stats && Elona.Stats.skillExp) Elona.Stats.skillExp(p, SKILL, p, 300, 0, 0, g);

      // 365009-365078：再生判定（*label_3023）—— 成功则原地重新种下新芽
      const rg = this.regrowCheck(g, px, py, { species, field });
      // 365185 / 605105-605124：名器组收获写 `var_1231 = (地图 != 35)` → 回合末自动保存。
      if (grp === 0 && (g.getV65(20) | 0) !== 35) g.autoSavePending = true;
      return { ok: true, items, value, regrown: !!rg.regrown, productId: prodId, category };
    },

    /**
     * 站在作物格上按 g —— *label_2819 的**植物分支**（295891-295948）。
     *   295891 `if (var_704(玩家x, 玩家y, 6) != 0)`
     *   295893 `cell_itemoncell` → `stat` = 该格物品数，只有 `stat == 0` 才继续
     *   295896 `if (var_503(1) == 29)`（植物特性）且 `var_65(20) != 35`（不是自宅）
     *     `id < 249`（刚种下 / 成长中）→「芽を摘み取った。」+ `var_704(..,6) = 0`
     *     `id == 250`（枯萎）        →「枯れた草を摘み取った。」+ 清特性
     *     `inv_getspace(0) == 0`     →「バックパックが一杯だ。」（不消耗回合并可重试）
     *     `var_65(250+23)==1 且 inv_sum(0) > 20` → 同样判满（异常状态限制 20 件）
     *     其余（249 成熟 / 253 施肥成熟）→ `gosub *label_3025`（选产物）+ `*label_3023`（再生）
     *
     * @returns {object|null} null = 脚下不是作物（调用方继续走普通拾取流程）
     */
    gatherAt(g, x, y) {
      const p = g.player;
      const px = x === undefined ? p.x : x;
      const py = y === undefined ? p.y : y;
      const f = this.plantAt(g, px, py);
      if (!f) return null;
      // 295892 / 295897：自宅地图（var_65(20) == 35）不走作物分支
      if ((g.getV65(20) | 0) === 35) return null;
      const id = f.id | 0;
      if (id < ST.RIPE) {                                  // 247 / 248
        g.log('你掐掉了幼苗。');                             // 295902
        Elona.MapFeat.clear(g, px, py);                     // 295904
        g.endTurn();
        return { ok: true, action: 'nip', removed: true };
      }
      if (id === ST.WITHERED) {                             // 250
        g.log('你掐掉了枯萎的植物。');                        // 295911
        Elona.MapFeat.clear(g, px, py);                      // 295913
        g.endTurn();
        return { ok: true, action: 'nip-dead', removed: true };
      }
      if (this.invSpace(p, g) <= 0) {                        // 295916-295935
        g.log('背包满了。');
        return { ok: false, reason: 'inv-full' };
      }
      const r = this.harvest(g, px, py);                     // 295936 / 295943
      if (r && r.ok) {
        // 295944-295945：种类组 0（神器种）收后清 var_1231 —— 本项目无该变量
        g.endTurn();
      }
      return r;
    },

    /** `inv_getspace(0)`：空背包格数（与 core/fishing.js 的实现一致） */
    invSpace(c, g) {
      if (Elona.Fishing && Elona.Fishing.invSpace) return Elona.Fishing.invSpace(c, g);
      if (!c || !c.inv) return 0;
      let used = 0;
      for (const it of c.inv) { if (it && (it.f[0] | 0) > 0) used++; }
      if (g && c === g.player && ((g.getV65(273) | 0) === 1) && used > 20) return 0;
      return Math.max(0, 200 - used);
    },

    /**
     * 收获后的再生判定（*label_3023，365009-365078）。
     *   var_400 = 15 /（组 1：25、2：30、8：40、9：35）
     *   非农田 ×4、农田 ÷2、天气差（var_65(17) < 3）×4/3
     *   持「轮回剪」1012 → 随机失败线 -100
     *   失败（技能 < rnd(diff+1) 或 rnd(200) < diff - bonus）或神器种（组 0）→ 植株消失
     *   成功 → 种类回到组基、状态回到「刚种下」、重算 care
     * @returns {{regrown:boolean, cleared?:boolean, care?:number}}
     */
    regrowCheck(g, x, y, st) {
      const R = (n) => g.rng.rnd(Math.max(1, n | 0));
      const p = g.player;
      const species = st.species | 0;
      const grp = species % 10;                          // `var_503(2) \ 10` = 取余
      const field = st.field === undefined ? this.isField(g, x, y) : !!st.field;
      let diff = 15;                                     // 365010-365022
      if (grp === 1) diff = 25;
      if (grp === 2) diff = 30;
      if (grp === 8) diff = 40;
      if (grp === 9) diff = 35;
      if (!field) diff *= 4;                             // 365023-365028
      else diff = idiv(diff, 2);
      if ((g.getV65(17) | 0) < 3) diff = idiv(diff * 4, 3);
      let cut = 0;                                       // 365032-365038：轮回剪 1012
      if (p.inv && p.inv.some((it) => it && (it.f[0] | 0) > 0 && (it.id | 0) === 1012)) cut = 100;
      const skill = p.skill(SKILL) | 0;
      const fail = (skill < R(diff + 1)) || (R(200) < diff - cut) || grp === 0;   // 365039
      if (fail || this.mapType(g) !== MAP_TYPE_FARM) {   // 365040-365046
        if (Elona.MapFeat.clear) Elona.MapFeat.clear(g, x, y);
        else Elona.MapFeat.write(g, x, y, 0, 0, 0, 0);
        return { regrown: false, cleared: true };
      }
      // 365047-365071
      const tbl = this.table() || {};
      const base = (tbl.groupBase && tbl.groupBase[String(grp)]) || 0;
      const nt = { id: ST.PLANTED, species: base, isField: field, care: 0 };
      this.careCheck(g, p, nt);
      Elona.MapFeat.write(g, x, y, nt.id, TYPE_PLANT, nt.species, nt.care);
      g.log('新芽冒了出来！');                            // 365076
      return { regrown: true, care: nt.care, species: base };
    },

    /** 月份 → 季节（365103-365148 / 365292 等） */
    seasonOf(month) {
      if (month >= 3 && month <= 5) return 'spring';
      if (month >= 6 && month <= 8) return 'summer';
      if (month >= 9 && month <= 11) return 'autumn';
      return 'winter';           // 12 月与 1..2 月
    },
  };

  Elona.Farm = Farm;
  Elona.Farm.TYPE_PLANT = TYPE_PLANT;
  Elona.Farm.STAGES = ST;
  Elona.Farm.FERTILIZER = FERTILIZER;
  Elona.Farm.JEWEL = JEWEL;
  Elona.Farm.KUMIROMI_PLUSHIE = KUMIROMI_PLUSHIE;
  Elona.Farm.ARTIFACT_SEED = ARTIFACT_SEED;
  Elona.Farm.BEAST_LINES = BEAST_LINES;
  Elona.Farm.TEXT = TEXT;
})(window);
