'use strict';
/**
 * 世界地图 site 表（core/sites.js）—— 原版 var_132 的静态数据源
 *
 * 【为什么需要它】
 * `var_132(16, mapId)`（地图类型）散落在全代码 2975 处引用里，之前各处只能按
 * 地图名字猜（farm.js / ranch.js / fishing.js 各写一份），既不可靠也不好维护。
 *
 * 【源码依据】
 *   `*label_2474`（249783-251301）：93 条固定 site 的定义（var_400 = siteId 后跟
 *       var_132(字段, var_400) = 值）
 *   `#defcfunc mapfile`（11977-12110）：类型 + 层数 → 地图文件名
 *   `#defcfunc mapname`（12111-12473）：类型 → 名称（jp/en）
 *   世界地图本体（249618-249649）：map_update 里的 map_initcustom "ntyris" 等
 *
 * 由 tools/extract_world_sites.py 机械提取为 data/tables/world_sites.json。
 *
 * 【字段含义】见 FIELD_NAMES（从使用点归纳）
 *   0=kind 1=x 2=y 3=width 4=height 9=weight 10=maxLevel 15=featFile
 *   16=type 17=minLevel 30=worldId，其余为标志位
 */
(function (global) {
  const Elona = global.Elona = global.Elona || {};

  // HSP 的 `/` 对整数是截断除法（`cnt / 100`），对应这里的 idiv
  const idiv = (a, b) => (b === 0 ? 0 : ((a / b) | 0));

  const MAP_TYPE_FARM = 103;      // 232878 / 365043
  const MAP_TYPE_RANCH = 31;      // 232890 / 236217
  const MAP_TYPE_MUSEUM = 101;
  const MAP_TYPE_SHOP = 102;
  const MAP_TYPE_STORAGE = 104;
  const MAP_TYPE_CAMP = 105;
  const MAP_TYPE_HOME = 7;
  const MAP_TYPE_SHELTER = 30;

  /**
   * `mapname(id, 1)` 里 var_121(1) 的专用句子（12111-12473，中文取自汉化文本）。
   * 未列出的地图走 mapDesc() 的通用句式「这里有◯◯。」/「◯◯的入口（危险度约 N 层）。」。
   */
  const MAP_DESC = {
    5: '你看见了韦尔尼斯。这座矿业城镇充满生机。',
    11: '你看见了卡普尔港。港口因商船而热闹非凡。',
    12: '你看见了尤温村。令人怀念的泥土气息扑面而来。',
    14: '德尔菲就在这里。空气中飘着危险的气息。',
    15: '帕尔米亚的都城就在眼前。整座城市被高墙环绕。',
    3: '莱西马斯的洞窟就在那里。你能感到命运的脉动。',
    42: '这里到底是什么地方……？',
    10: '能看见鲁米埃斯特的墓所。四周一片寂静……',
    20: '这里有寺院。神圣的气氛弥漫四周。',
    21: '这里有一座奇妙的建筑。',
    33: '诺耶尔村就在眼前。孩子们的笑声传来。',
    36: '能看见鲁米埃斯特的都城。水声潺潺。',
    41: '有一座牢狱。入口被紧紧封住。',
    66: '有一座牢狱。入口被紧紧封住。',
    7: '这是你的家。',
    39: '这是你的地牢。',
    92: '能看见扎伊尔的街道。这里冷冷清清。',
    94: '像是有座城市。你感到一种诡异的气氛。',
    95: '能看到通往山谷深处的路。',
    96: '能看到通往山谷深处的路。',
    71: '森林深处有神秘的遗迹。',
    72: '山间有座图书馆。门上写着「伊尔瓦神立图书馆」。',
    73: '巨大的飞空艇周围围着许多魔法师。',
    74: '湖中央的黑暗中透出微弱的光。',
    75: '沙漠中矗立着一座塔，塔顶摇曳不定。',
  };

  /**
   * 玩家自建建筑（kind 5）的地图文件 —— 源码 `map_init` 的类型分派（238053-238145）：
   *   `if ( var_132(16, var_65(20)) == 101 ) { map_initcustom "museum_1" ... }`
   * 注意原版是按 **site 类型**（var_132(16)）而不是 var_132(15) 的地图 id 决定的。
   */
  const ESTATE_MAP_FILES = {
    101: 'museum_1',   // 博物館
    102: 'shop_1',     // 店
    103: 'crop_1',     // 畑
    104: 'storage_1',  // 倉庫
    105: 'camp',       // 収容所
    31: 'ranch_1',     // 牧場
    39: 'dungeon1',    // ダンジョン
    100: '2nouti',     // 廃モンスター牧場
  };

  /**
   * 建筑蓝图 → var_132(15, id)（232859-232909 的逐条赋值）→ 建筑类型。
   * `var_132(15)` 是「地图 id」，原版 map_init 用的是 `var_132(16)`（类型）。
   */
  const ESTATE_MAP_IDS = {
    151: 101, 161: 105, 150: 102, 152: 103,
    153: 104, 154: 31, 138: 39, 142: 100,
  };

  // kind（var_132(0)）→ 语义（12433-12458 的 20..27 是迷宫外形，用于名字后缀）
  const KIND = {
    0: 'none', 1: 'land', 2: 'gate', 3: 'city', 4: 'wild',
    5: 'home', 6: 'canyon', 7: 'site',
    20: 'nefia', 21: 'nefia', 22: 'nefia', 23: 'nefia',
    24: 'nefia', 25: 'nefia', 26: 'nefia', 27: 'nefia',
  };

  let data = null;
  // 0-FA：运行时随机地城站点（槽位 450..499，*label_2469 / *label_2475）。
  // 由 core/randdungeon.js 写入 g.randSites；这里把它与静态表合并成同一个 var_132 视图。
  let dynamic = null;

  /** 绑定当前游戏实例（新游戏 / 读档 / 每次随机地城生成前调用） */
  function bindGame(g) {
    if (!g) return;
    if (!g.randSites) g.randSites = {};
    dynamic = g.randSites;
  }

  /** 动态站点表（未显式绑定时退回全局 game 实例） */
  function dynamicTable(g) {
    if (g && g.randSites) return g.randSites;
    if (dynamic) return dynamic;
    const game = Elona.game;
    return (game && game.randSites) || null;
  }

  /**
   * 0-FF：玩家自建地产（槽位 300..449，`g.propertySites`）。
   *   源码里地产与随机地城写在**同一张 var_132 表**上（只是槽位段不同），
   *   所以这里也把它并进同一个「登记表」视图，`mapname()` / `cell_featset`
   *   对应的名字与入口格才能一并生效。
   *   注意：**不能**直接塞进 `g.randSites` —— `RandDungeon.onEnterWorld` 换大陆时
   *   会清空该表的全部键，玩家的田地会被一起抹掉。
   */
  function propertyTable(g) {
    if (g && g.propertySites) return g.propertySites;
    const game = Elona.game;
    return (game && game.propertySites) || null;
  }

  function dynamicList(g) {
    const d = dynamicTable(g);
    if (!d) return [];
    const out = [];
    for (const k of Object.keys(d)) if (d[k] && d[k].fields) out.push(d[k]);
    // 0-FF：玩家地产（300..449）与随机地城（450..499）同表不同段，合并成一览
    const p = propertyTable(g);
    if (p) {
      for (const k of Object.keys(p)) {
        const s = p[k];
        if (s && s.fields && !d[k]) out.push(s);
      }
    }
    return out;
  }

  /** var_132(id) 记录：动态站点 → 玩家地产 → 静态表 */
  function record(mapId, g) {
    const id = String(mapId | 0);
    const d = dynamicTable(g);
    const hit = d && d[id];
    if (hit) return hit;
    const p = propertyTable(g);
    if (p && p[id]) return p[id];
    const t = table();
    if (!t) return null;
    return t.sites[String(mapId | 0)] || null;
  }

  /**
   * 0-L0 / A43：`var_132(col, row)` 运行时表（`dim var_132, 40, 500`，start.hsp 237966-237972）。
   *
   * 原版在 `map_init` 里把这张表逐列抄进地图头：
   *   var_126(2)=var_132(4)、var_126(12)=var_132(18)、var_126(6)=var_132(0)、
   *   var_126(9)=var_132(9)、var_126(7)=var_132(11)、var_126(8)=var_132(12)、
   *   var_126(14)=var_132(21)；另有 249783 起的 93 条静态 site 定义、
   *   *label_2469 的 450..499 随机地城、300..449 玩家地产共用同一张表。
   *
   * 项目此前只暴露了 col=16（`g.v132[row]`），其余列散落在 g.arenaData /
   * g.dungeon* 等专用字段里，按 col 读取的源码规则（如 7005-7017 的 kind 判定、
   * 237970 的回合消耗）没有统一入口。这里补上 40×500 的读写接口，优先级：
   *   ① 运行时覆盖 `g.v132Fields[row][col]`（本批次新增，随存档一起保存）
   *   ② 旧覆盖 `g.v132[row]`（只代表 col=16，保持兼容）
   *   ③ 动态站点 / 玩家地产 / 静态 site 表的 `fields[col]`
   *   ④ 0
   */
  // 列数按源码 40；行数原版是 500，但本项目把玩家地产、动态地城之外的
  // 临时地图 id（曾出现 700+）也存在同一张表里，故不对 row 设硬上限。
  const MAX_COL = 40, MAX_ROW = 500;

  function runtimeRows(g, create) {
    const gg = g || Elona.game;
    if (!gg) return null;
    if (!gg.v132Fields) {
      if (!create) return null;
      gg.v132Fields = Object.create(null);
    }
    return gg.v132Fields;
  }

  /** 该 (col,row) 是否有显式的运行时覆盖（值为 0 也算「有」，用于屏蔽静态表） */
  function hasRuntime(col, row, g) {
    const gg = g || Elona.game;
    const rows = runtimeRows(gg, false);
    const slot = rows && rows[String(row | 0)];
    if (slot && Object.prototype.hasOwnProperty.call(slot, String(col | 0))) return true;
    return (col | 0) === 16 && !!(gg && gg.v132
      && gg.v132[String(row | 0)] !== undefined);
  }

  /** var_132(col,row) 通用读取 */
  function field(col, row, g) {
    const c = col | 0, r = row | 0;
    if (c < 0 || c >= MAX_COL || r < 0) return 0;
    const gg = g || Elona.game;
    const rows = runtimeRows(gg, false);
    const slot = rows && rows[String(r)];
    if (slot && Object.prototype.hasOwnProperty.call(slot, String(c))) {
      return slot[String(c)] | 0;
    }
    if (c === 16 && gg && gg.v132 && gg.v132[String(r)] !== undefined) {
      return gg.v132[String(r)] | 0;
    }
    const rec = record(r, gg);
    if (rec && rec.fields && rec.fields[String(c)] !== undefined) {
      return rec.fields[String(c)] | 0;
    }
    return 0;
  }

  /** var_132(col,row) = value；col=16 时同步旧覆盖，保证既有模块仍看得见 */
  function setField(col, row, value, g) {
    const c = col | 0, r = row | 0, v = value | 0;
    const gg = g || Elona.game;
    if (!gg || c < 0 || c >= MAX_COL || r < 0) return 0;
    const rows = runtimeRows(gg, true);
    const key = String(r);
    if (!rows[key]) rows[key] = Object.create(null);
    rows[key][String(c)] = v;
    if (c === 16) {
      gg.v132 = gg.v132 || {};
      gg.v132[key] = v;
    }
    return v;
  }

  function table() {
    if (data) return data;
    if (Elona.Data && Elona.Data.tableSync) {
      try { data = Elona.Data.tableSync('world_sites'); } catch (e) { data = null; }
    }
    return data;
  }

  const Sites = {
    MAP_TYPE_FARM, MAP_TYPE_RANCH, MAP_TYPE_MUSEUM, MAP_TYPE_SHOP,
    MAP_TYPE_STORAGE, MAP_TYPE_CAMP, MAP_TYPE_HOME, MAP_TYPE_SHELTER,
    KIND,

    /** 0-FA：绑定运行时站点表 g.randSites（随机地城槽位 450..499） */
    bindGame,

    /** 同步读取动态站点列表（渲染 / 控制台用） */
    dynamicList(g) { return dynamicList(g); },

    async load() {
      if (data) return data;
      if (Elona.Data) {
        try { data = await Elona.Data.table('world_sites'); } catch (e) { data = null; }
      }
      return data;
    },

    /** 表是否已就绪（同步路径调用前应确认） */
    ready() { return !!table(); },

    /** site 记录（含 mapFile / nameJp / nameEn / fields）；0-FA 起也含动态随机地城 */
    get(mapId, g) {
      return record(mapId | 0, g);
    },

    /** 0-Z0：var_132 表本体（world_sites.json 的 .sites）。Towns.syncFromSites 用来
     *  整体重建城镇列表 —— fields[0]==3 的据点即城镇（*label_2474 249783-251301）。 */
    all() {
      const t = table();
      return (t && t.sites) || null;
    },

    /** var_132(16, mapId)：0-L0 起走统一运行时表（含动态站点与显式覆盖） */
    rawType(mapId, g) { return field(16, mapId, g); },

    /** var_132(col,row) 通用读写（A43 / 0-L0） */
    field, setField, hasRuntime, MAX_COL, MAX_ROW,

    /**
     * 地图类型。优先运行时覆盖（玩家地产），其次 site 表，最后按名字兜底。
     * @param {object} [g] 游戏对象（读 g.v132 运行时覆盖）
     * @param {number} mapId
     * @param {object} [opts] { mapType, mapName }
     */
    typeOf(mapId, opts, g) {
      const o = opts || {};
      if (o.mapType) return o.mapType | 0;
      // 0-L0：运行时覆盖（含显式 0）优先于 site 表，等价于 var_132(16,mapId) 被改写后
      // 原版后续读到的值；旧代码只认 g.v132，动态站点/地产的覆盖会漏掉。
      if (hasRuntime(16, mapId, g)) return field(16, mapId, g) | 0;
      const t = this.get(mapId, g);
      if (t && (t.fields[16] | 0)) return t.fields[16] | 0;
      // site 表里没有（或该条 type 为 0，如 site 0 这个占位）→ 按地图名兜底
      if (o.mapName) {
        const guess = this.typeByName(o.mapName);
        if (guess) return guess;
      }
      return 0;
    },

    /** 按地图文件名推断类型（site 表没有的临时地图） */
    typeByName(name) {
      const t = table();
      const n = String(name || '').toLowerCase();
      if (!n) return 0;
      const rows = (t && t.nameToType) || [];
      let best = 0, bestLen = 0;
      for (const row of rows) {
        const p = String(row.prefix).toLowerCase();
        if (p && n.startsWith(p) && p.length > bestLen) { best = row.type | 0; bestLen = p.length; }
      }
      return best;
    },

    /** mapfile()：mapId + 层数 → 地图文件名 */
    fileOf(mapId, level) {
      // 245601-245609：map_init 在 var_65(20)==67 时 map_initcustom "Doujyou"。
      // world_sites 的 mapFile 表没有 67 的条目（会退回 site.mapFile='vernis'），这里补上。
      if ((mapId | 0) === 67) return 'doujyou';
      // 238611-238612：地图 21（アクリ・テオラ / Cyber Dome）在 map_init 里显式
      //   `map_initcustom "cyberdome"`；world_sites 的 mapFile 表没有 21，会退回 vernis。
      if ((mapId | 0) === 21) return 'cyberdome';
      // 238647-238648：拉娜（地图 25，type 25）在 map_init 里显式
      //   `map_initcustom "highmountain"`；mapfile(25) 没有分支会退回 vernis。
      if ((mapId | 0) === 25) return 'highmountain';
      // 238547-238563：地图 34（ミラル工房）在 map_init 里 `map_initcustom "smith0"`。
      //   world_sites 的 mapFile 表没有 34 的条目，会退回 site.mapFile='vernis'，
      //   于是「米拉尔与加洛克工房」进图后会变成韦尔尼斯。
      if ((mapId | 0) === 34) return 'smith0';
      // 244198：地图 82（10dwa，伊尔玛与萨利的隐秘工房）在 map_init 里
      //   `map_initcustom "10dwa"`；world_sites 的 mapFile 没有 82 → 退回 vernis，
      //   玩家从大地图进工房会落到韦尔尼斯，艾露玛/工房对话永远看不到。
      if ((mapId | 0) === 82) return '10dwa';
      // 以下类型同样不在 mapfile() 的分支里，但 map_init 有显式 map_initcustom：
      //   240681 地图 3（レシマス）→ lesimas_1
      //   240726 地图 49（レーメイド）→ 114 层 chaos / 其余 Rehmido_1
      //   245610 地图 65（古代庭園）→ yamaniwa
      //   241480 地图 92（ザイール）→ zaile
      if ((mapId | 0) === 3) return 'lesimas_1';
      if ((mapId | 0) === 49) return ((level | 0) === 114) ? 'chaos' : 'Rehmido_1';
      if ((mapId | 0) === 65) return 'yamaniwa';
      if ((mapId | 0) === 92) return 'zaile';
      // 0-Z★：北提里斯（world 4）的一批 map_initcustom 固定图 —— 它们的 site 类型
      //   在 mapfile() 里没有分支（world_sites 的 mapFile 表也查不到），此前 fileOf()
      //   会退回 site.mapFile='vernis'，玩家从大地图进这些地点会直接落到韦尔尼斯。
      //   逐个按 start.hsp 的 `map_initcustom "…"` 补上：
      if ((mapId | 0) === 10) return 'grave_1';            // 238186-238187 ルミエスト墓所
      if ((mapId | 0) === 20) return 'shrine_1';           // 238216-238217 众神休战地
      if ((mapId | 0) === 22 || (mapId | 0) === 23 || (mapId | 0) === 24) {
        return 'god';                                      // 238817-238833 三座混沌之城
      }
      if ((mapId | 0) === 29) return 'sister';             // 238587-238588 妹妹馆
      // 238347-238349：提里斯关所 43（北）/ 45（南）共用 station-nt1
      if ((mapId | 0) === 43 || (mapId | 0) === 45) return 'station-nt1';
      if ((mapId | 0) === 84) return 'shoten';             // 238565-238566 魔女居所
      if ((mapId | 0) === 93) return 'proud';              // 238576-238577 恶魔岬
      // 243697-243848：阳牢之塔 75 —— `var_65(22)==1` 时 `map_initcustom "3sazin"`，
      //   60 层（绿洲度假地）时 `map_initcustom "4sazin"`。world_sites 的 mapFile
      //   表里没有 75，缺这条映射会退回 site.mapFile='vernis'，玩家从大地图进塔
      //   会落到韦尔尼斯，第三章的拉谢尔 / 西纳阿 / 卡加多三名委托 NPC 全部不可达。
      if ((mapId | 0) === 75) return ((level | 0) >= 60) ? '4sazin' : '3sazin';
      // 244370-244382：星渡收获船 83 —— 140 层 `map_initcustom "sqSpace"`，
      //   141 层 `map_initcustom "sqSpace2"`。同样缺映射会退回 vernis，
      //   导致「遥远的星之海」的任务地城（收获船二层）根本进不去。
      if ((mapId | 0) === 83) return ((level | 0) >= 141) ? 'sqSpace2' : 'sqSpace';
      // 244356-244369：塞尔塔火山 78 —— 160 层 `map_initcustom "kazan"`、
      //   161 层 `map_initcustom "kazan2"`。它是 kind 20 的「地城型」site，
      //   但**不是随机地城**：创焰龙『凡赛斯达』(659) 就摆在 kazan2 的 (8,6)。
      //   若按随机地城处理，龙永远不会出现，第三章「火焰燃尽之时」无法完成。
      if ((mapId | 0) === 78) return ((level | 0) >= 161) ? 'kazan2' : 'kazan';
      // 242665-243608：阿穆尔暗笼 74（魂之限）—— 原版是 60 层固定图，不是随机地城。
      //   1 层 3haka（入口，637 与村民）→ 2 层 3haka2（迷宫口）→ 之后每 10 层一组，
      //   组内按 `var_65(22)` 的个位分四条路：
      //     个位 0 → meiq10G（主路）  1 → meiq11G（侧路 A）
      //     个位 2 → meiq12G（侧路 B）6 → meiq16G（侧路 C）
      //   G 是十位（1..6），例如 20 → meiq102、36 → meiq163、60 → meiq106（最深层）。
      //   这些层的楼梯 sub 已经写在 maps/*.json 的 feat 里，映射对了就能逐层走通。
      if ((mapId | 0) === 74) {
        const lv = level | 0;
        if (lv === 1) return '3haka';
        if (lv === 2) return '3haka2';
        const g = Math.floor(lv / 10), r = lv % 10;
        if (g >= 1 && g <= 6) {
          if (r === 0) return 'meiq10' + g;
          if (r === 1) return 'meiq11' + g;
          if (r === 2) return 'meiq12' + g;
          if (r === 6) return 'meiq16' + g;
        }
        return 'meiq101';
      }
      // 238204-238215：牢狱 41 / 66 → jail1（map_init 里没有任何 characreate，
      //   但缺映射时会退回 vernis；本项目尚未实装入狱流程，先补上以免将来进错图）
      if ((mapId | 0) === 41 || (mapId | 0) === 66) return 'jail1';
      // 0-Z★：南提里斯与其它世界的固定图（同样不在 mapfile() 分支里，缺映射 → vernis）
      if ((mapId | 0) === 46) return 'inn1';              // 238481-238482 烟与烟斗亭
      if ((mapId | 0) === 86) return 'shrine_2';          // 241845-241846 众神旧战场
      if ((mapId | 0) === 94) return 'sebi';              // 241378-241379 塞比
      if ((mapId | 0) === 95) return 'ras_south';         // 241676-241677 拉斯基利斯谷·南
      // 241552-241675：拉斯基利斯谷·西 —— `var_65(22)` 1 → ras0，2..9 → ras02..ras09
      if ((mapId | 0) === 96) {
        const lv = level | 0;
        return (lv >= 2 && lv <= 9) ? ('ras0' + lv) : 'ras0';
      }
      // 238382-238386：冒险研讨班 —— `var_65(22) == 1` 是大厅（semi1），
      //   2..5 才是教室（semi2）。mapFile 表把 default 写成 semi2，导致从大地图
      //   直入研讨班时会进成教室，这里按 var_65(22) 取值显式纠正。
      if ((mapId | 0) === 87) {
        const lv = level | 0;
        return (lv >= 2 && lv <= 5) ? 'semi2' : 'semi1';
      }
      const t = table();
      const type = this.rawType(mapId);
      const mf = t && t.mapFile;
      if (mf) {
        const row = mf[String(type)];
        if (row) {
          if (level !== undefined && level !== null && row.level) {
            const hit = row.level[String(level | 0)];
            if (hit) return hit;
          }
          if (row.default) return row.default;
        }
      }
      // 玩家自建建筑：var_132(15) 的地图 id → map_initcustom 的文件名（238053-238145）
      const estType = ESTATE_MAP_IDS[mapId | 0];
      if (estType && ESTATE_MAP_FILES[estType]) return ESTATE_MAP_FILES[estType];
      const s = this.get(mapId);
      if (s && s.mapFile) return s.mapFile;
      return (mf && mf._default) || 'vernis';
    },

    /** 建筑类型（var_132(16)）→ 地图文件名（238053-238145） */
    estateFile(type) {
      return ESTATE_MAP_FILES[type | 0] || '';
    },

    /**
     * mapname()：名称（mapId 也可能是直接用类型号，如 103）
     * 0-FF：玩家地产（槽位 300..449）走 `site.nameJp / nameEn`，
     *   它没有 mapName 表项时按 `var_132(16)` 的类型名回转（103 → 农田 / 31 → 牧场）。
     */
    nameOf(mapId, lang, g) {
      const rec = record(mapId | 0, g);
      // 0-FA：随机地城用源码 mapname() 的前缀+后缀（中文），不落在静态 mapName 表里
      if (rec && rec.dyn) {
        return Elona.RandDungeon ? Elona.RandDungeon.nameOf(rec) : (rec.nameZh || '');
      }
      // 0-※：world_sites.json 的 nameJp / mapName.jp 实际是**汉化名**，
      //   nameEn 才是英文名。此前用 `lang !== 'jp' → en`，导致中文界面（以及
      //   不传 lang 的掲示板/日记调用）显示 Vernis / Port Kapul 等英文城镇名。
      //   与 item.js 的语言归口一致：只有显式 'en' 才取英文，其余都取中文。
      const wantEn = String(lang || '').toLowerCase() === 'en';
      if (rec && rec.player) {
        return wantEn ? (rec.nameEn || rec.name || '') : (rec.nameJp || rec.name || '');
      }
      const t = table();
      const type = this.rawType(mapId, g) || (mapId | 0);
      const nm = t && t.mapName && t.mapName[String(type)];
      if (nm) return wantEn ? (nm.en || nm.jp || '') : (nm.jp || nm.en || '');
      const s = this.get(mapId, g);
      if (s) return wantEn ? (s.nameEn || '') : (s.nameJp || s.nameEn || '');
      return '';
    },

    /**
     * `mapname(id, 1)`：世界地图光标说明用的「看到◯◯」句。
     * 源码 12111-12473：第二参为 1 时优先用 var_121(1) 的专用描述，没有描述则
     * 迷宫入口写「◯◯への入り口がある(危険度は N 階相当)。」，其余写「◯◯がある。」。
     * @param {number} mapId 站点槽位（可直接是 var_132(16) 的类型号）
     */
    mapDesc(mapId, g) {
      const type = this.rawType(mapId, g) || (mapId | 0);
      const special = MAP_DESC[type | 0] || MAP_DESC[mapId | 0];
      if (special) return special;
      const name = this.nameOf(mapId, undefined, g);
      if (!name) return '';
      const kind = this.kindOf(mapId, g) | 0;
      if (kind >= 20) {
        return `${name}的入口（危险度约 ${this.minLevel(mapId, g) | 0} 层）。`;
      }
      return `这里有${name}。`;
    },

    /** var_132(30)：所属世界地图 id */
    worldOf(mapId, g) { return field(30, mapId, g); },

    /** 世界地图本体文件（249618-249649）；未知世界按北ティリス处理 */
    worldMapFile(worldId) {
      const t = table();
      const wf = (t && t.worldMapFile) || {};
      const hit = wf[String(worldId | 0)];
      if (hit) return hit;
      return wf['4'] || 'ntyris';
    },

    /**
     * 某世界地图上的全部 site（按 y、x 排序）。
     * @param {number} worldId
     * @param {object} [opts] { placed: true } 只要真正放到世界地图上的
     *   —— 249702：`var_132(15, cnt) == 0` 的 site 不放置（世界地图本体、Wilderness 等）
     */
    ofWorld(worldId, opts, g) {
      const t = table();
      const w = worldId | 0;
      const placedOnly = !!(opts && opts.placed);
      const rows = t && t.order ? t.order.map((id) => t.sites[String(id)]).filter(Boolean) : [];
      // 0-FA：合并运行时随机地城站点（槽位 450..499）
      const all = rows.concat(dynamicList(g));
      return all
        .filter((s) => s && (s.fields[30] | 0) === w && (!placedOnly || (s.fields[15] | 0) !== 0))
        .sort((a, b) => ((a.fields[2] | 0) - (b.fields[2] | 0)) || ((a.fields[1] | 0) - (b.fields[1] | 0))
          || ((a.id | 0) - (b.id | 0)));
    },

    all(g) {
      const t = table();
      const rows = t && t.order ? t.order.map((id) => t.sites[String(id)]).filter(Boolean) : [];
      return rows.concat(dynamicList(g));
    },

    /**
     * 世界地图格 (x, y) 上**可进入**的 site —— 只匹配入口格。
     *
     * 【0-DF 修正】原版只把 site 的**中心一格**设为入口：
     *   249758：`cell_featset var_132(1,cnt), var_132(2,cnt), var_132(15,cnt), 15, cnt\100, cnt/100`
     * 而 var_132(3)/var_132(4)（width/height）只是该地图自身的尺寸（用于地图加载/视野），
     * 与世界地图上的占格无关。
     * 旧实现按 width×height 做矩形包含判定，于是「アクリ・テオラ」（x21 y27 w8 h1）
     * 整个 8 格宽都成了入口——玩家从 Vernis(26,23) 往南走到 (26,27) 就凭空进了 Cyber Dome。
     *
     * 【A138】现在先读世界地图格的 feat（type 15，值里带 site 槽位），
     *   与源码 `cell_featset(..., 15, cnt\100, cnt/100)` 同构；没有 feat 时才退回扫描。
     */
    at(worldId, x, y, g) {
      const xx = x | 0, yy = y | 0;
      // A138：世界地图格的 feat（`var_704(x, y, 6)`）
      const featSite = this.siteAtFeat(g, worldId, xx, yy);
      if (featSite) return featSite;
      // 0-CY：玩家自己建造的地产（运行时记录，g.propertySites）
      if (g && g.propertySites) {
        for (const k of Object.keys(g.propertySites)) {
          const s = g.propertySites[k];
          if (!s) continue;
          if ((s.world | 0) !== (worldId | 0)) continue;
          if ((s.x | 0) === xx && (s.y | 0) === yy) return s;
        }
      }
      for (const s of this.ofWorld(worldId, { placed: true }, g)) {
        if ((s.fields[1] | 0) === xx && (s.fields[2] | 0) === yy) return s;
      }
      return null;
    },

    // ------------------------------------------------------------------
    // A138：世界地图格的 site 特性（249744-249764）
    // ------------------------------------------------------------------
    /**
     * 249758 的打包值与 `cell_featset` 完全一致：
     *   `id = var_132(15, cnt)`（地图/图标 id）· `type = 15` ·
     *   `sub = cnt \ 100` · `arg3 = cnt / 100`
     * 由 sub + arg3*100 还原槽位 cnt，再到**同一顺序**的世界地图站点表里取第 cnt 个。
     */
    featValueOf(site, cnt) {
      if (!site) return 0;
      const id = site.fields ? (site.fields[15] | 0) : (site.featId | 0);
      const c = cnt | 0;
      const sub = c % 100;               // `cnt \ 100`（HSP 的 \ 是取余）
      const arg3 = idiv(c, 100);
      return id + 15 * 1000 + sub * 100000 + arg3 * 10000000;
    },

    /**
     * 把某世界地图上所有已放置 site 落成格子特性（`cell_featset`）。
     * 世界地图在本项目里不是逐格 GameMap，因此特性表挂在 `g.worldFeats[worldId]`：
     * 键 "x,y" → 打包值。语义与源码相同（一格一个入口 + 槽位编码）。
     */
    buildWorldFeats(g, worldId) {
      if (!g) return null;
      const w = worldId | 0;
      if (!g.worldFeats) g.worldFeats = {};
      const bag = {};
      const list = this.ofWorld(w, { placed: true }, g);
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        const x = s.fields[1] | 0, y = s.fields[2] | 0;
        bag[x + ',' + y] = this.featValueOf(s, i);
        // 249762：kind 2 / 3（城镇类）额外写 `var_704(x, y, 9) = 11`（入口向标）
        const kind = s.fields[0] | 0;
        if (kind === 2 || kind === 3) bag['m' + x + ',' + y] = 11;
      }
      // 玩家地产（0-CY 的运行时站点）也占一格
      if (g.propertySites) {
        for (const k of Object.keys(g.propertySites)) {
          const s = g.propertySites[k];
          if (!s || (s.world | 0) !== w) continue;
          bag[(s.x | 0) + ',' + (s.y | 0)] =
            (s.featId | 0) + 15 * 1000 + 99 * 100000;      // 槽位 99xx 段留给自建地产
        }
      }
      g.worldFeats[w] = bag;
      return bag;
    },

    /** 读取世界地图格的 feat 值（`var_704(x, y, 6)`；0 = 没有特性） */
    worldFeatAt(g, worldId, x, y) {
      const bag = g && g.worldFeats && g.worldFeats[worldId | 0];
      if (!bag) return 0;
      return bag[(x | 0) + ',' + (y | 0)] | 0;
    },

    /** 由 feat 值找到站点（type 必须是 15；槽位解码后按同一顺序取表） */
    siteAtFeat(g, worldId, x, y) {
      const v = this.worldFeatAt(g, worldId, x, y);
      if (!v) return null;
      const type = idiv(v, 1000) % 100;
      if (type !== 15) return null;
      const sub = idiv(v, 100000) % 100;
      const arg3 = idiv(v, 10000000);
      const slot = sub + arg3 * 100;
      const list = this.ofWorld(worldId, { placed: true }, g);
      if (slot >= 0 && slot < list.length) return list[slot];
      return null;
    },

    /** 矩形范围包含（只用于显示/查询，**不用于进入判定**） */
    atArea(worldId, x, y, g) {
      const xx = x | 0, yy = y | 0;
      for (const s of this.ofWorld(worldId, { placed: true }, g)) {
        const fx = s.fields[1] | 0, fy = s.fields[2] | 0;
        const w = Math.max(1, s.fields[3] | 0), h = Math.max(1, s.fields[4] | 0);
        if (xx >= fx && xx < fx + w && yy >= fy && yy < fy + h) return s;
      }
      return null;
    },

    // ---------------- 便捷判定 ----------------
    /** 参数既可以是地图 id，也可以直接是类型号（103 / 31） */
    isFarm(typeOrId, opts, g) {
      const v = typeOrId | 0;
      if (v === MAP_TYPE_FARM) return true;
      return this.typeOf(v, opts, g) === MAP_TYPE_FARM;
    },
    isRanch(typeOrId, opts, g) {
      const v = typeOrId | 0;
      if (v === MAP_TYPE_RANCH) return true;
      return this.typeOf(v, opts, g) === MAP_TYPE_RANCH;
    },
    isMuseum(t) { return (t | 0) === MAP_TYPE_MUSEUM; },
    isShop(t) { return (t | 0) === MAP_TYPE_SHOP; },
    isStorage(t) { return (t | 0) === MAP_TYPE_STORAGE; },

    kindOf(mapId, g) { return field(0, mapId, g); },
    kindName(mapId, g) { return KIND[this.kindOf(mapId, g)] || 'none'; },
    isTown(mapId, g) {
      const k = this.kindOf(mapId, g);
      return k === 1 || k === 3;
    },
    /** 迷宫：kind 20..27（ネフィア）或 2/6/7（关所/谷间/据点） */
    isDungeon(mapId, g) {
      const k = this.kindOf(mapId, g);
      return (k >= 20 && k <= 27) || k === 2 || k === 6 || k === 7;
    },

    minLevel(mapId, g) { return field(17, mapId, g); },
    maxLevel(mapId, g) { return field(10, mapId, g); },

    /** 写运行时类型（玩家买地/建博物馆时用，等价于 var_132(16, newId)） */
    setRuntimeType(g, mapId, type) { if (g) setField(16, mapId, type, g); },

    /** 已提取的地图文件名集合（data/index/maps.json），用于判断能否直接加载 */
    async mapNames() {
      if (this._mapNames) return this._mapNames;
      let list = [];
      try {
        const d = await Elona.Data.fetchJson('data/index/maps.json');
        list = (Array.isArray(d) ? d : []).map((x) => x.name);
      } catch (e) { list = []; }
      this._mapNames = new Set(list);
      return this._mapNames;
    },

    hasMapSync(name) {
      return !!(this._mapNames && this._mapNames.has(name));
    },

    /** 统计信息（控制台用） */
    stats() {
      const t = table();
      if (!t) return null;
      return {
        count: t.count,
        worlds: [...new Set(t.order.map((id) => t.sites[String(id)].fields[30] | 0))].sort((a, b) => a - b),
        mapFiles: Object.keys(t.mapFile || {}).filter((k) => k !== '_default').length,
        names: Object.keys(t.mapName || {}).length,
      };
    },
  };

  Elona.Sites = Sites;
  if (typeof module !== 'undefined' && module.exports) module.exports = Sites;
})(typeof window !== 'undefined' ? window : global);
