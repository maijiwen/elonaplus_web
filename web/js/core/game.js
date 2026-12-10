'use strict';
/**
 * 游戏核心逻辑层 —— 与表现层解耦（不直接操作 DOM/Canvas）
 *
 * 回合推进（垂直切片版本）：
 *   玩家每执行一次「消耗回合」的动作（移动/等待），turn 计数器 +1，
 *   然后跑一次 ai_check 的占位实现（当前仅处理 NPC 占位）。
 *   完整 AI / 时间片调度属于后续模块，此处只保证回合计数与状态变化正确。
 */
(function (global) {
  const Elona = global.Elona = global.Elona || {};
  const A = Elona.ATTR;
  const idiv = (a, b) => (b === 0 ? 0 : ((a / b) | 0));   // HSP 整除（向零截断）
  const limit = (v, a, b) => (v < a ? a : (v > b ? b : v));

  const STATE = { MENU: 0, CREATE: 1, PLAY: 2, DEAD: 3 };
  /** 旧存档迁移用：地图名 → var_65(20) 地图编号 */
  const MAP_IDS_SAVE = { vernis: 5 };

  /**
   * 已镜像的过场立绘编号（assets/user/graphic2/cutinN.bmp）。
   * 源码 `exist` 判定：不在这个集合里就走 `repeat 2 animeload 92`。
   */
  const CUTIN_KNOWN = [4, 222, 253, 254, 447, 50447, 525, 526, 60222];

  /**
   * 0-Z9d：城镇支线子地图表（原版 `if (var_65(20)==town)` + `var_65(22)==sub`
   *   → `map_initcustom "file"`，239000-240100）。键是城镇地图编号（= var_65(20)），
   *   值是 sub → 地图 JSON 名。以前只接 Vernis 的 sub 4，其他城镇的支线入口
   *   （公会、地下水道、猫/战争支线等）按确定键都没有反应。
   */
  const TOWN_SUBMAPS = {
    5: { 3: 'puti', 4: 'sqRogue', 5: 'sqNightmare' },       // 韦尔尼斯：坑道 / 盗贼巢穴 / 生体兵器实验场
    11: { 3: 'fighterguild', 25: 'sqkamikaze' },             // 卡普尔港：战士公会 / 神风
    12: { 3: 'sqcat', 4: 'sqwar' },                          // 约温：猫 / 战争
    14: { 3: 'thiefguild' },                                 // 达尔菲：盗贼公会
    36: { 3: 'mageguild', 20: 'sqSewer' },                   // 鲁米埃斯特：法师公会 / 地下水道
    // 第二章支线：244484 / 244587 / 244600 / 244874 / 244889 / 245179 / 245380 / 245445 / 245494
    50: { 3: 'sqEulderna' },                                // 艾雷尔：牵制作战（乔装引开艾沃达纳军）
    51: { 3: 'sqRevenge', 10: 'sqRevenge2' },              // 路奥萨：复仇的尽头（蘑菇 / 考拉）
    53: { 3: 'sqPirate', 5: 'ninjya' },                     // 库阿尔姆：海贼船内部 / 忍者屋敷
    55: { 3: 'sqJuere' },                                   // 梅尔加斯：朱伊安地下通路
    57: { 3: 'sqHitman' },                                  // 路多斯：H 妹妹的讨伐
    61: { 1: 'maidhouse', 3: 'goki' },                      // 女仆馆 / 恶魔之巢（茶色恶魔退治，245494）
  };
  const SUBMAP_TITLES = {
    puti: '史莱姆的坑道', sqRogue: '盗贼的巢穴', sqNightmare: '生体兵器实验场',
    fighterguild: '战士公会', sqkamikaze: '神风', sqcat: '猫的巢穴', sqwar: '战争的巢穴',
    thiefguild: '盗贼公会', mageguild: '法师公会', sqSewer: '地下水道',
    sqPirate: '海贼船内部', ninjya: '忍者屋敷', sqJuere: '地下通路', maidhouse: '女仆馆', goki: '恶魔之巢',
    sqEulderna: '艾沃达纳军阵地', sqRevenge: '蘑菇山', sqRevenge2: '考拉山', sqHitman: 'H 妹妹的地下室',
  };
  function townSubMapFile(townId, sub) {
    const t = TOWN_SUBMAPS[townId | 0];
    return t ? (t[sub | 0] || null) : null;
  }

  /**
   * 0-R0 / A519：地面物品槽上限。
   *
   * `inv_getheader(-1)`（29261-29266）把 `var_99` 的地面区间定在
   * **5080..5479 共 400 槽**（角色背包是 200..5079，每个角色 20 格）。
   * 原版同一时刻只保留当前地图，所以这 400 槽实际就是「当前地图能放的物品堆数」。
   * 两个触发点：
   *   - 丢弃（*label_2979 342413-342421）：`inv_getfreeid(-1)` 返回 -1 →
   *     「The place is too crowded. You can't drop stuff anymore.」，物品留在背包。
   *   - 生成（itemcreate → 29726-29736）：同样取不到槽 →
   *     「Too many item data! Some items in this area are destroyed.」并 item_compress。
   */
  const GROUND_SLOTS = 5480 - 5080;

  /**
   * 0-S0：**持久地图**清单 —— `var_132(11, mapId) == 1`（`*label_2474` 249783-250645）。
   *
   * 原版离图时 `*label_2461`（237806-237832）先写 `mdata_<mapId>_<100+子层>.s2`、
   * 再写 `inv_<mapId>_<100+子层>.s2`（`var_99(0,1320)` 起，含地面槽 5080..5479）；
   * 回图时 237941-237965 若 `mdata` 存在且 `var_126(7) == var_132(11, var_65(20)) != 0`
   * 就直接读 `inv_*.s2` 还原地面物品，**不再跑 `map_randsite`**；否则 goto `*label_2463`
   * 重新生成（2579 行起清空 `var_99` 的 1320..5480）。
   *
   * 所以「换图就清空地面物品」只对非持久图成立：城镇（5 / 15 / 33 …）是持久图，
   * 在里面丢掉的东西离开再回来仍在原地。表里 52 张静态图只有 2 号（野外）是 0。
   */
  const PERSIST_MAP_IDS = new Set([
    4, 5, 7, 10, 11, 12, 14, 15, 20, 22, 23, 24, 29, 32, 33, 36, 43, 44, 45, 46,
    47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 70, 71, 72, 73,
    74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92,
    93, 94, 95, 96,
  ]);

  /**
   * 0-Z★：**同一 site 内换子图**的地图（源码 237258-237279：
   *   `var_503(2) != 0` 时 `var_65(22) = var_503(2)` 后重跑 map_init）。
   *   · 87 冒险研讨班：sub 1 大厅 semi1，2..5 教室 semi2
   *   · 96 拉斯基利斯谷·西：sub 1 ras0，2..9 ras02..ras09
   * 这些图的楼梯 feat 带 sub（`cell_featset x, y, 233, 11, <目标 sub>`），
   * 走楼梯时不换 var_65(20)，只换 var_65(22)。
   */
  const SITE_SUBMAP_IDS = new Set([74, 75, 78, 80, 83, 87, 96]);

  /**
   * 多子图 site 的**入口层**。原版这些 site 的 var_132(17)（入口危险度）就是
   * 入口层号：星渡收获船 83 = 140、塞尔塔火山 78 = 160。其余多子图 site 的
   * 入口层是 1，不在表里。
   */
  const SITE_ENTRY_FLOOR = { 74: 1, 78: 160, 83: 140 };

  // 八方向偏移（与原版小键盘方向一致：1..9，5 为等待）
  const DIRS = {
    1: [-1, 1], 2: [0, 1], 3: [1, 1],
    4: [-1, 0], 5: [0, 0], 6: [1, 0],
    7: [-1, -1], 8: [0, -1], 9: [1, -1],
  };

  /**
   * 241260-241291：地图 16/17/18 的**最深层**是 `map_initcustom` 手工地图，
   *   不走 `*label_2413` 的随机生成。三魔石的 BOSS 就摆在这些地图的 kind==1 对象里：
   *     16 灼热之塔 (最深层 18) → firet1  : 144 赤き義眼クルイツゥア → var_65(250+4) 贤者 (254)
   *     17 死者洞窟 (最深层 30) → undeadt1: 141 闇の奇形イスシズル   → var_65(250+3) 愚者 (253)
   *     18 古城     (最深层 22) → roguet1 : 143 古城の主ワイナン     → var_65(250+5) 霸者 (255)
   *   击杀规则见 200616-200644（storykill.json）；200603 排除 35/74/42/40 只是
   *   展示屋/阿穆尔暗笼/虚空/宠物竞技场这些「可任意生成该物种」的地图，与本三图无关。
   */
  const BOTTOM_CUSTOM_MAPS = { 16: 'firet1', 17: 'undeadt1', 18: 'roguet1' };

  /**
   * 0-FY：书页消耗 —— 313908-313928。
   *   源码动的是 `var_99(9, 书)`（可阅读次数），不是堆叠数 `var_99(0)`；
   *   页数减到 0 才 removeitem（书散成灰）。0-FX 之前本项目误用 f[0]，
   *   导致一本书读一次就没了。
   * 放在模块作用域，便于 verify 脚本用 `Game.prototype.settleReading.call(桩对象)`
   *   这种不携带类方法的方式调用。
   * @returns {boolean} 书是否彻底消失
   */
  function consumeBookPage(it, force) {
    const uses = it.f[9] | 0;
    if (!force && uses > 1) { it.f[9] = uses - 1; return false; }
    it.f[9] = 0;
    it.f[0] = 0;
    return true;
  }

  /**
   * 取某格上的存活角色 —— 原版 `var_704(x, y, 1) - 1`（cell[1]）。
   *
   * 正常路径直接读 cell[1]（由 syncCharaCells 维护）。但实测发现：
   * 有些生成/瞬移路径（encounter、剧情 evadd、读档后临时 NPC）会把角色
   * 的 x/y 改到新格，却没来得及 syncCharaCells，导致 cell[1] 仍是 0 ——
   * 这时移动撞上去会被判定为空格、走过去而不是攻击（用户反馈的第 2 点）。
   * 同理 i 键方向选人（interact.charaAt）也会取不到人。
   *
   * 这里做坐标兜底：cell[1] 缺失/过期时，扫描 charas 找 x/y 吻合、
   * state=1（活着）的角色。扫描成本 O(n)，只在前置查不到时触发，频率极低。
   */
  function liveCharaAt(g, x, y) {
    if (!g || !g.map) return null;
    x = x | 0; y = y | 0;
    const cell = (g.map && g.map.cell) ? g.map.cell(x, y) : null;
    if (cell && (cell[1] | 0) !== 0) {
      const c = g.charas[(cell[1] | 0) - 1];
      if (c && (c.get(0) | 0) === 1 && (c.x | 0) === x && (c.y | 0) === y) return c;
      // cell[1] 过期（指向已搬走的旧角色）→ 落下面的坐标扫描
    }
    const list = g.charas || [];
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (!c || typeof c.get !== 'function') continue;
      if ((c.get(0) | 0) !== 1) continue;
      if ((c.x | 0) === x && (c.y | 0) === y) return c;
    }
    return null;
  }
  Elona.liveCharaAt = liveCharaAt;

  class Game {
    constructor() {
      // 0-HZ：让 core/status.js、core/stats.js 在没有显式传 g 的调用点
      //   （delbuff(c, slot)、skillexp(c, …)）也能拿到当前对局 —— 重算需要 var_65。
      Elona.__game = this;
      this.state = STATE.MENU;
      this.map = null;
      this.player = null;
      this.charas = [];       // 对应原版 var_58 的角色池，索引与原版一致
      this.party = [];        // 0-DG：常驻同伴表（换图不丢；待機/阵亡也留着）
      this.groundItems = [];  // 地面物品（var_99 中 owner=-1 的实例；f[5]/f[6] = 坐标）
      // 0-S0：持久图的地面物品暂存区 —— 等价原版 `tmp\inv_<mapId>_<100+子层>.s2`。
      //   键 = `${mapId}_${subId}`，值 = `Item#toJSON()` 数组（空数组也算「已访问」）。
      this.mapGround = Object.create(null);
      this.mef = new Elona.Mef();  // 地面魔法效果（原版 var_490）；见 core/mef.js
      // type 7 召唤所需的宿主钩子：由 spell.js 的 effectType7 调用（见下方定义）
      this.summonMonster = (gg, caster, id, level, target) => this.doSummon(caster, level, target);
      this.turn = 0;          // 回合计数
      this.year = 517;        // 游戏年份 —— 已确认: var_65(10) = 517,10,12,16,10 (行 602271)
      this.messages = [];     // 消息日志（对应原版 msg_newlog）
      this.rng = Elona.rng;
      this.tileAttrs = null;
      this.mapIndex = null;
      this.maxLog = 200;
      this.var1374 = 1;       // 连续攻击回数（calcattackhit 用；默认 1 次）
      // var_65 全局表的已移植子集（装备附魔等会写入）
      //   602271：`var_65(10) = 517, 10, 12, 16, 10`
      //   → 年 517 / 月 10 / 日 12 / 时 16 / 分 10（新游戏的开局时间）
      this.v65 = { 11: 10, 12: 12, 13: 16, 14: 10 };
      // 地产表 var_132（300..449）与自建建筑表（0-EA：随存档一起保存）
      this.v132 = {};
      // 0-L0 / A43：var_132(col,row) 的运行时覆盖层（40 列 × 500 行），
      // 与 v132（旧版只存 col=16）分开保存，读档时一并恢复。
      this.v132Fields = Object.create(null);
      this.propertySites = {};
      // 0-FS：自宅（site 7）的楼层状态 —— 每层的地面物品与人物分开存
      this.homeFloor = 1;
      this.homeFloors = {};
      this.homeNpcs = {};
      this.homeTiles = {};        // 装修过的格子（homeN → "x,y" → 图块号）
      // 0-FF：renew_major 间隔计时（key → 绝对小时数）
      this.farmRenew = {};
      // 0-ZAl：renew_minor 的下次时刻（var_126(16)，`map:<id>` → 绝对小时数）
      this.farmMinor = {};
      // 事件队列（evadd/evid/evfind）—— 每回合处理队尾一条（603050-603060）
      this.events = Elona.EventQueue ? new Elona.EventQueue() : null;
      // 表现层效果（mef type7 删除时的粒子动画等），仅用于渲染
      this.effects = [];
      // 投掷目标选择状态：{ itemIndex } / null
      this.throwState = null;
      this.facing = 2;        // var_58(83)：0=北 1=西 2=南 3=东（8 方向表）
      // 瞄准 / 锁定（*label_2670 的产物）：
      //   var_58(29, 主角) 是角色锁定的槽位，本体存放在角色字段里；
      //   下面两个是渲染与「锁了地面」的辅助状态（var_2189/2190/2191）。
      this.lockTarget = null; // 被锁定的角色（= var_58(29,0) 指向的那个）
      this.lockTile = null;   // 锁定的格子 { x, y }（角色锁定时同步为该角色所在格）
      this.lockGround = false; // true = 锁的是地面而不是角色
      this.stairBack = null;  // 暂定的楼梯返回点
      this.dungeonDepth = 0;  // var_65(22)：0 = 地表/城镇
      this.dungeonFloors = {}; // 已生成的楼层缓存 { depth: {json, up, down, monsters, items} }
      // 同一轮地城探索内的楼层现场（地图/角色/地面物品的**引用**，不深拷贝）。
      // 源码把每层写进 tmp/mdata_*.s2，离开再回来时敌人与掉落保持原状；
      // 此前 Web 端每次进层都从 f.monsters/f.items 重建，击杀的 BOSS 会复活。
      this.dungeonFloorLive = Object.create(null);
      this._floorKey = null;
      // 跨存档分文件楼层持久化：当前槽位、已落盘键、待写入键、待删除键
      this.currentSaveSlot = null;
      this.savedFloorKeys = new Set();
      this.dirtyFloorKeys = new Set();
      this.deletedFloorKeys = new Set();
      // D-015：已开启的封印门（键 `mapId:depth`）。原版 344573 把 231 写回持久
      //   地图数据（mdata），开一次即跨存档保持；本项目楼层地图每次进层都从缓存
      //   json 重建，故用此标记等价模拟「开过就开着」。0-Z52 起该表纳入 serialize/
      //   deserialize，读档后不再退回「未开过」，与源码的持久地图行为一致。
      this.sealOpened = Object.create(null);
      this.townSnapshot = null; // 进入地下时的城镇快照（NPC/地面物品）
      this.transitioning = false;
      this.pendingInteraction = null;  // 撞到中立 NPC 后由表现层消费（打开对话）
      this.quests = [];                // var_434：每名 NPC 一个委托槽位
      // 0-Z38 / var_499(0, species)：通用「按物种累计击杀数」。源码 201200 在击杀时
      //   var_499(0, species)++（地图 40/35/6 除外），供 610737+ 的 BOSS 重生判定等使用。
      this.killCounts = {};
      // shopN.s2：按 var_58(153) 商店编号保存店主库存（换城 / 读档不重新进货）
      this.shopStocks = Object.create(null);
      // 存档块 kitem.s1 / gdatan.s1 / news.log（构造期也初始化，便于直接 serialize）
      this.knownRecipes = {};
      this.readBooks = {};
      this.itemReadCounts = {};
      this.faithObtained = Object.create(null);
      this.teamName = '';
      this.news = [];
      this.activeQuests = [];          // status 1/3 的委托（上限 5，见 Quest.MAX_ACTIVE）
      this._questSeq = 0;
      this.questMap = null;            // 委托专用地图（原版 var_65(64)=13）
      // 0-HM：城镇子地图（map 5 sub 4「盗贼的巢穴」）的现场快照。
      //   源码 map_initcustom("sqRogue") 把敌人/物品写进 tmp/mdata_5_104.s2，
      //   出图再进来不会重新生成；此前 Web 每次 enterTownSubMap 都 loadMap +
      //   按 objects 重建敌人，击杀进度与拾取全丢。按 sub 存快照。
      this.townSubMap = 0;             // 当前所在城镇子地图的 sub（0 = 不在）
      this.townSubMapSnapshots = {};
      // 探索记忆（迷雾）缓存：键 = mapFogKey()，值 = { w, h, mem, seen }。
      //   原版靠 tmp/mdata_*.s2 把 var_704(x,y,2)（记忆图块）存盘，重进同一张图时
      //   探索过的区域仍是已探索；网页版 map 是重新构建的，用这张表承接同一语义。
      this.fogMemory = Object.create(null);
      this.townPos = {};               // 各城镇上次离开时的坐标
      this.townNpcTable = null;        // 各城镇固定 NPC 表（town_npcs.json）
      this.worldMap = null;            // 世界地图步行模式 {x,y}
      this.worldLook = null;           // 0-FT：世界地图查看模式的光标 {x,y}（按 * 开关）
      // 0-FA：随机地城（*label_2469 / *label_2475，槽位 450..499）
      this.randSites = {};             // 运行时随机地城站点（随存档保存）
      this.randDungeonMeta = { init: false, lastWorld: 0 };
      this.dungeonSiteId = 0;          // var_65(20)：当前所在随机地城的 site id
      this.dungeonMinDepth = 1;        // var_132(17)：入口层
      this.dungeonMaxDepth = 0;        // var_132(10)：最深层
      this.dungeonCleared = false;     // var_132(20) == -1：地城主已被击破
      this.dungeonAwake = false;       // var_132(32) != 0：觉醒地城
      // 0-FB：地城补充机制（core/dungeonfx.js）
      this.dungeonKind = 0;            // var_132(0)：20..27（决定 nefia tag 与挖墙掉落表）
      this.isRandomDungeon = false;    // var_132(16) == 8
      this.dungeonMedalSeed = 0;       // var_132(38)：深层小徽章骰（>0 才掉 622）
      this.dungeonCoreSeed = 0;        // var_132(35)：觉醒核心品质种子（>0 才掉 969）
      // 0-FC：野外地图（map id 2）的进入来源，返回世界地图时用
      this.wildTrip = null;             // { wx, wy, worldId, town }
      // 0-HM：地城的进入来源是世界地图时记录落点 —— 上行楼梯应回到世界地图
      //   （原版 237429-237435：var_126(6) >= 20 且深度低于入口层 → var_65(20) = var_65(850)）
      this.dungeonFromWorld = null;     // { x, y, worldId }
      if (Elona.Sites && Elona.Sites.bindGame) Elona.Sites.bindGame(this);
    }

    /** var_65(n) 读取 —— 已确认 var_65(10) = 年份；其余未移植项缺省 0 */
    getV65(n) {
      if (n === 10) return this.year;
      // 0-FR：var_65(250+347) 的防 S/L 门已整体移除，任何直接读 597 的地方
      //   （equipgen 之外还有喝水许愿块 315190 等）统一视为 100。
      if (n === 597) return 100;
      const v = this.v65[n];
      return v === undefined ? 0 : v;
    }
    /** var_65(n) 写入（仅用于已移植的全局） */
    setV65(n, v) { this.v65[n] = v | 0; }

    // ---------- 时间（var_65(10..15)） ----------
    /**
     * 时间推进 —— 主循环 603094-603157。
     *   var_1046 = 速度 × (100 + var_58(37)) / 100（下限 10）
     *   var_2839 = (var_126(9) - var_58(10,0)) / var_1046 + 1  ← 速度越快越小
     *   var_65(15) += limit(var_2839/5 + 1, 7, 21)；满 60 → 分钟 var_65(14)++；
     *   满 60 分 → 小时 var_65(13)++；满 24 时 → 日 var_65(12)++；日 > 30 → 月 var_65(11)++。
     * 【注记】var_58(10,0) 是玩家的「行动计」；本引擎一次按键 = 一个回合，按刚行动完（0）算。
     */
    advanceClock() {
      // 603045-603049：var_1046 = 速度 * (100 + var_58(37)) / 100（下限 10）
      //                var_2839 = (var_126(9) - var_58(10,0)) / var_1046 + 1
      //   0-FY：var_58(10,0) 现在是真实的玩家行动计（turngauge.js），不再是恒 0。
      //   世界地图移动不走 endTurn，此时 turnDelta 可能还留着上一张地图的值，
      //   所以这里按当前 gauge 重新算，与 TurnGauge.delta() 保持同一个公式。
      // 603099：var_65(15) += limit(var_2839 / 5 + 1, 7, 21)
      const p = this.player;
      const rawSpd = p ? (p.get(11) | 0) : 100;
      const spd = Math.max(10, idiv(rawSpd * (100 + (p ? (p.get(37) | 0) : 0)), 100));
      const cost = (Elona.WorldMap && Elona.WorldMap.turnCost)
        ? Elona.WorldMap.turnCost(this) : 10000;      // var_126(9) = var_132(9, mapId)
      const gauge = p ? (p.get(10) | 0) : 0;          // var_58(10,0)
      const turns = Math.max(1, idiv(cost - gauge, spd) + 1);   // var_2839
      const base = idiv(turns, 5) + 1;
      // 603113-603118：地图 54 的第 3 层每回合走 3000~9000 时间单位
      const special = (this.getV65(20) | 0) === 54 && (this.getV65(22) | 0) === 3;
      let units = special ? limit(base, 3000, 9000) : limit(base, 7, 21);
      // 0-Z9g / 603060-603066 + 312688：大地图旅行的每一回合，行动计被钉死在
      //   var_126(9)（`var_58(10,0) = var_126(9)` → var_2839 = 1），只走 7 秒；
      //   另外 *label_2937 每回合 `var_65(14)++`（+1 分钟），折算成 67 秒。
      //   'last' = 141 归零的那一回合，只走 7 秒（那一回合不再加分钟）。
      if (this.travelTurn) units = (this.travelTurn === 'last') ? 7 : 67;
      // 603119-603122：地图 30 且天气为 1/2/4（雨雪豪雨）→ 每回合额外 3000
      if ((this.getV65(20) | 0) === 30) {
        const w = this.getV65(17) | 0;
        if (w === 1 || w === 2 || w === 4) units += 3000;
      }
      // 603123-603128：持续行动的时间加权 —— 钓鱼每回合 +420+rnd(60)（约 7 分钟），
      //   收容所打工（26/27/28）+30。同样一个回合，做的事不同、耗时也不同。
      const act = p ? (p.get(140) | 0) : 0;            // var_58(140)
      if (act === 7) units += 420 + (this.rng ? this.rng.rnd(60) : 0);
      else if (act === 26 || act === 27 || act === 28) units += 30;
      let acc = (this.getV65(15) | 0) + units;
      if (acc < 60) { this.setV65(15, acc); return; }
      const minutes = (this.getV65(14) | 0) + idiv(acc, 60);
      this.setV65(15, acc % 60);
      const hours = idiv(minutes, 60);           // 整小时增量
      this.setV65(14, minutes % 60);
      if (hours > 0) this.advanceHours(hours);
    }

    /**
     * 0-CM：小时级时间快进 —— 对应原版每小时 `var_65(13)++ ; gosub *label_4352`
     * 的循环（调合的必要时间、281762-281775）。
     * 在当前小时基础上前进 n 小时，跨日归零并触发跨日结算。
     *
     * 【0-GN / 603686-603912 `*label_4352` 的跨日 / 跨月 / 跨年段】
     *   603686-603697  var_65(545) 的 1/10 重掷、576 从 200 回到 100、580 清零
     *                  → 由 Weather.tickHour / Daily.tickDay 的整点结算承载
     *   603698-603748  var_126(6)==3 时的角色扫描与 gosub 2616 / 2445
     *                  → Quest.tick / Encounter / Arena 的每日重置
     *   603755-603769  公会排名过期（var_65(140+cnt)-- 与 modrank）
     *                  → daily.js 的 addGroupExp / tickDay
     *   603770-603798  日历推进（var_65(10..13)：时 / 日 / 月 / 年，含 31 天进位、
     *                  12 月进位、跨年 825/95/851 衰减）→ 本方法的小时累加与跨日分支
     *   603801-603845  每月 1/15 日、节日与委托计时（var_65(557/554/549/514/607)）
     *                  → Quest.tick / Festival / Story.run
     *   603845-603912  税率、悬赏与特殊地图的每日随机增量（var_65(524/690) 等）
     *                  → Economy.tick / Quest.tick
     *   逐项近似口径见 docs/02 A493；特殊地图专属扫描由宿主按地图模块注入。
     */
    advanceHours(n, opts) {
      const sleepMode = !!(opts && opts.sleeping);
      const advanced = Math.max(0, n | 0);
      // 0-EX：每小时饱腹度/水分衰减（label_2223 215675-215801，源码 603447 gosub）
      //   与食物腐烂判定（223820-223946）；两者都按「游戏小时」而非回合结算。
      if (advanced > 0 && Elona.Status) {
        if (Elona.Status.foodTick) Elona.Status.foodTick(this, advanced);
        if (Elona.Status.rotTick) Elona.Status.rotTick(this, advanced);
      }
      let hours = (this.getV65(13) | 0) + Math.max(0, n | 0);
      // 0-GS / 603444-603559：整点的眠気累加与一次性提示（天亮 / 困意 / 饥饿 / 日记）
      const hourly = (times) => {
        if (!Elona.Hourly) return;
        for (let k = 0; k < times; k++) {
          const sl = Elona.Hourly.sleepiness(this, { sleeping: sleepMode });
          for (const m of sl.messages) this.log(m);
          const nt = Elona.Hourly.notices(this);
          for (const m of nt.messages) this.log(m);
        }
      };
      if (hours < 24) {
        this.setV65(13, hours);
        hourly(Math.max(1, advanced));
        // 整点事件 —— *label_4352：天气倒计时与重 roll（603256-603443）
        if (Elona.Weather) Elona.Weather.tickHour(this);
        // 0-DC：火焰 mef 每小时扩散（602981-603021）→ 点燃地面物品
        this.spreadFireHourly();
        // 0-DB：每 10 小时生成一次访客（603122-603127 `var_65(4) \ 10 == 0 → *label_2458`）
        this.spawnVisitorsHourly();
        // 603209-603236：ネフィア热狂（随机地城的「热狂状态」）
        if (Elona.Daily && this.player) {
          const fv = Elona.Daily.tickHour(this);
          for (const m of (fv.messages || [])) this.log(m);
        }
        // 603940：随机事件（*label_2616）—— 清醒时每小时一次
        this.randomEventHours(advanced, sleepMode);
        return;
      }
      let day = (this.getV65(12) | 0) + idiv(hours, 24);
      this.setV65(13, hours % 24);
      hourly(Math.max(1, advanced));
      if (Elona.Weather) Elona.Weather.tickHour(this);
      // 603209-603236：ネフィア热狂（跨日时同样要走整点热狂结算）
      if (Elona.Daily && this.player) {
        const fv = Elona.Daily.tickHour(this);
        for (const m of (fv.messages || [])) this.log(m);
      }
      this.spreadFireHourly();
      this.spawnVisitorsHourly();
      let newMonth = false;
      let newYear = false;
      if (day > 30) { day -= 30; this.setV65(11, (this.getV65(11) | 0) + 1); newMonth = true; }
      this.setV65(12, day);
      if ((this.getV65(11) | 0) > 12) {
        this.setV65(11, 1); this.year++;
        newYear = true;
        // 603797-603799：以太风频率修正每年 +1（只在已置 1 后生效）。
        //   置 1 的剧情点 606440（神之间结局重放）未移植，见 docs/18 D-013。
        if ((this.getV65(823) | 0) > 0) {
          this.setV65(823, (this.getV65(823) | 0) + 1);
        }
      }
      // 302355-302380：月替时未完成的公会诺玛失效
      if (newMonth && Elona.Guild) {
        for (const m of Elona.Guild.monthlyExpire(this)) this.log(m);
      }
      // 0-W0 / 603780-603784：2 月 1 日开启情人节的「チョコをねだる」(505=1)，
      // 同时把当年手工巧克力制作次数 (514) 清零；case 12 讨过之后清 505。
      if ((this.getV65(11) | 0) === 2 && (this.getV65(12) | 0) === 1) {
        this.setV65(505, 1);
        this.setV65(514, 0);
      }
      // 0-GS / 603560-603612：跨日的播报、心情档位重掷与日记提示
      if (Elona.Hourly) {
        const nd = Elona.Hourly.newDay(this, { newMonth, newYear });
        for (const m of nd.messages) this.log(m);
      }
      // 跨日：冒险日和轮换（603613-603685）
      if (Elona.Daily && this.player) {
        const dv = Elona.Daily.tickDay(this);
        for (const m of (dv.messages || [])) this.log(m);
      }
      // 0-GL / 590235-590401 `*label_4277`：冒险者契约到期 / 离场 / 回归 / 换地图。
      // 源码每次地图更新调一次，本项目按跨日聚合（每次给一次 rnd(60) 机会，保守）。
      if (Elona.Adventurer && this.player) {
        const ar = Elona.Adventurer.refresh(this, { hours: 1 });
        for (const m of ar.messages) this.log(m);
      }
      // 跨日：自营店的当日营业（*label_2445，235208-235225；由 603752 在每日主循环里调用）
      if (Elona.ShopSale && this.player) {
        const sr = Elona.ShopSale.settleAll(this);
        for (const m of (sr.messages || [])) this.log(m);
      }
      // 0-FP：249298-249303 地图更新补足店主持金（generatemoney 214504-214525）。
      // 只在世界地图上跨日时触发，避免城镇内平白消耗全局 RNG。
      if (Elona.ShopManage && this.player) Elona.ShopManage.onDayChange(this);
      // 跨日：**投资的城镇店铺**的当日营业额（279026-279100，9 个槽位 var_65(120..128)）
      // 注意这与自营店（`*label_2446`）是两套东西：这里的钱直接落在脚边。
      if (Elona.Economy && this.player) {
        const inc = Elona.Economy.dailyIncome(this, { noGoods: true });
        if (inc && inc.gold > 0) this.log(`店铺今天的收入是 ${inc.gold} gold。`);
      }
      // 栽培的成长**不在这里**推进：源码在 `*label_2467`（renew）里按
      //   `var_126(16)` 的 24 小时窗口算天数，而且只对**当前地图**结算
      //   （249205-249294），所以作物是在「再次进入农田」时补长的，
      //   离开期间不会在后台每天长一步（见 `Farm.refreshOnEnter`）。
      // 跨日：牧场的每日处理（249205-249226，地图类型 31 = 牧場）
      if (Elona.Ranch && this.player) {
        const rr = Elona.Ranch.tickDay(this);
        if (rr) {
          for (const m of (rr.messages || [])) this.log(m);
          if (rr.born && rr.born.length) this.log(`牧场里新增了 ${rr.born.length} 只家畜。`);
        }
      }
      // 跨日：道场的每日修行（248849-248898，var_65(20)==67 且 var_65(188)>=100）
      if (Elona.School && this.player) {
        const sc = Elona.School.tickDay(this);
        if (sc) for (const m of (sc.messages || [])) this.log(m);
      }
      // 收容所的劳动产出（248971-249017，renew_major；收容所地图每 120 小时 = 5 天一次）
      if (Elona.Camp && this.player) {
        const cp = Elona.Camp.producePeriodically(this);
        if (cp) {
          for (const m of (cp.messages || [])) this.log(m);
        }
      }
      // 603801-603806 / *label_2624：每月 1 日与 15 日发薪；账单只在 1 日结算，
      // 且年 > 517（279224-279329）。店铺日结已在上面跨日处理，不在这里重复。
      if (Elona.Economy && this.player) {
        const pd = Elona.Economy.payday(this, {
          day: this.getV65(12) | 0,
          year: this.getV65(10) | 0,
          newMonth: !!newMonth,
          newYear: !!newYear,
        });
        for (const m of (pd.messages || [])) this.log(m);
      }
      // 603940：随机事件（*label_2616）
      this.randomEventHours(advanced, sleepMode);
    }

    /**
     * 随机事件的小时推进（*label_2616，273223-273571）。
     * @param {number} count 推进的小时数（每小时一次判定）
     * @param {boolean} sleeping var_577 == 9（就寝流程，311885）
     * @returns {object[]} 本轮触发的事件
     */
    randomEventHours(count, sleeping) {
      const out = [];
      if (!this.player) return out;
      for (let i = 0; i < (count | 0); i++) {
        // 603913-603933：信仰的每小时充能（清醒时 +32 / 大地图 +4）与衰减
        if (Elona.Faith) Elona.Faith.tickHour(this, { sleeping: !!sleeping });
        if (Elona.RandomEvent) {
          const ev = Elona.RandomEvent.tickHour(this, { sleeping: !!sleeping });
          if (ev) out.push(ev);
        }
      }
      return out;
    }

    /**
     * 0-DC：火焰 mef 每小时扩散（602981-603021）。
     * 火焰以 1/35 的概率向 3 个随机相邻格蔓延，并对新点燃的格调用 mapitem_fire。
     */
    spreadFireHourly() {
      if (!this.mef || !this.mef.spreadFire) return null;
      const fs = this.mef.spreadFire(this);
      if (fs && fs.spread && fs.spread.length) {
        this.log(`火焰向四周蔓延了（${fs.spread.length} 格）。`);
      }
      return fs;
    }

    /**
     * 0-DB：建筑内访客的定时生成（603122-603127）。
     *   源码在整点时 `var_65(4)++`，并**每 10 小时**调用一次 `*label_2458`（访客生成）。
     *   本项目用 `var_65(4)` 记录「自上次生成以来的整点数」。
     */
    spawnVisitorsHourly() {
      if (!this.player) return null;
      const counter = (this.getV65(4) | 0) + 1;
      this.setV65(4, counter);
      // 603125-603130：同一个整点计数器还驱动 `*label_2295` 的背包自动鉴定
      //   （var_65(4) % 10 == 1；分析技能见 core/item.js appraiseInventory）。
      if (counter % 10 === 1 && Elona.ItemDB && Elona.ItemDB.appraiseInventory) {
        const ap = Elona.ItemDB.appraiseInventory(this);
        for (const m of (ap && ap.messages) || []) this.log(m);
      }
      if (counter % 10 !== 0) return null;
      return this.spawnVisitors(5);
    }

    /**
     * 0-DB：在当前建筑里生成访客（`*label_2458`，236834-236875）。
     * 源码在进图时 `repeat 5` 调用一次（248643-248647）。
     * @param {number} [rounds] 生成轮数
     */
    spawnVisitors(rounds) {
      if (!Elona.Property || !this.pendingSite) return null;
      const site = Elona.Property.siteOf(this, this.pendingSite);
      if (!site || !site.player) return null;
      // 必须仍在这座建筑的地图上（pendingSite 离开后不会清空）
      const file = Elona.Sites ? Elona.Sites.estateFile(site.type) : '';
      if (file && this.map && this.map.name !== file) return null;
      let total = 0;
      const n = rounds === undefined ? 5 : (rounds | 0);
      for (let i = 0; i < n; i++) {
        const vs = Elona.Property.spawnVisitors(this, site);
        total += (vs && vs.spawned) || 0;
      }
      if (total > 0) this.log(`有 ${total} 位客人走了进来。`);
      return { spawned: total };
    }

    /** 绝对小时数（用于商店盘点等计时，与源码一致：日*24 + 月*24*30 + 年*24*30*12） */
    nowHours() {
      return (this.getV65(13) | 0) + (this.getV65(12) | 0) * 24
        + (this.getV65(11) | 0) * 24 * 30 + (this.getV65(10) | 0) * 24 * 30 * 12;
    }

    /** 当前时间文本（[时:分]） */
    clockText() {
      return `${this.getV65(13) | 0}:${String(this.getV65(14) | 0).padStart(2, '0')}`;
    }

    /**
     * 绝对小时 → 源码 `cnvdate(h, 1)` 的中文写法（8664-8696 的口径：
     *   `\` 取余、`/` 整除，且 0 月/0 日分别折算成 12 月 / 30 日）。
     * 物品冷却提示「そのアイテムが次に使用できるのは〜だ。」用得到。
     */
    dateText(hours) {
      let T = hours | 0;
      const hour = ((T % 24) + 24) % 24;
      let day = Math.floor(T / 24) % 30;
      if (day === 0) { day = 30; T -= 24 * 30; }
      let month = Math.floor(Math.floor(T / 24) / 30) % 12;
      if (month === 0) { month = 12; T -= 24 * 30 * 12; }
      const year = Math.floor(Math.floor(Math.floor(T / 24) / 30) / 12);
      return `${year}年${month}月${day}日${hour}时`;
    }

    /**
     * 348766-348798 → 349962 之前的 `ibit(7)` 冷却闸门。
     * 返回 null = 放行；返回 {ok:false,...} = 本次使用被拒绝。
     *
     * 与源码同序：先（睡眠中则）重置 → 判「还没到时间」→ 判「必须先睡一觉」
     * → `item_separate` 拆堆 → 写入本次的 `f[9]`（`f[27] >= 24` 时同时写 `f[33]`）。
     * 冷却在**效果结算之前**写入，所以「脚下没有作物」这类失败也会上冷却（与源码一致）。
     */
    itemCooldownGate(idx, it, opts) {
      const now = this.nowHours();
      const dur = it.f[27] | 0;
      // 31248-31260 的睡眠重置：`var_65(250+56) == 100` 表示睡梦中
      if ((this.getV65(306) | 0) === 100) {
        it.f[9] = now + dur;
        if (dur >= 24) it.f[33] = now;
      }
      if (now < (it.f[9] | 0)) {
        this.log(`那件物品下次可以使用是在${this.dateText(it.f[9] | 0)}。`);
        return {
          ok: false, effect: 0, reason: 'cooldown',
          until: it.f[9] | 0, hoursLeft: (it.f[9] | 0) - now,
        };
      }
      // 348781-348787：`var_99(33) > 1 && var_99(33) >= var_65(250+376)` → 睡醒后才能用
      //   （626 在起床时被推到当前时刻，于是「在睡前用过」的物品会一直卡到下一次睡眠）
      if ((it.f[33] | 0) > 1 && (it.f[33] | 0) >= (this.getV65(626) | 0)) {
        this.log('那件物品要睡醒之后才能使用。');
        return { ok: false, effect: 0, reason: 'need-sleep', until: it.f[33] | 0 };
      }
      // 348786 `item_separate`：堆叠物品先拆出 1 个，冷却写在拆出的那一件上
      if ((it.f[0] | 0) > 1 && !(opts && opts.onGround)
        && Elona.ItemDB.separate && this.player) {
        const ni = Elona.ItemDB.separate(this.player, idx);
        if (ni >= 0 && this.player.inv[ni]) it = this.player.inv[ni];
      }
      it.f[9] = now + dur;
      if (dur >= 24) it.f[33] = now;
      return null;
    }

    // ---------- 消息 ----------
    log(text) {
      // 0-Z32：严格按源码 8100 的 txt_conv —— 每条玩家回合的第一条消息前
      //   加 `[时:分] `（`var_232 = "[" + var_65(13) + ":" + var_65(14) + "] " + var_232`）。
      //   `var_230 = 1` 只在 603962（玩家回合起点 *label_4354）置位，随后被 8098 清零，
      //   所以是「每回合第一条」而非「每行」。config.txt 的 msg_addTime.="1" 默认开启。
      //   注：小时/分钟都不补零（源码字符串拼接数字）。
      const turn = this.turn | 0;
      const addTime = (Elona.Options && Elona.Options.values && Elona.Options.values.msg_addTime !== undefined)
        ? (Elona.Options.values.msg_addTime | 0) : 1;
      const prefix = (addTime && this._msgTurn !== turn)
        ? `[${this.getV65(13) | 0}:${this.getV65(14) | 0}] ` : '';
      this._msgTurn = turn;
      // HSP txtef 状态机：若此前调用了 txtef(n)，把颜色标记随消息一起存入，
      //   渲染层解析后按色绘制（见 core/textcolor.js / renderer.messageLines）。
      //   优先级：内联 g.txtef（pending）> msgcolor 数据表（静态消息兜底）> 白。
      const TC = Elona.TextColor;
      const tstr = String(text);
      // 颜色优先级：内联 g.txtef（pending）> msgcolor 数据表 > 白。
      // 源码里 `[时:分] ` 是拼进 var_232 后整条用 var_209 绘制的，所以标记包住整行（含时间戳）。
      let col = 0;
      if (TC && TC.pending) {
        col = TC.pending | 0;
        TC.reset();
      } else if (TC && TC.lookup) {
        col = TC.lookup(tstr) | 0;
      }
      const full = prefix + tstr;
      const line = (TC && col) ? TC.mark(full, col) : full;
      this.messages.push(line);
      if (this.messages.length > this.maxLog) this.messages.shift();
      if (this.onMessage) this.onMessage(line);
    }

    /**
     * HSP `txtmore`（7960-7962）：下一条 `txt_select` **接在当前行末尾**，不换行。
     *   源码里伤害数字 "(N)" 就是这样贴在攻击播报后面的（199094-199099）：
     *   `txtmore; txtef 5; txt_select "(" + var_1134 + ")"`。
     * @param {string} text
     */
    logAppend(text) {
      const s = String(text == null ? '' : text);
      if (!s) return;
      if (!this.messages.length) { this.log(s); return; }
      const i = this.messages.length - 1;
      this.messages[i] = String(this.messages[i]) + s;
      if (this.onAppend) this.onAppend(s);
    }

    /**
     * HSP `txtef n`（8011-8018）：设置下一条消息的文字颜色。
     * 源码中 txtef 设置全局 var_209，后续 mes 用它绘制直到复位；网页用一次性
     * 颜色标记实现（见 core/textcolor.js），因此这里只影响紧接着的一条 log。
     */
    txtef(n) {
      if (Elona.TextColor && Elona.TextColor.txtef) Elona.TextColor.txtef(n);
      return this;
    }

    /**
     * modkarma（HSP 31689-31760）：改变玩家的业值 `var_58(49)`。
     * 特性 162（Ascetic）把负向变动缩到 75%，特性 169（Faith）扩到 150%；
     * 由负转正跨过 -30 时追加「罪减轻」提示。
     * 此前多个模块（turncycle / actions / container / gamble / economy）都调用
     * `g.modkarma`，但 Game 上一直没有该方法，`typeof` 守卫导致扣业值被静默跳过。
     * @param {number} v 增减值
     * @returns {number} 实际变动量
     */
    modkarma(v) {
      const p = this.player;
      if (!p) return 0;
      let d = v | 0;
      const has = (id) => (Elona.Feat && Elona.Feat.get) ? !!Elona.Feat.get(p, id) : false;
      if (has(162) && d < 0) { d = idiv(d * 75, 100); if (d === 0) return 0; }
      if (has(169) && d < 0) d = idiv(d * 150, 100);
      const before = p.get(49) | 0;
      if (d > 0 && before < -30 && before + d >= -30) this.log('你的罪减轻了。');
      p.set(49, before + d);
      this.log(`业值变动(${d})`);
      return d;
    }

    // ---------- 新游戏 ----------
    /**
     * 角色创建 —— 对应原版 characreate 的「种族 + 职业」部分
     *
     * 已确认的调用顺序（start.hsp 行 221235-221240）：
     *   var_62 = 种族名 ; var_59 = 3 ; gosub *label_3103   ← 种族初始化
     *   var_62 = 职业名 ; var_59 = 3 ; gosub *label_3104   ← 职业初始化
     * 两者都通过 skillinit 累加「成长潜力」，之后 label_2174(213385) 把潜力
     * 写回为当前属性值 var_82(id)，再由 cnvbonus 计算 HP/MP/SP 上限。
     *
     * @param {string} name      角色名
     * @param {string} raceKey   种族键名（如 'yerles'）
     * @param {string} classKey  职业键名（如 'warrior'）
     */
    async buildPlayer(name, raceKey, classKey, opts) {
      const rc = await Elona.Data.table('race_class');
      const race = rc.races[raceKey] || {};
      const cls = rc.classes[classKey] || {};
      const S = Elona.Stats;

      const p = new Elona.Chara(0);
      p.name = name || 'Elona';
      p.raceName = raceKey;
      p.className = classKey;
      p.set(A.ACTIVE, 1);
      p.level = 1;
      p.set(35, 0);                       // var_58(35) 当前经验
      p.set(36, S.expNeeded(p));          // var_58(36) 下一级所需（*label_2151）

      // 1) 种族 / 职业初始化 —— 走与 NPC 同一条 ops 路径（var_59 = 3）
      //    原版 442467-442480：del_chara 0 → var_62=种族 → gosub 3103 → var_62=职业 → gosub 3104
      //    这条路才会执行 `var_82(50..60) = 500` 的种族固有耐性、`var_121(1)` 的肢体、
      //    以及 `var_63(2/3)` 的种族/职业键名。旧实现只取 race.init / race.skills，
      //    结果「选了妖精也没有妖精的耐性」。
      let pot = {};
      let body = (race.init || {}).body1 || '';
      if (Elona.CharaFactory && Elona.CharaFactory.applyRaceClass) {
        await Elona.CharaFactory.loadTables();
        const info = Elona.CharaFactory.applyRaceClass(this, p, raceKey, classKey);
        pot = info.pot || {};
        if (info.body) body = info.body;
        if (info.unimpl && info.unimpl.length) p.__buildUnimpl = info.unimpl;
      } else {
        // 兜底（CharaFactory 未加载）：旧路径
        const ctx = { level: p.level, creatureId: 0, year: this.year, rng: this.rng };
        this.applyCharaInit(p, race.init, ctx);
        for (const k in (race.skills || {})) S.skillInit(pot, parseInt(k, 10), race.skills[k], ctx);
        for (const k in (cls.skills || {})) S.skillInit(pot, parseInt(k, 10), cls.skills[k], ctx);
      }
      // 2) *label_2216 通用初始技能（215018-215043）。
      //    原版 221704：玩家创建收尾 `gosub *label_2240` → `gosub *label_2216`，
      //    因此任何角色创建时都会获得 长剑/斧/…/隐蔽(157) 等通用技能。
      //    此前只跑了种族/职业初始化，漏掉这一段 → 隐蔽等通用技能缺失。
      if (Elona.CharaFactory && Elona.CharaFactory.applyDefaultSkills) {
        pot = Elona.CharaFactory.applyDefaultSkills(this, p, pot) || pot;
      }
      p.potential = pot;
      S.syncSkillValues(p, pot);   // 潜力 → 当前属性值
      p.bodySlots = body;          // 供 startGame 的 *label_2235 初始化
      // 3) 计算 HP/MP/SP 上限（cnvbonus）与 INIT 快照（220008-220010）
      const st = S.calcMaxStats(p, { creatureId: 0 });
      p.hpMax = st.hpMax; p.mpMax = st.mpMax; p.spMax = st.spMax;
      p.hp = st.hpMax; p.mp = st.mpMax; p.sp = st.spMax;   // 对应 220004-220006
      p.set(22, 9000);                    // 219704：初始营养
      p.set(446, 9000);                   // 219710：初始水分
      if (opts) {
        if (opts.gender !== undefined) p.set(8, opts.gender | 0);
        if (opts.age !== undefined && (p.get(21) | 0) === 0) {
          p.set(21, (this.year | 0) - (opts.age | 0));
        }
        if (opts.height !== undefined && (p.get(19) | 0) === 0) p.set(19, opts.height | 0);
        if (opts.weight !== undefined && (p.get(20) | 0) === 0) p.set(20, opts.weight | 0);
        if (opts.profile) {
          for (let i = 0; i < 5; i++) p.set(161 + i, opts.profile[i] | 0);
        }
      }
      if ((p.get(19) | 0) === 0) p.set(19, 140 + this.rng.rnd(45));
      if ((p.get(20) | 0) === 0) p.set(20, 38 + this.rng.rnd(42));
      if ((p.get(21) | 0) === 0) p.set(21, (this.year | 0) - (16 + this.rng.rnd(20)));
      if (Elona.AP && Elona.AP.snapshot) Elona.AP.snapshot(p);
      return p;
    }

    /** 新游戏：构建角色 → 物品 / 地图 / NPC */
    async newGame(name, raceKey, classKey) {
      const p = await this.buildPlayer(name, raceKey, classKey);
      await this.startGame(p, classKey);
      return true;
    }

    /**
     * 角色创建时的天赋（Feat）结算。
     *
     * 源码依据：
     *   442779  `*label_2271`：`var_65(93) = 3`（可取得 3 次）→ `gosub *label_0044`（种族 feat）
     *   442817  `gosub *label_2695`：列出可取得的 feat（cat 0 + `*label_0043` 说明模式 stat == 1）
     *   571637  `var_65(93)--` / 571651 `if ( var_65(93) == 0 )`
     *   440691  `var_58(41) = 5 + var_97(154), 5 + var_97(154)`
     *
     * 种族 feat 先由 `Feat.applyRaceFeats` 写入，这里只叠加玩家点选的部分；
     * 同一 id 再选一次会升一级（受 `maxLevelOf` 限制，对应 285809）。
     *
     * @returns {{used:number, points:number, growthBonus:number}}
     */
    applyBirthFeats(p, feats) {
      const extra = (feats || []).map((x) => x | 0).filter((x) => x >= 0 && x < 229);
      let used = 0;
      for (const id of extra) {
        if (used >= 3) break;                             // var_65(93) 只有 3 点
        const cur = Elona.Feat.get(p, id) | 0;
        const maxLv = Elona.Feat.maxLevelOf(id) | 0;
        if (cur >= maxLv) continue;                       // 285809「これ以上取得できない」
        Elona.Feat.set(p, id, cur + 1);                   // 285822 `var_97(id)++`
        used++;
      }
      const points = Math.max(0, 3 - used);               // 285819 `var_65(93)--`
      this.setV65(93, points);
      // 41 = 升级技能奖励点；42 = 同值（耶鲁士人的 feat 154 让两者都 +1）
      const growthBonus = 5 + (Elona.Feat.get(p, 154) | 0);
      p.set(41, growthBonus);
      p.set(42, growthBonus);
      return { used, points, growthBonus };
    }

    /**
     * 创建时选的「特筆すべき才能」（专长技能）。
     * 源码 827531-827539（`*label_3057`）：
     *   skillgain 0, var_1503, 1
     *   skillmod var_1503, 0, 9000
     *   modgrowth 0, var_1503, 83
     *   var_1503 = 0
     * @returns {{id:number, level:number}|null}
     */
    applyBirthSkill(p, skillId) {
      const id = skillId | 0;
      if (!id || !Elona.Stats) return null;
      const S = Elona.Stats;
      if (S.skillGain) S.skillGain(p, 0, id, 1, 0, this);
      if (S.skillMod) S.skillMod(p, id, 0, 9000, this);
      if (S.modGrowth) S.modGrowth(p, id, 0, 83, this);
      return { id, level: p.skill(id) | 0 };
    }

    /**
     * 遗传因子携带的特殊物品开局加成 —— start.hsp 302598-302608 记入 var_2298..2301，
     *   在 413766-413795（*label_3057）结算：
     *     1212 軍神の欠片(chaos)   → var_2299：AP(58,173) +2000 / 充填魔力(65,25) +10000
     *     1211 レミードの欠片(rehmido) → var_2300：名声(58,34) +20000 / 深渊魔力(65,679) +20000
     *     1210 レシマスの欠片(leshimas) → var_2301：技能 100..112 / 150..191 / 300..302
     *                                  skillgain 1 + skillmod 29000 + modgrowth 200
     *     717 ロミアスの秘密(lomias) → var_2298：开场洞穴剧情（见 startLomiasLegacyScene）
     */
    _applyLegacyFlags(flags) {
      const p = this.player;
      if (!flags || !p) return;
      if (flags.chaos) {
        p.set(173, (p.get(173) | 0) + 2000);
        this.setV65(25, (this.getV65(25) | 0) + 10000);
        this.log('你继承了军神的碎片：行动力与充填魔力大幅提升。');
      }
      if (flags.rehmido) {
        p.set(34, (p.get(34) | 0) + 20000);
        this.setV65(679, (this.getV65(679) | 0) + 20000);
        this.log('你继承了雷米德的碎片：名声与深渊魔力大幅提升。');
      }
      if (flags.leshimas && Elona.Stats) {
        const S = Elona.Stats;
        const groups = [[100, 112], [150, 191], [300, 302]];
        for (const [lo, hi] of groups) {
          for (let id = lo; id <= hi; id++) {
            if (S.skillGain) S.skillGain(p, 0, id, 1, 0, this);
            if (S.skillMod) S.skillMod(p, id, 0, 29000, this);
            if (S.modGrowth) S.modGrowth(p, id, 0, 200, this);
          }
        }
        this.log('你继承了蕾西玛斯的碎片：各种技能都得到了强化。');
      }
      // lomias 仅打标记，实际剧情由 main.js 在开场过场后播放
      this._lomiasLegacy = !!flags.lomias;
    }

    /**
     * ロミアスの秘密の経験（717，var_2298）继承者的开场剧情 —— start.hsp 413800-413928。
     * 源图谱写 (28,6) 溅血并 itemcreate 705 ★《乞丐的项链》，随后一整段拉纳依尔/罗米阿斯
     * 对话；最后「…是梦吗…」收尾。网页版用消息栏呈现这段演出。
     */
    startLomiasLegacyScene() {
      if (!this.player) return { ok: false };
      const say = (who, text) => this.log(`${who}：${text}`);
      // 413803：这个洞窟……看来是个避雨的好地方。
      say('拉纳依尔', '这个洞窟……看来是个避雨的好地方。罗米阿斯，去里面确认一下有没有危险。');
      // 413816：知道了。你在这里等着。
      say('罗米阿斯', '知道了。你在这里等着。');
      // 413831 txtef 3 → 413835/413840 两条 txt_select（按源码一次性着色）
      if (this.txtef) this.txtef(3);
      this.log('有什么东西被杀了。');
      this.log('「呃啊！」');
      if (this.txtef) this.txtef(0);
      // 413843-413845：spillblood 28,6,10 + itemcreate -1,705,28,6,0
      if (Elona.Blood && Elona.Blood.spill) Elona.Blood.spill(this, 28, 6, 10);
      let made = null;
      if (Elona.ItemDB && Elona.ItemDB.createItem && Array.isArray(this.groundItems)) {
        made = Elona.ItemDB.createItem(705, 1, this.rng);
        if (made) {
          made.f[5] = 28; made.f[6] = 6;
          if (this.pushGroundItem(made)) this.refreshGroundCell(28, 6);
        }
      }
      say('拉纳依尔', '……什么声音？……罗米阿斯，你没事吧？');
      say('罗米阿斯', '没事。这洞窟似乎很久没人住了，看来可以安心住下。');
      say('拉纳依尔', '我明白了，真方便……等等，罗米阿斯，你手里拿的是什么？……呃！放回去！');
      say('罗米阿斯', '别担心。看来这是以前谁养的普蒂。有点……可爱。');
      say('拉纳依尔', '呵，连你也有这种爱好啊……过来吧，受伤的家伙要醒了。');
      this.log('…………');
      this.log('……是梦吗……？');
      return { ok: true, item: made };
    }

    /**
     * 0-NG：同一页面会话里反复「回标题 → 新建角色」时复用同一个 Game 实例（main.js:19），
     * 构造函数只在页面加载时跑一次。原 startGame 只覆盖 player 和少量 v65，上一局的
     * party / mapGround（地上扔的物品）/ homeFloors / v132 / 任务等会漏进新角色。
     * 这里把「对局状态」恢复成构造函数的初值；options/keybindings/gene/heirloom
     * 是跨存档设置，不放在 Game 实例上，不受影响。
     */
    resetForNewGame() {
      this.state = STATE.MENU;
      this.map = null;
      this.player = null;
      this.charas = [];
      this.party = [];
      this.groundItems = [];
      this.mapGround = Object.create(null);
      this.mef = new Elona.Mef();
      this.turn = 0;
      this.year = 517;
      this.messages = [];
      this.v65 = { 11: 10, 12: 12, 13: 16, 14: 10 };
      this.v132 = {};
      this.v132Fields = Object.create(null);
      this.propertySites = {};
      this.homeFloor = 1;
      this.homeFloors = {};
      this.homeNpcs = {};
      this.homeTiles = {};
      this.farmRenew = {};
      this.farmMinor = {};
      this.events = Elona.EventQueue ? new Elona.EventQueue() : null;
      this.effects = [];
      this.throwState = null;
      this.facing = 2;
      this.lockTarget = null;
      this.lockTile = null;
      this.lockGround = false;
      this.stairBack = null;
      this.dungeonDepth = 0;
      this.dungeonFloors = {};
      this.dungeonFloorLive = Object.create(null);
      this.fogMemory = Object.create(null);   // 探索记忆缓存（新游戏清空）
      this._floorKey = null;
      this.currentSaveSlot = null;
      this.savedFloorKeys = new Set();
      this.dirtyFloorKeys = new Set();
      this.deletedFloorKeys = new Set();
      this.sealOpened = Object.create(null);
      this.townSnapshot = null;
      this.transitioning = false;
      this.pendingInteraction = null;
      this.quests = [];
      this.killCounts = {};
      this.shopStocks = Object.create(null);
      this.activeQuests = [];
      this._questSeq = 0;
      this.questMap = null;
      this.townSubMap = 0;
      this.townSubMapSnapshots = {};
      this.townPos = {};
      this.townNpcTable = null;
      this.worldMap = null;
      this.worldLook = null;
      this.randSites = {};
      this.randDungeonMeta = { init: false, lastWorld: 0 };
      this.dungeonSiteId = 0;
      this.dungeonMinDepth = 1;
      this.dungeonMaxDepth = 0;
      this.dungeonCleared = false;
      this.dungeonAwake = false;
      this.dungeonKind = 0;
      this.isRandomDungeon = false;
      this.dungeonMedalSeed = 0;
      this.dungeonCoreSeed = 0;
      this.wildTrip = null;
      this.dungeonFromWorld = null;
      this.knownRecipes = {};
      this.readBooks = {};
      // 存档块 kitem.s1：var_498(0) 已知道具 / var_498(1) 获取次数（宝玉判重）
      this.itemReadCounts = {};
      this.faithObtained = Object.create(null);
      // 存档块 gdatan.s1：var_492(0) 队伍名
      this.teamName = '';
      // 存档块 news.log：var_440 新闻文本池
      this.news = [];
      this.cardDeck = {};
      this.learnedAbilities = {};
      this.materials = new Array(400).fill(0);
      this.pocket = null;
      this._inheritance = null;
      this._lomiasLegacy = false;   // 717 ロミアスの秘密开场剧情标记（每局清零）
      // 补齐 gdata/adata 及运行时持久状态（新局清零，避免串档）
      this.arenaData = null;
      this.arenaStats = null;
      this.arenaDays = null;
      this.arenaHidden = null;
      this.arenaWins = 0;
      this.petWins = 0;
      this.playtimeHours = 0;
      this.playtimeMark = undefined;
      this.concertScore = null;
      this.tidyCount = 0;
      this.slaveOffer = null;
      this.randomEventState = null;
      this.shelterReturn = null;
      this.v126 = null;
      this.mapVar126 = null;
      this.evoGauge = 0;
      this.extraMap = null;
      this.casino = null;
      // serialize() 写的是 ItemDB 上的全局神器日志，也要按新局清空
      if (Elona.ItemDB && Array.isArray(Elona.ItemDB.artifactLog)) Elona.ItemDB.artifactLog = [];
      if (Elona.Sites && Elona.Sites.bindGame) Elona.Sites.bindGame(this);
    }

    /** 用已构建好的角色开始游戏（角色创建页面确认后调用） */
    async startGame(p, classKey, opts) {
      this.resetForNewGame();          // 0-NG：必须先清上一局，再写新角色初值
      opts = opts || {};
      const rc = await Elona.Data.table('race_class');
      const race = rc.races[p.raceName] || {};
      const cls = rc.classes[p.className] || {};
      this.player = p;
      this.charas[0] = p;
      this.turn = 0;
      this.messages = [];
      // 442779：`*label_2271` 里 `var_65(93) = 3`（可选 3 个天赋）；
      // 之后每 5 级 +1，见 Stats.levelUp 的 211909-211913。
      this.setV65(93, 3);

      await this.loadAllTables();
      // 0-DD：buff 名称表（var_76）供「法术状态」面板显示
      if (Elona.Hud && Elona.Hud.loadNames) Elona.Hud.loadNames().catch(() => { });
      // PCC 调色板（var_223）与外观部件；保留创建页面已随机出的外观
      if (Elona.PCC) {
        await Elona.PCC.loadPalette();
        if (!p.pcc) Elona.PCC.ensure(p, this.rng);
        Elona.PCC.preload(p).catch(() => { });
      }
      p.inv = [];
      // 天气/以太病初始化（var_65(17)/(18)）
      if (Elona.Weather) Elona.Weather.init(this);
      // 装备槽表（*label_2235，数据来自种族 var_121(1)）——供 *label_3006 攻击驱动使用
      Elona.ItemDB.initSlots(p, p.bodySlots || (race.init || {}).body1);
      // 初始物品 / 金钱 / 友方标志 —— *label_2241（220235-220357）
      this.giveStartingItems(p, classKey || p.className);
      // 店铺槽（var_65(120..128)）：602312 / 602920 的初始化值
      //   10000 = 未开店（279029 判定）；开店时由投资改成 < 10000
      for (let i = 0; i < 9; i++) this.setV65(120 + i, 10000);
      this.setV65(123, 5000);
      this.setV65(125, 5000);
      // 0-HB：新游戏快捷槽预置（602315-602317）：var_65(41)=424 / 42=300 / 43=631
      this.setV65(41, 424);
      this.setV65(42, 300);
      this.setV65(43, 631);
      // 301008-301011 / gdatan.s1：开局队伍名 = random_title(2)，存档可改。
      if (!this.teamName && Elona.TitleText && Elona.TitleText.one) {
        try { this.teamName = Elona.TitleText.one(this.rng); } catch (e) { this.teamName = '流浪者'; }
      }
      // 602322-602323：世界地图初始坐标（北ティリス一带），下雪判定 var_65(5)/(6) 依赖它
      this.setV65(5, 22);
      this.setV65(6, 21);
      // 荷车负重上限（220013-220014）：var_65(81) = 80000 ; var_65(82) = var_65(81)
      if (Elona.Vehicle && Elona.Vehicle.syncCargoLimit) Elona.Vehicle.syncCargoLimit(this);
      // 税金滞纳月数 / 预付税额（279226-279320）
      this.setV65(179, 0);
      this.setV65(609, 0);
      // 固有 cbit 基表（213388-213457）：玩家清零
      Elona.Stats.applyInnateBits(p, this);
      // 0-FI：Purge 模式的 10000 技能点 / 能力点（221801-221820）
      if (Elona.GameMode) Elona.GameMode.applyStart(this, p);
      // 种族初始 feat（*label_0044：var_97 种族特性）+ 创建时选的天赋
      Elona.Feat.applyRaceFeats(p);
      this.applyBirthFeats(p, opts.feats);
      // A132 继承点数（0-Z57）：源码「冒险家的传承」开局（var_1481 非空）→ *label_2857
      //   302534-302557：把上一代遗产的白金币/技能点/金币/材料折算加到新角色。
      //   本项目的 opts.inherit 由角色创建页「冒险家的传承」选项传来；只有显式选择才继承，
      //   与源码「普通开局 var_1481=='' 不继承」一致。字段 41 在此直接 +=（按用户裁定「按源码叠加」）。
      if (opts.inherit && Elona.Heirloom && Elona.Heirloom.applyBonus) {
        try {
          this._inheritance = Elona.Heirloom.applyBonus(this);
          if (this._inheritance && this._inheritance.applied) {
            this.log('你继承了上一代的遗产：白金币、技能点与金币。');
            // 413771-413795：三块碎片的开局加成 + ロミアスの秘密经历标记（var_2298..2301）
            this._applyLegacyFlags(this._inheritance.flags || {});
          }
        } catch (e) { this._inheritance = null; }
      }
      // 301545/602351：var_65(97) 继承权 < 0 → 1（新档兜底，源码对所有开局生效）
      if (Elona.Heirloom && Elona.Heirloom.ensurePositive) {
        try { Elona.Heirloom.ensurePositive(this); } catch (e) { /* noop */ }
      }
      // 每日任务初始化（302351-302355：195=10、194=0、191=1、190=1）。
      //   新档必须给 190/191 一个 1..8 的初值，否则类型判定 `%1000===type` 永不成立。
      //   过夜时 DailyQuest.newDayRefresh 会用日期种子重掷为随机类型。
      p.set(195, 10); p.set(194, 0); p.set(191, 1); p.set(190, 1);
      // 442505 / 827531：创建时选的专长技能，进入游戏后立刻结算
      this.applyBirthSkill(p, opts.skill);
      // 装备加成重算（*label_2175 的 213461-213793）：DV/PV/命中/伤害/武器类型
      Elona.Stats.applyEquipment(p, this);
      // 技能/属性修正（213795-213977，含 feat 效果/神加成）与速度刷新（refreshspeed 193826）
      Elona.Stats.applySkillCorrections(p, this);
      Elona.Stats.refreshSpeed(p, this);
      // 负重上限/档位（*label_2225，末尾会再刷新一次速度）
      Elona.Feat.applyWeight(p, this);
      // 属性可能被修正 → 依 label_2174 的顺序重算 HP/MP/SP 上限
      const st2 = Elona.Stats.calcMaxStats(p, { creatureId: 0 });
      p.hpMax = st2.hpMax; p.mpMax = st2.mpMax; p.spMax = st2.spMax;
      p.hp = p.hpMax; p.mp = p.mpMax; p.sp = p.spMax;

      // 原版：角色创建后直接出现在「自家」—— 家的等级 0 时是北ティリス的洞窟，
      //   map_init 238842 `map_initcustom "home" + var_65(24)`。此前本项目从 vernis 开场，
      //   0-FS 起改为真正的自家洞窟（home0，含两个使用人与告示板）。
      this.setV65(24, 0);                    // var_65(24)：家的等级（0 = 初始洞窟）
      this.setV65(259, 0);                   // var_65(250+259)：还没搬过家
      if (Elona.Home) {
        await Elona.Sites.load();
        await Elona.Sites.mapNames();
        Elona.Home.ensureSite(this);
        await Elona.Home.enter(this, 1);
      } else {
        await this.loadMap('vernis');
      }
      this.log('欢迎来到 Elona（Web 重制版）。');
      if (Elona.Home) this.log('这里是你的家。按「回车」调查脚下的东西，用告示板可以装修与雇人。');
      const raceZh = Elona.RaceName ? Elona.RaceName.zh(p.raceName) : (race.jpName || p.raceName);
      const classZh = Elona.RaceName ? Elona.RaceName.classZh(p.className) : (cls.jpName || p.className);
      this.log(`创建角色: ${p.name} / 种族 ${raceZh} / 职业 ${classZh}`);
      this.log(`HP ${p.hpMax}  MP ${p.mpMax}  SP ${p.spMax}  Lv ${p.level}`);

      this.populateTown();
      // 0-GL / 590181-590189 `*label_4275`：槽 16..39 生成冒险者 NPC（原版新游戏 / 调试开局调用）
      if (Elona.Adventurer) Elona.Adventurer.spawnAll(this);
      // 0-Z9y：开局剧情（区块 0）由 main.js 播完后再跑地图触发链，这里不再压事件 12 ——
      //   否则「ペットとの再会」会在开场过场还在播的时候就进队列（源码是 gosub 返回后才 evadd）。
      this.state = STATE.PLAY;
      return true;
    }

    /** 城镇显示名（中文优先，见 core/towns.js 的 labelOf） */
    townName(t) {
      if (!t) return '';
      return (Elona.Towns && Elona.Towns.labelOf) ? Elona.Towns.labelOf(t) : (t.label || t.name || '');
    }

    /**
     * 城镇 NPC 生成 —— vernis 使用原版固定坐标表（239933-240034）；
     * 其他城镇按原版城镇构成生成通用店主/服务/市民（角色表 var_58(150)）。
     * 每座城镇使用 Elona.Towns 约定的固定 var_58 槽位，保证委托 clientIndex 稳定。
     */
    populateTown(townName) {
      const name = townName || (this.map && this.map.name);
      if (!this.map || this.map.name !== name) return;
      const town = Elona.Towns && Elona.Towns.byName(name);
      if (!town) return;
      const p = this.player;
      const used = new Set([`${p.x},${p.y}`]);
      let nextSlot = town.base;
      const slotEnd = town.base + town.size;
      const randomSpot = () => {
        // 219236-219237：characreate 的随机落点是 rnd(width-4)+2 / rnd(height-4)+2，
        // 不取地图最外两圈（家坐标因此也不会落到 0,0）。
        for (let t = 0; t < 2000; t++) {
          const x = 2 + this.rng.rnd(Math.max(1, this.map.width - 4));
          const y = 2 + this.rng.rnd(Math.max(1, this.map.height - 4));
          if (!this.map.walkable(x, y)) continue;
          if (Math.abs(x - p.x) <= 1 && Math.abs(y - p.y) <= 1) continue;
          const k = `${x},${y}`;
          if (used.has(k)) continue;
          used.add(k);
          return { x, y };
        }
        return null;
      };
      const spawn = (creatureId, x, y, role, level, extra, entry) => {
        const slot = nextSlot++;
        if (slot >= slotEnd) return null;
        let pos;
        if ((x | 0) < 0) pos = randomSpot();
        else {
          const k = `${x},${y}`;
          if (!this.map.walkable(x, y) || used.has(k)) return null;
          used.add(k);
          pos = { x, y };
        }
        if (!pos) return null;
        let c = null;
        try {
          c = Elona.CharaFactory.create(this, creatureId, Math.max(1, level | 0), pos.x, pos.y, { index: slot });
        } catch (_) {
          return null;
        }
        if (!c) return null;
        // 0-Z9z：rel / ai 来自源码 `var_58(9) = var_58(69) = -1`（敌对卫兵）
        //   与 `var_58(202) = 2`（市民）。奥尔德兰的 572/573/574 卫兵是敌对的，
        //   城镇表此前只能生成中立 NPC，这批人会变成「站着不动的市民」。
        const rel = (entry && entry.rel !== undefined) ? (entry.rel | 0) : 0;
        c.set(9, rel);
        c.set(69, rel);
        if (role) c.set(150, role);
        if (extra) extra(c);
        // 0-Z50 / 219323-219324 + 593854-593867：记下「家」坐标并设为归位式游荡，
        // 城镇 NPC 只会在出生点附近 ±1~2 格活动，远离时逐格回家。
        c.set(171, pos.x);
        c.set(172, pos.y);
        c.set(202, (entry && entry.ai !== undefined) ? (entry.ai | 0) : 2);
        if (extra) extra(c);
        return c;
      };

      const table = this.townNpcTable && this.townNpcTable[name];
      const folkPool = [16, 39, 440, 441, 495, 69, 70, 74, 269, 326];
      if (table && Array.isArray(table.npcs)) {
        // 原版 map_init_main 固定 NPC 表（tools/extract_town_npcs.py 提取）
        for (const e of table.npcs) {
          // 0-FZ / C3：剧情条件 NPC 按 map_init_main 的 var_65(250+N) 条件生成
          //   （求值器在 core/townnpc.js；未登记条件时保守跳过）。
          if (e.cond && !(Elona.TownNpc && Elona.TownNpc.passes(this, e))) continue;
          const times = Math.max(1, e.count | 0);
          for (let i = 0; i < times; i++) {
            const cid = e.id ? (e.id | 0) : folkPool[this.rng.rnd(folkPool.length)];
            const role = e.id ? (e.role | 0) : ((e.role | 0) || 4);
            const isShop = (role >= 1000 && role < 2000) || role === 2003;
            const lv = e.level
              || (role >= 5 ? 8 + this.rng.rnd(8) : 3 + this.rng.rnd(5));
            const extra = (c) => {
              if (isShop && (e.level | 0) > 0) c.set(151, e.level | 0);
              if (e.sprite > 0) c.set(7, e.sprite | 0);
              if (e.sex >= 0) c.set(8, e.sex | 0);
            };
            spawn(cid, e.x, e.y, role, lv, extra, e);
          }
        }
      } else {
        // JSON 缺失时的兜底：通用店主/服务/市民
        const generic = [
          [1, 1006, 8], [41, 1004, 8], [1, 1005, 8], [40, 7, 8],
          [74, 12, 8], [70, 9, 8], [69, 8, 8], [77, 14, 5],
          [16, 4, 3],
        ];
        for (const [id, role, lv] of generic) {
          const isShop = (role >= 1000 && role < 2000) || role === 2003;
          spawn(id, -3, 0, role, lv, isShop ? (c) => c.set(151, lv) : null);
        }
      }

      // 0-Z18：252304-252632 的节日临时 NPC / 祭品。原版由 *label_2477/2478
      // 在 map_reload 前生成；本项目在城镇基础 NPC 之后同批生成，节日地图物件
      // 已由 loadMap 从 *_fest.json 放入地面。
      if (Elona.FestivalMap && Elona.FestivalMap.spawnContent) {
        Elona.FestivalMap.spawnContent(this);
      }

      // 0-Z40 / shopN.s2：店主按编号读回库存；刚重建的城镇 NPC 尚未分配 153，
      // 这类店留到首次 open() 分配编号后再写快照。
      this.restoreShopStocks();
      this.syncCharaCells();
      this.log(`${this.townName(town)} 的街道上可以看到店主、市民和服务区 NPC。`);
    }

    /**
     * A49：map_init 里直接用 `characreate` 放置、且不在 town_npcs 表里的固定 NPC。
     *   源码依据：
     *     238647-238660  地图 25（拉娜）：`var_65(250+273)==1` 时放诺恩（605）@(23,4)
     *     244275-244288  地图 79（中央神殿）：665 @(20,13)、诺恩（605）@(15,10)
     *     238547-238563  地图 34（ミラル工房）：208 @(17,11)、209 @(8,16)
     *                    （`var_58(150)=1016, 100` 奖章交换店）、164 ×5 随机站位
     *   诺恩的对话分支（389022-389094）负责世界地图切换（见 Game.travelToWorld）。
     *
     * 列表项：[物种, x, y, opts?]；x === -3 表示随机站位（`characreate -1,id,-3,0`）。
     *   opts.role   var_58(150)   0-Z71：1016 = 奖章交换店
     *   opts.rank   var_58(151)   店等级
     * @returns {number} 实际生成数量
     */
    spawnMapInitNpcs(mapId) {
      if (!Elona.CharaFactory || !this.map) return 0;
      const id = mapId | 0;
      const list = [];
      // 238611-238645：地图 21（アクリ・テオラ / cyberdome）固定 NPC 与终端物品
      if (id === 21) {
        list.push([173, 9, 16, { role: 1011, rank: 10 }]);
        list.push([173, 9, 8, { role: 1011, rank: 10 }]);
        list.push([322, 28, 7, { role: 3 }]);
        if ((this.getV65(250 + 254) | 0) >= 1 && (this.getV65(250 + 2) | 0) < 200) {
          list.push([526, 17, 21, { role: 3 }]);
        }
        for (let i = 0; i < 4; i++) {
          list.push([171, -3, 0, { role: 4 }]);
          list.push([172, -3, 0, { role: 4 }]);
        }
        // 238614-238617：itemcreate -1, 171, 19, 5, 0; f[25]=1, f[21]=1
        if (Elona.ItemDB && Elona.ItemDB.createItem && Array.isArray(this.groundItems)) {
          const has171 = this.groundItems.some((it) => it && (it.id | 0) === 171 && (it.f[5] | 0) === 19 && (it.f[6] | 0) === 5);
          if (!has171) {
            try {
              const it = Elona.ItemDB.createItem(171, 1, this.rng);
              if (it) {
                it.f[5] = 19; it.f[6] = 5; it.f[25] = 1; it.f[21] = 1;
                this.groundItems.push(it);
                if (this.refreshGroundCell) this.refreshGroundCell(19, 5);
              }
            } catch (_) { /* noop */ }
          }
        }
      }
      if (id === 25 && (this.getV65(250 + 273) | 0) === 1) list.push([605, 23, 4]);
      if (id === 79) {
        list.push([665, 20, 13]);
        list.push([605, 15, 10]);
      }
      // 242665-242993：阿穆尔暗笼 74（魂之限）1 层 3haka —— 637 护送对象 + 村民，
      //   以及「此前击破过的 BOSS 以灵魂形式现身」的条件 NPC（250+NNN == 1001）。
      if (id === 74 && (this.getV65(22) | 0) === 1) {
        list.push([637, 27, 18, { role: 3, ai: 3 }]);     // 护送对象
        for (const [sp, sx, sy] of [[516, 8, 9], [504, 18, 13], [458, 14, 13],
          [435, 14, 14], [419, 18, 9], [418, 22, 9], [417, 14, 9], [2, 42, 9],
          [139, 37, 13], [146, 37, 14], [141, 42, 13], [143, 33, 9], [80, 36, 13],
          [144, 45, 9], [145, 44, 9]]) {
          list.push([sp, sx, sy, { role: 4 }]);
        }
        // 242752-242888：条件是 250+NNN == 1001（已击破）的亡魂
        for (const [slot, sp, sx, sy] of [
          [371, 941, 9, 8], [370, 940, 10, 9], [369, 939, 12, 9],
          [222, 300, 39, 25], [206, 230, 35, 25], [212, 257, 44, 23],
          [208, 242, 42, 25], [234, 365, 39, 28], [228, 368, 33, 29],
          [251, 517, 37, 25], [271, 659, 16, 23], [292, 743, 10, 25],
          [294, 710, 13, 25], [293, 755, 16, 25],
        ]) {
          if ((this.getV65(250 + slot) | 0) === 1001) list.push([sp, sx, sy, { role: 4 }]);
        }
        // 242850：250+292 == 1001 时另有随机位置的 740
        if ((this.getV65(250 + 292) | 0) === 1001) list.push([740, -3, 0, { role: 4 }]);
        // 其余条件的阈值各不相同，逐条照抄源码
        if ((this.getV65(250 + 231) | 0) === 1005) list.push([524, 41, 28, { role: 4 }]);
        if ((this.getV65(250 + 203) | 0) === 1006) list.push([222, 45, 29, { role: 4 }]);
        if ((this.getV65(250 + 291) | 0) === 1005) list.push([702, 19, 25, { role: 4 }]);
        if ((this.getV65(250 + 232) | 0) === 1004) list.push([737, 10, 29, { role: 4 }]);
        if ((this.getV65(250 + 275) | 0) >= 5) list.push([672, 13, 29, { role: 4 }]);
        if ((this.getV65(250 + 272) | 0) >= 3) list.push([789, 10, 29, { role: 4 }]);
        if ((this.getV65(250 + 325) | 0) === 2) list.push([886, 19, 28, { role: 4 }]);
        const v318 = this.getV65(250 + 318) | 0;
        if (v318 >= 1001) list.push([860, 19, 29, { role: 4 }]);
        if (v318 >= 101) {
          list.push([863, -3, 0, { role: 4 }]);
          list.push([859, -3, 0, { role: 4 }]);
        }
        if ((this.getV65(250 + 360) | 0) >= 101) list.push([923, 27, 16, { role: 4 }]);
        if ((this.getV65(250 + 361) | 0) >= 60) {
          list.push([925, 36, 9, { role: 4 }]);
          list.push([926, 39, 9, { role: 4 }]);
        }
        // 242976-242992：repeat 8 的 465（role 4）与 191（无 role），都敌对
        for (let i = 0; i < 8; i++) {
          list.push([465, -3, 0, { role: 4, rel: -1, ai: 2 }]);
          list.push([191, -3, 0, { rel: -1, ai: 2 }]);
        }
      }
      // 242994-243104：74 的 2 层 3haka2 —— 15 名「亡魂」按 250+395..409 == 1 出现
      if (id === 74 && (this.getV65(22) | 0) === 2) {
        for (const [slot, sp, sx, sy] of [
          [395, 379, 43, 20], [396, 378, 45, 20], [397, 377, 47, 20],
          [398, 175, 43, 17], [399, 177, 45, 17], [400, 178, 47, 17],
          [401, 938, 21, 6], [402, 492, 23, 6], [403, 421, 23, 6],
          [404, 385, 27, 6], [405, 384, 29, 6], [406, 26, 31, 6],
          [407, 27, 33, 6], [408, 32, 21, 10], [409, 25, 23, 10],
        ]) {
          if ((this.getV65(250 + slot) | 0) === 1) list.push([sp, sx, sy, { role: 4 }]);
        }
      }
      // 243592-243608：74 的 60 层 meiq106 —— 迷子 1034 @(8,21)
      if (id === 74 && (this.getV65(22) | 0) === 60) {
        list.push([1034, 8, 21, { role: 4 }]);
      }
      // 243198 等：楼梯口的亡魂守卫 1037 —— 只出现在 11/12/16/26/36/46/56 层
      if (id === 74) {
        const g1037 = {
          11: [17, 2], 12: [17, 2], 16: [17, 12], 26: [17, 12],
          36: [17, 12], 46: [17, 12], 56: [17, 12],
        };
        const pos = g1037[this.getV65(22) | 0];
        if (pos) list.push([1037, pos[0], pos[1], { role: 3, ai: 3 }]);
      }
      // 238265-238295：地图 32（パルミア大使館 / office_1）固定 NPC
      //   4 名店主(173, role=1012/1013, rank=10)、3 名 16(role=4)、3 名 39(role=4)、4 名吟游诗人 77(role=14)
      if (id === 32) {
        list.push([173, 9, 2, { role: 1012, rank: 10 }]);
        list.push([173, 15, 2, { role: 1012, rank: 10 }]);
        list.push([173, 21, 2, { role: 1013, rank: 10 }]);
        list.push([173, 3, 2, { role: 1013, rank: 10 }]);
        for (let i = 0; i < 3; i++) {
          list.push([16, -3, 0, { role: 4 }]);
          list.push([39, -3, 0, { role: 4 }]);
        }
        for (let i = 0; i < 4; i++) {
          list.push([77, 3 + i * 6, 9, { role: 14 }]);
        }
      }
      // 0-Z★：北提里斯（world 4）一批 kind 6/2 的 map_initcustom 固定图 —— 它们不走
      //   城镇表（populateTown），NPC 与地面物品全靠 map_init 里的 characreate /
      //   itemcreate 生成。此前 spawnMapInitNpcs 完全没有这些分支，进图后空无一人。
      const drops = [];      // `itemcreate -1, id, x, y` + 随后的 var_99(...) 覆写
      const monsters = [];   // `gosub *label_2457` + `characreate -1, 0, -3, 0`
      // 238186-238203：墓地 10（grave_1）—— 时钟塔任务（var_65(691)==11）时的 1145，
      //   墓碑上的书 24，以及 var_126(10)=7 → 7/2=3 只随机怪物。
      if (id === 10) {
        if ((this.getV65(691) | 0) === 11) list.push([1145, 19, 13, { role: 3 }]);
        drops.push([24, 17, 7, { 25: 24 }]);
        for (let i = 0; i < 3; i++) monsters.push(0);
      }
      // 238216-238262：众神休战地 20（shrine_1）—— 祈祷次数达标后出现的 1056 与神像 1249，
      //   8 座祭坛 171（var_99(25)=神格 1..8、var_99(21)=1），var_126(10)=10 → 5 只随机怪物。
      if (id === 20) {
        if ((this.getV65(691) | 0) >= 1) {
          list.push([1056, 16, 4, { role: 3 }]);
          drops.push([1249, 25, 16, null]);
        }
        const altars = [
          [10, 8, 1], [13, 8, 2], [10, 13, 5], [13, 13, 4],
          [20, 8, 3], [23, 8, 7], [20, 13, 6], [23, 13, 8],
        ];
        for (const [ax, ay, godId] of altars) drops.push([171, ax, ay, { 25: godId, 21: 1 }]);
        for (let i = 0; i < 5; i++) monsters.push(0);
      }
      // 238817-238841：三座混沌之城 22（兽）/ 23（机甲）/ 24（奇形）共用 god，
      //   各在图心 (12,14) 放一尊神像（175 / 177 / 178，无 role）。
      if (id === 22 || id === 23 || id === 24) {
        const godSpecies = id === 22 ? 175 : (id === 23 ? 177 : 178);
        list.push([godSpecies, 12, 14, { role: 0 }]);
      }
      // 238587-238606：妹妹馆 29（sister）—— 妹妹 249 开「妹妹的店」(role=1019)，
      //   绘本 668 ×4（var_1627==0 时放置），211 ×6、246 ×8 随机站位。
      if (id === 29) {
        drops.push([668, 12, 8, { 26: 4 }]);
        list.push([249, 12, 6, { role: 1019 }]);
        for (let i = 0; i < 6; i++) list.push([211, -3, 0, { role: 3 }]);
        for (let i = 0; i < 8; i++) list.push([246, -3, 0, { role: 3 }]);
      }
      // 238347-238442：提里斯关所（43 北 / 45 南）→ station-nt1
      //   杂货店 1@(7,23) role=1006 rank=10（sngeneral）、旅店 1@(16,19) role=1005 rank=8（sninn）、
      //   调酒师 70@(17,13) role=9、门卫 353@(7,3) role=23、吟游诗人 77 ×2、
      //   9/159/160/161 ×2（var_58(9)=var_58(69)=-1）。
      if (id === 43 || id === 45) {
        if (id === 45 && (this.getV65(576) | 0) >= 1) list.push([893, 9, 10, { role: 3 }]);
        if (id === 43 && (this.getV65(541) | 0) >= 2) list.push([686, 15, 22, { role: 3 }]);
        if (id === 43 && (this.getV65(252) | 0) >= 505) list.push([805, 16, 22, { role: 3 }]);
        list.push([1, 7, 23, { role: 1006, rank: 10 }]);
        list.push([1, 16, 19, { role: 1005, rank: 8 }]);
        list.push([70, 17, 13, { role: 9 }]);
        list.push([353, 7, 3, { role: 23 }]);
        for (let i = 0; i < 2; i++) {
          list.push([9, -3, 0, { role: 3 }]);
          list.push([159, -3, 0, { role: 3, rel: -1 }]);
          list.push([160, -3, 0, { role: 3, rel: -1 }]);
          list.push([161, -3, 0, { role: 3, rel: -1 }]);
        }
        list.push([77, 5, 7, { role: 14 }]);
        list.push([77, 8, 7, { role: 14 }]);
      }
      // 238565-238574：魔女居所 84（shoten）—— 魔女 207 @(10,6)
      if (id === 84) list.push([207, 10, 6, { role: 3 }]);
      // 238576-238585：恶魔岬 93（proud）—— 953 @(4,6)
      if (id === 93) list.push([953, 4, 6, { role: 3 }]);
      // 238382-238405：冒险研讨班 87 的大厅 semi1 —— 训练师 40@(4,7) role=7、
      //   900@(10,10) role=3、626 ×3 role=4（var_58(9)=var_58(69)=-1）、
      //   901 ×4 role=4，另有钱 24 ×25 @(13,15)。
      //   （教室 semi2 是 var_65(22) 2..5 的分支，属另行进入的子图，这里只处理大厅。）
      if (id === 87) {
        const sub = this.getV65(22) | 0;
        if (sub <= 1) {
          // 大厅 semi1
          drops.push([24, 13, 15, { 25: 25 }]);
          list.push([900, 10, 10, { role: 3 }]);
          list.push([40, 4, 7, { role: 7 }]);
          for (const [bx, by] of [[3, 7], [7, 5], [6, 9]]) {
            list.push([626, bx, by, { role: 4, rel: -1 }]);
          }
          for (const [sx, sy] of [[3, 15], [5, 15], [12, 15], [17, 18]]) {
            list.push([901, sx, sy, { role: 4 }]);
          }
        } else {
          // 239427-239500：教室 semi2（`var_65(22)` 2..5）——
          //   讲师按子图取 896/897/898/899 @(7,3)，另有 902@(15,1) 与 901 ×10 学生。
          const teacher = 894 + sub;          // sub2 → 896 … sub5 → 899
          list.push([teacher, 7, 3, { role: 3 }]);
          list.push([902, 15, 1, { role: 3 }]);
          for (const [sx, sy] of [[2, 6], [2, 8], [2, 10], [2, 12], [5, 8],
            [5, 10], [5, 12], [8, 10], [8, 12], [11, 8]]) {
            list.push([901, sx, sy, { role: 0 }]);
          }
        }
      }
      // 238481-238545：烟与烟斗亭 46（inn1，南提里斯）—— 旅店老板 1@(19,10) role=1005 rank=8（sninn）、
      //   351@(26,16)、352@(4,3)；35 ×5 酒客与 271/269/272/274、239 ×4、326 都是无职能客人（role 0）；
      //   9/159/36/8/185 ×2 随机站位（159/36 带 var_58(9)=var_58(69)=-1）。
      if (id === 46) {
        list.push([1, 19, 10, { role: 1005, rank: 8 }]);
        list.push([351, 26, 16, { role: 3 }]);
        for (const [cx, cy] of [[25, 15], [25, 17], [27, 18], [27, 16], [26, 17]]) {
          list.push([35, cx, cy, { role: 0 }]);
        }
        list.push([352, 4, 3, { role: 3 }]);
        list.push([271, 4, 2, { role: 0 }]);
        list.push([269, 3, 3, { role: 0 }]);
        list.push([272, 4, 4, { role: 0 }]);
        list.push([274, 5, 4, { role: 0 }]);
        for (const [ex, ey] of [[24, 3], [26, 4], [25, 5], [25, 9]]) list.push([239, ex, ey, { role: 0 }]);
        list.push([326, 12, 9, { role: 0 }]);
        for (let i = 0; i < 2; i++) {
          list.push([9, -3, 0, { role: 0 }]);
          list.push([159, -3, 0, { role: 0, rel: -1 }]);
          list.push([36, -3, 0, { role: 0, rel: -1 }]);
          list.push([8, -3, 0, { role: 0 }]);
          list.push([185, -3, 0, { role: 0 }]);
        }
      }
      // 241867-241976：乌尔姆·雷宗 71（1iseki，北提里斯外传遗迹）—— 主角 612@(40,14)，
      //   主线进度 v65(252)>=368 时出现 606@(24,4)，526@(28,20)，
      //   v65(569)>=1 时 868/34/33，v65(617)>=1 时 790；另有 74(role=12 治疗师)、
      //   武具店 1(1001,12)、杂货店 1(1006,10)、鉴定 41(5)、调酒 70(9)、训练师 40(7)、
      //   魔法店 41(1004,21)、260/261 ×3（role=3, ai=2, 关系 -1），最后 15 只随机怪物。
      if (id === 71) {
        list.push([612, 40, 14, { role: 3 }]);
        if ((this.getV65(252) | 0) >= 368) list.push([606, 24, 4, { role: 3 }]);
        list.push([526, 28, 20, { role: 3 }]);
        if ((this.getV65(569) | 0) >= 1) {
          list.push([868, 30, 6, { role: 3 }]);
          list.push([34, 22, 28, { role: 3 }]);
          list.push([33, 32, 1, { role: 3 }]);
        }
        if ((this.getV65(617) | 0) >= 1) list.push([790, 32, 2, { role: 3 }]);
        for (let i = 0; i < 2; i++) {
          list.push([159, -3, 0, { role: 4 }]);
          list.push([160, -3, 0, { role: 4 }]);
          list.push([161, -3, 0, { role: 4 }]);
        }
        list.push([74, 10, 23, { role: 12 }]);
        list.push([1, 34, 22, { role: 1001, rank: 12 }]);
        list.push([1, 42, 24, { role: 1006, rank: 10 }]);
        list.push([41, 14, 25, { role: 5 }]);
        list.push([70, 51, 8, { role: 9 }]);
        list.push([40, 10, 26, { role: 7 }]);
        list.push([41, 35, 26, { role: 1004, rank: 21 }]);
        for (let i = 0; i < 3; i++) {
          list.push([260, -3, 0, { role: 3, ai: 2, rel: -1 }]);
          list.push([261, -3, 0, { role: 3, ai: 2, rel: -1 }]);
        }
        for (let i = 0; i < 15; i++) monsters.push(0);
      }
      // 241845-241862：众神旧战场 86（shrine_2，world 70）—— var_126(10)=20 → 10 只随机怪物，
      //   另有 687@(16,15)、688@(17,15)、857@(18,28) 三名固定居民。
      if (id === 86) {
        for (let i = 0; i < 10; i++) monsters.push(0);
        list.push([687, 16, 15, { role: 3 }]);
        list.push([688, 17, 15, { role: 3 }]);
        list.push([857, 18, 28, { role: 3 }]);
      }
      // 241480-241551：扎伊尔 92（zaile，world 91）—— 946/947/948/951 居民、949 旅店(1005,5)、
      //   952 ×2 role=4，以及 4 名「商人 950」按 var_58(7) 换贴图开不同店：
      //   小吃摊(1005,5, 图1057) / 室内用品(1012,10, 图1027) / 杂货(1009,30, 图1057) /
      //   面包房(1003,5, 图1026)。var_58(8)=性别、var_58(188)=语气、var_58(13)/18=店内配置。
      if (id === 92) {
        list.push([946, 49, 60, { role: 3 }]);
        list.push([947, 95, 7, { role: 3 }]);
        list.push([948, 38, 31, { role: 3 }]);
        list.push([949, 8, 31, { role: 1005, rank: 5 }]);
        list.push([951, 25, 31, { role: 3 }]);
        list.push([952, 63, 48, { role: 4 }]);
        list.push([952, 69, 48, { role: 4 }]);
        list.push([950, 37, 50, { role: 1005, rank: 5, sprite: 1057, sex: 0, tone: 1, f18: 0 }]);
        list.push([950, 17, 27, { role: 1012, rank: 10, sprite: 1027, sex: 1, tone: 2, f18: 0, f13: 18 }]);
        list.push([950, 18, 42, { role: 1009, rank: 30, sprite: 1057, sex: 0, tone: 1, f18: 1 }]);
        list.push([950, 59, 35, { role: 1003, rank: 5, sprite: 1026, sex: 1, tone: 2, f18: 2, f13: 6 }]);
      }
      // 241378-241479：塞比 94（sebi，world 91）—— 13 名 960（图 1090 的 9 名 + 图 1091 的 4 名，
      //   var_58(8)=性别、var_58(188)=语气随组切换），另有 12 只 Species 961 的随机怪物。
      if (id === 94) {
        const sebi = [
          [3, 13, 1090, 0, 0], [5, 11, 1090, 0, 0], [3, 9, 1090, 0, 0],
          [5, 9, 1090, 0, 0], [7, 9, 1090, 0, 0], [9, 9, 1090, 0, 0],
          [11, 9, 1090, 0, 0], [9, 11, 1090, 0, 0], [11, 11, 1090, 0, 0],
          [3, 11, 1091, 1, 1], [5, 13, 1091, 1, 1], [7, 13, 1091, 1, 1],
          [7, 11, 1091, 1, 1],
        ];
        for (const [sx, sy, sprite, sex, tone] of sebi) {
          list.push([960, sx, sy, { role: 3, sprite, sex, tone }]);
        }
        for (let i = 0; i < 12; i++) monsters.push(961);
      }
      // 241676-241844：拉斯基利斯谷·南 95（ras_south）—— 982/981/980 三名头目，
      //   955 ×8 与 954 ×8（ai=2）、956 ×7、957 ×7、958 ×8、959 ×8 全部是固定居民。
      if (id === 95) {
        list.push([982, 45, 25, { role: 3 }]);
        list.push([981, 73, 11, { role: 3 }]);
        list.push([980, 64, 38, { role: 3 }]);
        for (const [px, py] of [[1, 9], [4, 11], [1, 15], [4, 17], [3, 29], [7, 25], [2, 37], [9, 33]]) {
          list.push([955, px, py, { role: 3, ai: 2 }]);
        }
        for (const [px, py] of [[12, 17], [17, 22], [18, 11], [25, 17], [29, 3], [23, 5], [4, 3], [11, 7]]) {
          list.push([954, px, py, { role: 3, ai: 2 }]);
        }
        for (const [px, py] of [[6, 49], [12, 57], [68, 7], [50, 22], [30, 30], [69, 58], [30, 64]]) {
          list.push([956, px, py, { role: 3 }]);
        }
        for (const [px, py] of [[72, 16], [53, 56], [48, 11], [34, 55], [32, 40], [73, 41], [63, 58]]) {
          list.push([957, px, py, { role: 3 }]);
        }
        for (const [px, py] of [[64, 26], [10, 68], [24, 34], [46, 61], [48, 49], [64, 50], [50, 34], [21, 44]]) {
          list.push([958, px, py, { role: 3 }]);
        }
        for (const [px, py] of [[76, 28], [56, 40], [7, 49], [75, 65], [40, 7], [56, 41], [38, 48], [75, 17]]) {
          list.push([959, px, py, { role: 3 }]);
        }
      }
      // 241552-241675：拉斯基利斯谷·西 96（ras0 + ras02..ras09）——
      //   每张子图都有自己的楼梯（`cell_featset x, y, 233, 11, 目标sub>` 下行 /
      //   `…, 233, 10, 目标sub` 上行）与少量居民：
      //     sub1 ras0（本节）：993/992/991/990；下行 (42,27)→2
      //     sub2 ras02：无 NPC；下行 (83,12)→3、上行 (1,7)→1
      //     sub3 ras03：994×3；下行 (25,1)→4、上行 (1,26)→2
      //     sub4 ras04：994×3 + 995@(14,29) + 246(白猫)@(15,30)；下行 (45,25)→5、上行 (26,53)→3
      //     sub5 ras05：1001@(15,3) + 994@(28,46)/(21,45)；下行 (27,31)→6、上行 (1,43)→4
      //     sub6 ras06：无 NPC；下行 (45,20)→7、上行 (1,19)→5
      //     sub7 ras07：无 NPC；下行 (1,1)→8、上行 (1,27)→6
      //     sub8 ras08：无 NPC；下行 (28,1)→9、上行 (8,24)→7
      //     sub9 ras09：1014@(8,10)；上行 (26,23)→8
      if (id === 96) {
        const sub = this.getV65(22) | 0;
        const R = Elona.MapFeat;
        // [x, y, type(10 上 / 11 下), 目标 sub]
        const stairs = {
          1: [[42, 27, 11, 2]],
          2: [[83, 12, 11, 3], [1, 7, 10, 1]],
          3: [[25, 1, 11, 4], [1, 26, 10, 2]],
          4: [[45, 25, 11, 5], [26, 53, 10, 3]],
          5: [[27, 31, 11, 6], [1, 43, 10, 4]],
          6: [[45, 20, 11, 7], [1, 19, 10, 5]],
          7: [[1, 1, 11, 8], [1, 27, 10, 6]],
          8: [[28, 1, 11, 9], [8, 24, 10, 7]],
          9: [[26, 23, 10, 8]],
        };
        if (R && R.write && stairs[sub]) {
          for (const [sx, sy, st, to] of stairs[sub]) {
            R.write(this, sx, sy, 233, st, to, 0);
          }
        }
        if (sub === 1) {
          list.push([993, 36, 24, { role: 3 }]);
          list.push([992, 16, 11, { role: 3 }]);
          list.push([991, 23, 25, { role: 3 }]);
          list.push([990, 25, 25, { role: 3 }]);
        } else if (sub === 3) {
          for (const [nx, ny] of [[6, 32], [32, 9], [28, 11]]) list.push([994, nx, ny, { role: 3 }]);
        } else if (sub === 4) {
          for (const [nx, ny] of [[37, 10], [29, 8], [36, 33]]) list.push([994, nx, ny, { role: 3 }]);
          list.push([995, 14, 29, { role: 3 }]);
          list.push([246, 15, 30, { role: 3 }]);
        } else if (sub === 5) {
          list.push([1001, 15, 3, { role: 3 }]);
          for (const [nx, ny] of [[28, 46], [21, 45]]) list.push([994, nx, ny, { role: 3 }]);
        } else if (sub === 9) {
          list.push([1014, 8, 10, { role: 3 }]);
        }
      }
      // 0-Z71：米拉尔与加洛克工房 —— 209（伝説の職人ミラル）开奖章兑换店，等级 100。
      if (id === 34) {
        list.push([208, 17, 11, { role: 3 }]);
        list.push([209, 8, 16, { role: 1016, rank: 100 }]);
        for (let i = 0; i < 5; i++) list.push([164, -3, 0, { role: 3 }]);
      }
      // 0-Z72：244198-244210 —— 地图 82（10dwa）放 652（イルマ，隐藏工房附魔师）
      //   @(17,11)、651（サリム）@(26,7)、164 ×5 随机站位，三者都是固定居民（role=3）。
      if (id === 82) {
        list.push([652, 17, 11, { role: 3 }]);
        list.push([651, 26, 7, { role: 3 }]);
        for (let i = 0; i < 5; i++) list.push([164, -3, 0, { role: 3 }]);
      }
      // 243610-243694：伊尔瓦神立图书馆 72（3lib）—— 第三章「真身」的舞台。
      //   玛利亚 622@(30,24)、索菲亚 624@(31,3)；`250+266 >= 1002` 时阿莉贝尔
      //   796@(24,16) 出现（此时巨大蚁已在本层回合事件里被清除，见 mapturnevent）；
      //   `250+266 >= 6` 时魔法书作家 621 换成 642 的贴图（源码 var_58(7)=642+19*1000）。
      //   另有 4 名店员 620、4 名读者 623、随机刷新的 264/354 各 3 只。
      if (id === 72) {
        if ((this.getV65(250 + 266) | 0) >= 1002) list.push([796, 24, 16, { role: 3 }]);
        list.push([624, 31, 3, { role: 3 }]);
        list.push([622, 30, 24, { role: 3 }]);
        const sp = (this.getV65(250 + 266) | 0) >= 6 ? (642 + 19 * 1000) : 0;
        list.push([621, 32, 27, sp ? { role: 3, sprite: sp } : { role: 3 }]);
        list.push([620, 1, 22, { role: 1020 }]);
        list.push([620, 22, 23, { role: 1008, rank: 38 }]);
        list.push([620, 11, 23, { role: 1003, rank: 25 }]);
        list.push([620, 4, 25, { role: 1004, rank: 32 }]);
        for (let i = 0; i < 3; i++) {
          list.push([572, -3, 0, { role: 4 }]);
          list.push([573, -3, 0, { role: 4 }]);
          list.push([574, -3, 0, { role: 4 }]);
        }
        for (let i = 0; i < 3; i++) {
          list.push([264, -3, 0, { role: 2, ai: 2, rel: -1 }]);
          list.push([354, -3, 0, { role: 2, ai: 2, rel: -1 }]);
        }
        for (let i = 0; i < 4; i++) list.push([623, -3, 0, { role: 3 }]);
      }
      // 243697-243848：阳牢之塔 75 —— 1 层 3sazin、60 层 4sazin（绿洲度假地）。
      //   第三章三名委托 NPC 都在这里：西纳阿 640@(39,6)、卡加多 641@(32,21)
      //   （`250+269 < 1000` 时才在，任务推进后他搬到收获船）、拉谢尔 639@(7,17)
      //   （60 层）。此前 fileOf(75) 退回 vernis，整座塔都进不去。
      if (id === 75) {
        const fl = this.getV65(22) | 0;
        if (fl >= 60) {
          list.push([639, 7, 17, { role: 3 }]);
          for (const [sx, sy] of [[33, 1], [34, 1], [35, 1]]) list.push([337, sx, sy, { role: 2, ai: 2, rel: -1 }]);
          list.push([407, 22, 18, { role: 1003, rank: 20 }]);
          list.push([407, 18, 20, { role: 1002, rank: 30 }]);
          list.push([407, 12, 20, { role: 1004, rank: 18 }]);
          for (let i = 0; i < 16; i++) list.push([263, -3, 0, { role: 3 }]);
        } else {
          list.push([640, 39, 6, { role: 3 }]);
          if ((this.getV65(250 + 269) | 0) < 1000) list.push([641, 32, 21, { role: 3 }]);
          list.push([1, 24, 20, { role: 1001, rank: 22 }]);
          list.push([1, 12, 9, { role: 1006, rank: 35 }]);
          list.push([41, 8, 15, { role: 1004, rank: 21 }]);
          list.push([1, 13, 22, { role: 1005, rank: 28 }]);
          list.push([70, 25, 8, { role: 9 }]);
          list.push([40, 9, 22, { role: 7 }]);
          list.push([41, 22, 9, { role: 5 }]);
          list.push([69, 24, 6, { role: 8 }]);
          list.push([74, 37, 28, { role: 12 }]);
          for (const [sx, sy] of [[1, 23], [8, 1]]) list.push([634, sx, sy, { role: 2, ai: 2, rel: -1 }]);
          for (const [sx, sy] of [[43, 2], [1, 1]]) list.push([255, sx, sy, { role: 2, ai: 2, rel: -1 }]);
          for (let i = 0; i < 4; i++) list.push([260, -3, 0, { role: 2, ai: 2, rel: -1 }]);
          for (let i = 0; i < 8; i++) list.push([180, -3, 0, { role: 3, rel: -1 }]);
        }
      }
      // 243850-243999：沉睡的神舰 80 —— 1 层 7bship、60 层 8bship（上層）、70 层 87bship。
      //   第三章「铁骑士加鲁吉姆」的 668@(15,10) 在 60 层；1 层的 817 是
      //   「旧友的重逢」护送到位后的贝尔法特（`250+309 >= 1000` 才出现）。
      if (id === 80) {
        const fl = this.getV65(22) | 0;
        if (fl >= 70) {
          list.push([669, 9, 3, { role: 19, sprite: 761 + 15 * 1000, sex: 1 }]);
          list.push([669, 7, 7, { role: 19, sprite: 761 + 15 * 1000, sex: 0 }]);
          list.push([669, 3, 11, { role: 19, sprite: 761 + 15 * 1000, sex: 1 }]);
          list.push([669, 5, 15, { role: 19, sprite: 761 + 15 * 1000 }]);
          for (const [sx, sy] of [[21, 1], [22, 1], [21, 11], [3, 3]]) list.push([670, sx, sy, { role: 3 }]);
        } else if (fl >= 60) {
          if ((this.getV65(250 + 293) | 0) >= 2) {
            const has = (this.charas || []).some((c) => c && (c.get(0) | 0) === 1 && (c.get(27) | 0) === 756);
            if (!has) list.push([756, 12, 29, { role: 3 }]);
          }
          list.push([668, 15, 10, { role: 3 }]);
          list.push([669, 25, 5, { role: 7 }]);
          list.push([669, 13, 4, { role: 5 }]);
          list.push([669, 4, 7, { role: 8 }]);
          list.push([669, 22, 48, { role: 12 }]);
          for (let i = 0; i < 6; i++) list.push([262, -3, 0, { role: 2, ai: 2, rel: -1 }]);
          for (let i = 0; i < 10; i++) list.push([670, -3, 0, { role: 4 }]);
        } else {
          if ((this.getV65(250 + 296) | 0) >= 10) list.push([684, 6, 14, { role: 3 }]);
          if ((this.getV65(250 + 309) | 0) >= 1000) list.push([817, 6, 12, { role: 3 }]);
          list.push([669, 8, 16, { role: 1001, rank: 32 }]);
          list.push([669, 22, 5, { role: 1006, rank: 28 }]);
          list.push([669, 7, 5, { role: 1011, rank: 15 }]);
          for (let i = 0; i < 12; i++) list.push([670, -3, 0, { role: 4 }]);
        }
      }
      // 244370-244382：星渡收获船 83 —— 140 层 sqSpace。卡加多 641 在任务推进到
      //   `250+269 > 1000`（即「回去交任务」阶段）后出现在 (2,19)。
      if (id === 83) {
        if ((this.getV65(22) | 0) >= 141) {
          // 141 层 sqSpace2 只有怪物，没有固定 NPC（源码 244383 起）
        } else if ((this.getV65(250 + 269) | 0) > 1000) {
          list.push([641, 2, 19, { role: 3 }]);
        }
      }
      // 地图 77（5cave，ルストール仙窟）是 kind 3 城镇 → enterSite 走
      //   travelToTown → populateTown，不会走本函数；它的 652/651/650/653 等
      //   剧情 NPC 已由 tools/extract_town_npcs.py 提取到 town_npcs.json 的
      //   `5cave` 条目（条件 v520 <= 7 由 TownNpc.passes 求值）。放这里是死代码。
      // 只有随机物品/随机怪物、没有固定 NPC 的地图（如墓地 10）也要走完全流程
      if (!list.length && !drops.length && !monsters.length) return 0;
      const used = new Set();
      for (const c of this.charas) {
        if (c && (c.get(0) | 0) === 1) used.add(`${c.x},${c.y}`);
      }
      /** 随机站位：在地图内找一个可走且没人的格子（`characreate -1,id,-3,0`） */
      const randSpot = () => {
        const m = this.map;
        for (let k = 0; k < 400; k++) {
          const x = 1 + this.rng.rnd(Math.max(1, m.width - 2));
          const y = 1 + this.rng.rnd(Math.max(1, m.height - 2));
          if (!m.walkable(x, y) || used.has(`${x},${y}`)) continue;
          return [x, y];
        }
        return null;
      };
      let spawned = 0;
      for (const [sp, ox, oy, opts] of list) {
        let x = ox | 0, y = oy | 0;
        if (x === -3) {
          const spot = randSpot();
          if (!spot) continue;
          x = spot[0]; y = spot[1];
        }
        if (!this.map.walkable(x, y) || used.has(`${x},${y}`)) continue;
        let slot = -1;
        // 原版 `var_581` 从 57 找到 244（角色槽上限），此前限制在 131
        //   会让奥尔德兰（9dran，101 个固定 NPC）之类的图被截断一半。
        for (let i = 57; i <= 244; i++) {
          const old = this.charas[i];
          if (!old || (old.get(0) | 0) !== 1) { slot = i; break; }
        }
        if (slot < 0) break;
        // opts.level：源码里 `var_1023 = N` 后紧跟 characreate 的用法
        //   （奥尔德兰市民 265 是 125 级）
        const c = Elona.CharaFactory.create(this, sp, (opts && opts.level) || 1, x, y, { index: slot });
        if (!c) continue;
        c.set(9, (opts && opts.rel !== undefined) ? (opts.rel | 0) : 0);   // 中立 / -1（var_58(9)）
        c.set(69, (opts && opts.rel !== undefined) ? (opts.rel | 0) : 0);  // var_58(69)
        // var_58(150)：role 0 是「无职能」的神像（混沌之城的 175/177/178），
        //   不能用 `|| 3` 兜底，否则神像会变成普通居民。
        c.set(150, (opts && opts.role !== undefined) ? (opts.role | 0) : 3);
        if (opts && opts.rank) c.set(151, opts.rank | 0);
        // var_58(7)：贴图（扎伊尔的 950 系商人、塞比的 960 都靠它换外形）
        if (opts && opts.sprite) c.set(7, opts.sprite | 0);
        if (opts && opts.sex !== undefined) c.set(8, opts.sex | 0);      // var_58(8)
        if (opts && opts.tone !== undefined) c.set(188, opts.tone | 0);  // var_58(188) 语气
        if (opts && opts.f13 !== undefined) c.set(13, opts.f13 | 0);     // var_58(13)
        if (opts && opts.f18 !== undefined) c.set(18, opts.f18 | 0);     // var_58(18)
        c.set(202, (opts && opts.ai !== undefined) ? (opts.ai | 0) : 3);
        this.charas[slot] = c;
        used.add(`${x},${y}`);
        spawned++;
      }
      // itemcreate：地面物品（幂等 —— 该格已有物品就不再放，避免重复进入时增殖）
      for (const [itemId, ix, iy, fields] of drops) {
        if (!Elona.ItemDB || !Elona.ItemDB.createItem || !Array.isArray(this.groundItems)) break;
        const cell = (this.map && this.map.cell) ? this.map.cell(ix, iy) : null;
        if (cell && (cell[4] | 0) !== 0) continue;
        if (this.groundItems.some((it) => it && (it.id | 0) === (itemId | 0)
          && (it.f[5] | 0) === (ix | 0) && (it.f[6] | 0) === (iy | 0))) continue;
        try {
          const it = Elona.ItemDB.createItem(itemId, 1, this.rng);
          if (!it) continue;
          it.f[5] = ix; it.f[6] = iy;
          if ((it.f[0] | 0) <= 0) it.f[0] = itemId | 0;
          if (fields) for (const k of Object.keys(fields)) it.f[k | 0] = fields[k] | 0;
          if (this.pushGroundItem) {
            if (!this.pushGroundItem(it, { warn: false })) continue;
          } else {
            this.groundItems.push(it);
          }
          if (cell) cell[4] = 1;
          if (this.refreshGroundCell) this.refreshGroundCell(ix, iy);
        } catch (_) { /* noop */ }
      }
      // `gosub *label_2457` + `characreate -1, <var_60>, -3, 0`：按等级掷出的怪物。
      //   species 0 → CharaFactory 自行抽取；species != 0 → 用固定物种（塞比的 var_60=961）。
      //   等级/品质取 *label_2457 的兜底分支（236832）：
      //   `flt calcobjlv(var_58(38,0)), calcfixlv(2)` —— 以**玩家等级**为基准。
      if (monsters.length) {
        const plv = (this.player && this.player.get) ? (this.player.get(38) | 0) : 1;
        const mlv = (Elona.ItemDB && Elona.ItemDB.calcObjLv) ? Elona.ItemDB.calcObjLv(plv, this) : Math.max(1, plv);
        const mfix = (Elona.ItemDB && Elona.ItemDB.calcFixLv) ? Elona.ItemDB.calcFixLv(2, this) : 2;
        for (const sp of monsters) {
          const spot = randSpot();
          if (!spot) continue;
          let slot = -1;
          for (let i = 57; i <= 244; i++) {
            const old = this.charas[i];
            if (!old || (old.get(0) | 0) !== 1) { slot = i; break; }
          }
          if (slot < 0) break;
          const m = Elona.CharaFactory.create(this, sp | 0, mlv, spot[0], spot[1], { index: slot, var641: mfix });
          if (!m) continue;
          this.charas[slot] = m;
          used.add(`${spot[0]},${spot[1]}`);
          spawned++;
        }
      }
      if (spawned) this.syncCharaCells();
      return spawned;
    }

    /** 载入游戏运行所需的全部数据表（原 newGame 内的初始化段） */
    async loadAllTables() {
      await Elona.ItemDB.load();
      await Elona.ItemDB.loadIconTable();  // 0-HP：96 高的大件图标表（读档路径也必须加载）
      await Elona.ItemDB.loadCand();   // 物品候选轮盘 *label_0598
      await Elona.ItemDB.loadEnchant();// 附魔表 var_649/var_653/var_651
      this.dmgconTable = (await Elona.Data.table('dmgcon')).conditions;
      await Elona.Status.loadTable();
      await Elona.BuffEffects.loadTable();
      await Elona.Stats.loadCreatureBits();
      await Elona.Spell.loadTable();
      await Elona.Battle.loadWeaponSpells();
      await Elona.Battle.loadWeaponRange();
      await Elona.ItemUse.loadTable();
      if (Elona.Cook && Elona.Cook.load) await Elona.Cook.load();
      if (Elona.EatFX) await Elona.EatFX.load();   // 0-GX：被吃时的物种特殊效果（var_59=12）
      await Elona.Resist.loadTable();   // 0-BS：resist_msgs（resistmod/resistmodh 提示文本）
      if (Elona.Relation && Elona.Relation.loadWords) await Elona.Relation.loadWords();  // 0-BV：关系阶段名表
      await Elona.CharaFactory.loadTables();
      await Elona.EquipGen.loadTable();
      await Elona.Feat.loadTable();
      await Elona.Feat.loadAbilities();
      if (Elona.NPC) await Elona.NPC.loadTable();
      // 0-Z35：主线推进所用的两张表 —— 击杀结算发生在回合内，必须同步可取
      if (Elona.StoryKill) await Elona.StoryKill.load();
      if (Elona.StoryMap) await Elona.StoryMap.load();
      this.townNpcTable = await Elona.Data.table('town_npcs');
    }

    /**
     * 玩家初始物品 —— *label_2241（220235-220357）。
     * 固定物品：333(旅糧)×8、233(携帯食料)×4、31(酒)×2；随后按职业追加。
     * 所有初始物品 var_99(8)=3（已鉴定）、var_99(17)=0。
     * 金钱：var_58(30)=3000+rnd(501)（221786-221788）。
     */
    giveStartingItems(p, classKey) {
      const add = (id, count, f17) => {
        const it = Elona.ItemDB.createItem(id, count);
        if (!it) return;
        it.f[0] = count;
        it.f[8] = 3;                                  // 220353
        if (f17 !== undefined) it.f[17] = f17;
        p.inv.push(it);
      };
      add(333, 8);                                    // 220241-220242
      add(233, 4);                                    // 220244-220245
      add(31, 2);                                     // 220247-220248
      switch (classKey) {
        case 'warrior': case 'predator':
          add(1041, 3, 0); break;                     // 220249-220254 / 220280-220285
        case 'thief':
          add(636, 3, 0); add(1181, 3, 0); break;     // 220255-220264
        case 'wizard':
          add(257, 3, 0); add(116, 1, 0); break;      // 220265-220273
        case 'farmer':
          add(427, 2, 0); break;                      // 220274-220279
        case 'archer':
          add(16, 5, 0); add(160, 1, 0); break;       // 220286-220294
        case 'warmage':
          add(378, 3, 0); add(978, 1, 0); break;      // 220295-220303
        case 'tourist': {
          const it = Elona.ItemDB.createItem(342, 1); // 220304-220309（f9=50）
          if (it) { it.f[0] = 1; it.f[8] = 3; it.f[9] = 50; it.f[17] = 0; p.inv.push(it); }
          break;
        }
        case 'pianist':
          add(88, 1, 0); add(691, 1, 0); break;       // 220310-220317
        case 'gunner':
          add(16, 5, 0); add(161, 1, 0); break;       // 220318-220326
        case 'priest':
          add(249, 3, 0); add(1076, 1, 0); break;     // 220327-220335
        case 'claymore':
          add(68, 5, 0); add(433, 1, 0); break;       // 220336-220344
        default: break;
      }
      // 220236-220239：友方标志 / 关系 / 魔道具修正 / cbit 967
      p.set(25, 2);
      p.set(9, 10);
      p.set(69, 10);
      if (Elona.Status && Elona.Status.cbitmod) Elona.Status.cbitmod(p, 967, 1);
      // 221786-221801：初始金钱按游戏模式（var_65(273)）取值
      p.set(30, Elona.GameMode
        ? Elona.GameMode.startingGold(this) : 3000 + this.rng.rnd(501));
    }

    /**
     * 应用种族 init 数据。
     * 源数据里存的是原样表达式（如 "var_65(10) - (rnd(20) + 15)"、字面整数），
     * 因此这里做最小求值：只支持数字、var_65(10)（当前年份）与 rnd(n)。
     */
    applyCharaInit(p, init, ctx) {
      if (!init) return;
      for (const key in init) {
        if (key.startsWith('v58_')) {
          const idx = parseInt(key.slice(4), 10);
          const v = this.evalInitExpr(init[key], ctx);
          if (v !== null) p.set(idx, v);
        }
        // init 中的 bodyN 等外观字段由 PCC 合成模块使用（尚未移植）
      }
    }

    evalInitExpr(expr, ctx) {
      let e = String(expr)
        .replace(/var_65\(10\)/g, String(ctx.year))
        .replace(/rnd\((\d+)\)/g, (m, n) => String(ctx.rng.rnd(parseInt(n, 10))));
      if (!/^[-0-9+*/() ]+$/.test(e)) return null;
      try { return Math.trunc(eval(e)); } catch (err) { return null; }
    }

    // ---------- 地图 ----------
    /**
     * 探索记忆（迷雾）的缓存键 —— 同一张地图再次进入时沿用上次的探索记录。
     *   对应原版 `tmp/mdata_<var_1776>.s2`：var_1776 = 地图 id + 子层 + 地图类型，
     *   所以同 id 同层的静态图共用一份；
     *   - 地城楼层：`floor:<site>:<depth>`（与 _floorKey 同口径，避免不同地城同层串档）
     *   - 城镇支线：`sub:<townId>:<sub>:<file>`
     *   - 委托地图：`quest:<questId>:<file>`
     *   - 其他：    `map:<mapId>:<sub>:<file>`
     */
    mapFogKey() {
      if (!this.map) return null;
      const file = this.map.name || '';
      if ((this.dungeonDepth | 0) > 0 && this._floorKey) return 'floor:' + this._floorKey;
      if (this.townSubMap) {
        return `sub:${this.getV65(20) | 0}:${this.townSubMap | 0}:${file}`;
      }
      const qm = this.questMap;
      if (qm) return `quest:${qm.questId || qm.type || 0}:${file}`;
      return `map:${this.getV65(20) | 0}:${this.getV65(22) | 0}:${file}`;
    }

    async loadMap(name) {
      if (!this.tileAttrs) this.tileAttrs = (await Elona.Data.tileAttributes()).tilesets;
      // 0-Z18：245916-245948 —— 8 月卢杜斯 / 12 月诺耶尔载入各自的 *_fest 地图，
      // 同时按源码写入 var_132(29, mapId)。地图对象名仍是普通城镇名。
      const fmSel = Elona.FestivalMap ? Elona.FestivalMap.selectMap(this, name) : null;
      const mapFile = fmSel ? fmSel.file : name;
      // 0-FY：246213 / 252210 —— 载入地图时把所有角色的行动计 var_58(10) 清零
      if (Elona.TurnGauge && Elona.TurnGauge.reset) Elona.TurnGauge.reset(this);
      // 离开当前持久图前暂存现场（NPC 57..244 + 地形修改 + MEF）
      this.stashPersistMapLive();
      // 0-Z9o：*label_2459（236918-236942）—— 切换地图清理影分身并清零所有角色 cbit 1035
      this.cleanupMapTempCharas();
      // 0-EA：离开自建建筑前先把地面物品收进 site.stock（原版 235253-235255 写 inv_*.s2）
      if (Elona.Property && Elona.Property.stashStock) Elona.Property.stashStock(this);
      const json = await Elona.Data.map(mapFile);
      this.map = new Elona.GameMap(json, this.tileAttrs);
      // 0-Z83：地图对象真正替换为新图后才脱离世界地图模式。调用方原先在 await
      // 之前就清 worldMap，渲染循环会在等待 JSON 的窗口里用旧 map 画出上一张图。
      this.worldMap = null;
      if (fmSel && Elona.FestivalMap) Elona.FestivalMap.tagLoadedMap(this.map, fmSel);
      // 地图对象 → 地形特性 / 地面物品（map_initcustom 227693-227735 / map_reload 227761-227777）。
      // 【注记】原版城镇走 map_reload，只创建 kind==0 的物品；kind==2 的地形对象由
      //   map_initcustom 写入。本项目统一在 loadMap 应用两者，否则城镇的门/楼梯不存在。
      // 【0-CJ / A210】原版 227753 在 map_reload 前把「地上且 owner==1 的食物」清掉
      //   （`var_99(21)==1` 且 `refitem(id,5)==57000`），城镇地上没吃完的食物会腐坏消失。
      //   这里在暂存之前先过滤，等于「离图时坏掉的食物不会写进 inv_*.s2」（0-S0 / A520）。
      {
        const kept = [];
        for (const it of (this.groundItems || [])) {
          if (!it || (it.f[0] | 0) <= 0) continue;
          const owned = (it.f[21] | 0) === 1;
          const isFood = Elona.ItemDB && Elona.ItemDB.ref
            ? (Elona.ItemDB.ref(it.id, 5) | 0) === 57000 : false;
          if (owned && isFood) continue;          // 227753：丢弃
          kept.push(it);
        }
        this.groundItems = kept;
      }
      // 0-S0：换图前先把**当前**这张（若是持久图）的地面物品存进 mapGround，
      //   等价 `*label_2461` 的 `var_541=4 → 写 inv_<mapId>_<100+子层>.s2`。
      this.stashGroundItems();
      this.groundItems = [];                      // 回到新图，地面先清空
      this.groundOverflowWarned = false;          // 0-R0 / A519：新地图重新允许提示一次
      if (Elona.MapFeat && Elona.MapFeat.applyObjects) {
        Elona.MapFeat.applyObjects(this, json.objects);
      }
      if (Elona.ItemDB && Elona.ItemDB.data) {
        for (const o of (json.objects || [])) {
          if (!o || o[4] !== 0 || !(o[0] | 0)) continue;
          const cell = this.map.cell(o[1], o[2]);
          if (!cell || cell[4] !== 0) continue;
          const it = Elona.ItemDB.createItem(o[0] | 0, 1);
          if (!it) continue;
          if ((it.f[0] | 0) <= 0) it.f[0] = 1;
          // 原版 map_reload（227771-227773）：`var_99(21) = var_469(3)` —— 该字段是**所有者**。
          // 城镇预设物品的 obj 第 4 字段均为 1（=「有主」），因此这些东西**不能白拿**，
          // 拾取会走偷窃流程（见 game.stealAt / Actions.get）。
          it.f[5] = o[1] | 0; it.f[6] = o[2] | 0; it.f[21] = o[3] | 0;
          // 227772：`if (stat != 0) var_99(21) = var_469(3)` —— 只有 o[3] **非 0** 才是有主。
          //   0-ZAk 修正：此前写成 `o[3] >= 0`，把 o[3]==0 的**无主**物件（农田/牧场/野外图
          //   的草、树、作物管理セット等）也打上 townOwned，导致玩家在自己田地里
          //   `g` 拾取一律走「那不是你的东西」。
          if ((o[3] | 0) > 0) it.townOwned = true;
          // 0-R0 / A519：地图物件也是 itemcreate，地面槽满时同样会丢（29726-29736）
          if (this.pushGroundItem(it)) cell[4] = 1;
        }
      }
      // 放置玩家：
      //   0-Y0：从世界地图进入时按 var_65(26)/var_65(35) 落在四边缘之一
      //     （pendingEntrance 由 worldEnter 设置，这里一次性消费）；
      //   否则优先使用 header[5]（入口坐标，编码为 y*1000+x），
      //   再否则从地图中心向外螺旋查找第一个可通行格（避免落在角落）。
      let px = 0, py = 0, placed = false;
      const pe = this.pendingEntrance;
      this.pendingEntrance = null;
      if (pe && Elona.Entrance) {
        const e = Elona.Entrance.place(this, this.map, pe);
        if (e) { px = e.x; py = e.y; placed = true; }
      }
      if (!placed) {
        const ent = this.map.header[5];
        if (ent && ent > 0) {
          const ex = ent % 1000, ey = Math.floor(ent / 1000);
          if (this.map.walkable(ex, ey)) { px = ex; py = ey; placed = true; }
        }
      }
      if (!placed) {
        const cx = Math.floor(this.map.width / 2), cy = Math.floor(this.map.height / 2);
        for (let r = 0; r < Math.max(this.map.width, this.map.height) && !placed; r++) {
          for (let dy = -r; dy <= r && !placed; dy++) {
            for (let dx = -r; dx <= r && !placed; dx++) {
              if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
              const x = cx + dx, y = cy + dy;
              if (this.map.walkable(x, y)) { px = x; py = y; placed = true; }
            }
          }
        }
      }
      this.player.x = px;
      this.player.y = py;
      this.player.set(A.MAP, 0);
      // 当前地图编号 var_65(20) 与子地图 var_65(22)
      // 来源：start.hsp 中 map_reload 的静态注册表（tools/extract_map_ids.py）；
      // 没有静态注册的地图（随机迷宫等）退回城镇编号，仍无则 0。
      let mapId = 0, subId = 0;
      const isHomeMap = /^home\d+$/.test(this.map.name || '');
      if (Elona.MapIds && !isHomeMap) {
        await Elona.MapIds.load();
        const hit = Elona.MapIds.lookup(this.map.name);
        if (hit) { mapId = hit.id; subId = hit.sub === null ? 1 : hit.sub; }
      }
      if (!mapId && !isHomeMap && Elona.Towns) {
        const town = Elona.Towns.byName(this.map.name);
        if (town) { mapId = town.id; subId = 1; }
      }
      // 0-K0 / A42·A48：静态表没注册的地图，按源码 237464 / 237573-237594 /
      // 237457 从「换图前的 var_65(850)」与地图类型推导 var_65(20)，不再恒为 0。
      // 此前约 60 条按地图 id 判定的剧情/事件规则（A42 登记的缺口）因此不触发。
      if (!mapId && !isHomeMap && Elona.MapIds && Elona.MapIds.dynamicId) {
        const h6 = (this.map && this.map.header) ? (this.map.header[6] | 0) : 0;
        const inferred = Elona.MapIds.dynamicId(this.map.name, this.getV65(850) | 0, h6);
        if (inferred !== null && inferred !== undefined) {
          mapId = inferred | 0;
          if (!subId) subId = 1;
        }
      }
      // 自宅（home0..home6）：var_65(20) = 7，层数由 g.homeFloor 决定（core/home.js）
      if (isHomeMap) {
        mapId = 7;
        subId = Math.max(1, (this.homeFloor | 0) || 1);
        // var_126(6) = var_132(0, 7) = 5（屋内）—— 家具/告示板/种草等判定都读它
        this.map.header[6] = 5;
        const hd = Elona.Home ? Elona.Home.def(this) : null;
        this.map.header[18] = hd ? hd.cap : (this.map.header[18] | 0);
      }
      // 0-HM：剧情在城镇地图上留下的固定入口（原版 map 5 初始化时的
      //   `if (var_65(250+201)) cell_featset 48, 5, var_1606, 11, 4`，239933-239940）
      this.applyQuestMapFeats();
      // 0-Z3 / 237110：var_65(19) = 换图前的地图 id（旅行出发记录用）
      const prevMapId = this.getV65(20) | 0;
      this.setV65(20, mapId);
      this.setV65(22, subId);
      // 0-Z18：闲聊台词用 var_132(29, mapId) 判定节日（idletalk 的 attr(29)）。
      // 注：源码在跨月后需重新进图才会切换，这里也只在 loadMap 时刷新。
      if (Elona.FestivalMap) Elona.FestivalMap.onMapLoaded(this, mapId);
      // 0-Z3 / 237600-237602 + 248724-248846：进城镇 / 野外 / 自宅时记录出发
      //   信息；旅行里数满 300 时结算全队经验（core/travel.js）。
      if (Elona.Travel && this.player) {
        try { Elona.Travel.onEnterMap(this, prevMapId); } catch (e) { /* 结算失败不影响换图 */ }
      }
      // 246183 *label_2466：进入场景时的随机事件（生日 69 / 弗伦·13层恶魔 65）。
      // 放在换图后、地图事件点生成前，与源码的 map_init 末尾顺序一致。
      if (Elona.RandomEvent && Elona.RandomEvent.onMapEnter && this.state === STATE.PLAY) {
        try { Elona.RandomEvent.onMapEnter(this); } catch (e) { /* 事件失败不影响换图 */ }
      }
      // 0-Z48 / 源码 241305-242815：进入对方公会/狗神森时生成公会战复仇者
      if (Elona.Guild && Elona.Guild.onEnterMap) {
        try { Elona.Guild.onEnterMap(this, mapId); } catch (e) { /* 生成失败不影响换图 */ }
      }
      // 0-L0 / A43：`map_init` 的 var_126(9) = var_132(9, var_65(20))（237970）。
      // 此前只有 WorldMap.turnCost 单独查静态表，地图头里这一格一直是空的；
      // 现在统一从运行时表取，动态地城 / 覆盖写的 col=9 也能生效。
      if (Elona.Sites && Elona.Sites.field && this.map && this.map.header) {
        const H = this.map.header;
        const turnBase = Elona.Sites.field(9, mapId, this) | 0;
        if (turnBase > 0) H[9] = turnBase;
        // 0-M0 / A69：map_init 237966-237972 把 var_132 的一整组列抄进 var_126：
        //   6=col0（地图种类）、7=col11（可放采集点）、8=col12（归位判定）、
        //   9=col9（回合消耗）、14=col21（室内/室外）。
        //   本项目的 181 张静态地图 json 里 header[6] 全是 0，于是按地图种类判定的
        //   天气 / 每小时 / 采集 / 道具效果 / AI 等 20 多处规则在静态图上恒不触发。
        //   「仅当原值为 0 时回填」保留生成器显式写好的值：地城 kind(20..27)、
        //   野外 4、自宅 5 —— 这些本就等于 var_132(0, 对应地图 id)。
        if (Elona.Sites.ready && Elona.Sites.ready()) {
          const slots = [[6, 0], [7, 11], [8, 12], [14, 21]];
          for (const [slot, col] of slots) {
            if ((H[slot] | 0) !== 0) continue;
            const v = Elona.Sites.field(col, mapId, this) | 0;
            if (v) H[slot] = v;
          }
        }
      }
      // 0-Q0 / Q-O1：249174 + 228777-228919 —— 类型 3（城镇 / 任务图）在 `map_init`
      //   末尾会跑 `repeat var_400: map_randsite`。本项目静态城镇图直接载入 json，
      //   不跑该生成循环（17 册 Q-O1 登记的架构差异），故在载入后按同一规则补一次。
      //   读档走 deserialize（不调 loadMap），不会重复放置。
      //
      // 0-S0：237941-237965 —— 持久图回访时源码直接读 `inv_*.s2`、**跳过 `map_randsite`**；
      //   这里有快照就还原、不再重铺，否则会把玩家上次丢的东西冲掉、还会多出一批随机物。
      const groundRestored = this.restoreGroundItems(mapId, subId);
      if (!groundRestored && this.state === STATE.PLAY) this.applyTownRandsite(mapId);
      // 0-DI：武具店的矢弹充填「每张地图一次」（var_132(37, 地图) == 100）
      // 换图即重置（原版由 map_init 重建 var_132 表）
      this.shopReloadMap = -1;
      // var_65(850)：所属世界地图 id（var_132(30, mapId)，249783 的 site 表 / 602349）
      // —— 钓鱼的专属鱼池（312720-312728）、天气与地图刷新都读它
      if (Elona.Sites && Elona.Sites.ready && Elona.Sites.ready()) {
        const world = Elona.Sites.worldOf(mapId) | 0;
        if (world) this.setV65(850, world);
        else if (!(this.getV65(850) | 0)) this.setV65(850, 4);   // 默认北ティリス
      }
      // 同步 cell 的角色占用字段（原版 field[1] = chara 索引 + 1）
      this.syncCharaCells();
      // 0-CZ：当前生效的载具（194002-194010：海域用海上载具、陆上地形用陆上载具）
      if (Elona.Vehicle && Elona.Vehicle.updateCurrent) Elona.Vehicle.updateCurrent(this);
      // 0-CW：暗之棺自动召唤（227980-228107）—— 持有 991 異界墓地の鍵 时，
      //   进图后把背包里的暗之棺依次放出（最多 15 具）。死灵不能跨图携带，
      //   所以每次进图都重新从棺里召唤，与原版一致。
      if (this.state === STATE.PLAY && Elona.Necro && Elona.Necro.summonOnLoad) {
        const ns = Elona.Necro.summonOnLoad(this);
        if (ns && ns.summoned && ns.summoned.length) {
          this.log(`異界墓地の鍵が共鳴し、${ns.summoned.length} 体の死霊が棺から目覚めた。`);
          this.syncCharaCells();
        }
      }
      // 剧情触发链（原版 246741-248481 位于地图初始化函数内，"Map:Proc scene"）：
      // 只在游戏进行中才跑，避免读档/建角色的过渡里弹剧情。
      //
      // 0-Z9y：原版 `gosub *label_4295` 是**阻塞**的（247786-247795）：
      //     if ( var_65(20) == 5 ) {
      //         if ( var_65(250 + 2) < 9 ) { gosub *label_4295 ; var_65(250+2)=9 }
      //         if ( var_65(250 + 7) == 0 ) { var_65(250+7)=1 ; evadd 12 }
      //     }
      //   即「主线过场播完之后才把ペットとの再会压进事件队列」。
      //   此前 onMapEnter / runMapEvents / checkStoryEvents 三路并发，宠物再会的事件窗
      //   会在主线过场还在播的时候就弹出来（用户截图的现象）。这里按源码顺序串起来。
      if (this.state === STATE.PLAY && Elona.Story) {
        this._storyChain = (async () => {
          try { await Elona.Story.onMapEnter(this); } catch (e) { /* 剧情失败不阻塞移动 */ }
          // 剧情播完之后才压事件（同一段 map_init 里 gosub 返回后的下一条语句）
          if (this.state === STATE.PLAY) this.checkStoryEvents();
          // A-R4-04：同一初始化函数里的非剧情副作用（evadd / chara_vanquish / 立绘）
          if (Elona.Story.runMapEvents) {
            try { await Elona.Story.runMapEvents(this); } catch (e) { /* 副作用失败不阻塞移动 */ }
          }
        })();
        await this._storyChain;
        this._storyChain = null;
      }
      // 每日任务：探索随机奈菲亚（237768 `var_132(16)==8`）/ 游历野外（237780 `var_65(20)==2`）
      if (this.state === STATE.PLAY && Elona.DailyQuest) {
        const mid = this.getV65(20) | 0;
        const st = (Elona.Sites && Elona.Sites.field) ? (Elona.Sites.field(16, mid, this) | 0) : 0;
        if (st === 8 && Elona.DailyQuest.checkNefia) Elona.DailyQuest.checkNefia(this);
        if (mid === 2 && Elona.DailyQuest.checkWild) Elona.DailyQuest.checkWild(this);
      }
      return this.map;
    }

    /**
     * 0-S0：离图时把当前地面物品暂存到 `mapGround`（= 写 `inv_<mapId>_<100+子层>.s2`）。
     *
     * 源码 `*label_2461`（237806-237832）在换图前依次做：
     *   `gosub *label_2460`（收招 / 解除跟随）→ `map_initialize` 清记忆 →
     *   `var_541=2` 写 mdata → `var_541=4` 写 inv（`zWrite var_99(0,1320)`，含地面槽）。
     * 这里只搬「地面物品」这一部分：NPC 背包与地图物件在项目里本来就是随机生成 / 由 json 重建。
     *
     * 只对**持久图**暂存（`var_132(11,mapId)==1`，见 PERSIST_MAP_IDS）；非持久图
     * （2 号野外、随机迷宫、委托图、竞技场）离开即销毁，回图重生成 —— 与源码
     * 237944 `if (var_126(7) == 0) goto *label_2463` 一致。
     *
     * 自宅（mapId 7）按楼层存在 `g.homeFloors`（core/home.js，源码 `inv_<7>_<100+层>.s2`）、
     * 玩家地产按 `site.stock`（core/property.js）—— 这两处已在先，跳过避免互相覆盖。
     *
     * @returns {number} 暂存的物品堆数（未暂存返回 0）
     */
    stashGroundItems() {
      if (!this.map) return 0;
      const mapId = this.getV65(20) | 0;
      if (!PERSIST_MAP_IDS.has(mapId)) return 0;
      if (mapId === 7) return 0;                       // 自宅：core/home.js 按层存
      if (Elona.Property && Elona.Property.currentSite
        && Elona.Property.currentSite(this)) return 0;  // 玩家地产：core/property.js site.stock
      const key = mapId + '_' + (this.getV65(22) | 0);
      const kept = [];
      for (const it of (this.groundItems || [])) {
        if (!it || (it.f[0] | 0) <= 0) continue;
        kept.push(it.toJSON());
      }
      // 空数组也要记：它表示「这张图已经生成过」，回图时不能再跑 map_randsite 重铺一遍
      this.mapGround[key] = kept;
      this.stashShopStocks();
      return kept.length;
    }

    /**
     * 0-Z40 / shopN.s2：把当前在场的店主库存按 var_58(153) 编号暂存。
     * 源码每次开/关商店都把 `var_99(0,1320)` 写到 `shop<var_1830>.s2`，
     * 店主下次被生成时读回；Web 的城镇 NPC 每次换图重建，少了这一步
     * 买空的货架会重新铺满、投资/卖出累积的名声也会丢。
     */
    stashShopStocks() {
      if (!this.shopStocks) this.shopStocks = Object.create(null);
      const S = Elona.Shop;
      if (!S || !S.isShopkeeper) return 0;
      let n = 0;
      for (const c of (this.charas || [])) {
        if (!S.isShopkeeper(c)) continue;
        const sid = c.get(153) | 0;
        if (!sid) continue;                     // 还没开过店的店主：让原逻辑分配编号
        const rec = {
          role: S.roleOf(c),
          map: this.map ? this.map.name : null,
          inv: (c.inv || []).filter((it) => it && (it.f[0] | 0) > 0).map((it) => it.toJSON()),
          rank: c.get(151) | 0,
          next: c.get(154) | 0,
          fame: c.get(34) | 0,
          gold: c.get(30) | 0,
          bought: c._boughtSinceStock ? 1 : 0,
        };
        this.shopStocks[String(sid)] = rec;
        n++;
      }
      return n;
    }

    /** 回城时按 shopN.s2 快照恢复店主库存（NO-OP：还没开过店的店主不写） */
    restoreShopStocks() {
      if (!this.shopStocks) return 0;
      const S = Elona.Shop;
      if (!S || !S.isShopkeeper) return 0;
      let n = 0;
      for (const c of (this.charas || [])) {
        if (!S.isShopkeeper(c)) continue;
        const rec = this.shopStocks[String(c.get(153) | 0)];
        if (!rec) continue;
        c.inv = (rec.inv || []).map((o) => Elona.Item.fromJSON(o)).filter(Boolean);
        c.set(151, rec.rank | 0);
        c.set(154, rec.next | 0);
        c.set(34, rec.fame | 0);
        c.set(30, rec.gold | 0);
        c._boughtSinceStock = !!rec.bought;
        n++;
      }
      return n;
    }

    /**
     * 0-S0：回图时还原地面物品（= 237941-237965 读 `inv_*.s2`）。
     *
     * 还原后**整个替换** `groundItems`：离图存下的快照已经包含地图自带的固定物件
     * （城镇货架/家具），而 `loadMap` 刚按 json 又生成了一份，不替换会出现两份。
     *
     * @returns {boolean} 是否命中快照（false = 首次进入，应走生成流程）
     */
    restoreGroundItems(mapId, subId) {
      if (!this.mapGround) return false;
      const key = (mapId | 0) + '_' + (subId | 0);
      if (!Object.prototype.hasOwnProperty.call(this.mapGround, key)) return false;
      const list = this.mapGround[key];
      if (!Array.isArray(list)) return false;
      this.groundItems = list.map((o) => Elona.Item.fromJSON(o)).filter(Boolean);
      for (const it of this.groundItems) this.refreshGroundCell(it.f[5] | 0, it.f[6] | 0);
      return true;
    }

    /**
     * 0-Q0 / Q-O1：静态地图上的 `map_randsite`（228777-228919）。
     *
     * 源码在 `map_init` 里 `repeat var_400: map_randsite`（249193），
     * 249174 对 `var_126(6)==3` 给出 `var_400 = rnd(rnd(rnd(12)+1)+1)`。
     * 本项目 181 张静态图由 `loadMap` 直接载入，不跑该循环，所以这里补这一段。
     *
     * 0-R0：不再自己判「8/9 月 + 非 33 号」，改为**完整跑 `var_400` 次**，
     * 让 `RandSite.roll` 按源码顺序决定结果：
     *   - 类型 3 且地图 != 33 → 8 月 `rnd(2)==0` / 9 月放 1228，其余月份 `return`（什么都不放）；
     *   - 33 号诺耶尔被 228859 排除后落到 228872 的迷宫掉落分支（631/1041/55/284/283/随机物品）。
     * 这样诺耶尔不再漏掉这批随机掉落（0-Q0 时按「只在 8/9 月生效」少算了这一支）。
     *
     * @param {number} mapId var_65(20)
     * @returns {number} 本次放到地上的物品数
     */
    applyTownRandsite(mapId) {
      const RS = Elona.RandSite;
      if (!RS || !this.map || !Elona.ItemDB || !Elona.ItemDB.data) return 0;
      const id = mapId | 0;
      const H = this.map.header || [];
      // 0-M0 / A69：`header[6]` 已从 `Sites.field(0, mapId)` 回填，等价于 var_126(6)
      const mapType = (H[6] | 0) || ((Elona.Sites && Elona.Sites.field)
        ? (Elona.Sites.field(0, id, this) | 0) : 0);
      if (mapType !== 3) return 0;                     // 249174 只对类型 3 给这个次数
      const W = this.map.width | 0, Hh = this.map.height | 0;
      const R = (n) => this.rng.rnd(n);
      const n = RS.countOf(3, W, Hh, R);               // 249174
      const ctx = {
        month: this.getV65(11) | 0,
        mapId: id,
        playerLevel: (this.player && this.player.level) | 0,
        v850: this.getV65(850) | 0,
      };
      // 228780-228793：`(var_593(7, tile) & 4) == 0` → 项目 `attr(tile,7)&4`
      const canStand = (tile) => (this.map.attr(tile, 7) & 4) === 0;
      let placed = 0;
      for (let i = 0; i < n; i++) {
        const pos = RS.pickCell(this.map.cells, W, Hh, R, canStand);
        if (!pos) break;
        const cell = this.map.cells[pos.y][pos.x];
        if (RS.worldExcluded(mapType, cell[0])) continue;   // 228795-228802
        const what = RS.roll(R, mapType, ctx);
        if (!what) continue;                                // 8/9 月以外的城镇：源码直接 return
        let it = null;
        try {
          if (what.kind === 'item') {
            it = Elona.ItemDB.createItem(what.id, 1);
            if (it && what.god !== undefined) it.f[25] = what.god;
          } else if (what.kind === 'random') {
            // 228889-228914：calcobjlv / calcfixlv 之后的随机物品（含 64100 类）
            it = Elona.ItemDB.create(this, {
              level: Math.max(1, what.level | 0),
              fix: what.fix ? what.fix : undefined,
              t638: what.cat ? 0 : (what.t638 || 0),
              t639: what.cat || 0,
            });
          } else {
            it = null;                                      // feat 只出现在 20..27 类型
          }
        } catch (_) { it = null; }
        if (!it) continue;
        if ((it.f[0] | 0) <= 0) it.f[0] = 1;
        it.f[5] = pos.x; it.f[6] = pos.y;
        // 0-R0 / A519：itemcreate 的地面槽上限同样适用
        if (this.pushGroundItem(it)) { cell[4] = 1; placed++; }
      }
      return placed;
    }

    /**
     * 0-HM：剧情固定的地图入口（Vernis 盗贼巢穴 / Yowyn 猫之馆 / Lumiest 地下水道）。
     * 原版 239939-239940：Vernis(5) var_65(250+201) != 0 → (48,5) type 11 sub 4 (sqrogue)
     * 原版 239500-239502：Yowyn(12) var_65(250+206) != 0 → (23,22) type 11 sub 3 (sqcat)
     * 原版 239233-239235：Lumiest(36) var_65(250+215) != 0 → (18,45) type 11 sub 20 (sqsewer)
     * var_1606 = 231（楼梯向下的图块 id，227333）。
     */
    applyQuestMapFeats() {
      const M = Elona.MapFeat;
      if (!this.map || !M || !M.write) return;
      const name = this.map.name;
      if (name === 'vernis' && (this.getV65(250 + 201) | 0) !== 0) {
        M.write(this, 48, 5, 231, 11, 4, 0);
      } else if (name === 'yowyn' && (this.getV65(250 + 206) | 0) !== 0) {
        M.write(this, 23, 22, 231, 11, 3, 0);
      } else if (name === 'lumiest' && (this.getV65(250 + 215) | 0) !== 0) {
        M.write(this, 18, 45, 231, 11, 20, 0);
      }
    }

    /**
     * 242665-243608：阿穆尔暗笼 74（魂之限）的「分叉楼梯」。
     *
     * 原版每层只有一格楼梯，且**随机通向两条下一层之一**：
     *   243184-243195  `if (rnd(2)==0) var_1854=1 else 0`
     *                  `if (var_1854==0) cell_featset x,y,var_1607,10,<A>`
     *                  `else             cell_featset x,y,var_1607,10,<B>`
     * 这些 cell_featset 不在 .obj 里，必须在载入该层之后补写，
     * 否则玩家进了 16 层就再也下不去（该层的 .obj 只有上行楼梯）。
     *
     * var_1607 = 232（227334 的默认楼梯图块）。
     */
    applySite74Stairs(sub) {
      const M = Elona.MapFeat;
      if (!this.map || !M || !M.write) return false;
      // 层号 → [x, y, [两条分支的目标层]]
      const TABLE = {
        16: [17, 12, [11, 12]], 21: [17, 2, [11, 12]], 22: [6, 7, [11, 12]],
        26: [17, 12, [21, 22]], 31: [11, 4, [21, 22]], 32: [23, 4, [21, 22]],
        36: [17, 12, [31, 32]], 41: [17, 2, [31, 32]], 42: [11, 4, [31, 32]],
        46: [17, 12, [41, 42]], 51: [23, 4, [41, 42]], 52: [6, 7, [41, 42]],
        56: [17, 12, [51, 52]],
      };
      const e = TABLE[sub | 0];
      if (!e) return false;
      const target = e[2][this.rng.rnd(2)];
      M.write(this, e[0], e[1], 232, 10, target, 0);
      return true;
    }

    /**
     * 0-DG：进入地图后检查剧情事件 —— 目前只接 247786-247795：
     *   地图 5（Vernis）且 var_65(250+7)==0 → 置 1 并压入事件 12（ペットとの再会）。
     *   事件由 Elona.Event.handlers[12] 处理（打开选择窗口）。
     *
     * 0-Z9y：**必须在主线过场播完之后调用**（源码里这段紧跟在阻塞的
     *   `gosub *label_4295` 之后）。loadMap 已经按源码顺序调用它；其它入口
     *   （travelToTown / enterSite 末尾）再调一次只会因为 var_65(257) 已置 1 而空转。
     */
    checkStoryEvents() {
      if ((this.getV65(20) | 0) === 5 && (this.getV65(257) | 0) === 0) {
        this.setV65(257, 1);
        if (this.events && this.events.add) this.events.add(12);
      }
    }

    /**
     * 0-Z9o：*label_2459（236918-236942）—— 切换地图清理影分身等临时召唤物并清零 cbit 1035。
     *   · 源码 236922-236928：idx >= 16 且 !cbit(960) && cbit(1035) && cbit(992) → vanquish
     *   · NPC 召唤的影分身带 cbit(964) && cbit(1035) 且不带 cbit(960)，同样随换图消失
     *   · 源码 236942：对所有角色（含 PC/同伴）清零 cbit(1035)，允许新地图再次召唤
     */
    cleanupMapTempCharas() {
      const ST = Elona.Status;
      const cbitOf = (ch, b) => (ST && ST.cbit ? (ST.cbit(ch, b) | 0) : 0);
      const clearBit = (ch, b) => { if (ST && ST.cbitmod) ST.cbitmod(ch, b, 0); };
      if (Array.isArray(this.charas)) {
        for (let i = 0; i < this.charas.length; i++) {
          const c = this.charas[i];
          if (!c || typeof c.get !== 'function') continue;
          const isTempClone = i >= 16 && cbitOf(c, 960) !== 1 && cbitOf(c, 1035) === 1
            && (cbitOf(c, 992) === 1 || cbitOf(c, 964) === 1);
          if (isTempClone) {
            if (this.map && typeof this.map.cell === 'function') {
              const cell = this.map.cell(c.x | 0, c.y | 0);
              if (cell) cell[1] = 0;
            }
            c.set(0, 0);
            this.charas[i] = null;
            continue;
          }
          if (cbitOf(c, 1035) === 1) clearBit(c, 1035);
        }
      }
      if (this.player) clearBit(this.player, 1035);
      if (Array.isArray(this.party)) {
        for (const m of this.party) if (m) clearBit(m, 1035);
      }
    }

    /** 换图时重置角色池：保留玩家与槽 16..39 的全局冒险者（原版 cdata 全图共享） */
    resetCharasForMap() {
      if (Elona.Status && Elona.Status.cbitmod) {
        if (this.player) Elona.Status.cbitmod(this.player, 1035, 0);
        if (Array.isArray(this.party)) {
          for (const m of this.party) if (m) Elona.Status.cbitmod(m, 1035, 0);
        }
      }
      const next = [this.player];
      if (Array.isArray(this.charas)) {
        for (let i = 16; i <= 39; i++) {
          const c = this.charas[i];
          if (c && c.adventurer) {
            if (Elona.Status && Elona.Status.cbitmod) Elona.Status.cbitmod(c, 1035, 0);
            next[i] = c;
          }
        }
      }
      this.charas = next;
      return next;
    }

    /**
     * 0-DG：换图后把在场同伴放回角色池（原版同伴随身移动）。
     * 0-HF / A323：换图同时执行 *label_2459 的 `var_58(166,cnt)=1`（236918-236921），
     *   即「切换区域后重新获得一次复活额度」。读档不经过 *label_2459，
     *   所以 restoreCharasFromSave 会传 skipReviveReset。
     */
    restoreParty(opts) {
      if (!(opts && opts.skipReviveReset) && Elona.Companion
        && Elona.Companion.resetReviveFlags) {
        Elona.Companion.resetReviveFlags(this);
      }
      if (!Elona.Party || !Elona.Party.restore) return 0;
      return Elona.Party.restore(this, opts);
    }

    syncCharaCells() {
      // 清空
      for (let y = 0; y < this.map.height; y++)
        for (let x = 0; x < this.map.width; x++)
          this.map.cells[y][x][1] = 0;
      for (const c of this.charas) {
        if (!c || c.get(A.ACTIVE) !== 1) continue;
        const { x, y } = c;
        if (this.map.inBounds(x, y)) this.map.cells[y][x][1] = c.index + 1;
      }
    }

    // ---------- 0-BW：撞到 NPC 时的交换位置（原版 343053-343080）----------
    /**
     * 判断撞到的 NPC 是否可以被「交换位置」（原版 cell_swap 分支）。
     *
     * 【源码依据】start.hsp 343053-343080：
     *   if ( var_788 != (-1) & var_788 != 0 ) {            ; 目标格有角色
     *     if ( var_58(9, cc) >= 10                        ; 关系好
     *       | var_58(140, cc) == 30 | == 31               ; 特定状态
     *       | (var_58(9, cc) == -1 & var_2527 != 0)
     *       | (var_58(9, cc) == 0 & 地图类别 == 101 | 102) ) {   ; 城镇地图上的中立 NPC
     *         cell_swap var_243, cc                        ; ★ 交换位置
     *         if ( var_58(140, cc) != 30 & != 31 ) 「…と入れ替わった。」
     *   否则 → *label_3031 对话窗口（城镇固定人物/剧情人物走这条）
     *
     * 【已知偏差 A187】var_2527 与地图类别 101/102 的完整判定未移植：
     *   本实现按「市民类 NPC（var_58(150) ∈ {0,3,4}）可被交换」近似——
     *   城镇固定人物/剧情人物（role ≠ 0,3,4）走对话窗口；
     *   野外若出现 role=0 的 NPC 也会被交换（原版需城镇地图 101/102 才换）。
     */
    canSwapWith(target) {
      if (!target) return false;
      // 343056：`cbit(985)` 置位的角色即使满足 343055 的五个条件也不交换。
      //   这是 0-BW 实现里漏掉的一层门，补上后不影响普通 NPC 的既有行为。
      if (Elona.Status && Elona.Status.cbit && Elona.Status.cbit(target, 985) === 1) return false;
      const rel = target.get(9) | 0;
      const ignoreDislike = (Elona.Options && Elona.Options.values) ? (Elona.Options.values.ignoreDislike | 0) : 0;
      if (rel < -1 || (rel === -1 && !ignoreDislike)) return false;          // 敌对 → 攻击，不交换（ignoreDislike=1 时允许与 rel=-1 交换）
      // 0-EU：**剧情 NPC**（有固定对话脚本的种族）不参与交换 ——
      //   原版这类角色撞上去是走 `*label_3031` 的对话窗口，只有普通市民才 `cell_swap`。
      //   此前用「role 0/3/4 一律可换」近似，导致带台词的剧情角色被顶着走、
      //   再也触发不了对话。这里按 talkscripts 的种族表精确判定。
      if (Elona.Dialogue) {
        try {
          if (Elona.Dialogue.canTalk && Elona.Dialogue.canTalk(target)) return false;
          if (Elona.Dialogue.canTalkService && Elona.Dialogue.canTalkService(target)) return false;
        } catch (e) { /* 对话表未就绪 → 按下面的通用规则 */ }
      }
      // 0-DE：店主的「让开」服务（`var_58(150)` 为商店/服务角色）另有处理，保持不换
      const state140 = target.get(140) | 0;
      if (rel >= 10) return true;                          // 343055：关系好
      if (rel === -1 && ignoreDislike) return true;        // 343055：var_2527 (ignoreDislike)
      if (state140 === 30 || state140 === 31) return true;  // 343055：状态 30/31
      // 普通市民（role 0/3/4）→ 可被交换；城镇固定人物与剧情人物（role ≠ 0,3,4）→ 对话窗口
      const role = (Elona.NPC && Elona.NPC.roleOf) ? Elona.NPC.roleOf(target) : 0;
      return (role === 0 || role === 3 || role === 4);
    }

    /**
     * 与 NPC 交换位置（cell_swap）——原版 343069 + 「と入れ替わった。」提示（343074）
     */
    swapWith(target) {
      const p = this.player;
      if (!p || !target) return false;
      const px = p.x, py = p.y;
      const tx = target.x, ty = target.y;
      p.x = tx; p.y = ty;
      target.x = px; target.y = py;
      if (this.syncCharaCells) this.syncCharaCells();
      this.log(`你和 ${target.name} 交换了位置。`);
      // 0-GP / 343081-343227：交换位置后的被偷钱（271 号种族）与演出中 NPC /
      //   搭档的五档好感度反应；343228-343229 的 *label_2992 落脚处理已由
      //   onEnterCell / MapFeat 承担。
      if (Elona.Bump && Elona.Bump.onSwap) {
        try {
          const br = Elona.Bump.onSwap(this, p, target);
          if (br && br.messages) for (const m of br.messages) this.log(m);
        } catch (e) { /* 碰撞后续失败不影响换位 */ }
      }
      this.endTurn();
      return true;
    }

    // ---------- 玩家动作 ----------
    /**
     * 移动/等待。dir 为 1..9（5 表示原地等待）。返回是否消耗了回合。
     *
     * 【0-GM / 343806-344044 `*label_2992` 的落脚处理】
     *   343806-343825  自动行走 var_65(30) 的四邻 cell_check → 本项目无自动行走，
     *                  由 movePlayer 的一次一格输入替代；
     *   343826-343860  踩到灰烬 / 烧毁地块（var_704(...,0)==267）→ MapFeat 的地形消息；
     *   343861-343930  地块上的物品与地形特征（var_704(...,4)、addefmap、snd 32 处）
     *                  → MapFeat.read / mef.tick / Property.ambientMessage；
     *   343931-344044  陷阱、门、采集点与移动音效 → Actions / MapFeat / Encounter。
     *   本项目的 `movePlayer` 在落脚后统一调用 `endTurn()`，把这些检查分散到
     *   `MapFeat` / `mef` / `Encounter` / `Property` 各自模块，详见 docs/02 A492。
     */
    movePlayer(dir) {
      if (this.state !== STATE.PLAY) return false;
      const d = DIRS[dir];
      if (!d) return false;
      const p = this.player;
      // 0-FX / 0-FY：持续行动中按方向键 = 中断（*label_2844，604590-604640）。
      //   按「等待」(dir 5) 不算中断，继续推进当前行动。
      //   0-FY 起按源码分流：1/2/3/17/25 先弹 y/n 确认，13/16/18 不可中断，
      //   buff 65 保护下的 19-23/33 也不能中断，其它类型直接中断。
      if (dir !== 5 && (p.get(140) | 0) !== 0 && Elona.Actions) {
        const r = Elona.Actions.requestInterrupt(this, 'move', (res) => {
          if (res && res.ok && res.type) this.log(`你中断了${res.name}。`);
        });
        if (r && (r.reason === 'no-interrupt' || r.reason === 'buff')) {
          this.log(`${r.name}期间无法中断。`);
        }
        return false;
      }
      if (dir === 5) {
        this.log('你等待了一会儿。');
        this.endTurn();
        return true;
      }
      // 0-Z9i / 312425-312706：海图（地图 id 47）上的一格也是「旅行」，
      //   和大地图一样按天气 / 船只 / 旅行技能跑多回合（wiki：海域 ×2）。
      const onSea = (this.getV65(20) | 0) === 47 && !this.worldMap;
      if (onSea && Elona.Travel && Elona.Travel.planTurns) {
        const plan = Elona.Travel.planTurns(this);
        let left = plan.turns, guard = 0;
        const seaMap = this.map;
        while (left-- > 0 && guard++ < 400) {
          this.travelTurn = (left === 0) ? 'last' : 'full';
          this.endTurn();
          this.travelTurn = null;
          if (this.state !== STATE.PLAY || this.map !== seaMap) return false;
          const tick = Elona.Travel.travelTurnTick(this);
          if (tick) {
            for (const m of tick.messages) this.log(m);
            if (tick.extra) left += tick.extra;
          }
        }
        this.travelTurn = null;
      }
      // 0-Z3 / 343030-343039：普通地图上压溃中（档 4）→ 无法移动，消耗 1 回合
      //   （世界地图的同一判定与货物两倍超载在 worldMove 里，源码 343040-343043）
      if (!this.worldMap && Elona.Travel) {
        const block = Elona.Travel.blockMove(this, false);
        if (block) {
          this.log(block.message);
          this.endTurn();
          return true;
        }
      }
      const nx = p.x + d[0], ny = p.y + d[1];
      // 0-GP / 342926-343027：移动前的摇晃（var_58(257)）与坐骑 / 搭档的
      //   演出反应。摇晃造成的 var_58(3/4) 偏移按一次一格输入替代，不改写 nx/ny。
      if (Elona.Bump && Elona.Bump.onBeforeMove) {
        try {
          const bm = Elona.Bump.onBeforeMove(this, p);
          if (bm && bm.messages) for (const m of bm.messages) this.log(m);
        } catch (e) { /* 演出反应失败不影响移动 */ }
      }
      // 朝向（var_58(83)）：0=北 1=东 2=西 3=南；斜向时 y 覆盖 x（343484-343501 的顺序）
      if (d[0] > 0) this.facing = 1; else if (d[0] < 0) this.facing = 2;
      if (d[1] > 0) this.facing = 3; else if (d[1] < 0) this.facing = 0;
      // 0-CE：城镇地图边缘继续前进 → 进入世界地图（原版走出城镇即回到世界地图）
      if (!this.map.inBounds(nx, ny)) {
        // 野外遭遇地图：走到边缘即撤离（原版打不过可以跑）
        if (this.encounterTrip) {
          this.endTurn();
          this.leaveEncounter();
          return true;
        }
        // 跳帮白刃战：走到甲板边缘即撤回海面
        if (this.shipTrip) {
          this.endTurn();
          this.leaveShipInterior();
          return true;
        }
        // 0-FC：野外 / 委托地图 —— 朝地图外走即离开（原版 343336-343419）。
        //   `var_58(3/4,var_243)` 越界且 `var_65(22)==1` →「「<地图名>」を去る？」→ y →
        //   `var_65(22)--` + `var_1777=4` 重新载入：野外回世界地图原坐标（237463），
        //   委托地图回委托城镇（237483）。委托地图另有任务警告（343367-343385）。
        if (this.wildTrip || this.questMap) {
          this.confirmLeaveMap();
          return true;
        }
        const town = (Elona.Towns && this.map) ? Elona.Towns.byName(this.map.name) : null;
        if (town && !this.questMap && !(this.dungeonDepth > 0)) {
          this.endTurn();
          this.enterWorldMap();
          return true;
        }
        // 0-FZ / 343336-343419：自宅（var_65(20)==7，含初始洞窟）与玩家自建地产
        //   （农田/牧场/店/博物馆/仓库/收容所等）同样是「var_65(22)==1 的非野外地图」，
        //   走到地图边缘继续前进 → 回到世界地图（对应原版离开地图）。
        if (Elona.Home && Elona.Home.inHome(this) && (this.getV65(22) | 0) <= 1) {
          this.endTurn();
          this.enterWorldMap();
          return true;
        }
        if (Elona.Property && Elona.Property.currentSite && Elona.Property.currentSite(this)
            && (this.getV65(22) | 0) <= 1) {
          this.endTurn();
          this.enterWorldMap();
          return true;
        }
        // 0-Z★：固定 site（使馆 / 关所 / 谷地 / 研讨班…）走出地图边缘 = 离开，
        //   源码 237455-237465 `var_65(20) = var_65(850)` 回所属世界区域。
        //   此前这类图走到边缘只提示「那里无法通行」，玩家进得去出不来。
        if (this.pendingSite && this.pendingSite === (this.getV65(20) | 0)
            && !this.questMap && (this.dungeonDepth | 0) === 0
            && (this.getV65(22) | 0) <= 1) {
          this.endTurn();
          const pr = this.leaveFixedSite();
          if (pr && pr.catch) pr.catch((e) => this.log(`离开失败：${e.message}`));
          return true;
        }
        this.log('那里无法通行。');
        return false;
      }
      // 目标格上的角色：优先用 cell[1]，过期时按 x/y 兜底扫描（用户反馈
      // 「移动方向上前一格有敌人却没变成攻击」= cell[1] 未同步时会被当空格）。
      const bumpTarget = liveCharaAt(this, nx, ny);
      const bumpBlocked = !this.map.walkable(nx, ny) || !!bumpTarget;
      if (bumpBlocked) {
        const chk = this.map.check(nx, ny);
        if (bumpTarget || chk.charaIndex >= 0) {
          // 原版 343286-343311：撞上角色时按关系分流 ——
          //   var_58(9) <= -1（敌对）→ *label_3006 攻击；
          //   否则（中立/友好）→ *label_3031 对话，不造成伤害。
          const target = bumpTarget || this.charas[chk.charaIndex];
          if (target && target.index !== p.index) {
            if ((target.get(9) | 0) <= -1) {
              // 0-GP / 343232-343275：骑乘中（var_65(183)!=0）带 buff 53 撞到
              //   敌对 NPC → 冲撞：换位、伤害、畏缩（var_58(175)=10）、技能 301 经验。
              let charged = false;
              if (Elona.Bump && Elona.Bump.tryMountCharge) {
                try {
                  const cr = Elona.Bump.tryMountCharge(this, p, target);
                  if (cr && cr.ok) {
                    for (const m of (cr.messages || [])) this.log(m);
                    this.endTurn();
                    charged = true;
                  }
                } catch (e) { /* 冲撞失败退回普通攻击 */ }
              }
              if (!charged) this.attackTarget(target);
            } else if (this.canSwapWith(target)) {
              // 0-BW：原版 343053-343080 —— 普通市民与玩家**交换位置**
              //   （cell_swap var_243, var_244；提示「あなたと入れ替わった。」）
              this.swapWith(target);
            } else {
              // 城镇固定人物（店主/情报商等）与剧情人物 → 打开互动窗口
              //   （原版 *label_3031 对话菜单）
              // 派对地图：撞到客人 = 交谈得分（1009）
              if (this.questMap && this.questMap.type === 1009 && Elona.QuestMap) {
                const gr = Elona.QuestMap.onGuestTalk(this, target);
                if (gr) this.log(gr.message);
                this.endTurn();
                return true;
              }
              this.log(`你向 ${target.name} 打了声招呼。`);
              this.endTurn();
              // 0-GP / 343276-343285：var_183 的放行与 cbit 1049 的对话分派
              //   都由 *label_3031 的互动窗口承担；scripted 标记供 UI 选择脚本。
              const scripted = !!(Elona.Bump && Elona.Bump.wantsDialogue
                && Elona.Bump.wantsDialogue(target));
              this.pendingInteraction = { action: 'npc', npc: target, scripted };
            }
            return true;
          }
        }
        if (Elona.MapFeat) {
          const f = Elona.MapFeat.read(this, nx, ny);
          // 撞掲示板 = 打开委托一览（*label_2704，286277-286510）
          if (f.type === Elona.MapFeat.TYPE.BOARD) {
            this.endTurn();
            // 0-Z49 / 246395-246402：掲示板只有城镇里的那块才张贴委托
            if (Elona.Quest && !Elona.Quest.isQuestTown(this)) {
              this.log('这里没有可接委托的掲示板。');
              return true;
            }
            this.pendingInteraction = { action: 'questBoard' };
            return true;
          }
          // 撞门 = 尝试开锁/开门（*label_2991 → *label_3003，343504-343507）
          if (f.type === Elona.MapFeat.TYPE.DOOR_CLOSED) {
            const r = Elona.MapFeat.openDoor(this, p, nx, ny);
            // D-015：原版把开启后的 231 写回持久地图；这里记到内存表，
            //   让本会话内再进同一层时直接放下行楼梯。
            if (r.sealed && r.opened) {
              const mid = (this.dungeonSiteId | 0) || (this.getV65(20) | 0);
              this.sealOpened[mid + ':' + (this.getV65(22) | 0)] = 1;
            }
            // 封印门 237 的文案由 openDoor 自己输出，避免重复
            if (!r.sealed) {
              if (r.ok) {
                this.log(r.locked ? '你撬开锁，打开了门。' : '你打开了门。');
              } else {
                this.log(r.locked ? '门锁着，你没能打开。' : '门打不开。');
              }
            }
            this.endTurn();
            return true;
          }
          // 【A108】撞作物格 = *label_2818 / *label_2819（295890-295948）：
          //   `var_503(1) == 29` 且 `var_65(20) != 35`（不是自宅地图 35）时：
          //   · `var_503 < var_1611 + 2`（刚种下 / 成长中）→「你掐掉了幼苗。」+ 清特性
          //   · `var_503 == var_1611 + 3`（枯萎）→「你掐掉了枯萎的植物。」+ 清特性
          //   · 其余（成熟 249 / 施肥成熟 253）→ 进 *label_3023 收获
          if (Elona.Farm && f.type === Elona.Farm.TYPE_PLANT) {
            const ST = Elona.Farm.STAGES;
            const id = f.id | 0;
            if (id === ST.PLANTED || id === ST.GROWING) {
              this.log('你掐掉了幼苗。');
              Elona.MapFeat.clear(this, nx, ny);
              this.endTurn();
              return true;
            }
            if (id === ST.WITHERED) {
              this.log('你掐掉了枯萎的植物。');
              Elona.MapFeat.clear(this, nx, ny);
              this.endTurn();
              return true;
            }
            Elona.Farm.harvest(this, nx, ny);
            this.endTurn();
            return true;
          }
        }
        this.log('那里无法通行。');
        return false;
      }
      p.x = nx; p.y = ny;
      this.syncCharaCells();
      // 343455：玩家移动时清零观众兴奋度 / 战斗热度 var_65(250+373)
      if (this.setV65) this.setV65(623, 0);
      // 343587-343604：回避遇敌的剩余距离（var_65(625)，每走一格 -1，1 格 = 4 英里）
      this.tickEncounterCancel();
      // 进入格子的地形特性 / 陷阱（*label_2911 的 306076+）
      this.onEnterCell(p, nx, ny);
      // 0-Z96 / 343834-343848：踩到有物品的格子时在消息栏提示（*label_2992）
      this.footItemNotice(p);
      if (!onSea) this.endTurn();                    // 海图的回合已在上面的旅行循环里推进
      return true;
    }

    /**
     * 回避遇敌（`var_65(250 + 375)` = var_65(625)）：每走一格 -1，剩余距离按 ×4 英里显示。
     * 药剂效果见 itemfx effect 102（驱兽药片）。
     * 注：本项目还没有随机遇敌系统，计数只负责显示与到期提示。
     */
    tickEncounterCancel() {
      if (!this.getV65 || !this.setV65) return 0;
      let n = this.getV65(625) | 0;
      if (n <= 0) return 0;
      n -= 1;
      this.setV65(625, n);
      if (n <= 0) this.log('回避遇敌的效果消失了。');
      else this.log(`剩余 ${n * 4} 英里。`);
      return n;
    }

    /** 地形特性 / 陷阱结算（core/mapfeat.js）—— 仅玩家输出日志 */
    onEnterCell(c, x, y) {
      if (!Elona.MapFeat || !this.map) return null;
      const r = Elona.MapFeat.onEnter(this, c, x, y);
      if (c.index !== 0) return r;
      if (r.disarmed) {
        this.log('你解除了陷阱。');
        if (Elona.Quest) {
          const tr = Elona.Quest.onTrapDisarmed(this, Elona.MapFeat.read(this, x, y));
          if (tr) this.log(`委托进度：${Elona.Quest.progressText(this, tr.quest)}` +
            (tr.completed ? '（可以报告了）' : ''));
        }
      }
      else if (r.revealed) this.log('你发现了陷阱。');
      else if (r.avoided) this.log('你避开了陷阱。');
      else if (r.triggered) {
        this.log('你触发了陷阱！');
        if (r.dmg) this.log(`受到 ${r.dmg} 点伤害（剩余 HP ${c.hp}）。`);
        if (r.teleported) this.log('空间扭曲，你被传送到了别处。');
        // 1013：踩掉会消失的陷阱也计入撤去进度（见 questmap.js 注记）
        if (this.questMap && this.questMap.type === 1013 && Elona.QuestMap) {
          const after = Elona.MapFeat.read(this, x, y);
          if (after.type !== Elona.MapFeat.TYPE.TRAP || after.id === 0) {
            const tr = Elona.QuestMap.onTrapTriggered(this, after);
            if (tr) this.log(`委托进度：${Elona.Quest.progressText(this, tr.quest)}` +
              (tr.completed ? '（可以报告了）' : ''));
          }
        }
      }
      return r;
    }

    /**
     * 0-Z96：踩到地面物品时的消息（原版 `*label_2992` 343834-343848）。
     *   源码 `if ( var_704(x,y,4) != 0 )`：
     *     · 未失明 → `txtitemoncell`：≤3 种时逐个报名字「Xが落ちている」，
     *       >3 种时「ここには N 種類のアイテムがある」；
     *     · 失明 → 「地面に何かがあるようだ」。
     *   本项目只在普通地图上提示（世界地图的格子物品按 `_worldId` 区分）。
     */
    footItemNotice(p) {
      if (!p || (p.index | 0) !== 0 || this.worldMap) return null;
      if ((p.get(254) | 0) !== 0) return null;        // 343812：混乱时不提示
      const items = [];
      for (const it of (this.groundItems || [])) {
        if (!it || (it.f[0] | 0) <= 0) continue;
        if (it._worldId) continue;                     // 世界地图物品不参与本地图提示
        if ((it.f[5] | 0) !== (p.x | 0) || (it.f[6] | 0) !== (p.y | 0)) continue;
        items.push(it);
      }
      let text = null;
      if (items.length) {
        const nm = (it) => (Elona.ItemDB ? Elona.ItemDB.name(it) : ('item ' + it.id));
        if ((p.get(253) | 0) !== 0) {
          // 343835-343837：失明时只能说「地面に何かがあるようだ」
          text = '地面上好像有什么东西。';
        } else if (items.length > 3) {
          // 283003-283005「ここには N 種類のアイテムがある。」
          text = `这里有 ${items.length} 种物品。`;
        } else {
          // 282101-282105「〈name〉が落ちている / がある。」
          text = `${items.slice(0, 3).map(nm).join('、')}在这里。`;
        }
        this.log(text);
      }
      // 344180-344235（*label_2992）：脚下若有栽培作物（type 29），播报当前阶段描述
      if (Elona.MapFeat && Elona.Farm && Elona.Farm.describePlant) {
        const f = Elona.MapFeat.read(this, p.x | 0, p.y | 0);
        if (f && (f.type | 0) === Elona.Farm.TYPE_PLANT) {
          const ptext = Elona.Farm.describePlant(f);
          if (ptext) {
            this.log(ptext);
            if (!text) text = ptext;
          }
        }
      }
      return text;
    }

    // ---------- 地形交互（Enter / Space） ----------

    /**
     * 足元/面前的地形交互 —— 对应原版 Enter 的自动选择（605554-605638）+ label_2993/2976/3004。
     * 优先级：祭坛 > 楼梯 > 开着的门(关闭) > 面前关着的门(开启) > 告示板等。
     * @returns {object|null} 动作结果；`action:'shop'` 由表现层打开商店。
     */
    interact() {
      if (this.state !== STATE.PLAY) return null;
      const p = this.player;
      const M = Elona.MapFeat;
      if (!M) return null;

      // 0-Z9i / 237623-237626：海域的确认键 = 潜水（进入 map 2 的海底分支）。
      if ((this.getV65(20) | 0) === 47 && this.seaVoyage) {
        const pr = this.enterSeabed();
        if (pr && pr.catch) pr.catch((e) => this.log(`潜水失败：${e.message}`));
        return { ok: true, action: 'seabed', pending: pr };
      }

      // 0-FS：自宅里的昇降階段是**地面家具**（750 / 751），不是地形特性 ——
      //   237217-237232 `if ( var_65(20) == 7 ) { if ( mapitemfind(x,y,751) … }`。
      //   因此要在「祭坛 / 采集点 / 地形楼梯」之前先看脚下有没有这两件家具。
      if (Elona.Home && Elona.Home.inHome(this)) {
        const hs = Elona.Home.stairsAt(this, p.x, p.y);
        if (hs) {
          const pr = Elona.Home.useStairs(this, hs.up);
          if (pr && pr.catch) pr.catch((e) => this.log('楼梯处理失败：' + e.message));
          return { ok: true, action: 'home-stairs', up: !!hs.up, item: hs.item, pending: pr };
        }
      }

      // 1) 祭坛（item_find 60002）：
      //    start.hsp 605624-605630 + *label_2976（341861）：
      //      · 有信仰（faith != 0）→ 打开供奉物品选择（var_2807）
      //      · 无信仰（faith == 0）→ 祭坛有神主时打开信仰菜单（*label_2609），无主时直接祈祷提示
      const altar = M.altarAt(this, p.x, p.y);
      if (altar) {
        const faith = p.get(61) | 0;
        if (faith === 0) {
          if ((altar.f[25] | 0) !== 0) {
            return { ok: true, action: 'altar', altar };
          }
          const r = M.pray(this, p);
          if (r && r.message) this.log(r.message);
          return r;
        }
        return { ok: true, action: 'offer', altar };
      }

      // 2) 采集点（type 24..28）—— *label_2941 / *label_2942 / *label_2943：
      //    玩家在采集点上按键时走 var_1296 != 0 的分支（348214-348230），
      //    直接 gosub *label_2909；305876 的 `repeat 12` 全部在同一次调用内结算，
      //    也就是「按一次采集键 = 1 回合」出素材，没有 40 回合的持续行动。
      if (Elona.Gather && Elona.Gather.spotAt(this, p.x, p.y)) {
        const r = Elona.Gather.gather(this);
        for (const msg of r.messages) this.log(msg);
        if (r.ok) this.endTurn();
        return r;
      }

      // 3) 楼梯（type 10 / 11）
      // 0-Z9b：城镇支线入口是「剧情变量 → 地图特性」的固定入口（Vernis/Yowyn/Lumiest）。
      //   换图 / 读档 / 对话开启任务后，按确定键时再补写一次，保证任务已开启时站在入口格一定能进入子地图。
      if (this.map && (this.map.name === 'vernis' || this.map.name === 'yowyn' || this.map.name === 'lumiest')) {
        this.applyQuestMapFeats();
      }
      const st = M.stairsAt(this, p.x, p.y);
      if (st) return this.useStairs(st.up);

      // 3) 脚下的开门 → 关闭（label_3004）
      const here = M.read(this, p.x, p.y);
      if (here.type === M.TYPE.DOOR_OPEN) {
        const r = M.closeDoor(this, p, p.x, p.y);
        if (r.ok) { this.log('你关上了门。'); this.endTurn(); }
        else this.log('有什么挡住了，门关不上。');
        return r;
      }

      // 4) 面前：关着的门 → 开锁/开门；告示板等 → 文本
      // var_58(83)：0=北 1=东 2=西 3=南（343484-343501）
      const FACE = [[0, -1], [1, 0], [-1, 0], [0, 1]];
      const d = FACE[this.facing | 0] || [0, 1];
      const fx = p.x + d[0], fy = p.y + d[1];
      const f = M.read(this, fx, fy);
      if (f.type === M.TYPE.DOOR_CLOSED) {
        const r = M.openDoor(this, p, fx, fy);
        if (!r.sealed) {
          if (r.ok) { this.log(r.locked ? '你撬开锁，打开了门。' : '你打开了门。'); }
          else this.log(r.locked ? '门锁着，你没能打开。' : '门打不开。');
        }
        this.endTurn();
        return r;
      }
      // 掲示板 → 委托一览（*label_2704，286277-286510）
      if (f.type === M.TYPE.BOARD) {
        return { ok: true, action: 'questBoard' };
      }
      const txt = M.boardText(this, fx, fy);
      if (txt) { this.log(txt); this.endTurn(); return { ok: true, text: txt }; }

      // 4.5) 0-FU：井 / 圣井 / 马桶（地面家具 109 / 602 / 650）→ 喝水
      //   *label_2954；源码在交互菜单里选「飲む」，这里直接喝（一口 = 一次交互）
      {
        const w = Elona.Well
          && (Elona.Well.wellAt(this, p.x, p.y) || Elona.Well.wellAt(this, fx, fy));
        if (w) {
          const wr = Elona.Well.drink(this, w);
          for (const msg of wr.messages) this.log(msg);
          if (wr.requestWish) return { ok: true, action: 'wish' };
          this.endTurn();
          return { ok: true, action: 'well-drink', result: wr };
        }
      }

      // 5) 相邻的 NPC 不在 Enter 的处理范围内：
      //    原版 Enter 只做「自己脚下那一格」的 cell_featread（605557-605638），
      //    对角色操作是另一个键 key_interact（*label_2749 → core/interact.js），
      //    撞上去搭话则由 pendingInteraction 处理。这里若再扫一圈邻居，
      //    就变成「随机抓一个旁边的人」，与源码不符（0-EQ 修正）。
      this.log('这附近没有可以操作的东西。');
      return { ok: false, reason: 'nothing' };
    }

    /**
     * 上下楼梯 —— 237253-237279。
     *   下：var_65(26)=1；var_65(22)++（sub==0）或 = sub；记录 var_126(4)
     *   上：var_65(26)=2；var_65(22)--（sub==0）或 = sub；记录 var_126(5)
     * 地图切换：下楼梯 → 随机生成的地下楼层；上楼梯 → 上一层或返回城镇。
     *   生成规则见 core/mapmake.js（原版 *label_2413 的 10 种布局）。
     */
    useStairs(up) {
      if (this.transitioning) return { ok: false, reason: 'busy' };
      // 237253-237280：上楼梯 → var_1831 = 100（供 247252 的「13 层恶魔」判定消费）；
      // 下楼梯则清零。onMapEnter 读到 100 且满足层数/日期时 evadd 65。
      this.var1831 = up ? 100 : 0;
      // 344614-344628：先 `actionsp 0, 15`（SP 见底时判定失败、失败必定踏空，15 点 SP
      //   成败都扣），成功时再按负重：>= 3 档 rnd(5 - tier)==0（tier3 = 1/2、tier4 = 1）。
      if (Elona.Travel && Elona.Travel.stairFall) Elona.Travel.stairFall(this);
      // 0-FS：自宅的楼层（地面家具 750/751 触发，见 core/home.js useStairs）
      if (Elona.Home && Elona.Home.inHome(this)) {
        const pr = Elona.Home.useStairs(this, up);
        if (pr && pr.catch) pr.catch((e) => this.log('楼梯处理失败：' + e.message));
        return { ok: true, up, home: true, pending: pr };
      }
      // 护送任务期间不能进入地下城（原版委托人会跟随，但本作地下城不保留城镇 NPC）
      if (Elona.Quest && Elona.Quest.activeQuests) {
        const escorting = Elona.Quest.activeQuests(this)
          .some((q) => q.status === 1 && q.type === 1007);
        if (escorting) {
          this.log('护送途中不能进入地下城。');
          return { ok: false, reason: 'escort' };
        }
      }
      // 竞技场（map 6 / 40）：中央的上行楼梯 → 回到 var_65(66..69) 记录的原地图
      if (this.questMap && this.questMap.arena) {
        if (!up) {
          this.log('竞技场里没有向下的路。');
          return { ok: false, reason: 'no-stairs' };
        }
        const pr = this.leaveArenaMap();
        if (pr && pr.catch) pr.catch((e) => this.log('离开竞技场失败：' + e.message));
        return { ok: true, up, arena: true, map: 'town', pending: pr };
      }
      // 0-Z9i / 237291-237300：海图的上行楼梯（港口）→ 回到出航城镇。
      //   漂流者在这里下船，并按人数结算善恶。
      if ((this.getV65(20) | 0) === 47 && this.seaVoyage && up) {
        const pr = Elona.Vehicle.returnToPort(this);
        if (pr && pr.catch) {
          pr.then((r) => { if (r && r.ok) this.log('你平安回到了港口。'); })
            .catch((e) => this.log(`返航失败：${e.message}`));
        }
        return { ok: true, up, sea: true, pending: pr };
      }
      // 委托地图：入口/出口楼梯 → 返回城镇
      // 344584-344603：非最深层/未完成时先确认「放弃委托？」，已完成（var_132(20)==-1
      //   等价于委托 status 3）直接离开。本项目委托地图是单层，所以任意上行楼梯即最深层。
      if (this.questMap && up) {
        const qm = this.questMap;
        const q = (Elona.Quest && Elona.Quest.activeQuests)
          ? (Elona.Quest.activeQuests(this) || []).find((x) => x.id === qm.questId) : null;
        if (q && q.status === 3) this.leaveQuestMap();
        else this.confirmLeaveMap();
        return { ok: true, up, floor: 0, map: 'quest', pending: true };
      }
      // 0-FC：野外地图（map id 2）不再有上楼梯 —— 离图走地图边缘（movePlayer 的越界分支）
      const p = this.player;
      const M = Elona.MapFeat;
      const f = M ? M.read(this, p.x, p.y) : { sub: 0 };
      const sub = (f && f.sub) || 0;
      // 344402 / 344496：脚下必须是对应类型的楼梯。原版在这里就判定
      //   `var_503(1) != 11 / != 10`；本项目旧实现允许在任意格按 >/< 下楼。
      if (M) {
        const need = up ? M.TYPE.STAIRS_UP : M.TYPE.STAIRS_DOWN;
        if (!f || f.type !== need) {
          this.log(up ? '没找到上楼的楼梯。' : '没找到下楼的楼梯。');
          return { ok: false, reason: 'no-stairs' };
        }
      }
      // 344604-344613：地图 74 的魂之限同伴离队（剧情变量缺失时内部跳过）
      if (Elona.StoryMap && Elona.StoryMap.stairLeaveAlly) Elona.StoryMap.stairLeaveAlly(this);
      // 0-Z★：**同一 site 内换子图**的楼梯（87 研讨班 / 96 拉斯基利斯谷）。
      //   237258-237279：`var_503(2) != 0` → `var_65(22) = var_503(2)` 后重跑 map_init，
      //   不换 var_65(20)；`var_503(2) == 0` 时按方向 ±1（源码 `var_65(22)++/--`）。
      //   sub 1 再往上 = 离开该 site 回世界地图。
      {
        const siteId = this.getV65(20) | 0;
        const curSub = this.getV65(22) | 0;
        if (SITE_SUBMAP_IDS.has(siteId) && (this.dungeonDepth | 0) === 0 && !this.questMap) {
          const target = sub > 0 ? sub : (up ? curSub - 1 : curSub + 1);
          // 0-Z93：多层的固定 site（75 阳牢之塔 1/60、80 沉睡的神舰 1/60/70、
          //   83 星渡收获船 140/141）的「入口层」不是 1，而是 site 的 var_132(17)。
          //   在入口层再往上走应当离开该 site，而不是进一个不存在的子图
          //   （否则 83 的 140 层上楼会去 139 层 → 文件不存在 → 卡住）。
          const minLv = (Elona.Sites && Elona.Sites.minLevel)
            ? Math.max(1, Elona.Sites.minLevel(siteId) | 0) : 1;
          if (target >= minLv) {
            const pr = this.enterSiteSubMap(siteId, target);
            if (pr && pr.catch) pr.catch((e) => this.log(`进入子区域失败：${e.message}`));
            return { ok: true, up, floor: target, map: 'siteSub', pending: pr };
          }
          if (up) {
            this.log('你离开了这里。');
            const pr = this.leaveFixedSite();
            if (pr && pr.catch) pr.catch((e) => this.log(`离开失败：${e.message}`));
            return { ok: true, up, floor: 0, map: 'world', reason: 'exit', pending: pr };
          }
        }
      }
      if (up) {
        // 0-FA：入口层（var_132(17)）的上行楼梯直接回地面，而不是退到更浅的地下层
        if ((this.dungeonDepth | 0) <= Math.max(1, this.dungeonMinDepth | 0)) {
          this.setV65(26, 2);
          this.setV65(22, 0);
          this.leaveDungeon();
          return { ok: true, up, floor: 0, map: 'town', reason: 'exit' };
        }
        const target = sub > 0 ? sub : this.dungeonDepth - 1;
        this.setV65(26, 2);
        this.setV65(22, Math.max(0, target));
        if (target <= 0) {
          this.leaveDungeon();
          return { ok: true, up, floor: 0, map: 'town' };
        }
        this.enterDungeon(target, true);
        return { ok: true, up, floor: target, map: `dungeon${target}` };
      }
      // 0-Z9d：城镇地图里的支线下行入口（公会 / 盗贼巢穴 / 坑道 / 地下水道…）。
      //   原版按 `var_65(20)`（城镇）+ `var_65(22)`（sub）查固定地图，见 TOWN_SUBMAPS。
      const town = (Elona.Towns && this.map) ? Elona.Towns.byName(this.map.name) : null;
      if (!up && sub > 0 && (this.dungeonDepth | 0) === 0 && town
        && townSubMapFile(town.id | 0, sub)) {
        this.setV65(26, 1);
        const pr = this.enterTownSubMap(sub);
        if (pr && pr.catch) pr.catch((e) => this.log('进入支线地图失败：' + e.message));
        return { ok: true, up: false, floor: sub, map: 'townSub', pending: pr };
      }
      const target = sub > 0 ? sub : this.dungeonDepth + 1;
      // A-R2-01：344413-344476 主线屏障（雷希墨苏 30/40、混沌 114/143/146/149/154 等）
      //   与 344477-344492 地图 76 深度 173 的物种 886 自爆事件。
      if (Elona.StoryMap && Elona.StoryMap.onStairDown) {
        const ev = Elona.StoryMap.onStairDown(this);
        if (ev && ev.blocked) {
          this.log(ev.message);
          return { ok: false, reason: 'barrier', message: ev.message };
        }
      }
      // 0-FA：228762 `map_placedownstairs` —— 到达 var_132(10) 最深层后不再放下行楼梯
      if (this.dungeonMaxDepth > 0 && target > this.dungeonMaxDepth) {
        this.log('这里已经是地城的最深层了，没有继续向下的楼梯。');
        return { ok: false, reason: 'bottom' };
      }
      this.setV65(26, 1);
      this.setV65(22, target);
      // 最深攻略层数 var_65(189)：随机地城刷新时的危险度基准（249355）
      this.setV65(189, Math.max(this.getV65(189) | 0, target));
      if (!this.townSnapshot) {
        this.townSnapshot = {
          map: this.map.name, x: p.x, y: p.y,
          charas: this.charas.slice(), items: this.groundItems.slice(),
        };
      }
      this.enterDungeon(target, false);
      return { ok: true, up, floor: target, map: `dungeon${target}` };
    }

    /**
     * 0-HA 之前的近似生成器（48×36 房间 + L 形走廊）。
     * 现在只作为 MapMake 连续重掷都失败时的兜底，正常流程不再使用。
     */
    legacyDungeon(depth) {
      const W = 48, H = 36, FLOOR = 33, WALL = 468;
      const mk = (id) => [id, 0, id, 0, 0, 0, 0, 0, 0, 0];
      const cells = [];
      for (let y = 0; y < H; y++) {
        const row = [];
        for (let x = 0; x < W; x++) row.push(mk(WALL));
        cells.push(row);
      }
      const rooms = [];
      for (let t = 0; t < 240 && rooms.length < 12; t++) {
        const w = 4 + this.rng.rnd(6), h = 4 + this.rng.rnd(4);
        const x = 2 + this.rng.rnd(W - w - 4), y = 2 + this.rng.rnd(H - h - 4);
        if (rooms.some((o) => x < o.x + o.w + 1 && x + w + 1 > o.x
          && y < o.y + o.h + 1 && y + h + 1 > o.y)) continue;
        rooms.push({ x, y, w, h, cx: x + idiv(w, 2), cy: y + idiv(h, 2) });
        for (let yy = y; yy < y + h; yy++) {
          for (let xx = x; xx < x + w; xx++) cells[yy][xx] = mk(FLOOR);
        }
      }
      if (rooms.length < 2) {
        rooms.length = 0;
        const r = { x: 6, y: 6, w: 16, h: 10, cx: 14, cy: 11 };
        rooms.push(r);
        for (let yy = r.y; yy < r.y + r.h; yy++) {
          for (let xx = r.x; xx < r.x + r.w; xx++) cells[yy][xx] = mk(FLOOR);
        }
        rooms.push({ x: 28, y: 20, w: 12, h: 8, cx: 34, cy: 24 });
        for (let yy = 20; yy < 28; yy++) {
          for (let xx = 28; xx < 40; xx++) cells[yy][xx] = mk(FLOOR);
        }
      }
      const carve = (x, y) => {
        if (x > 0 && y > 0 && x < W - 1 && y < H - 1) cells[y][x] = mk(FLOOR);
      };
      for (let i = 1; i < rooms.length; i++) {
        const a = rooms[i - 1], b = rooms[i];
        let x = a.cx, y = a.cy;
        while (x !== b.cx) { carve(x, y); x += x < b.cx ? 1 : -1; }
        while (y !== b.cy) { carve(x, y); y += y < b.cy ? 1 : -1; }
        carve(x, y);
      }
      let end = rooms[0], best = -1;
      for (const r of rooms) {
        const d = Math.abs(r.cx - rooms[0].cx) + Math.abs(r.cy - rooms[0].cy);
        if (d > best) { best = d; end = r; }
      }
      return {
        W, H, cells, rooms,
        up: { x: rooms[0].cx, y: rooms[0].cy },
        down: { x: end.cx, y: end.cy },
      };
    }

    /**
     * 随机迷宫生成（0-HA：改走原版 *label_2413 / map_createroom / map_connectroom /
     * map_makedoor，实现见 core/mapmake.js）。图块：33 = 地板，468 = 墙（tileset 1）。
     * 后半段（怪物 / 地面物品 / 采集点 / 陷阱 / 地城主）沿用项目既有逻辑。
     */
    generateDungeon(depth) {
      const FLOOR = 33;
      const mapIdMM = (this.dungeonSiteId | 0) || (this.getV65(20) | 0);
      const baseMapTypeMM = (this.dungeonSiteId > 0 && Elona.Sites && Elona.Sites.field)
        ? (Elona.Sites.field(18, this.dungeonSiteId, this) | 0)
        : undefined;
      let W, H, cells, rooms, up, down, mm = null;
      if (Elona.MapMake) {
        mm = Elona.MapMake.build(this, {
          kind: this.dungeonKind | 0,
          depth,
          maxDepth: this.dungeonMaxDepth | 0,
          siteType: this.siteType | 0,       // var_132(16, mapId)，由宿主地图模块注入
          forced: this.forcedLayout | 0,     // var_3，调试 / 测试可强制布局
          mapId: mapIdMM,
          baseMapType: baseMapTypeMM,
        });
      }
      if (mm && mm.ok) {
        W = mm.width; H = mm.height; cells = mm.cells;
        rooms = mm.rooms; up = mm.up; down = mm.down;
      } else {
        const lg = this.legacyDungeon(depth);
        W = lg.W; H = lg.H; cells = lg.cells;
        rooms = lg.rooms; up = lg.up; down = lg.down;
      }

      const tattrs = (this.tileAttrs || {})[String(1)] || {};
      const attr7 = (tid) => { const v = tattrs[String(tid)]; return v ? (v[7] || 0) : 0; };
      const isFloorTile = (tid) => (tid | 0) !== 468 && (attr7(tid) & 4) === 0;
      const pickAnyFloor = () => {
        for (let t = 0; t < 200; t++) {
          const x = 1 + this.rng.rnd(Math.max(1, W - 2));
          const y = 1 + this.rng.rnd(Math.max(1, H - 2));
          if (cells[y] && cells[y][x] && isFloorTile(cells[y][x][0])) return { x, y };
        }
        return null;
      };

      const isBottom = this.dungeonMaxDepth > 0 && depth >= this.dungeonMaxDepth;
      const awake = !!this.dungeonAwake;
      const fever = (this.getV65 ? (this.getV65(603) | 0) : 0) === 100;
      const feverDungeon = fever && !!this.isRandomDungeon;
      const monsters = [];
      const items = [];
      const monLvBase = Math.max(5, (Elona.ItemDB && Elona.ItemDB.calcObjLv)
        ? Elona.ItemDB.calcObjLv(depth, this) : depth);
      const siteId = (this.dungeonSiteId | 0) || (this.getV65(20) | 0);
      const monTag = Elona.DungeonFx ? Elona.DungeonFx.kindTag(this, this.dungeonKind) : '';
      const pickMon = (lv, t638) => {
        if (!Elona.CharaFactory || !Elona.CharaFactory.pick) return 0;
        const opt = {};
        // 236684-236718：特殊地城怪物过滤（37 金字塔 var_638=13 / 28 伊克洞窟 1/2 yeek / 38 弥诺陶洛斯之巢 1/2 mino）
        if (siteId === 37 && !t638) {
          opt.t638 = 13;
        } else if (siteId === 28 && !t638) {
          if (this.rng && this.rng.rnd(2) !== 0) opt.tagName = 'yeek';
        } else if (siteId === 38 && !t638) {
          if (this.rng && this.rng.rnd(2) !== 0) opt.tagName = 'mino';
        } else if (monTag && !t638) {
          opt.tagName = monTag;
        }
        if (t638) opt.t638 = t638;
        try { return Elona.CharaFactory.pick(this, lv, opt) || 0; } catch (_) { return 0; }
      };
      const pushMon = (cid, x, y, lv, extra) => {
        if (!cid) return;
        const rec = {
          id: cid,
          level: awake ? Math.max(1, depth) : Math.max(1, lv | 0),
          x, y,
        };
        if (extra && extra.var1023) rec.var1023 = extra.var1023;
        if (extra && extra.var1475) rec.var1475 = extra.var1475;
        monsters.push(rec);
      };
      const spawnDungeonItem = (x, y, opt) => {
        if (!Elona.ItemDB || !Elona.ItemDB.create) return null;
        opt = opt || {};
        const lvIn = feverDungeon ? idiv(depth * 3, 2) : depth;
        const lv = Elona.ItemDB.calcObjLv ? Elona.ItemDB.calcObjLv(lvIn, this) : Math.max(1, lvIn);
        const fix = opt.fix !== undefined ? opt.fix
          : (Elona.ItemDB.calcFixLv ? Elona.ItemDB.calcFixLv(2, this) : 2);
        const t638 = opt.t638 !== undefined ? opt.t638
          : (Elona.ItemDB.fltsetdungeon ? Elona.ItemDB.fltsetdungeon(this) : 0);
        let it = null;
        try {
          it = Elona.ItemDB.create(this, { container: -1, level: Math.max(1, lv), fix, t638 });
        } catch (_) { it = null; }
        if (!it) return null;
        if (feverDungeon && Elona.ItemDB.identify) Elona.ItemDB.identify(it, 3);
        it.f[5] = x; it.f[6] = y;
        if (cells[y] && cells[y][x]) cells[y][x][4] = 1;
        items.push(it);
        return it;
      };

      // *label_2413（230873-230944）：房间内物品/怪物、同种群体刷怪、怪兽屋
      const layout = mm ? (mm.layout | 0) : 1;
      const upRoomIdx = mm && mm.upRoomIdx !== undefined ? mm.upRoomIdx : -1;
      const downRoomIdx = mm && mm.downRoomIdx !== undefined ? mm.downRoomIdx : -1;
      let monsterHouseCount = 0;
      let groupCount = 0;
      for (let ri = 0; ri < (rooms ? rooms.length : 0); ri++) {
        const r = rooms[ri];
        if (!r) continue;
        const rx = r.x + 1, ry = r.y + 1;
        const rw = Math.max(1, r.w - 2), rh = Math.max(1, r.h - 2);
        const area = rw * rh;
        const rolls = this.rng.rnd(idiv(area, 8) + 2);
        for (let k = 0; k < rolls; k++) {
          const ix = rx + this.rng.rnd(rw), iy = ry + this.rng.rnd(rh);
          if (cells[iy] && cells[iy][ix] && isFloorTile(cells[iy][ix][0])) {
            spawnDungeonItem(ix, iy, {});
          }
          const mx = rx + this.rng.rnd(rw), my = ry + this.rng.rnd(rh);
          if (cells[my] && cells[my][mx] && isFloorTile(cells[my][mx][0])) {
            const cid = pickMon(monLvBase, 0);
            if (cid) {
              pushMon(cid, mx, my, depth + this.rng.rnd(3) - 1);
              const grp = (Elona.CharaFactory && Elona.CharaFactory.groupOf)
                ? Elona.CharaFactory.groupOf(cid) : 0;
              if (depth > 3 && grp !== 0 && this.rng.rnd(groupCount * 5 + 5) === 0) {
                groupCount++;
                const gCnt = 10 + this.rng.rnd(20);
                for (let gi = 0; gi < gCnt; gi++) {
                  const gx = rx + this.rng.rnd(rw), gy = ry + this.rng.rnd(rh);
                  if (cells[gy] && cells[gy][gx] && isFloorTile(cells[gy][gx][0])) {
                    const gcid = pickMon(depth, grp);
                    if (gcid) pushMon(gcid, gx, gy, depth);
                  }
                }
                break;
              }
            }
          }
        }
        if (ri === upRoomIdx || ri === downRoomIdx) continue;
        if ((monsterHouseCount === 0 || layout === 2) && this.rng.rnd(8) === 0 && area < 40) {
          monsterHouseCount++;
          for (let yy = ry; yy < ry + rh; yy++) {
            for (let xx = rx; xx < rx + rw; xx++) {
              if (cells[yy] && cells[yy][xx] && isFloorTile(cells[yy][xx][0])) {
                const cid = pickMon(monLvBase, 0);
                if (cid) pushMon(cid, xx, yy, depth + this.rng.rnd(3) - 1);
              }
            }
          }
          if (layout !== 2) {
            const chestN = this.rng.rnd(3) + 1;
            for (let ci = 0; ci < chestN; ci++) {
              const cx = rx + this.rng.rnd(rw), cy = ry + this.rng.rnd(rh);
              if (cells[cy] && cells[cy][cx] && isFloorTile(cells[cy][cx][0])) {
                spawnDungeonItem(cx, cy, { t638: 72000 });
              }
            }
          }
        }
      }

      // 230945-230988：全层额外刷怪与刷物（随布局与 mapLevel 缩放）
      const mapLevel = mm ? (mm.mapLevel | 0) : idiv(W * H, 100);
      let extraMon = idiv(mapLevel, 4);
      let extraItem = idiv(mapLevel, 4);
      if (layout === 3) {
        const cat645 = (Elona.ItemDB && Elona.ItemDB.CAT_645) || [10000];
        const p3 = pickAnyFloor() || this.randomFloorCell(cells, W, H, up, down);
        if (p3) {
          spawnDungeonItem(p3.x, p3.y, {
            t638: cat645[this.rng.rnd(cat645.length)],
            fix: 4,
          });
        }
        extraMon = idiv(mapLevel, 2);
        extraItem = idiv(mapLevel, 3);
      } else if (layout === 8) {
        extraMon = idiv(mapLevel, 4);
        extraItem = idiv(mapLevel, 10);
      } else if (layout === 10) {
        extraMon = idiv(mapLevel, 3);
        extraItem = idiv(mapLevel, 6);
      } else if (layout === 9) {
        extraMon = idiv(mapLevel, 3);
        extraItem = idiv(mapLevel, 10);
      }
      for (let i = 0; i < extraMon; i++) {
        const spot = this.randomFloorCell(cells, W, H, up, down);
        if (!spot) break;
        const cid = pickMon(monLvBase, 0);
        if (cid) pushMon(cid, spot.x, spot.y, depth + this.rng.rnd(3) - 1);
      }
      for (let i = 0; i < extraItem * 2; i++) {
        const spot = pickAnyFloor();
        if (!spot) break;
        spawnDungeonItem(spot.x, spot.y, {});
      }

      // 0-FA：地城主（238003 / 609372-609403）—— 仅随机地城（var_132(16)==8）最深层生成、品质 4、普通 depth+rnd(5)、觉醒 depth+100
      //   （若单元测试直接调 generateDungeon 且未设 dungeonSiteId，则默认按随机地城处理）
      let boss = null;
      if (isBottom && !this.dungeonCleared && (this.isRandomDungeon || !siteId)) {
        const spot = this.randomFloorCell(cells, W, H, up, down);
        let bid = 0;
        try { bid = Elona.CharaFactory.pick(this, Math.max(1, depth + 20), monTag ? { tagName: monTag } : {}); } catch (_) { bid = 0; }
        if (spot && bid) {
          const bossLv = Math.max(1, depth + (awake ? 100 : this.rng.rnd(5)));
          boss = {
            id: bid, level: bossLv, var1023: bossLv, var1475: 1,
            x: spot.x, y: spot.y, quality: 4,
          };
        }
      }

      // 地面物品 / 特性 —— map_randsite（228777-228919）
      // 原版按地图类型（var_126(6)）分流：类型 2/3 放地面物品，类型 20..27 放祭坛/喷泉/采集点。
      // 本项目的地下城生成器同时代表这两类地图，故两条分支都跑（见差异报告 A68）。
      const R = (n) => this.rng.rnd(n);
      // 0-O0 / A59：228795-228802 的落格排除按 `var_126(6)` 判定。
      //   237969 `var_126(6) = var_132(0, var_65(20))`，项目等价源值是 `Sites.field(0, 地图 id)`。
      //   0-Q0 / Q-O1：`enterSite` 的顺序是「先 `enterDungeon` 再 `setV65(20, site.id)`」
      //   （3203-3204），生成楼层时 `getV65(20)` 还是**换图前**的地图（多为世界地图 col0=1）。
      //   旧写法因此把世界地图的落格排除套到迷宫地板 33 上（33 落在 33..56 区间且 != 44），
      //   从世界地图进ネフィア时所有地面物品都会被跳过。现优先取本次要进的 `dungeonSiteId`。
      const mapIdRS = (this.dungeonSiteId | 0) || (this.getV65(20) | 0);
      const mapTypeRS = (Elona.Sites && Elona.Sites.field)
        ? (Elona.Sites.field(0, mapIdRS, this) | 0)
        : (this.dungeonKind | 0);
      if (Elona.RandSite) {
        const ctx = {
          month: this.getV65(11) | 0,
          mapId: this.getV65(20) | 0,
          playerLevel: (this.player && this.player.level) | 0,
          v850: this.getV65(850) | 0,
        };
        // 0-Q0 / Q-O1：A68 架构差异 —— 项目把源码「一次 `repeat var_400: map_randsite`」
        //   拆成下面「地面物品」与「采集点」两条循环：本条代表 228872-228915 的 2/3 迷宫掉落，
        //   后一条代表 228803-228842 的 20..27 分支。故这里只在真实 `var_126(6)` 为 2/3
        //   时透传给 roll（喪蝉 1228 分支才不会被写成死代码）；ネフィア 20..27 仍按 2
        //   走迷宫掉落，20..27 的噴水 / 祭壇 / 采集点由后一条循环负责，不重复。
        const dropType = (mapTypeRS === 2 || mapTypeRS === 3) ? mapTypeRS : 2;
        const nSite = Elona.RandSite.countOf(dropType, W, H, R);
        for (let i = 0; i < nSite; i++) {
          const pos = Elona.RandSite.pickCell(cells, W, H, R, isFloorTile);
          if (!pos) break;
          // 0-O0 / A59：228795-228802 —— 世界地图选中格落在海岸/水面等图块时
          //   源码把 var_1668 清零后直接 return，等价于本次调用什么都不放。
          if (Elona.RandSite.worldExcluded
            && Elona.RandSite.worldExcluded(mapTypeRS, cells[pos.y][pos.x][0])) continue;
          const what = Elona.RandSite.roll(R, dropType, ctx);
          if (!what) continue;
          if (what.kind === 'feat') {
            cells[pos.y][pos.x][6] = (what.id | 0) + (what.type | 0) * 1000;
            continue;
          }
          let it = null;
          try {
            if (what.kind === 'item') {
              it = Elona.ItemDB.createItem(what.id, 1);
              if (what.god !== undefined) it.f[25] = what.god;   // 祭壇的神 id
            } else {
              it = Elona.ItemDB.create(this, {
                level: Math.max(1, what.level | 0),
                fix: what.fix ? what.fix : undefined,
                // 0-O0 / A70：228906 `var_638 = var_645(rnd(length(var_645)))`。
                //   29237：`itemcreate` 在 `var_639 != 0` 时强制 `var_638 = 0`，
                //   所以 228911 分支（t639=64100）不能同时带 t638。
                t638: what.cat ? 0 : (what.t638 || 0),
                t639: what.cat || 0,
              });
            }
          } catch (_) { it = null; }
          if (!it) continue;
          it.f[5] = pos.x; it.f[6] = pos.y;
          cells[pos.y][pos.x][4] = 1;                            // 物品通道
          items.push(it);
        }
      }

      // 采集点 —— map_randsite（228777-228842）/ map_fever（228920-228980）。
      //   放置次数 var_400 见 249150-249170：默认 rnd(W*H/400 + 3)，
      //   随机地城且 var_65(603)==100（ネフィア热狂）时改为 var_400+10 次 map_fever。
      //   A71：24 号采集点的材料分类在 gather.js 里按 map.header[6] 判定，不再按地块 33 判。
      const spots = [];
      const kind6 = this.dungeonKind | 0;
      let nSpots = this.rng.rnd(idiv(W * H, 400) + 3);
      if (kind6 === 1) nSpots = this.rng.rnd(40);
      else if (kind6 === 3) nSpots = this.rng.rnd(this.rng.rnd(this.rng.rnd(12) + 1) + 1);
      else if (kind6 === 2) nSpots = this.rng.rnd(nSpots + 1);
      const rolls = fever ? nSpots + 10 : nSpots;
      for (let i = 0; i < rolls; i++) {
        // 落格条件（228922-228936）：20 次尝试，属性 7 的第 2 位为 0（非可挖墙）、无 feat、无物品
        let pos = null;
        for (let t = 0; t < 20; t++) {
          const x = 2 + this.rng.rnd(Math.max(1, W - 5));
          const y = 2 + this.rng.rnd(Math.max(1, H - 5));
          const c = cells[y] && cells[y][x];
          if (!c) continue;
          if (attr7(c[0]) & 4) continue;
          if (c[6] !== 0 || c[4] !== 0) continue;
          pos = { x, y };
          break;
        }
        if (!pos) continue;
        // 0-O0 / A59：228795-228802 世界地图落格排除（与上面的地面物品循环同一规则）
        if (Elona.RandSite && Elona.RandSite.worldExcluded
          && Elona.RandSite.worldExcluded(mapTypeRS, cells[pos.y][pos.x][0])) continue;
        // 0-M0 / A59·A54：非热狂时改走 RandSite.roll 的 20..27 分支，把
        //   228803-228818 的噴水 / 祭壇和 228820-228842 的采集点串成一次调用。
        //   此前这里只调 Gather.rollSite，所以祭壇 / 噴水 / 95·96 三选一全没落地，
        //   而且 map_randsite 的两个 20..27 if 块被合成了一个（少放采集点）。
        //   kind 不在 20..27（任务图 / 测试桩）时沿用旧的 rollSite，避免采集点消失。
        const useNefia = kind6 >= 20 && kind6 <= 27 && !!(Elona.RandSite && Elona.Gather);
        const site = fever
          ? (Elona.Gather ? Elona.Gather.rollFever(R) : null)
          : useNefia
            ? Elona.RandSite.roll(R, kind6, {
                mapId: this.getV65(20) | 0,
                // 228803：`var_126(3)==0` 表示这张图是本次新生成的。项目每次
                // generateDungeon 都会重建地图，故恒为 true。
                fresh: true,
                // 228820：`var_126(7) = var_132(11, 地图 id)` 为 0 时不放采集点。
                allowSpots: (Elona.Sites && Elona.Sites.field && this.dungeonSiteId)
                  ? (Elona.Sites.field(11, this.dungeonSiteId, this) | 0) !== 0
                  : true,
                rollSite: (rr) => Elona.Gather.rollSite(rr),
              })
            : (Elona.Gather ? Elona.Gather.rollSite(R) : null);
        if (!site) continue;
        if (site.kind === 'item') {
          // 228947-228954：仪式用祭坛（item 172），直接落在地面
          const it = Elona.ItemDB ? Elona.ItemDB.createItem(site.id, 1) : null;
          if (it) {
            if (site.god !== undefined) it.f[25] = site.god;   // 228812：祭壇所属神
            it.f[5] = pos.x; it.f[6] = pos.y;
            cells[pos.y][pos.x][4] = 1;
            items.push(it);
          }
          continue;
        }
        spots.push({ x: pos.x, y: pos.y, id: site.id, type: site.type });
      }

      const header = new Array(100).fill(0);
      header[0] = W; header[1] = H; header[2] = 1;
      header[4] = down.y * 1000 + down.x;
      header[5] = up.y * 1000 + up.x;
      header[12] = mm ? (mm.mapType | 0) : 2;
      // 0-HA：原版 var_126(10)（230577 / 231626 / 232274 / 232350）随布局给出地图等级
      header[10] = mm ? (mm.mapLevel | 0) : idiv(W * H, 100);
      // 0-FB：地城地图的 var_126(6) 就是 kind（20..27）——种族分布（236719）与
      //   挖墙掉落表（313183-313266）都按它分派，0-FA 之前一直是 0。
      header[6] = this.dungeonKind | 0;
      // var_126(7) = var_132(11, mapId)：是否允许放地图采集点与大爹地（237971）
      header[7] = (Elona.Sites && Elona.Sites.field && this.dungeonSiteId)
        ? (Elona.Sites.field(11, this.dungeonSiteId, this) | 0)
        : 1;

      // 231014-231021：随机地城（var_126(7)==1）每层按 killed(810) 递减的概率
      //   生成ビッグダディ(318)；`var_1023 = limit(层数,30,300)` 固定其等级。
      //   `var_1751 = limit(15 + killed*2, 15, 35) * 2 / 3`（HSP 整除），rnd(var_1751)==0。
      if (header[7] === 1) {
        const killedSisters = this.getV65 ? (this.getV65(810) | 0) : 0;
        const denom = Math.floor(Math.min(35, Math.max(15, 15 + killedSisters * 2)) * 2 / 3);
        if (denom > 0 && this.rng.rnd(denom) === 0) {
          const spot = this.randomFloorCell(cells, W, H, up, down);
          if (spot) {
            const forced = Math.min(300, Math.max(30, depth | 0));
            monsters.push({
              id: 318, level: forced, x: spot.x, y: spot.y,
              var1023: forced, var1475: 1, bigDaddy: true,
            });
          }
        }
        // 231022-231026：デルネフィアの花（item 1264）
        const flowerDenom = idiv(Math.min(140, Math.max(40, 140 - (depth | 0))), 2);
        if (flowerDenom > 0 && this.rng.rnd(flowerDenom) === 0 && Elona.ItemDB && Elona.ItemDB.createItem) {
          const spot = pickAnyFloor();
          if (spot) {
            const fl = Elona.ItemDB.createItem(1264, 1);
            if (fl) {
              fl.f[5] = spot.x; fl.f[6] = spot.y;
              cells[spot.y][spot.x][4] = 1;
              items.push(fl);
            }
          }
        }
      }

      // 0-FB：230989-231013 —— 陷阱 / 网 / 木桶（生成阶段直接写 cells）
      let hazards = null;
      if (Elona.DungeonFx && Elona.DungeonFx.placeFloorHazards) {
        const t = (this.tileAttrs || {})[String(1)] || {};
        hazards = Elona.DungeonFx.placeFloorHazards(this, W, H, depth, awake, {
          cells,
          attrOf: (tid, fld) => { const v = t[String(tid)]; return v ? (v[fld] || 0) : 0; },
        });
      }
      return {
        json: { name: `dungeon${depth}`, width: W, height: H, tileset: 1, header, cells, objects: [] },
        up, down, monsters, items, spots, boss, bottom: isBottom, hazards,
        layout: mm ? mm.layout : 0, rooms, doors: mm ? mm.doors : [],
        mapLevel: header[10], source: mm ? 'map_make' : 'legacy',
      };
    }

    randomFloorCell(cells, W, H, up, down) {
      const tattrs = (this.tileAttrs || {})[String(1)] || {};
      const attr7 = (tid) => { const v = tattrs[String(tid)]; return v ? (v[7] || 0) : 0; };
      for (let t = 0; t < 500; t++) {
        const x = 1 + this.rng.rnd(W - 2), y = 1 + this.rng.rnd(H - 2);
        const tid = cells[y][x][0] | 0;
        if (tid === 468 || (attr7(tid) & 4) !== 0) continue;
        if (Math.abs(x - up.x) <= 2 && Math.abs(y - up.y) <= 2) continue;
        if (Math.abs(x - down.x) <= 2 && Math.abs(y - down.y) <= 2) continue;
        return { x, y };
      }
      return null;
    }

    /**
     * 0-FC：野外地图上的随机落点（避开入口与出口，周围 2 格内不落）。
     * 野外地图的图块不是固定的 33，所以不能复用 randomFloorCell。
     */
    /** 在任意地图上随机找一个可站立的格子（物品 / 怪物随机落点用） */
    randWalkableCell() {
      const m = this.map;
      if (!m) return null;
      const W = m.width | 0, H = m.height | 0;
      for (let t = 0; t < 400; t++) {
        const x = 1 + this.rng.rnd(Math.max(1, W - 2));
        const y = 1 + this.rng.rnd(Math.max(1, H - 2));
        if (m.walkable(x, y)) return { x, y };
      }
      return null;
    }

    wildFloorCell(W, H, entry, exit) {
      const cells = this.map && this.map.cells;
      if (!cells) return null;
      for (let t = 0; t < 300; t++) {
        const x = 1 + this.rng.rnd(W - 2), y = 1 + this.rng.rnd(H - 2);
        if (!cells[y] || !cells[y][x]) continue;
        if (this.map.walkable && !this.map.walkable(x, y)) continue;
        if (Math.abs(x - entry.x) <= 2 && Math.abs(y - entry.y) <= 2) continue;
        if (Math.abs(x - exit.x) <= 2 && Math.abs(y - exit.y) <= 2) continue;
        return { x, y };
      }
      return null;
    }

    /**
     * 0-HM：进入城镇地下的固定支线地图 —— 原版 map 5 的 sub 3/4/5（239933-240100）。
     *   sub 3 =「スライムの坑道」(puti)，NPC 30 的支线任务入口在 Vernis (28,9)；
     *   sub 4 =「盗贼の隠れ家」(sqRogue)，NPC 31（看板娘シーナ）支线入口在 (48,5)。
     *   地图角色来自地图对象 kind==1（原版 map_initcustom 的 characreate），
     *   槽位 57..244 与 put_questtarget 的扫描范围一致。
     */
    async enterTownSubMap(sub) {
      if (this.transitioning) return false;
      // 城镇 id = 进图前记录在 var_65(20) 的地图编号（Vernis 5 / Kapul 11 / Yowyn 12…）
      const townId = this.getV65(20) | 0;
      const file = townSubMapFile(townId, sub);
      if (!file) return false;
      const title = SUBMAP_TITLES[file] || '任务地图';
      this.transitioning = true;
      try {
        if (!this.tileAttrs) this.tileAttrs = (await Elona.Data.tileAttributes()).tilesets;
        if (!Elona.ItemDB.data) await this.loadAllTables();
        this.stashPersistMapLive();
        const p = this.player;
        if (!this.townSnapshot) {
          this.townSnapshot = {
            map: this.map ? this.map.name : 'vernis', x: p.x, y: p.y,
            charas: this.charas.slice(), items: this.groundItems.slice(),
          };
        }
        this.worldMap = null;
        // 源码 239939-239940 / 237831-237925：子地图走 map_initcustom，
        //   已在 tmp/mdata_5_104.s2 里的现场原样读回。有快照时直接还原，
        //   不再走 loadMap + objects 重建（否则被杀的敌人会复活、捡走的物品重现）。
        //   快照键按 `${townId}:${sub}` 区分，避免不同城镇复用同一 sub（如 3/4）时串图；
        //   同时兼容旧档里仅按 `sub` 存储的快照。
        const snapKey = `${townId}:${sub | 0}`;
        const snapMap = this.townSubMapSnapshots || {};
        const snap = snapMap[snapKey] || (snapMap[sub | 0] && snapMap[sub | 0].map && snapMap[sub | 0].map.name === file ? snapMap[sub | 0] : null);
        if (snap && snap.map) {
          this.stashGroundItems();
          this.map = new Elona.GameMap(snap.map, this.tileAttrs);
          this.mef = new Elona.Mef();
          this.groundItems = (snap.items || []).map((o) => Elona.Item.fromJSON(o)).filter(Boolean);
          for (const it of this.groundItems) this.refreshGroundCell(it.f[5] | 0, it.f[6] | 0);
          this.resetCharasForMap();
          for (const o of (snap.charas || [])) {
            try {
              const c = Elona.Chara.fromJSON(o);
              if (!c) continue;
              const idx = c.index | 0;
              if (idx > 0) this.charas[idx] = c;
              else this.charas.push(c);
            } catch (e) { /* 单个坏档角色忽略 */ }
          }
          this.player.x = snap.x | 0;
          this.player.y = snap.y | 0;
          this.syncCharaCells();
          this.restoreParty();
        } else {
          this.pendingEntrance = null;
          await this.loadMap(file);
          this.mef = new Elona.Mef();
          this.resetCharasForMap();
          // loadMap() 末尾调用过 syncCharaCells()，会把玩家自己（c[1]=1）写入格子；
          // 必须先清掉格子的角色占用位，否则下面的 walkable(ex, ey) 会把玩家自己当成障碍物而判为不可通行。
          if (this.map && this.map.cells) {
            for (let y = 0; y < this.map.height; y++) {
              for (let x = 0; x < this.map.width; x++) {
                this.map.cells[y][x][1] = 0;
              }
            }
          }
          // loadMap(file) 已把地图预设物件 (o[4]==0) 实例化到 groundItems，不可清空，
          // 且 MapFeat.applyObjects 已将预设上行楼梯（o[4]==2, o[0]==5）写入 header[5]。
          // 原版 map_placecharaonentrance(..., 1) 直接落在预设上行楼梯 header[5]；
          // 仅当地图本身没有预设上行楼梯（如 sqkamikaze）时，才在玩家当前位置或 findStairCell() 补放。
          const ent = this.map && this.map.header ? (this.map.header[5] | 0) : 0;
          let placedAtPreset = false;
          if (ent > 0) {
            const ex = ent % 1000, ey = Math.floor(ent / 1000);
            if (this.map.walkable(ex, ey)) {
              this.player.x = ex;
              this.player.y = ey;
              placedAtPreset = true;
            }
          }
          if (!placedAtPreset) {
            const px = this.player.x | 0, py = this.player.y | 0;
            const curCell = this.map.cell(px, py);
            const spot = (this.map.walkable(px, py) && curCell && (curCell[6] | 0) === 0)
              ? { x: px, y: py }
              : this.findStairCell();
            if (spot) {
              Elona.MapFeat.write(this, spot.x, spot.y, 232, Elona.MapFeat.TYPE.STAIRS_UP, 0, 0);
              this.player.x = spot.x;
              this.player.y = spot.y;
              this.map.header[5] = spot.y * 1000 + spot.x;
            }
          }
          this.syncCharaCells();
          this.restoreParty();
          // 地图对象 kind==1 = 角色（[id, x, y, 未知, 1]），槽位从 57 开始
          let slot = 57;
          const level = Math.max(1, this.player.level | 0);
          for (const o of (this.map.objects || [])) {
            if (!o || (o[4] | 0) !== 1) continue;
            try {
              const c = Elona.CharaFactory.create(this, o[0] | 0, level, o[1] | 0, o[2] | 0, { index: slot++ });
              if (c) { c.set(9, -3); c.set(69, -3); }
            } catch (err) { /* 单只失败不影响地图 */ }
          }
          if (Elona.QuestCheck && Elona.QuestCheck.putTarget) Elona.QuestCheck.putTarget(this);
          // 239590-239623：sqwar（约温 sub 4 防卫线）生成 30 名朱伊安友军并绑定 cbit 970 敌方目标
          if (file === 'sqwar' && Elona.CharaFactory && Elona.CharaFactory.create) {
            const targets = [];
            for (let i = 57; i <= 244; i++) {
              const tc = this.charas[i];
              if (tc && (tc.get(0) | 0) === 1 && Elona.Status && Elona.Status.cbit && (Elona.Status.cbit(tc, 970) | 0) === 1) {
                targets.push(tc);
              }
            }
            for (let cnt = 0; cnt < 30; cnt++) {
              const sp = 233 + 2 * (cnt > 22 ? 1 : 0);
              try {
                const ally = Elona.CharaFactory.create(this, sp, level, 11, 16);
                if (ally) {
                  ally.set(9, 10);
                  ally.set(69, 10);
                  ally.set(201, 100);
                  if (targets.length > 0) {
                    const tg = targets[this.rng ? this.rng.rnd(targets.length) : (cnt % targets.length)];
                    ally.set(29, tg.index | 0);
                    tg.set(201, 100);
                    tg.set(29, ally.index | 0);
                  }
                }
              } catch (_) { /* ignore */ }
            }
          }
          // 239911-239931：sqkamikaze（卡普尔港 sub 25 战场）重置 var_65(250+11)=0 并生成 10 名友军 204
          if (file === 'sqkamikaze' && Elona.CharaFactory && Elona.CharaFactory.create) {
            this.setV65(250 + 11, 0);
            const px = this.player ? (this.player.x | 0) : 1;
            const py = this.player ? (this.player.y | 0) : 1;
            for (let cnt = 0; cnt < 10; cnt++) {
              try {
                const ally = Elona.CharaFactory.create(this, 204, level, px, py);
                if (ally) { ally.set(9, 10); ally.set(69, 10); }
              } catch (_) { /* ignore */ }
            }
          }
          // 245450-245490：女仆馆（城镇 61 sub 1）首次进入时，地图 JSON 里没有 kind==1
          //   角色，必须在 map_initcustom 之后用 characreate 补齐：女仆长 408 @(19,17)，
          //   四名店员 407（职业槽 150 = 9/7/5/8），另有 10 名随机位置的 407；
          //   (19,5) 放一件 858。茶色恶魔的地下室（sub 3 = goki）另走讨伐地图流程。
          if (file === 'maidhouse' && Elona.CharaFactory && Elona.CharaFactory.create) {
            if (Elona.Loot && typeof Elona.Loot.spawnItem === 'function') {
              try { Elona.Loot.spawnItem(this, 858, 19, 5); } catch (_) { /* 单件失败忽略 */ }
            }
            const STAFF = [
              [408, 19, 17, 3], [407, 7, 17, 9], [407, 7, 21, 7],
              [407, 26, 21, 5], [407, 27, 17, 8],
            ];
            for (const [sp, x, y, role] of STAFF) {
              try {
                const c = Elona.CharaFactory.create(this, sp, level, x, y);
                if (c) { c.set(150, role); c.set(202, 3); c.set(9, 0); c.set(69, 0); }
              } catch (_) { /* 单个失败忽略 */ }
            }
            for (let cnt = 0; cnt < 10; cnt++) {
              try {
                const c = Elona.CharaFactory.create(this, 407, level, -3, 0);
                if (c) { c.set(202, 3); c.set(9, 0); c.set(69, 0); }
              } catch (_) { /* 单个失败忽略 */ }
            }
          }
        }
        this.townSubMap = sub | 0;
        this.dungeonDepth = sub | 0;
        this.dungeonMinDepth = sub | 0;          // 上行楼梯直接回城镇
        this.dungeonMaxDepth = sub | 0;
        this.dungeonSiteId = 0;
        this.questMap = null;
        this.setV65(20, townId);
        this.setV65(22, sub | 0);
        this.syncCharaCells();
        if (this.onMapChange) this.onMapChange(this.map);
        this.log(snap ? `你回到了${title}。` : `你走进了${title}。`);
        return true;
      } finally {
        this.transitioning = false;
      }
    }

    /**
     * 对话结束后触发的切图（var_2208 = 1 → *label_2459，368396 / 374104 / 374278 等）。
     * 将玩家传送到目标城镇子地图（如罗缇→sqNightmare、基尔巴德→sqwar、阿诺路德→sqkamikaze）或目标城镇。
     */
    async applyDialogueMapTransition(mt) {
      if (!mt || !mt.mapId) return false;
      const mapId = mt.mapId | 0;
      const sub = mt.sub | 0;
      const subFile = sub > 0 ? townSubMapFile(mapId, sub) : null;
      if (subFile) {
        this.setV65(20, mapId);
        const ok = await this.enterTownSubMap(sub);
        if (ok && (mt.x > 0 || mt.y > 0) && this.map && this.map.walkable(mt.x | 0, mt.y | 0)) {
          this.player.x = mt.x | 0;
          this.player.y = mt.y | 0;
          this.syncCharaCells();
          this.restoreParty();
        }
        return ok;
      }
      if (Elona.Towns && Elona.Towns.byId) {
        const town = Elona.Towns.byId(mapId);
        if (town) return await this.travelToTown(town.name);
      }
      return false;
    }

    /** 离开城镇子地图前保存现场（对应 tmp/mdata_5_104.s2 + inv_*.s2） */
    stashTownSubMap() {
      const sub = this.townSubMap | 0;
      if (!sub || !this.map || !this.townSubMapSnapshots) return;
      const townId = this.getV65 ? (this.getV65(20) | 0) : 0;
      const snapKey = townId ? `${townId}:${sub}` : String(sub);
      this.townSubMapSnapshots[snapKey] = {
        map: {
          name: this.map.name, width: this.map.width, height: this.map.height,
          tileset: this.map.tileset,
          header: (this.map.header || []).slice(),
          cells: (this.map.cells || []).map((row) => row.map((c) => c.slice())),
          objects: (this.map.objects || []).slice(),
        },
        items: (this.groundItems || []).filter((it) => it && it.f && (it.f[0] | 0) > 0)
          .map((it) => it.toJSON()),
        charas: (this.charas || []).filter((c) => c && (c.index | 0) >= 16
          && (c.get(0) | 0) === 1 && !c.__ally && !c.__pet
          && !(this.party && this.party.indexOf(c) >= 0)).map((c) => c.toJSON()),
        x: this.player.x | 0, y: this.player.y | 0,
      };
    }

    /** 找一格可站立、没有特性与角色的空格（支线地图的楼梯落点） */
    findStairCell() {
      const m = this.map;
      if (!m) return null;
      for (let y = 1; y < m.height - 1; y++) {
        for (let x = 1; x < m.width - 1; x++) {
          if (!m.walkable(x, y)) continue;
          const cell = m.cell(x, y);
          if (!cell || (cell[6] | 0) !== 0) continue;
          if (this.charas.some((c) => c && (c.get(0) | 0) === 1 && c.x === x && c.y === y)) continue;
          return { x, y };
        }
      }
      return null;
    }

    /**
     * 241260-241291：进入地图 16/17/18 的固定最深层（firet1 / undeadt1 / roguet1）。
     *   对应原版 `map_initcustom`：
     *   - kind==1 的地图对象 → `characreate`（227712-227715），本作按地城怪物置敌对；
     *   - kind==2 → 地形特性（台阶等，由 MapFeat.applyObjects 写入，同时回填 header[5]）；
     *   - `map_placeplayer` 落在上行楼梯；本层没有下行楼梯（228762）。
     * BOSS 141/143/144 被击杀时由 storykill 规则写入 253/254/255 三个魔石标志。
     */
    async enterCustomDungeonFloor(file, depth, opts) {
      opts = opts || {};
      const json = await Elona.Data.map(file);
      this.map = new Elona.GameMap(json, this.tileAttrs);
      this.mef = new Elona.Mef();
      if (Elona.MapFeat && Elona.MapFeat.applyObjects) {
        Elona.MapFeat.applyObjects(this, json.objects);
      }
      // 227705-227711：`map_initcustom` 对 `var_469(4,cnt)==0` 的对象执行
      //   `flt + itemcreate`——三魔石 BOSS 图（firet1/undeadt1/roguet1）各有
      //   30~38 件预设地面物品。此前只处理了 o[4]==1 的角色，整层空无一物。
      this.groundItems = [];
      for (const o of (json.objects || [])) {
        if (!o || (o[4] | 0) !== 0 || !(o[0] | 0)) continue;
        try {
          const it = Elona.ItemDB && Elona.ItemDB.createItem
            ? Elona.ItemDB.createItem(o[0] | 0, 1) : null;
          if (!it) continue;
          it.f[5] = o[1] | 0; it.f[6] = o[2] | 0;
          it.f[21] = o[3] | 0;
          this.groundItems.push(it);
        } catch (_) { /* 单件物品失败不影响楼层 */ }
      }
      for (const it of this.groundItems) {
        if (this.refreshGroundCell) this.refreshGroundCell(it.f[5], it.f[6]);
      }
      this.resetCharasForMap();
      // 玩家落点：applyObjects 已把上行楼梯坐标写进 header[5]（227723-227724）
      let spot = null;
      const ent = this.map.header[5] | 0;
      if (ent > 0) {
        const x = ent % 1000, y = Math.floor(ent / 1000);
        if (this.map.walkable(x, y)) spot = { x, y };
      }
      if (!spot) spot = this.findStairCell();
      if (spot) { this.player.x = spot.x; this.player.y = spot.y; }
      this.dungeonDepth = depth | 0;
      this.setV65(22, depth | 0);
      this.syncCharaCells();
      this.restoreParty();
      const level = Math.max(1, depth | 0);
      for (const o of (json.objects || [])) {
        if (!o || (o[4] | 0) !== 1) continue;
        try {
          const c = Elona.CharaFactory.create(this, o[0] | 0, level, o[1] | 0, o[2] | 0);
          if (c) { c.set(9, -3); c.set(69, 0); }
        } catch (_) { /* 单只生成失败不影响楼层 */ }
      }
      // 241355-241363：金字塔 20 层（sqPyramid）额外随机生成 41 只 var_638=13 怪物
      if ((opts.randomMonsters | 0) > 0 && Elona.CharaFactory && Elona.CharaFactory.pick) {
        const lv = (Elona.ItemDB && Elona.ItemDB.calcObjLv)
          ? Elona.ItemDB.calcObjLv(depth, this) : level;
        const pickOpt = opts.t638 ? { t638: opts.t638 } : {};
        for (let i = 0; i < (opts.randomMonsters | 0); i++) {
          const pos = this.randWalkableCell();
          if (!pos) break;
          try {
            const cid = Elona.CharaFactory.pick(this, lv, pickOpt);
            if (cid) {
              const mc = Elona.CharaFactory.create(this, cid, lv, pos.x, pos.y);
              if (mc) { mc.set(9, -3); mc.set(69, 0); }
            }
          } catch (_) { /* ignore */ }
        }
      }
      if (!opts.keepDownStairs) {
        this.map.header[4] = 0;                 // 228762：最深层没有下行楼梯
      }
      this.syncCharaCells();
      if (this.onMapChange) this.onMapChange(this.map);
      if (!opts.keepDownStairs) this.log('看来已经到达这座地城的最深层了……');
      this.log(`你进入了地下 ${depth} 层。`);
    }

    /**
     * 清理指定站点（如随机地城刷新/消失）的全部已探索楼层缓存与待删标记。
     *   对应原版 `var_541 = 13`（fmode13replacer）在随机地城销毁时删除 mdata_*.s2 / inv_*.s2。
     */
    purgeSiteFloors(siteId) {
      const sid = siteId | 0;
      if (!sid) return 0;
      const prefix = sid + ':';
      let n = 0;
      if (this.dungeonFloorLive) {
        for (const k of Object.keys(this.dungeonFloorLive)) {
          if (k.startsWith(prefix)) { delete this.dungeonFloorLive[k]; n++; }
        }
      }
      // 该站点被销毁/刷新 → 布局会重新生成，旧的探索记忆（按坐标）不再适用
      if (this.fogMemory) {
        for (const k of Object.keys(this.fogMemory)) {
          if (k.startsWith('floor:' + prefix)) delete this.fogMemory[k];
        }
      }
      if (this.dirtyFloorKeys) {
        for (const k of Array.from(this.dirtyFloorKeys)) {
          if (k.startsWith(prefix)) this.dirtyFloorKeys.delete(k);
        }
      }
      if (this.savedFloorKeys) {
        for (const k of Array.from(this.savedFloorKeys)) {
          if (k.startsWith(prefix)) {
            this.savedFloorKeys.delete(k);
            if (this.deletedFloorKeys) this.deletedFloorKeys.add(k);
            n++;
          }
        }
      }
      if ((this.dungeonSiteId | 0) === sid) {
        this.dungeonFloors = {};
      }
      if (this._floorKey && this._floorKey.startsWith(prefix)) {
        this._floorKey = null;
      }
      return n;
    }

    /** 把一条楼层现场序列化为可独立落盘的 JSON（floor_<siteId>_<depth>.json） */
    serializeFloorLive(key, live) {
      if (!live || !live.map) return null;
      const m = live.map;
      const W = m.width | 0, H = m.height | 0;
      const cells = [];
      for (let y = 0; y < H; y++) {
        const row = [];
        for (let x = 0; x < W; x++) {
          const c = m.cells[y] && m.cells[y][x];
          if (!c) { row.push([0, 0, 0, 0, 0, 0, 0]); continue; }
          const cp = c.slice();
          cp[1] = 0; // cell[1] 是瞬态角色占格，恢复时由 syncCharaCells() 重写
          row.push(cp);
        }
        cells.push(row);
      }
      const partySet = new Set(this.party || []);
      const charas = [];
      for (let i = 1; i < (live.charas ? live.charas.length : 0); i++) {
        const c = live.charas[i];
        if (!c || typeof c.get !== 'function') continue;
        if ((c.get(0) | 0) !== 1) continue;
        if (c === this.player || c.__ally || c.__pet || c.__necro || partySet.has(c)) continue;
        charas.push({
          i: c.index | 0,
          boss: c.isDungeonBoss ? 1 : 0,
          bigDaddy: c.isBigDaddy ? 1 : 0,
          c: c.toJSON(),
        });
      }
      const keyStr = String(key);
      const isPersistMap = keyStr.startsWith('p:');
      const parts = (isPersistMap ? keyStr.slice(2).split('_') : keyStr.split(':'));
      return {
        version: 1,
        floorKey: keyStr,
        siteId: parts[0] | 0,
        depth: parts[1] | 0,
        renewGen: live.renewGen !== undefined ? (live.renewGen | 0) : 0,
        mapJson: {
          name: m.name,
          width: W,
          height: H,
          tileset: m.tileset,
          header: Array.isArray(m.header) ? m.header.slice() : [],
          cells,
          objects: Array.isArray(m.objects) ? m.objects : [],
        },
        groundItems: (live.groundItems || []).map((it) => (it && it.toJSON ? it.toJSON() : it)).filter(Boolean),
        charas,
        mef: live.mef && live.mef.toJSON ? live.mef.toJSON() : (live.mef || null),
        x: live.x | 0,
        y: live.y | 0,
      };
    }

    /** 把从分文件读取到的楼层 JSON 还原为内存现场对象 */
    deserializeFloorData(data) {
      if (!data || !data.mapJson) return null;
      const map = new Elona.GameMap(data.mapJson, this.tileAttrs);
      const groundItems = (data.groundItems || []).map((o) => {
        try { return Elona.Item.fromJSON(o); } catch (e) { return null; }
      }).filter(Boolean);
      const charas = [null];
      for (const rec of (data.charas || [])) {
        if (!rec) continue;
        try {
          const c = Elona.Chara.fromJSON(rec.c || rec);
          if (!c) continue;
          if (rec.boss) c.isDungeonBoss = true;
          if (rec.bigDaddy) c.isBigDaddy = true;
          const idx = (rec.i | 0) || (c.index | 0) || charas.length;
          c.index = idx;
          charas[idx] = c;
        } catch (e) { /* 跳过损坏角色 */ }
      }
      const mef = (data.mef && Elona.Mef && Elona.Mef.fromJSON)
        ? Elona.Mef.fromJSON(data.mef)
        : new Elona.Mef();
      return {
        map,
        charas,
        groundItems,
        mef,
        renewGen: data.renewGen !== undefined ? (data.renewGen | 0) : 0,
        x: data.x | 0,
        y: data.y | 0,
      };
    }

    /** 存档落盘成功后同步本地脏/删楼层集合 */
    markFloorsSaved(slot) {
      if (slot) this.currentSaveSlot = slot;
      if (this.savedFloorKeys && this.dirtyFloorKeys) {
        for (const k of this.dirtyFloorKeys) this.savedFloorKeys.add(k);
        this.dirtyFloorKeys.clear();
      }
      if (this.deletedFloorKeys) this.deletedFloorKeys.clear();
    }

    /**
     * 城镇 / 持久图 NPC 现场键（原版 cdata_<map>_<100+sub>.s2 + sdata + mef）。
     *   仅覆盖在 PERSIST_MAP_IDS 内、非地城/委托/子图、非自宅(7)、非自建地产的地表持久图。
     */
    persistMapKey(mapId, subId) {
      const m = (mapId !== undefined ? mapId : this.getV65(20)) | 0;
      const s = (subId !== undefined ? subId : this.getV65(22)) | 0;
      if (!PERSIST_MAP_IDS.has(m) || m === 7) return null;
      return 'p:' + m + '_' + s;
    }

    /** 暂存当前持久图现场（NPC 57..244 + 地形修改 + MEF + 刷新代数 var_65(184)） */
    stashPersistMapLive() {
      if (!this.map || !this.player || !this.dungeonFloorLive) return null;
      if (this.worldMap || this.questMap || (this.dungeonDepth | 0) > 0 || (this.townSubMap | 0) > 0) return null;
      const mapId = this.getV65(20) | 0;
      if (Elona.Property && Elona.Property.currentSite && Elona.Property.currentSite(this)) return null;
      const key = this.persistMapKey(mapId, this.getV65(22) | 0);
      if (!key) return null;
      const partySet = new Set(this.party || []);
      const ST = Elona.Status;
      const cbitOf = (ch, b) => (ST && ST.cbit ? (ST.cbit(ch, b) | 0) : 0);
      const npcs = [null];
      for (let i = 57; i < (this.charas ? this.charas.length : 0); i++) {
        const c = this.charas[i];
        if (!c || typeof c.get !== 'function') continue;
        if ((c.get(0) | 0) !== 1) continue;
        if (c === this.player || c.__ally || c.__pet || c.__necro || partySet.has(c)) continue;
        if (i >= 236 && i <= 240) continue; // 护送委托人随行，不留原地
        if (c.arenaAudience) continue;
        // 0-Z9o：影分身/临时召唤不存入持久图，留存 NPC 离图时清零 cbit 1035
        if (cbitOf(c, 960) !== 1 && cbitOf(c, 1035) === 1 && (cbitOf(c, 992) === 1 || cbitOf(c, 964) === 1)) continue;
        if (cbitOf(c, 1035) === 1 && ST && ST.cbitmod) ST.cbitmod(c, 1035, 0);
        npcs[i] = c;
      }
      this.dungeonFloorLive[key] = {
        map: this.map,
        charas: npcs,
        groundItems: [], // 持久图地面物品由 mapGround(inv_*.s2) 独立管理
        mef: this.mef || new Elona.Mef(),
        renewGen: this.getV65(184) | 0,
        x: this.player.x | 0,
        y: this.player.y | 0,
      };
      if (this.dirtyFloorKeys) this.dirtyFloorKeys.add(key);
      if (this.deletedFloorKeys) this.deletedFloorKeys.delete(key);
      return key;
    }

    /** 恢复持久图现场（命中且刷新代数一致时直接还原 57..244 NPC 与地形/MEF） */
    async restorePersistMapLive(mapId, subId) {
      const key = this.persistMapKey(mapId, subId);
      if (!key || !this.dungeonFloorLive) return false;
      let live = this.dungeonFloorLive[key];
      if (!live && this.currentSaveSlot && this.savedFloorKeys && this.savedFloorKeys.has(key)
        && Elona.Save && typeof Elona.Save.loadFloor === 'function') {
        try {
          const raw = await Elona.Save.loadFloor(this.currentSaveSlot, key);
          const restored = this.deserializeFloorData(raw);
          if (restored) {
            this.dungeonFloorLive[key] = restored;
            live = restored;
          }
        } catch (e) { /* 分文件读取失败时回退到正常建图 */ }
      }
      if (!live || !live.map) return false;
      // 地图文件必须与当前载入的一致 —— 否则会把旧快照的格子套到新地图上
      //   （例如 45 号关所此前 fileOf() 落到 vernis，会话里可能残留 vernis 快照）。
      if (this.map && live.map.name && this.map.name && live.map.name !== this.map.name) return false;
      // 源码 237912：var_126(19) != var_65(184) 时触发 map_init_mapUpdate 重建 NPC
      if ((live.renewGen | 0) !== (this.getV65(184) | 0)) {
        delete this.dungeonFloorLive[key];
        // 布局会重新生成 → 丢掉该层的探索记忆，避免把旧布局的已探索区域套到新布局上
        if (this.fogMemory) delete this.fogMemory['floor:' + key];
        if (this.dirtyFloorKeys) this.dirtyFloorKeys.delete(key);
        if (this.savedFloorKeys && this.savedFloorKeys.has(key)) {
          this.savedFloorKeys.delete(key);
          if (this.deletedFloorKeys) this.deletedFloorKeys.add(key);
        }
        return false;
      }
      // 还原地形格（门开关、挖掘等）与 MEF，保留当前地面物品（已由 mapGround/loadMap 就位）
      if (this.map && live.map.cells) {
        const W = Math.min(this.map.width | 0, live.map.width | 0);
        const H = Math.min(this.map.height | 0, live.map.height | 0);
        for (let y = 0; y < H; y++) {
          for (let x = 0; x < W; x++) {
            const sc = live.map.cells[y] && live.map.cells[y][x];
            if (!sc || !this.map.cells[y]) continue;
            const cp = sc.slice();
            cp[1] = 0;
            cp[4] = 0;
            this.map.cells[y][x] = cp;
          }
        }
        for (const it of (this.groundItems || [])) {
          if (it && this.refreshGroundCell) this.refreshGroundCell(it.f[5] | 0, it.f[6] | 0);
        }
      }
      this.mef = live.mef || new Elona.Mef();
      // 清掉 57..244 临时角色，原样放回持久化 NPC（保持原槽位、物种、名字、HP/状态）
      if (this.charas) {
        for (let k = 57; k < this.charas.length; k++) {
          if (k >= 236 && k <= 240) continue;
          const old = this.charas[k];
          if (old && !old.__ally && !old.__pet && !old.__necro) this.charas[k] = null;
        }
      }
      const src = live.charas || [];
      for (let i = 57; i < src.length; i++) {
        const c = src[i];
        if (!c || typeof c.get !== 'function' || (c.get(0) | 0) !== 1) continue;
        if (c === this.player || c.__ally || c.__pet || c.__necro) continue;
        let idx = (c.index | 0) || i;
        if (idx < 57 || (idx >= 236 && idx <= 240)) idx = i;
        c.index = idx;
        this.charas[idx] = c;
      }
      this.restoreShopStocks();
      this.syncCharaCells();
      return true;
    }

    /** 源码 *label_2856：递增 var_65(184) 并清掉过期持久图缓存，使下次进城重建 NPC */
    renewAllMaps() {
      this.setV65(184, (this.getV65(184) | 0) + 1);
      if (this.dungeonFloorLive) {
        for (const k of Object.keys(this.dungeonFloorLive)) {
          if (k.startsWith('p:')) delete this.dungeonFloorLive[k];
        }
      }
      if (this.dirtyFloorKeys) {
        for (const k of Array.from(this.dirtyFloorKeys)) {
          if (k.startsWith('p:')) this.dirtyFloorKeys.delete(k);
        }
      }
      if (this.savedFloorKeys) {
        for (const k of Array.from(this.savedFloorKeys)) {
          if (k.startsWith('p:')) {
            this.savedFloorKeys.delete(k);
            if (this.deletedFloorKeys) this.deletedFloorKeys.add(k);
          }
        }
      }
    }

    /**
     * 暂存当前楼层的现场（引用，不复制）。
     *   对应源码离开楼层时写入 tmp/mdata_*.s2 + inv_*.s2；同一轮地城探索及跨存档
     *   再次进入同一层会原样恢复，击杀的敌人不会复活、捡走的物品不会重现。
     */
    stashDungeonFloorLive() {
      const key = this._floorKey;
      if (!key || !this.dungeonFloorLive || !this.map || !this.player) return;
      if ((this.dungeonDepth | 0) <= 0) return;      // 当前不在楼层里（例如刚回城）
      const partySet = new Set(this.party || []);
      const ST = Elona.Status;
      const cbitOf = (ch, b) => (ST && ST.cbit ? (ST.cbit(ch, b) | 0) : 0);
      const floorCharas = [null];
      for (let i = 1; i < (this.charas ? this.charas.length : 0); i++) {
        const c = this.charas[i];
        if (!c || typeof c.get !== 'function') continue;
        if ((c.get(0) | 0) !== 1) continue;
        if (c === this.player || c.__ally || c.__pet || c.__necro || partySet.has(c)) continue;
        if (i >= 16 && cbitOf(c, 960) !== 1 && cbitOf(c, 1035) === 1 && (cbitOf(c, 992) === 1 || cbitOf(c, 964) === 1)) continue;
        if (cbitOf(c, 1035) === 1 && ST && ST.cbitmod) ST.cbitmod(c, 1035, 0);
        floorCharas[i] = c;
      }
      this.dungeonFloorLive[key] = {
        map: this.map,
        charas: floorCharas,
        groundItems: this.groundItems ? this.groundItems.slice() : [],
        mef: this.mef || new Elona.Mef(),
        x: this.player.x | 0,
        y: this.player.y | 0,
      };
      if (this.dirtyFloorKeys) this.dirtyFloorKeys.add(key);
      if (this.deletedFloorKeys) this.deletedFloorKeys.delete(key);
    }

    /** 恢复暂存的楼层现场（不重新生成、不重跑剧情摆放） */
    restoreDungeonFloorLive(live, depth, opts) {
      this.map = live.map;
      this.worldMap = null;
      this.mef = live.mef || new Elona.Mef();
      this.groundItems = (live.groundItems || []).slice();
      for (const it of this.groundItems) {
        if (it && this.refreshGroundCell) this.refreshGroundCell(it.f[5], it.f[6]);
      }
      this.resetCharasForMap();
      // 落点：从大地图重进地城入口、或从上下楼楼梯切换时放到对应楼梯；同层恢复时用暂存坐标
      if (this.player) {
        let px = live.x | 0, py = live.y | 0;
        if (opts && opts.fromEntrance && this.map && this.map.header) {
          const ent = this.map.header[5] | 0;
          if (ent > 0) { px = ent % 1000; py = Math.floor(ent / 1000); }
        } else if (opts && opts.fromBelow && this.map && this.map.header) {
          const dn = this.map.header[4] | 0;
          if (dn > 0) { px = dn % 1000; py = Math.floor(dn / 1000); }
        } else if (opts && opts.fromAbove && this.map && this.map.header) {
          const up = this.map.header[5] | 0;
          if (up > 0) { px = up % 1000; py = Math.floor(up / 1000); }
        }
        this.player.x = px;
        this.player.y = py;
      }
      this.syncCharaCells();
      this.restoreParty();
      const src = live.charas || [];
      for (let i = 1; i < src.length; i++) {
        const c = src[i];
        if (!c || typeof c.get !== 'function' || (c.get(0) | 0) !== 1) continue;
        if (c === this.player || c.__ally || c.__pet || c.__necro) continue;
        let idx = (c.index | 0) || i;
        if (idx <= 0 || this.charas[idx]) idx = this.freeCharaSlot ? this.freeCharaSlot(Math.max(57, idx)) : this.charas.length;
        c.index = idx;
        this.charas[idx] = c;
      }
      this.dungeonDepth = depth | 0;
      this.setV65(22, depth | 0);
      this.syncCharaCells();
      if (this.onMapChange) this.onMapChange(this.map);
      this.log(`你回到了地下 ${depth} 层。`);
    }

    /**
     * 0-Z9q：地城每层 map_init 的非剧情副作用（start.hsp 246741-248481）。
     *   247596-247607：`if ( var_132(32, var_65(20)) != 0 ) { evadd 61;
     *                  var_132(32, var_65(20)) = 100 + 层数 - 层数/10*10 }`
     *   col 32 是「觉醒地城」标志（RandDungeon.awakenOrb 写入站点表），
     *   这里统一经 Sites.field 读取（含 g.v132Fields 覆盖层），使 Story.runMapEvents
     *   的 247606 规则真正能触发，并按源码回写层环境码。
     */
    applyDungeonMapInit(mapId, depth) {
        const S = Elona.Sites;
        if (!S || !S.field) return { awakened: false };
        const id = (mapId | 0) || (this.getV65(20) | 0);
        const d = depth | 0;
        if ((S.field(32, id, this) | 0) === 0) return { awakened: false };
        // evadd 61：与 loadMap 的副作用一致，异步执行但不阻塞换图
        if (Elona.Story && Elona.Story.runMapEvents) {
            Elona.Story.runMapEvents(this).catch(() => { /* 副作用失败不阻塞进层 */ });
        }
        // 247607：层环境代码写回同一张运行时表（col 32 = 100 + 层数%10）
        const code = 100 + (((d % 10) + 10) % 10);
        if (S.setField) S.setField(32, id, code, this);
        return { awakened: true, code, evadd: 61 };
    }

    /** 进入/切换地下楼层（缓存已生成的地图） */
    async enterDungeon(depth, fromBelow, opts) {
      if (this.transitioning) return;
      this.transitioning = true;
      try {
        if (!this.tileAttrs) this.tileAttrs = (await Elona.Data.tileAttributes()).tilesets;
        if (!Elona.ItemDB.data) await this.loadAllTables();
        // 离开当前楼层或地面持久图前先暂存现场；同一轮地城探索及跨存档回到该层时直接恢复。
        if ((this.dungeonDepth | 0) <= 0) this.stashPersistMapLive();
        const siteId = (this.dungeonSiteId | 0) || (this.getV65(20) | 0);
        const floorKey = siteId + ':' + (depth | 0);
        if (this._floorKey && (this.dungeonDepth | 0) > 0 && this._floorKey !== floorKey) {
          this.stashDungeonFloorLive();
        }
        this.cleanupMapTempCharas();
        this._floorKey = floorKey;
        const restoreOpts = {
          fromEntrance: !!(opts && opts.fromEntrance),
          fromBelow: !!fromBelow,
          fromAbove: !fromBelow && !(opts && opts.fromEntrance),
        };
        let live = this.dungeonFloorLive && this.dungeonFloorLive[floorKey];
        if (live) {
          this.restoreDungeonFloorLive(live, depth, restoreOpts);
          this.applyDungeonMapInit(siteId, depth);   // 0-Z9q：247596-247607
          return;
        }
        // 按需从存档槽位的分文件读取该楼层 JSON（仅当该层已落盘过）
        if (this.currentSaveSlot && this.savedFloorKeys && this.savedFloorKeys.has(floorKey)
          && Elona.Save && typeof Elona.Save.loadFloor === 'function') {
          try {
            const rawFloor = await Elona.Save.loadFloor(this.currentSaveSlot, floorKey);
            const restored = this.deserializeFloorData(rawFloor);
            if (restored) {
              this.dungeonFloorLive[floorKey] = restored;
              this.restoreDungeonFloorLive(restored, depth, restoreOpts);
              this.applyDungeonMapInit(siteId, depth);   // 0-Z9q
              return;
            }
          } catch (e) { /* 分文件读取失败时回退到正常生成 */ }
        }
        // 241260-241291：地图 16/17/18 的最深层是手工地图（firet1/undeadt1/roguet1），
        // 241354-241371：地图 37（金字塔）20 层加载 sqPyramid（含 41 只 var_638=13 怪）、21 层加载 sqPyramid2。
        const customBottom = BOTTOM_CUSTOM_MAPS[siteId];
        if (siteId === 37 && (depth | 0) === 20) {
          await this.enterCustomDungeonFloor('sqPyramid', depth, {
            keepDownStairs: true, randomMonsters: 41, t638: 13,
          });
          this.stashDungeonFloorLive();
          this.applyDungeonMapInit(siteId, depth);
          return;
        }
        if (siteId === 37 && (depth | 0) === 21) {
          await this.enterCustomDungeonFloor('sqPyramid2', depth);
          this.stashDungeonFloorLive();
          this.applyDungeonMapInit(siteId, depth);
          return;
        }
        if (customBottom && (depth | 0) === (this.dungeonMaxDepth | 0)) {
          await this.enterCustomDungeonFloor(customBottom, depth);
          this.stashDungeonFloorLive();
          this.applyDungeonMapInit(siteId, depth);   // 0-Z9q
          return;
        }
        let f = this.dungeonFloors[depth];
        const isNewFloor = !f;
        if (!f) {
          f = this.generateDungeon(depth);
          this.dungeonFloors[depth] = f;
          // 新生成的楼层布局与旧的探索记忆（按坐标记）不对应，丢掉旧记录
          if (this.fogMemory) delete this.fogMemory['floor:' + floorKey];
        }
        this.map = new Elona.GameMap(f.json, this.tileAttrs);
        this.worldMap = null;   // 0-Z83：地城同样在地图对象替换后才脱离世界地图模式
        const M = Elona.MapFeat;
        if (M) {
          M.write(this, f.up.x, f.up.y, 232, M.TYPE.STAIRS_UP, Math.max(0, depth - 1), 0);
          // 0-FA：228762 最深层不再放下行楼梯
          // A-R2-01 / D-015：231084-231097 的地图生成阶段**总是**把下行楼梯格写成
          //   feat 237（封印门），与主线阶段无关；阶段只决定 344511-344583 撞门时
          //   是开门（snd 23 → 231/11）还是提示上锁（snd 22）。
          const mapId = (this.dungeonSiteId | 0) || (this.getV65(20) | 0);
          const seal = Elona.StoryMap && Elona.StoryMap.sealedDoorAt
            ? Elona.StoryMap.sealedDoorAt(mapId, depth) : null;
          const opened = !!(seal && this.sealOpened[mapId + ':' + depth]);
          if (!f.bottom) {
            if (seal && !opened) M.write(this, f.down.x, f.down.y, 237, M.TYPE.DOOR_CLOSED, 0, 0);
            else M.write(this, f.down.x, f.down.y, 231, M.TYPE.STAIRS_DOWN, depth + 1, 0);
          }
          for (const sp of (f.spots || [])) M.write(this, sp.x, sp.y, sp.id, sp.type, 0, 0);
        }
        this.mef = new Elona.Mef();
        // 0-FB：230999 —— 网的 MEF 需要 g.map 与 g.mef 都就绪，故生成阶段只收坐标
        if (f.hazards && f.hazards.webCells) {
          for (const w of f.hazards.webCells) {
            try { this.mef.add(this, w.x, w.y, 1, 11, -1, w.power); } catch (_) { /* 单格失败不影响楼层 */ }
          }
        }
        this.groundItems = f.items.slice();
        for (const it of this.groundItems) this.refreshGroundCell(it.f[5], it.f[6]);
        this.resetCharasForMap();
        const entry = fromBelow ? f.down : f.up;
        this.player.x = entry.x; this.player.y = entry.y;
        this.syncCharaCells();
        this.restoreParty();          // 0-DG：同伴随行
        // 0-Z35：原版 map_init 里 `var_65(22)` 在剧情链之前就已经写好（237233/237307），
        //   旧实现把 `setV65(22, depth)` 放在 checkStoryEvents 之后，导致依赖楼层的
        //   剧情规则（var_65(22) == N）在首次进层时永远读到上一层。
        this.dungeonDepth = depth;
        this.setV65(22, depth);
        if (Elona.StoryMap) {
          // 0-Z35：剧情地图（3/49/76）的逐层 BOSS / NPC 摆放与状态推进
          const sm = Elona.StoryMap.onEnterFloor(this, (this.dungeonSiteId | 0) || (this.getV65(20) | 0),
            depth, { maxDepth: this.dungeonMaxDepth });
          if (sm && sm.spawned.length) this.lastStorySpawn = sm;
        }
        this.checkStoryEvents();       // 0-DG：进图剧情（Vernis 宠物再会）
        for (const m of f.monsters) {
          try {
            const c = Elona.CharaFactory.create(this, m.id, m.level, m.x, m.y, {
              var1023: m.var1023 || 0,
              var1475: m.var1475 ? 1 : 0,
            });
            if (c) {
              c.set(9, -3); c.set(69, 0);
              if (m.bigDaddy) c.isBigDaddy = true;
            }
          } catch (_) { /* 单只生成失败不影响楼层 */ }
        }
        // 0-FA：地城主（609372-609403）—— 品质 4、普通 depth+rnd(5)、觉醒 depth+100 + cbit 1003/1004
        if (f.boss) {
          try {
            const b = Elona.CharaFactory.create(this, f.boss.id, f.boss.level,
              f.boss.x, f.boss.y, {
                var641: 4,
                var1023: f.boss.var1023 || f.boss.level,
                var1475: 1,
              });
            if (b) {
              b.set(9, -3); b.set(69, 0);
              b.isDungeonBoss = true;
              if (Elona.Status && Elona.Status.cbitmod) {
                Elona.Status.cbitmod(b, 976, 1);
                if (this.dungeonAwake) {
                  Elona.Status.cbitmod(b, 1004, 1);
                  Elona.Status.cbitmod(b, 1003, 1);
                }
              }
              b.name = `${b.name} Lv${b.get(38) || f.boss.level}`;
              this.log(`当心！这一层由${b.name}守卫着。`);
            }
          } catch (_) { /* 生成失败不影响楼层 */ }
        }
        if (f.bottom) this.log('看来已经到达这座地城的最深层了……');
        // 241304-241353：支线地城最深层的固定角色生成（首次到达该层时生成，已缓存楼层走 live 分支）
        if (f.bottom && Elona.CharaFactory && Elona.CharaFactory.create) {
          const flv = Math.max(1, depth | 0);
          if (siteId === 27 && (this.getV65(250 + 205) | 0) < 2) {
            const hasPoppy = (this.party || []).some((m) => m && (m.get(0) | 0) === 1 && (m.get(27) | 0) === 225);
            if (!hasPoppy) {
              const spot = this.randWalkableCell();
              if (spot) {
                const c = Elona.CharaFactory.create(this, 225, flv, spot.x, spot.y);
                if (c && Elona.Status && Elona.Status.cbitmod) Elona.Status.cbitmod(c, 979, 1);
              }
            }
          } else if (siteId === 38 && (this.getV65(250 + 222) | 0) < 2) {
            const spot = this.randWalkableCell();
            if (spot) {
              const c = Elona.CharaFactory.create(this, 300, flv, spot.x, spot.y);
              if (c) { c.set(9, -3); c.set(69, 0); }
            }
          } else if (siteId === 28 && (this.getV65(250 + 208) | 0) < 2) {
            const spot = this.randWalkableCell();
            if (spot) {
              const boss242 = Elona.CharaFactory.create(this, 242, flv, spot.x, spot.y);
              if (boss242) {
                boss242.set(9, -3); boss242.set(69, 0);
                const bx = boss242.x | 0, by = boss242.y | 0;
                for (let i = 0; i < 5; i++) {
                  const mc = Elona.CharaFactory.create(this, 240, flv, bx, by);
                  if (mc) { mc.set(9, -3); mc.set(69, 0); }
                }
                for (let i = 0; i < 10; i++) {
                  const mc1 = Elona.CharaFactory.create(this, 238, flv, bx, by);
                  if (mc1) { mc1.set(9, -3); mc1.set(69, 0); }
                  const mc2 = Elona.CharaFactory.create(this, 237, flv, bx, by);
                  if (mc2) { mc2.set(9, -3); mc2.set(69, 0); }
                }
              }
            }
          } else if (siteId === 69 && (this.getV65(250 + 251) | 0) === 1) {
            // 241316-241324：犬神之森（69）最深层 —— `250+251 == 1`（已接
            //   「犬神之尾」）时随机位置摆出白炎『艾斯托克』517。击杀后
            //   storykill 把 250+251 推进到 3（200900-200911）。
            const spot = this.randWalkableCell();
            if (spot) {
              const c = Elona.CharaFactory.create(this, 517, flv, spot.x, spot.y);
              if (c) { c.set(9, -3); c.set(69, 0); }
            }
          }
        }
        if (Elona.RandDungeon && Elona.Sites && this.dungeonSiteId) {
          const site = Elona.Sites.get(this.dungeonSiteId, this);
          const fx = Elona.RandDungeon.floorEffect(site, depth);
          if (fx && fx.text) this.log(fx.text);
        }
        this.syncCharaCells();
        // （0-Z35：`dungeonDepth` / `var_65(22)` 已在上方剧情链之前写好，这里不再重复）
        // 0-FB：247590-247604 —— 觉醒地城的核心品质种子、深层地城的小徽章骰
        if (Elona.DungeonFx && Elona.DungeonFx.rollSeeds) {
          Elona.DungeonFx.rollSeeds(this, depth, this.dungeonAwake);
        }
        // 231028-231068：命运信标 —— 随机地城（type 8）且非入口层（var_65(22) != var_132(17)），
        //   仅在首次生成该层（未探索过）时发放金币 / 热狂道具 / 命运三神器
        if (this.isRandomDungeon && (depth | 0) !== (this.dungeonMinDepth | 0)
          && isNewFloor && !f._destinyDone && Elona.Daily && Elona.Daily.onEnterFloor) {
          f._destinyDone = true;
          const dy = Elona.Daily.onEnterFloor(this, { mapType: 8, depth, explored: false });
          for (const m of (dy.messages || [])) this.log(m);
        }
        this.map.header[4] = f.down.y * 1000 + f.down.x;
        this.map.header[5] = f.up.y * 1000 + f.up.x;
        this.stashDungeonFloorLive();
        this.applyDungeonMapInit(siteId, depth);   // 0-Z9q：247596-247607
        if (this.onMapChange) this.onMapChange(this.map);
        this.log(`你进入了地下 ${depth} 层。`);
        if (Elona.Quest) {
          const prs = Elona.Quest.onEnterFloor(this, depth);
          if (prs) for (const pr of prs) this.log(`委托达成：护送到了目的地（${pr.quest.clientName}）。`);
        }
      } finally {
        this.transitioning = false;
      }
    }

    /** 从地下返回城镇（恢复进入前的 NPC / 地面物品 / 坐标） */
    async leaveDungeon() {
      if (this.transitioning) return;
      this.transitioning = true;
      try {
        if (this.townSubMap) this.stashTownSubMap();
        if (this._floorKey && (this.dungeonDepth | 0) > 0) {
          this.stashDungeonFloorLive();
        }
        this._floorKey = null;
        const snap = this.townSnapshot;
        await this.loadMap(snap ? snap.map : 'vernis');
        if (snap) {
          this.charas = snap.charas;
          this.player = snap.charas[0];
          this.groundItems = snap.items;
          for (const it of this.groundItems) this.refreshGroundCell(it.f[5], it.f[6]);
          this.player.x = snap.x; this.player.y = snap.y;
          this.mef = new Elona.Mef();
          this.dungeonDepth = 0;
          this.townSubMap = 0;
        } else {
          this.resetCharasForMap();
          this.mef = new Elona.Mef();
          this.dungeonDepth = 0;
          this.townSubMap = 0;
          const restoredPersist = await this.restorePersistMapLive(this.getV65(20) | 0, this.getV65(22) | 0);
          if (!restoredPersist) this.populateTown();
          this.restoreParty();        // 0-DG：同伴随行
        }
        this.setV65(22, 0);
        // 0-FA：离开地城后清掉当前地城上下文（下次进入由 enterSite 重新设置）
        this.dungeonSiteId = 0;
        this.dungeonMinDepth = 1;
        this.dungeonMaxDepth = 0;
        this.dungeonCleared = false;
        this.dungeonAwake = false;
        this.syncCharaCells();
        this.townSnapshot = null;
        // 0-HM：地城是从世界地图进来的 → 回到世界地图的原入口格
        //   （原版 237429-237435：旧地图类型 >= 20 且深度低于入口层 → var_65(20) = var_65(850)）
        const fromWorld = this.dungeonFromWorld;
        this.dungeonFromWorld = null;
        if (fromWorld) {
          const wid = (fromWorld.worldId | 0) || (this.getV65(850) | 0) || 4;
          if (Elona.WorldMap) await Elona.WorldMap.load(wid);
          if (Elona.Sites) { await Elona.Sites.load(); Elona.Sites.bindGame(this); }
          if (Elona.RandDungeon) Elona.RandDungeon.onEnterWorld(this, wid);
          if (Elona.Sites && Elona.Sites.buildWorldFeats) {
            Elona.Sites.buildWorldFeats(this, wid);
            Elona.Sites.buildWorldFeats(this, 4);
          }
          this.setV65(850, wid);
          this.worldMap = { x: fromWorld.x | 0, y: fromWorld.y | 0 };
          this.setV65(5, this.worldMap.x);
          this.setV65(6, this.worldMap.y);
        }
        if (this.onMapChange) this.onMapChange(this.map);
        this.log(fromWorld ? '你回到了世界地图。' : '你回到了地面。');
      } finally {
        this.transitioning = false;
      }
    }

    /**
     * 0-Z49 / *label_2960 的 var_396==619：把玩家传送到目标角色身边。
     * 掲示板选中委托并确认「去见委托人」后调用（286480-286490）。
     * @returns {boolean} 是否找到落脚格
     */
    teleportNextTo(target) {
      if (!target || !this.map || !this.player) return false;
      const px = target.x | 0, py = target.y | 0;
      const dirs = [[0, -1], [1, 0], [0, 1], [-1, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]];
      for (const [dx, dy] of dirs) {
        const x = px + dx, y = py + dy;
        if (this.map.walkable && !this.map.walkable(x, y)) continue;
        const cell = this.map.check ? this.map.check(x, y) : null;
        if (cell && (cell.charaIndex | 0) >= 0) continue;
        this.player.x = x; this.player.y = y;
        if (this.syncCharaCells) this.syncCharaCells();
        if (this.refreshGroundCell) this.refreshGroundCell(x, y);
        this.log(`你被传送到 ${target.name || '委托人'} 身边。`);
        return true;
      }
      return false;
    }

    /**
     * 425158：`var_65(70) = var_434(3), var_434(14), var_435, 1`
     *   → 70=委托类型，71=内部类型（var_434(14)），72=委托槽位，73=进行标志。
     * 此前只写了 70，导致 `check_quest` 的 1008 分支拿槽 0 的委托做目标判定、
     * 歼灭委托的 `var_65(71)==1` 分支也从不生效。现在进图（含读档还原）统一写入。
     */
    syncQuestMapVars(q) {
      if (!q || !this.setV65) return;
      // 590821/851/882/893/946/970/985/001 的 var_434(14) 取值
      const FIELD14 = {
        1001: 1, 1002: 2, 1003: 3, 1004: 4, 1006: 5, 1007: 6,
        1008: 8, 1009: 7, 1010: 1, 1011: 3, 1013: 10,
      };
      const slot = (this.quests || []).findIndex((x) => x && x.id === q.id);
      this.setV65(70, q.type | 0);
      this.setV65(71, FIELD14[q.type] || 0);
      this.setV65(72, Math.max(0, slot));
      this.setV65(73, 1);
    }

    /**
     * 进入委托专用地图 —— 对应原版 425158-425162（var_65(64)=13, var_1777=2）。
     * 地图内容由 core/questmap.js 按委托类型生成。
     */
    async enterQuestMap(q) {
      if (this.transitioning || !q || !Elona.QuestMap) return false;
      this.transitioning = true;
      try {
        if (!this.tileAttrs) this.tileAttrs = (await Elona.Data.tileAttributes()).tilesets;
        if (!Elona.ItemDB.data) await this.loadAllTables();
        // 委托地图是一次性的：离开时整张图就丢弃（见 leaveQuestMap），
        // 再次进入会重新生成；因此这里只记录回城所需的来源地图与坐标。
        if (!this.questMap) {
          this.stashPersistMapLive();
          const p = this.player;
          // 快照的「来源地图」必须是城镇；若当前不在城镇（例如刚从野外/世界地图回来），
          // 退回默认城镇，避免 leaveQuestMap 载入不存在的地图。
          const cur = this.map ? this.map.name : null;
          const from = (cur && Elona.Towns && Elona.Towns.isTown(cur)) ? cur : 'vernis';
          this.townSnapshot = {
            map: from, x: p.x, y: p.y,
            charas: this.charas.slice(), items: this.groundItems.slice(),
          };
        }
        this.worldMap = null;          // 进入委托地图 = 离开世界地图
        const built = await this.buildQuestMapFor(q);
        if (!built) { this.transitioning = false; return false; }
        // 0-S0：委托图是非持久图，进图前先把来源城镇的地面物品暂存（同 *label_2461）
        this.stashGroundItems();
        // HUNT / HUNTEX 的完成条件是「敌人全灭」（check_quest 193769），need 只用于
        // 显示剩余数量；首次生成时按实际敌人数设定，避免 need 小于敌人数导致
        // 进度显示提前满格。
        if ((q.type | 0) === 1001 || (q.type | 0) === 1010) {
          q.need = built.monsters.length;
        }
        this.map = new Elona.GameMap(built.json, this.tileAttrs);
        this.mef = new Elona.Mef();
        // 0-FC 修正：1001 / 1013 的 builder 只给 `{ t638 }` 这类**描述符**（原版是
        //   `itemcreate -1, 0, -1, -1` 的随机落点），这里实例化并随机铺到可站立格。
        this.groundItems = [];
        for (const it of built.items) {
          let item = it;
          if (it && !it.f) {
            item = Elona.ItemDB.create(this, {
              itemId: it.id === undefined ? -1 : it.id,
              t638: it.t638 || 0,
              level: Math.max(1, q.difficulty | 0),
              container: -1,
            });
            if (!item) continue;
            const spot = this.randWalkableCell();
            if (!spot) continue;
            item.f[5] = spot.x; item.f[6] = spot.y;
            item.f[21] = 1;                    // var_99(21)=1（野外/任务图标记）
          }
          // 0-R0 / A519：生成路径同样受 400 地面槽限制
          if (this.pushGroundItem(item)) this.refreshGroundCell(item.f[5], item.f[6]);
        }
        this.resetCharasForMap();
        this.player.x = built.entry.x; this.player.y = built.entry.y;
        this.syncCharaCells();
        this.restoreParty();          // 0-DG：同伴随行

        // 怪物（builder 给 (0,0) 表示「随机落点」，与 characreate -1,0,-3,0 一致）
        for (const m of built.monsters) {
          try {
            let mx = m.x | 0, my = m.y | 0;
            if (mx <= 0 || my <= 0 || (this.map.walkable && !this.map.walkable(mx, my))) {
              const spot = this.randWalkableCell();
              if (spot) { mx = spot.x; my = spot.y; }
            }
            // 0-HU（A161）：委托地图生成的敌人是「天生敌对」，9 与 69 同写 -3
            // （源码 231123 / 197510 / 418902），使 check_quest 193769 只判 69 即可。
            const c = Elona.CharaFactory.create(this, m.id, m.level, mx, my);
            if (c) { c.set(9, -3); c.set(69, -3); }
          } catch (_) { /* 单只失败不影响地图 */ }
        }
        // NPC（派对客人 / 护送委托人）
        const qm = {
          questId: q.id, type: q.type, turns: built.turns,
          entry: built.entry, exit: built.exit, clientIndex: -1,
        };
        for (const n of built.npcs) {
          try {
            const c = Elona.CharaFactory.create(this, n.id, n.level, n.x, n.y);
            if (!c) continue;
            c.set(9, 0);
            c.set(150, n.role || 3);
            if (n.gold) c.set(30, n.gold | 0);        // 231808：客人持金 = 等级×(20+rnd(20))
            if (n.name) c.name = n.name;
            if (n.escort) qm.clientIndex = c.index;
          } catch (_) { /* ignore */ }
        }
        this.syncCharaCells();

        const M = Elona.MapFeat;
        if (M) {
          for (const t of built.traps) {
            M.write(this, t.x, t.y, 234, M.TYPE.TRAP, t.sub, 0);
          }
          // 0-FC：委托地图不再放入口楼梯 —— 原版靠「走到地图边缘」离图（343336-343419），
          //   由 movePlayer 的越界分支 → confirmLeaveMap。
          // 0-FE：护送（1007）根本不进任务图，委托人随玩家在世界地图上移动，故此分支删除。
        }
        this.questMap = qm;
        this.syncQuestMapVars(q);
        this.setV65(66, this.map.name);
        this.setV65(20, 0);
        this.dungeonDepth = 0;
        this.setV65(22, 0);
        if (this.onMapChange) this.onMapChange(this.map);
        this.log(`你被带到了${this.map.name}（${Elona.Quest.TYPE_NAMES[q.type] || '委托'}）。`);
        if (q.type === 1009) this.log('和会场里的客人交谈，把派对气氛推向高潮吧。');
        if (q.type === 1006) this.log(`收集总重量 ${q.targetData} 的作物（拾取即可）。`);
        if (q.type === 1013) this.log(`解除 ${q.targetData} 点的陷阱。`);
        if (q.type === 1008 && q.targetCreature && Elona.CharaFactory) {
          const rec = Elona.CharaFactory.ref(q.targetCreature);
          if (rec) this.log(`目标：${rec.nameCh || rec.nameJp || rec.nameEn}。`);
        }
        return true;
      } finally {
        this.transitioning = false;
      }
    }

    /**
     * 0-FC：按委托类型构建委托地图。
     *   1008 城镇讨伐 / 1010 城镇剿灭 → **委托人所在城镇的原地图**（只有怪物，没有 NPC）。
     *       源码 `*label_2423`（232129-232180）：`map_initcustom mapfile(var_65(66))`，
     *       不生成 NPC（NPC 由 populateTown 单独生成，委托地图不调用它）。
     *   1001 / 1006 / 1009 / 1013 → 程序生成的随机任务地图（*label_2414/2416/2422/2415）。
     * @returns {Promise<object|null>}
     */
    async buildQuestMapFor(q) {
      if (!q || !Elona.QuestMap) return null;
      if (q.type === 1008 || q.type === 1010) {
        const townName = this.townSnapshot && this.townSnapshot.map
          ? this.townSnapshot.map
          : (this.map ? this.map.name : null);
        const town = Elona.Towns && Elona.Towns.byName(townName);
        if (!town) return null;
        try {
          const json = await Elona.Data.map(town.name);
          if (!json) return null;
          return Elona.QuestMap.buildTown(this, q, json);
        } catch (e) {
          this.log('城镇地图载入失败：' + e.message);
          return null;
        }
      }
      // 0-Z99 / 0-ZAb：原版 HSP 不保存 rnd 状态 —— 读档后随机序列沿当前进程继续，
      //   所以反复 SL 再接同一份委托会得到不同的地图。本项目同样不在存档里保存
      //   rng（读档时 reseed，见 deserialize）；这里再混入当前时间，确保「每次读档
      //   重建同一张委托地图」也不会发生。
      if (this.rng && this.rng.randomize && this.rng.serialize) {
        const s = this.rng.serialize();
        this.rng.randomize((Date.now() ^ (s.s0 | 0) ^ (s.s1 | 0)) >>> 0);
      }
      return Elona.QuestMap.build(this, q);
    }

    /** 从委托地图返回城镇（原版 var_65(66) 记录的坐标） */
    async leaveQuestMap() {
      if (this.transitioning) return;
      this.transitioning = true;
      try {
        // 委托地图是一次性地图：离开即销毁整张图的数据，不写任何现场快照。
        // 若玩家在委托图内存档，那份存档自带 mapJson / groundItems / 地图角色；
        // 离开后再覆盖存档，旧委托图数据就随本次存档一起消失。
        const snap = this.townSnapshot;
        await this.loadMap(snap && snap.map ? snap.map : 'vernis');
        if (snap && snap.charas) {
          this.charas = snap.charas;
          this.player = snap.charas[0];
          this.groundItems = snap.items;
          for (const it of this.groundItems) this.refreshGroundCell(it.f[5], it.f[6]);
          this.player.x = snap.x; this.player.y = snap.y;
          // 快照坐标可能来自别的地图（例如刚从野外回来），不可站时退到随机可站格
          if (this.map && this.map.walkable && !this.map.walkable(this.player.x, this.player.y)) {
            const spot = this.randWalkableCell();
            if (spot) { this.player.x = spot.x; this.player.y = spot.y; }
          }
          this.mef = new Elona.Mef();
          this.questMap = null;
          this.dungeonDepth = 0;
        } else {
          // 从「在委托图内存的档」读回时，城镇快照只剩来源地图与坐标，
          // 城镇角色/物品走正常的持久图恢复流程重建。
          this.resetCharasForMap();
          this.mef = new Elona.Mef();
          this.questMap = null;
          this.dungeonDepth = 0;
          const restoredPersist = await this.restorePersistMapLive(this.getV65(20) | 0, this.getV65(22) | 0);
          if (!restoredPersist) this.populateTown();
          this.restoreParty();        // 0-DG：同伴随行
          if (snap && snap.x !== undefined && this.map && this.map.walkable
            && this.map.walkable(snap.x | 0, snap.y | 0)) {
            this.player.x = snap.x | 0; this.player.y = snap.y | 0;
          }
        }
        this.setV65(22, 0);
        // 离开地图 13 时清掉 gQuest（否则 check_quest 会在城镇里拿旧槽位判定完成）
        this.setV65(70, 0);
        this.setV65(71, 0);
        this.setV65(72, 0);
        this.setV65(73, 0);
        this.syncCharaCells();
        this.townSnapshot = null;
        if (this.onMapChange) this.onMapChange(this.map);
        this.log('你回到了城镇。');
      } finally {
        this.transitioning = false;
      }
    }

    /**
     * 进入竞技场地图 —— 417103-417107（人）/ 417226-417230（宠物）。
     *   `var_65(64) = 6（arena_1）/ 40（arena_2）`、`var_65(65) = 1`、
     *   `var_1777 = 2`、`var_2208 = 1`；来源地图与坐标早已由 Arena.start 写进 66..69。
     * 地图初始化见 238712-238757（arena_1）与 238759-238816（arena_2）。
     * @param {string} arenaMap 'arena_1' | 'arena_2'
     */
    async enterArenaMap(arenaMap) {
      if (this.transitioning || !this.arena || !arenaMap) return false;
      const A = Elona.Arena;
      if (!A || !A.beginBattle) return false;
      this.transitioning = true;
      try {
        const a = this.arena;
        // 记录本场参赛者的槽位，离场时清掉（对手是临时生成的）
        this.arenaSlots = {
          opponents: (a.opponents || []).slice(),
          pets: (a.petSlots || []).slice(),
        };
        const p = this.player;
        // 417103：`var_65(66) = var_65(20), var_65(22), var_58(1,0), var_58(2,0)`
        this.arenaReturn = {
          map: this.map ? this.map.name : null,
          x: this.getV65(68) | 0,
          y: this.getV65(69) | 0,
        };
        this.worldMap = null;
        await this.loadMap(arenaMap);
        // 238714 / 238760 `map_placeplayer`：
        //   人竞技场（arena_1）没有入口标记 → 底边中央；
        //   宠物竞技场（arena_2）→ **上方观众席走廊**（第 1~2 行，与场地之间隔着第 3 行的围栏，
        //     见 227972-228013 的 map_placecharaonentrance；怪物够不到玩家）。
        //   镜头不看玩家而是看出战宠物（210858-210861），由 renderer.camOrigin 处理。
        const w = this.map.width | 0, h = this.map.height | 0;
        let px = Math.floor(w / 2), py = Math.max(1, h - 3);
        /** 从某点向两侧扩散找可站格（不叠在别人身上） */
        const findNear = (bx, by, span) => {
          for (let dx = 0; dx <= (span || 8); dx++) {
            for (const xx of [bx + dx, bx - dx]) {
              if (xx < 0 || xx >= w) continue;
              const ck = this.map.check(xx, by);
              if (ck.walkable && (ck.charaIndex | 0) < 0) return { x: xx, y: by };
            }
          }
          return null;
        };
        if (a.petMode) {
          let spot = findNear(Math.floor(w / 2), 2, w);
          if (!spot) spot = findNear(Math.floor(w / 2), 1, w);
          if (spot) { px = spot.x; py = spot.y; }
          else { px = Math.floor(w / 2); py = 2; }
        } else {
          // arena_1 的底边 3 行是墙（21-23），从底边往上找第一块能站的地面
          let spot = null;
          for (let yy = h - 3; yy >= 1 && !spot; yy--) spot = findNear(px, yy, 8);
          if (spot) { px = spot.x; py = spot.y; }
          else {
            const rs = this.randWalkableCell();
            if (rs) { px = rs.x; py = rs.y; }
          }
        }
        p.x = px; p.y = py;
        this.mef = new Elona.Mef();
        this.dungeonDepth = 0;
        this.questMap = { arena: true, mapName: arenaMap, mode: a.mode, petMode: !!a.petMode };
        this.setV65(20, arenaMap === 'arena_2' ? 40 : 6);   // 417104 / 417227
        this.setV65(22, 1);                                 // 417105 / 417228
        this.setV65(64, arenaMap === 'arena_2' ? 40 : 6);
        this.setV65(65, 1);
        const placed = A.beginBattle(this);
        // 0-Z26：宠物竞技场生成观众（arena_2 地图对象 kind==1 → characreate，
        //   原版 map_initcustom 227718-227720 的行为）。人竞技场 arena_1 的
        //   地图对象里没有 kind==1，spawnAudience 自然不生成任何角色。
        if (A.spawnAudience) A.spawnAudience(this);
        // 0-Z23 / 0-Z24：宠物竞技场 —— 玩家在观众席观战，镜头跟随出战宠物，
        //   按任意键过一回合（Esc 放弃比赛），一方全灭即结算并自动回城。
        if (a.petMode && A.watchStart) A.watchStart(this);
        this.syncCharaCells();
        if (this.onMapChange) this.onMapChange(this.map);
        this.log(a.petMode ? '你被带进了宠物竞技场。' : '你走进了竞技场。');
        if (placed && placed.placed === 0) this.log('对手没能进场……（地图空间不足）');
        return true;
      } finally {
        this.transitioning = false;
      }
    }

    /**
     * 离开竞技场 —— 237483-237491 / 591395 走楼梯，或 605176 `var_1777 = 4` 直接离场。
     *   回到 `var_65(66)/(67)` 记录的原地图与 `var_65(68)/(69)` 记录的坐标，
     *   清掉本场临时生成的对手，并把竞技场地上的奖励一并带回（原版 246633-246718 的
     *   `itemcreate ... var_58(1,0), var_58(2,0)` 是落在**玩家脚下**的，宠物竞技场
     *   因为立刻离场所以实际落在回来的那张图上）。
     */
    async leaveArenaMap() {
      if (this.transitioning) return;
      const ret = this.arenaReturn;
      if (!ret || !ret.map) { this.questMap = null; return; }
      this.transitioning = true;
      try {
        const carried = (this.groundItems || []).filter((it) => it && (it.f[0] | 0) > 0);
        const slots = this.arenaSlots || { opponents: [], pets: [] };
        // 清掉临时生成的对手（原版换图时 57..244 的临时角色随地图一起消失）
        for (const k of slots.opponents) {
          const c = this.charas && this.charas[k];
          if (!c) continue;
          c.set(0, 0);
          this.charas[k] = null;
        }
        this.questMap = null;
        await this.loadMap(ret.map);
        // 0-Z26：移除宠物竞技场的观众（原版换图时内嵌角色随地图一起消失）
        if (this.charas) {
          for (let k = 57; k < this.charas.length; k++) {
            const c = this.charas[k];
            if (c && c.arenaAudience) { c.set(0, 0); this.charas[k] = null; }
          }
        }
        // 0-Z23：还原进场时临时离场的城镇 NPC（源码回城 map_reload 重建镇民）。
        //   必须放在 loadMap(原图) 之后：坐标在那张图上才有意义，且 loadMap 的
        //   syncCharaCells 会按 state=1 重新占格。
        if (Elona.Arena && Elona.Arena.restoreArenaCivilians) {
          Elona.Arena.restoreArenaCivilians(this);
          if (this.syncCharaCells) this.syncCharaCells();
          this.arenaHidden = null;
        }
        // 0-S0：不能再无条件清空 —— 持久图（城镇）刚由 loadMap 从 mapGround 还原，
        //   清掉就等于把玩家上次丢的东西冲了；奖励物品在下面追加即可。
        const p = this.player;
        const bx = ret.x | 0, by = ret.y | 0;
        if (bx > 0 && by > 0 && this.map.walkable(bx, by)) { p.x = bx; p.y = by; }
        else {
          const spot = this.randWalkableCell();
          if (spot) { p.x = spot.x; p.y = spot.y; }
        }
        // 奖励落到回来的位置上（每人一件，重叠也照放）
        for (const it of carried) {
          it.f[5] = p.x; it.f[6] = p.y;
          // 0-R0 / A519：itemcreate 的地面槽上限（400）
          if (this.pushGroundItem(it) && this.refreshGroundCell) this.refreshGroundCell(p.x, p.y);
        }
        if (Elona.Arena) {
          Elona.Arena.setArenaMode(this, false, false);     // var_65(70) = 0,0,0,0
          this.arena = null;
        }
        // 605197：离开竞技场时 var_65(250+373) = 0
        if (this.setV65) this.setV65(623, 0);
        // 417103 记录的 var_65(67)（原子地图号）由 loadMap 的地图注册表
        //   （game.js 1003-1004 `setV65(20/22)`）在 loadMap(ret.map) 时自动写回，
        //   这里不需要也不能再手动改（enterArenaMap 把 22 覆盖成 1 的值已随换图失效）。
        this.syncCharaCells();
        this.arenaSlots = null;
        this.arenaReturn = null;
        if (this.onMapChange) this.onMapChange(this.map);
        this.log('你离开了竞技场。');
      } finally {
        this.transitioning = false;
      }
    }

    /**
     * 世界地图移动 —— 在城镇之间移动（原版 var_65(64)=目的地地图 id）。
     * 目的城镇会按 Elona.Towns 的固定槽位重建 NPC；护送中的委托人会一起移动。
     */
    async travelToTown(name) {
      if (this.transitioning) return false;
      if (!Elona.Towns || !Elona.Towns.isTown(name)) return false;
      if (this.map && this.map.name === name) return false;
      if (this.dungeonDepth > 0 || this.questMap) return false;
      this.transitioning = true;
      // 0-Y0：从世界地图进入时 pendingEntrance 已备好四边缘落点，
      //   loadMap 消费后不能再用 townPos 把玩家拉回上次的中心坐标。
      const fromWorld = !!this.pendingEntrance;
      try {
        const from = this.map ? this.map.name : null;
        if (from && Elona.Towns.isTown(from)) {
          this.townPos[from] = { x: this.player.x, y: this.player.y };
        }
        // 护送中的委托人（复制体）随身携带
        const escorts = [];
        if (Elona.Quest) {
          for (const q of Elona.Quest.activeQuests(this)) {
            if (q.status !== 1 || q.type !== 1007) continue;
            const c = this.charas[q.escortClientIndex];
            if (c && (c.get(0) | 0) === 1) {
              c.set(0, 0);
              escorts.push({ q: q, c: c });
            }
          }
        }
        await this.loadMap(name);
        this.resetCharasForMap();
        // 0-Y0：世界地图进入走四边缘落点，不恢复 townPos（旧行为是固定中心）
        const pos = fromWorld ? null : this.townPos[name];
        if (pos && this.map.walkable(pos.x, pos.y)) {
          this.player.x = pos.x; this.player.y = pos.y;
        }
        this.dungeonDepth = 0;
        this.questMap = null;
        // 城镇的子地图号按 map_reload 的注册表（245818-246036）保持 1，
        //   不能清成 0 —— 否则「子地图」显示与剧情规则（var_65(22)）会对不上。
        if (!(this.getV65(22) | 0)) this.setV65(22, 1);
        const restoredPersist = await this.restorePersistMapLive(this.getV65(20) | 0, this.getV65(22) | 0);
        if (!restoredPersist) {
          this.mef = new Elona.Mef();
          this.populateTown(name);
        }
        this.restoreParty();          // 0-DG：同伴随行
        // 把护送委托人放回专用槽位并贴近玩家
        for (const e of escorts) {
          const c = e.c;
          let slot = -1;
          for (const s of Elona.Towns.ESCORT_SLOTS) {
            const old = this.charas[s];
            if (!old || (old.get(0) | 0) !== 1) { slot = s; break; }
          }
          if (slot < 0) { e.q.escortClientIndex = -1; continue; }
          let nx = this.player.x, ny = this.player.y;
          for (const d of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const tx = this.player.x + d[0], ty = this.player.y + d[1];
            const cell = this.map.cell(tx, ty);
            if (this.map.walkable(tx, ty) && cell && cell[1] === 0) { nx = tx; ny = ty; break; }
          }
          c.index = slot;
          c.set(0, 1);
          c.x = nx; c.y = ny;
          this.charas[slot] = c;
          e.q.escortClientIndex = slot;
        }
        this.syncCharaCells();
        const town = Elona.Towns.byName(name);
        // 抵达目的城镇：护送完成并自动报告（原版 evadd 16）
        if (Elona.Quest) {
          const arr = Elona.Quest.onArriveTown(this, name);
          if (arr) for (const a of arr) {
            this.log(a.report && a.report.message ? a.report.message
              : `你把 ${a.quest.clientName} 送到了 ${this.townName(town)}。`);
          }
          Elona.Quest.ensure(this);
        }
        if (this.onMapChange) this.onMapChange(this.map);
        this.log(`你来到了 ${this.townName(town)}。`);
        // 0-GW：进城剧情事件 —— 原版 map_init 里 `evadd`（如 247786 的 Vernis 首次
        //   「ペットとの再会」），主循环当帧就会处理队尾事件。本项目进图入口分散在
        //   loadMap / enterTown，统一在这里补一次：checkStoryEvents 压队列，
        //   随后立刻处理一条，玩家一进城就能看到剧情，不必先走一步。
        if (this.state === STATE.PLAY) {
          this.checkStoryEvents();
          if (this.events && this.events.size && this.events.size() > 0) {
            this.events.process(this);
          }
        }
        return true;
      } finally {
        this.transitioning = false;
      }
    }

    /**
     * 进入世界地图步行模式（原版在世界地图上逐格移动）。
     * 仅在城镇地表可用。
     */
    async enterWorldMap() {
      if (this.transitioning || this.questMap || this.dungeonDepth > 0) return false;
      const town = Elona.Towns && this.map ? Elona.Towns.byName(this.map.name) : null;
      // 0-FS：自宅也能出门（原版从家里上楼 = var_126(6)==5 → var_65(20)=var_65(850)）
      const home = (Elona.Home && Elona.Home.inHome(this)) ? Elona.Home.site(this) : null;
      // 玩家自建地产（农田/牧场/店/博物馆/仓库/收容所等）也可从边缘回到世界地图
      const propSite = (!town && !home && Elona.Property && Elona.Property.currentSite)
        ? Elona.Property.currentSite(this) : null;
      if (!town && !home && !propSite) return false;
      if (propSite && Elona.Property && Elona.Property.stashStock) {
        Elona.Property.stashStock(this);
      }
      this.stashPersistMapLive();
      this.cleanupMapTempCharas();
      // A49：世界地图按 var_65(850) 切换（4 北ティリス / 44 南 / 70 ロスト / 91 エーテル）
      const wid = (home ? (home.world | 0) : 0)
        || (propSite ? (propSite.world | 0) : 0)
        || (this.getV65(850) | 0) || 4;
      if (Elona.WorldMap) await Elona.WorldMap.load(wid);
      // 0-FA：*label_2469 / *label_2470 —— 进入大地图时补足 / 刷新随机地城入口
      if (Elona.Sites) {
        await Elona.Sites.load();
        Elona.Sites.bindGame(this);
      }
      if (Elona.RandDungeon) {
        Elona.RandDungeon.onEnterWorld(this, wid);
      }
      // 【A138】249758：进入世界地图时把各 site 落成格子特性
      //   `cell_featset(x, y, var_132(15,cnt), 15, cnt\100, cnt/100)`。
      //   本项目世界地图不是逐格 GameMap，特性表挂在 g.worldFeats。
      if (Elona.Sites && Elona.Sites.buildWorldFeats) {
        Elona.Sites.buildWorldFeats(this, wid);
        Elona.Sites.buildWorldFeats(this, 4);
      }
      if (home) {
        this.setV65(850, (home.world | 0) || 4);
        this.worldMap = { x: home.x | 0, y: home.y | 0 };
        this.setV65(5, this.worldMap.x);       // 602322-602323：var_65(5)/(6) = 世界地图坐标
        this.setV65(6, this.worldMap.y);
        this.log('你走出了家门，来到了世界地图。');
        return true;
      }
      if (propSite) {
        this.setV65(850, (propSite.world | 0) || 4);
        this.worldMap = { x: propSite.x | 0, y: propSite.y | 0 };
        this.setV65(5, this.worldMap.x);
        this.setV65(6, this.worldMap.y);
        this.pendingSite = 0;
        const sname = propSite.name || '建筑';
        this.log(`你离开了${sname}，来到了世界地图。`);
        return true;
      }
      this.worldMap = { x: town.wx, y: town.wy };
      this.setV65(5, this.worldMap.x);
      this.setV65(6, this.worldMap.y);
      this.log('你来到了世界地图。');
      return true;
    }

    /**
     * A49：剧情对话触发的世界移动（诺恩「ロストイルヴァへ移動する？」等，
     *   源码 389022-389094）。
     *   原版脚本只写 `var_65(850) = 目标世界`、`var_65(5)/(6) = 目标坐标`、
     *   `var_65(79) = 1`，由 249618 `world_update` 重新载入世界地图。
     *   网页版世界地图是独立模式，所以这里直接切世界并落到脚本给的坐标。
     */
    async travelToWorld(worldId) {
      const wid = (worldId | 0) || 4;
      // 0-Y0：除初始的 4 号世界外，其余世界随主线进度 var_65(250+2) 解锁。
      //   源码 20000-20112 的分部提示，以及 389264 / 389332 / 421976 的
      //   次元歪曲航行 / 飞空艇都发生在对应进度之后；旧实现没有任何门槛。
      if (Elona.WorldUnlock && !Elona.WorldUnlock.isUnlocked(this, wid)) {
        this.log(Elona.WorldUnlock.lockedMessage(this, wid));
        return false;
      }
      const from = this.getV65(20) | 0;
      // 落点对应源码 `var_65(5) = var_132(1, site), var_132(2, site)`：
      //   25→70 中央神殿(79)、79→4 拉娜(25)、71→44 メルガスト(55)、65→70 ウルム・レソン(71)
      //   记忆之灯：91→エーテル(92)、946→ヴェルニース(5)
      const ARRIVE = { '25>70': 79, '79>4': 25, '71>44': 55, '65>70': 71 };
      const DEFAULT_ARRIVAL = { 4: 5, 44: 55, 70: 79, 91: 92 };
      const siteId = ARRIVE[`${from}>${wid}`] || DEFAULT_ARRIVAL[wid] || 0;
      const st = (siteId && Elona.Sites && Elona.Sites.get) ? Elona.Sites.get(siteId) : null;
      let x = st && st.fields ? (st.fields[1] | 0) : (this.getV65(5) | 0);
      let y = st && st.fields ? (st.fields[2] | 0) : (this.getV65(6) | 0);
      // 脚本里的多值赋值（`var_65(5) = var_132(1,n), var_132(2,n)`）网页版解析不完整，
      //   这里以 site 表为准重新写回，保证落点与原版一致。
      this.setV65(5, x);
      this.setV65(6, y);
      this.setV65(850, wid);
      this.pendingEntrance = null;      // 0-Y0：世界切换不沿用旧地图的落点
      if (Elona.Towns && Elona.Towns.syncCoords) Elona.Towns.syncCoords();
      if (Elona.WorldMap) await Elona.WorldMap.load(wid);
      if (Elona.Sites) { await Elona.Sites.load(); Elona.Sites.bindGame(this); }
      if (Elona.RandDungeon) Elona.RandDungeon.onEnterWorld(this, wid);
      if (Elona.Sites && Elona.Sites.buildWorldFeats) {
        Elona.Sites.buildWorldFeats(this, wid);
      }
      this.worldMap = { x, y };
      this.worldLook = null;
      this.questMap = null;
      this.dungeonDepth = 0;
      this.log('你来到了新的世界。');
      return true;
    }

    /** 离开世界地图，返回当前城镇（不切换地图） */
    leaveWorldMap() {
      if (!this.worldMap) return false;
      this.worldMap = null;
      this.worldLook = null;                    // 0-FT：顺手退出查看模式
      this.log('你回到了城镇。');
      return true;
    }

    /**
     * 0-FT：世界地图「查看模式」（原版世界里按 `*` 后方向键移动浏览光标）。
     *
     * 源码里世界地图的镜头位置是 `var_537/538`，方向键移动的是**光标**而不是玩家；
     * 网页版的 `game.worldMap` 同时承担「玩家坐标」与「镜头中心」，所以另开一个
     * `worldLook` 只挪镜头 —— 玩家该停哪还停哪，退出查看模式镜头自动回到玩家。
     */
    worldLookToggle() {
      if (!this.worldMap) return false;
      if (this.worldLook) { this.worldLook = null; return false; }
      this.worldLook = { x: this.worldMap.x | 0, y: this.worldMap.y | 0 };
      return true;
    }

    /** 查看模式下移动光标（不改玩家坐标，也不消耗时间/触遇敌） */
    worldLookMove(dir) {
      if (!this.worldLook) return false;
      const d = DIRS[dir];
      if (!d || dir === 5) return false;
      const WM = Elona.WorldMap;
      const w = (WM && WM.width) || 95, h = (WM && WM.height) || 55;
      this.worldLook.x = limit(this.worldLook.x + (d[0] | 0), 0, w - 1);
      this.worldLook.y = limit(this.worldLook.y + (d[1] | 0), 0, h - 1);
      return true;
    }

    /** 世界地图逐格移动；踩到城镇即进入 */
    worldMoveDir(dir) {
      const d = DIRS[dir];
      if (!d || dir === 5) return false;
      return this.worldMove(d[0], d[1]);
    }

    worldMove(dx, dy) {
      const w = this.worldMap;
      if (!w || this.transitioning) return false;
      // 0-Z3 / 343028-343043：压溃中（档 4）或货物超上限两倍 → 无法移动，消耗 1 回合
      const block = Elona.Travel ? Elona.Travel.blockMove(this, true) : null;
      if (block) {
        this.log(block.message);
        this.endTurn();
        return false;
      }
      const nx = w.x + (dx | 0), ny = w.y + (dy | 0);
      if (Elona.WorldMap && !Elona.WorldMap.walkable(nx, ny)) {
        this.log('那里无法通行。');
        return false;
      }
      // 0-Z9g / *label_2937（312425-312706）：大地图移动是一次「旅行」持续行动。
      //   原版按方向键只是起一个 var_58(140) = 3 的行动，var_58(141) = 旅行回合数
      //   （base 20，按天气 / 海域 / 旅行技能 / 载具 / 运输车修正），每回合只推进
      //   时间（7 秒 + 1 分钟），跑完后下一次按键才真正踩到下一格。
      //   这里把它折成一次按键：先把旅行回合全部走完，再结算这一格的移动。
      if (Elona.Travel && Elona.Travel.planTurns) {
        const plan = Elona.Travel.planTurns(this);
        let left = plan.turns;
        let guard = 0;
        while (left-- > 0 && guard++ < 400) {
          this.travelTurn = (left === 0) ? 'last' : 'full';
          this.endTurn();
          this.travelTurn = null;
          // 旅行途中改了地图（归返 / 进入遭遇）或状态变化 → 中止这一格
          if (this.state !== STATE.PLAY || this.worldMap !== w) return false;
          const tick = Elona.Travel.travelTurnTick(this);
          if (tick) {
            for (const m of tick.messages) this.log(m);
            if (tick.extra) left += tick.extra;
          }
        }
        this.travelTurn = null;
      }
      w.x = nx; w.y = ny;
      // 每日任务「在世界地图上走走」（312467）
      if (Elona.DailyQuest && Elona.DailyQuest.checkWorldMap) Elona.DailyQuest.checkWorldMap(this);
      // 0-Z3：旅行里数每格 +4（wiki 口径；源码 248731 负累计 -300 的等价正累计）
      if (Elona.Travel) Elona.Travel.worldStep(this);
      // 602322-602323：var_65(5)/(6) 与步行坐标同步（603171 的下雪判定用这两个值）
      this.setV65(5, nx);
      this.setV65(6, ny);
      // 0-Y0 / 606036-606085：世界地图上的移动方向决定 var_65(35)（进入方向），
      // 同时写进 var_58(83,0)（玩家朝向）；进城镇时 300589 / 319981 / 331039
      // 再由 var_58(83,0) 还原 var_65(35)，map_placecharaonentrance 据此落四边缘。
      if (Elona.Entrance) {
        const d35 = Elona.Entrance.dirOfMove(dx, dy);
        this.setV65(35, d35);
        if (this.player && this.player.set) this.player.set(83, d35);
      }
      // 343594-343604：回避遇敌（var_65(250+375)）每走一格 −1，并按 ×4 英里提示
      this.tickEncounterCancel();
      // 343920-343925 / 344029-344034：魔导机车（陆上载具等级 3）每走一格消耗
      //   limit(最大MP/200, 1, 100)；MP <= -9999 时不再扣。
      if (Elona.Vehicle && Elona.Vehicle.onWorldStep) Elona.Vehicle.onWorldStep(this);
      this.advanceClock();
      if (Elona.Quest) Elona.Quest.tick(this);
      // 378449-378451：海域跳帮成功 → 进入船内白刃战（地图 47 / 子图 701）
      if (this.pendingShipInterior) {
        const psi = this.pendingShipInterior;
        this.pendingShipInterior = null;
        this.enterShipInterior(psi.sub | 0 || 701);
        return true;
      }
      // 0-DG：站到 site 的入口格**不再自动进入**，改为提示「按回车进入」。
      //   原版世界地图上站在入口格后由确认键（var_577 == 6）触发进入，
      //   见 docs/02-diff-report.md A321；这里只做提示，按 Enter 由 worldEnter() 处理。
      // 0-Y0：城镇只认当前世界（var_132(30) == var_65(850)，源码 245653）；
      //   旧实现用全部 14 个城镇，属于 44 的 7 个在 4 号图上也能踩到。
      const wid = (this.getV65(850) | 0) || 4;
      const townList = (Elona.Towns && Elona.Towns.ofWorld)
        ? Elona.Towns.ofWorld(wid) : ((Elona.Towns && Elona.Towns.LIST) || []);
      const site = this.siteUnderFoot();
      const town = site ? null
        : townList.find((t) => t.wx === nx && t.wy === ny);
      if (site || town) {
        const label = site
          ? ((Elona.Sites.nameOf(site.id, 'ch') || Elona.Sites.nameOf(site.id)))
          : this.townName(town);
        // 0-FA：随机地城按源码 mapname() 的提示补上「入口危险度」
        const danger = (site && site.dyn) ? `（入口危险度 ${site.fields[17] | 0} 层相当）` : '';
        this.log(`你来到了${label}${danger}。按「回车」进入。`);
      }
      // 343587-343805：野外遭遇。世界地图在网页版是独立面板（画不出怪物），
      //   所以命中后转入「野外」地图（2nouti）打一场，结束后回到原世界坐标。
      if (!site && !town && Elona.Encounter && !this.encounterTrip) {
        const enc = Elona.Encounter.rollWorld(this);
        if (enc) this.startWorldEncounter(enc);
      }
      // 343831-343838：海域（地图 47）在豪雨 / 以太风中按 1/(10+海上载具等级*2)
      //   触发「怒涛之海」——船体受损，状态归零则沉船（278166-278210）。
      if ((this.getV65(20) | 0) === 47 && Elona.Vehicle) {
        const wt = this.getV65(17) | 0;
        if (wt === 4 || wt === 1) {
          const lv = Elona.Vehicle.seaLevel(this) | 0;
          if (this.rng.rnd(10 + lv * 2) === 0) {
            const r = Elona.Vehicle.stormTick(this);
            if (r && r.ok) this.log(r.message);
          }
        }
      }
      return true;
    }

    /**
     * 世界地图遭遇 → 进入野外战斗地图（WildMap.build，与「世界地图按回车」完全一致）。
     *   原版 `var_1777 = 4; goto *label_2459`（重进地图）后在该地图上就地生成怪物；
     *   网页版改为构建当前世界格子的野外地图承载战斗，
     *   退出时用 `leaveEncounter()` 回到原来的城镇与世界坐标。
     * @returns {Promise<boolean>}
     */
    async startWorldEncounter(enc) {
      if (!enc || this.transitioning || this.encounterTrip || this._parleying) return false;
      // 378312-378415 / 378660-378730：盗贼团（302）与艾莱亚暴徒团（303）的「谈判」。
      //   这条路在原版是进入地图后强制触发的对话事件；网页版先问，再决定是否进战斗。
      //   skipParley：海域跳帮（378449-378451 → 1012）已在事件 53 内谈过，不再二次询问。
      let parley = 'fight';
      if (!enc.skipParley) {
        this._parleying = true;
        try {
          parley = await this.encounterParley(enc);
        } finally {
          this._parleying = false;
        }
      }
      if (parley === 'leave') return false;
      this.transitioning = true;
      const from = this.map ? this.map.name : null;
      const w = this.worldMap;
      this.encounterTrip = {
        town: from, wx: w ? w.x : 0,
        wy: w ? w.y : 0, type: enc.type | 0,
        escortQuestId: enc.escortQuestId || null,
      };
      // 需求：袭击事件进入的地图必须与「世界地图按回车」进入的野外地图一致。
      //   两者都走 WildMap.build（240076-240572 的 var_65(20)==2 段），
      //   地形取当前世界地图格子（var_65(62)），不再载入固定的 '2nouti'。
      let tileId = 0;
      if (w && Elona.WorldMap && typeof Elona.WorldMap.tileAt === 'function') {
        tileId = Elona.WorldMap.tileAt(w.x, w.y) | 0;
      }
      const wid = (this.getV65(850) | 0) || 4;
      const level = Math.max(1, this.getV65(189) | 0 || this.player.level | 0 || 1);
      this.worldMap = null;
      try {
        if (!this.tileAttrs) this.tileAttrs = (await Elona.Data.tileAttributes()).tilesets;
        if (!Elona.ItemDB.data) await this.loadAllTables();
        const built = (Elona.WildMap && typeof Elona.WildMap.build === 'function')
          ? Elona.WildMap.build(this, { tileId, level, worldId: wid }) : null;
        if (built) {
          this.applyWildernessMap(built, level);
        } else {
          // 数据缺失时的旧回退路径
          await this.loadMap('2nouti');
          this.resetCharasForMap();
          this.mef = new Elona.Mef();
          this.dungeonDepth = 0;
          this.questMap = null;
        }
        this.restoreParty();
        // 0-FE：护送委托人随行（原版 var_1287==3 的袭击里委托人必须在场）
        if (Elona.Quest && Elona.Quest.restoreEscortFollowers) Elona.Quest.restoreEscortFollowers(this);
        this.setV65(189, Math.max(this.getV65(189) | 0, 1));   // 609737：难度只升不降
        this.log(enc.message);
        if (Elona.Encounter) {
          const eq = enc.escortQuestId && Elona.Quest && Elona.Quest.activeQuests
            ? Elona.Quest.activeQuests(this).find((q) => q.id === enc.escortQuestId) : null;
          const sp = Elona.Encounter.spawn(this, enc.type, enc.strength, { quest: eq });
          if (sp && sp.message) this.log(sp.message);
          if (sp && sp.created.length) this.log(`有 ${sp.created.length} 个敌人挡住了去路！`);
          else this.log('四周一片寂静……');
          // 240495-240499：gQuest = 1007,1,委托槽,1 —— 护送袭击交给委托系统计数，
          //   check_quest(193755-193790) 在敌人全灭后置 73=3 并触发 onMapCleared。
          if (enc.type === 3 && eq) {
            const slot = (this.quests || []).findIndex((q) => q && q.id === eq.id);
            this.setV65(70, 1007);
            this.setV65(71, 1);
            this.setV65(72, slot < 0 ? 0 : slot);
            this.setV65(73, 1);
            this.encounterTrip.gQuest = true;
          }
        }
        if (this.onMapChange) this.onMapChange(this.map);
        return true;
      } catch (e) {
        this.log('进入野外失败：' + e.message);
        this.encounterTrip = null;
        this.clearGQuestAmbush();
        return false;
      } finally {
        this.transitioning = false;
      }
    }

    /**
     * 盗贼团 / 艾莱亚暴徒团的谈判（378312-378415 / 378660-378730）。
     *
     * 源码（事件 302 = 盗贼团，303 = 艾莱亚暴徒团）：
     *   · `var_58(30, 0) <= 10`（所持金 ≤ 10）→ 首领丢下一句嘲讽主动撤走，不进入战斗；
     *   · 否则弹出选项：1 = 返り討ちにする（战斗） / 0 = 降参する（投降）；
     *   · 投降 → `var_58(30,0) -= var_58(30,0)/5`（暴徒团是 /20），
     *     并 `refitem(id, 10) == 1` 的物品全部交付（货车货物 + 旅粮）；
     *   · 之后 `var_1777 = 4` 重进地图（网页版即：不进战斗，直接回到世界地图）。
     *
     * @returns {Promise<'fight'|'leave'>}
     */
    async encounterParley(enc) {
      const type = enc && (enc.type | 0);
      if (type !== 4 && type !== 8) return 'fight';
      const p = this.player;
      if (!p) return 'fight';
      const gold = p.get(30) | 0;
      if (gold <= 10) {
        this.log(type === 4
          ? '「啧，一个铜板都没有的乞丐吗。别浪费大爷的时间，滚吧。」盗贼团撤走了。'
          : '「你这穷光蛋，别在这里碍事！」艾莱亚的煽动者带着人走了。');
        return 'leave';
      }
      const cost = idiv(gold, type === 4 ? 5 : 20);
      const choice = await this.askParley(type, cost);
      if (choice !== 0) {
        // 378709/378725/378741/378757/378773（暴徒团）与 378418（盗贼团）
        this.log(this.parleyRefusal(type, choice));
        return 'fight';
      }
      p.set(30, Math.max(0, gold - cost));
      const given = this.handOverCargo();
      this.log(`你交出了 ${cost} gold 与 ${given} 件货物（含旅粮）。`);
      this.log(type === 4
        ? '「算你识相。」对方放你过去了。'
        : '「你认罪认得不错！但不管你捐多少，艾莱亚受过的苦都不会消失！别以为这样就能被原谅，你这个渣滓！」');
      return 'leave';
    }

    /** 谈判拒绝时首领的台词（378418 / 378709-378773） */
    parleyRefusal(type, choice) {
      if (type === 4) {
        return '「有点胆量……但这不是明智的选择。这里就是你的坟墓。」';
      }
      const lines = {
        1: '「什么？你敢阻止我们的正义行动！你和扎南的走狗是一伙的吧！」',
        2: '「我们是在为受迫害的艾莱亚人募捐！你反抗就是赤裸裸的艾莱亚歧视！」',
        3: '「那就拿出你没有迫害过艾莱亚的证据来！拿不出来吧，你这个骗子！」',
        4: '「你打心底看不起艾莱亚吧？像你这种渣滓，就地私刑处死！」',
        5: '「就因为我们是艾莱亚就怀疑我们？种族主义者挨打也活该，把你慢慢折磨死！」',
      };
      return lines[choice | 0] || lines[1];
    }

    /** 弹出谈判选项；返回选项值（0 = 投降，1..5 = 拒绝/战斗） */
    askParley(type, cost) {
      const P = Elona.Panels;
      // 378333-378357：盗贼团只有「返り討ち / 降参」（船内追击分支不在此处）
      // 378650-378666：暴徒团六个选项，0（捐款）固定排在最后
      const opts = type === 4
        ? [{ text: '返り討ちにする（迎击）', value: 1 },
          { text: '降参する（投降）', value: 0 }]
        : [
          { text: 'こんな蛮行やめさせる（阻止这种暴行）', value: 1 },
          { text: 'こちらも力づくで拒否する（用武力拒绝）', value: 2 },
          { text: '迫害していないので拒否する（我没迫害过）', value: 3 },
          { text: '金が惜しいので拒否する（舍不得钱）', value: 4 },
          { text: 'なんだか怪しいので拒否する（总觉得可疑）', value: 5 },
          { text: '言われた通り寄付する（照做捐款）', value: 0 },
        ];
      if (!P || typeof P.openChoiceList !== 'function') return Promise.resolve(1);
      const title = (type === 4 ? '盗贼团挡住了去路。' : '艾莱亚暴徒团围了上来。')
        + `\n「交出 ${cost} gold 和货车里的全部货物！」`;
      return new Promise((resolve) => {
        let settled = false;
        const done = (v) => {
          if (settled) return;
          settled = true;
          resolve((v === undefined || v === null || v < 0) ? 1 : (v | 0));
        };
        try {
          P.openChoiceList(title, opts, done, { title: type === 4 ? '盗贼团' : '艾莱亚暴徒团' });
        } catch (e) {
          done(1);
        }
      });
    }

    /** 378370-378384：交付所有 `refitem(id, 10) == 1` 的物品（货车货物 / 旅粮） */
    handOverCargo() {
      const p = this.player;
      if (!p || !Array.isArray(p.inv) || !Elona.ItemDB) return 0;
      let n = 0;
      for (let i = 0; i < p.inv.length; i++) {
        const it = p.inv[i];
        if (!it || (it.f[0] | 0) <= 0) continue;
        if ((Elona.ItemDB.ref(it.id | 0, 10) | 0) !== 1) continue;
        n += it.f[0] | 0;
        it.f[0] = 0;
        p.inv[i] = null;
      }
      // 377384 `gosub *label_2225`：重算负重（var_65(80) 货车载重在这里刷新）
      if (Elona.Feat && Elona.Feat.invWeight) {
        try { Elona.Feat.invWeight(p, this); } catch (e) { /* 计算失败不影响交付 */ }
      }
      return n;
    }

    /** 野外战斗结束 → 回到原城镇并恢复世界地图坐标 */
    async leaveEncounter() {
      const trip = this.encounterTrip;
      if (!trip) return false;
      this.encounterTrip = null;
      const town = trip.town;
      if (town && Elona.Towns && Elona.Towns.isTown(town)) {
        await this.travelToTown(town);
      }
      this.worldMap = { x: trip.wx | 0, y: trip.wy | 0 };
      // 591174：离开地图时清空 gQuest 指针（1007 护送袭击用）
      if (trip.gQuest) this.clearGQuestAmbush();
      this.log('你回到了世界地图。');
      return true;
    }

    /** 240495-240499 / 591174：清空护送袭击的 gQuest 指针 var_65(70..73) */
    clearGQuestAmbush() {
      this.setV65(70, 0);
      this.setV65(71, 0);
      this.setV65(72, 0);
      this.setV65(73, 0);
    }

    /**
     * 326316-326410 / 246019-246034：出航 → 进入海图。
     *   原版由 `var_65(250+447) = var_65(850)*100+var_65(20)` 记录出发地，
     *   `world_update` 按该值载入 sea<地图号>（地图 id 47、子图 = 出航城镇号）。
     * @param {number} area 出航城镇的地图号（11 / 36 / 53 / 54 / 93）
     */
    async enterSeaMap(area) {
      if (this.transitioning) return false;
      const a = (area | 0) || 1;
      const S = Elona.Sites;
      if (S && S.mapNames) {
        await S.mapNames();
        if (S.hasMapSync && !S.hasMapSync('sea' + a)) {
          this.log(`海图（sea${a}）尚未提取，无法出航。`);
          return false;
        }
      }
      const homeWorld = (this.getV65(850) | 0) || 4;
      const homeMap = (this.getV65(20) | 0) || a;
      this.setV65(697, homeWorld * 100 + homeMap);   // var_65(250+447) 出航前位置
      this.seaVoyage = { area: a, homeWorld, homeMap };
      this.transitioning = true;
      try {
        this.worldMap = null;
        await this.loadMap('sea' + a);
        // loadMap 依 site 表写出 var_65(20)=47 / var_65(22)=a / var_65(850)=47，
        //   这里再钉一次，避免站点表尚未就绪时落到默认城镇。
        this.setV65(20, 47);
        this.setV65(22, a);
        this.setV65(850, 47);
        this.mef = new Elona.Mef();
        this.resetCharasForMap();
        this.syncCharaCells();
        this.restoreParty();
        if (Elona.Vehicle && Elona.Vehicle.generateSeaEvents) {
          const n = Elona.Vehicle.generateSeaEvents(this);
          if (n) this.log(`海面上出现了 ${n} 处可疑的痕迹。`);
        }
        this.log('船驶出了港口。海面一望无际。');
        if (this.onMapChange) this.onMapChange(this.map);
        return true;
      } catch (e) {
        this.log(`出航失败：${e.message}`);
        this.seaVoyage = null;
        return false;
      } finally {
        this.transitioning = false;
      }
    }

    /**
     * 378449-378451 / 247313-247352：跳帮成功 → 进入船内白刃战。
     *   原版用地图 47 的子图 700（自船）/ 701（敌船）；网页版的海面就是世界地图，
     *   因此直接加载 sea700 / sea701，并把世界坐标记在 shipTrip 里，
     *   敌人全灭或走到边缘时用 leaveShipInterior() 回到海面。
     * @param {number} sub 700 | 701
     */
    async enterShipInterior(sub) {
      if (this.transitioning || this.shipTrip) return false;
      const subId = (sub | 0) === 700 ? 700 : 701;
      const file = subId === 701 ? 'sea701' : 'sea700';
      const S = Elona.Sites;
      if (!S || !S.mapNames) { this.log('船内地图不可用。'); return false; }
      await S.mapNames();
      if (!S.hasMapSync(file)) {
        this.log(`船内地图（${file}）尚未提取，无法进入。`);
        return false;
      }
      this.transitioning = true;
      try {
        const w = this.worldMap || { x: 0, y: 0 };
        this.shipTrip = {
          wx: w.x | 0, wy: w.y | 0,
          wid: (this.getV65(850) | 0) || 4,
          town: (Elona.Towns && this.map && Elona.Towns.isTown && Elona.Towns.isTown(this.map.name))
            ? this.map.name : null,
        };
        this.worldMap = null;
        await this.loadMap(file);
        this.setV65(20, 47);
        this.setV65(22, subId);
        this.dungeonDepth = 0;
        this.questMap = null;
        this.mef = new Elona.Mef();
        this.resetCharasForMap();
        this.syncCharaCells();
        this.restoreParty();
        if (subId === 701) this.spawnPirateCrew();
        this.log(subId === 701
          ? '你跳上了海盗船！甲板上涌来一群海盗。'
          : '你登上了自己的船。');
        if (this.onMapChange) this.onMapChange(this.map);
        return true;
      } catch (e) {
        this.log('进入船内失败：' + e.message);
        this.shipTrip = null;
        return false;
      } finally {
        this.transitioning = false;
      }
    }

    /** 247313-247352：海盗船甲板的固定成员（船长 302 + 三组杂兵），关系 -3。 */
    spawnPirateCrew() {
      const CF = Elona.CharaFactory;
      if (!CF || typeof CF.create !== 'function') return;
      const R = (n) => (this.rng && this.rng.rnd ? this.rng.rnd(n) : 0);
      const place = (c, x, y) => {
        if (!c) return;
        c.x = x; c.y = y;
        c.set(9, -3);            // var_58(9)：敌对
        c.set(69, 0);            // var_58(69)：不主动追击
      };
      const plv = this.player ? Math.max(1, this.player.get(1) | 0) : 1;
      place(CF.create(this, 302, plv, 29, 10), 29, 10);
      const groups = [
        { sp: 442, n: 3 + R(3), lv: 1 },
        { sp: 1086, n: 3 + R(3), lv: 25 },
        { sp: 1086, n: 3 + R(3), lv: 15 },
        { sp: 1087, n: 3 + R(3), lv: 15 },
      ];
      const spots = [[26, 8], [26, 12], [24, 9], [24, 11], [22, 10], [20, 8],
        [20, 12], [18, 10], [16, 9], [16, 11], [14, 10], [12, 9]];
      let si = 0;
      for (const grp of groups) {
        for (let k = 0; k < grp.n && si < spots.length; k++, si++) {
          const s = spots[si];
          place(CF.create(this, grp.sp, grp.lv, s[0], s[1]), s[0], s[1]);
        }
      }
      // 247352：evadd 94（船内白刃战的剧情事件；未编译该脚本时由队列空操作）
      if (this.events && typeof this.events.add === 'function') {
        try { this.events.add(94); } catch (e) { /* noop */ }
      }
    }

    /** 船内还活着的敌对角色数（用于胜利后自动返回海面） */
    shipEnemiesLeft() {
      let n = 0;
      for (const c of (this.charas || [])) {
        if (!c || (c.index | 0) === 0) continue;
        if ((c.get(0) | 0) !== 1) continue;
        if ((c.get(9) | 0) > -1) continue;
        n++;
      }
      return n;
    }

    /** 离开船内 → 回到原来的海面世界坐标（跳帮白刃战的收场） */
    async leaveShipInterior() {
      const t = this.shipTrip;
      if (!t) return false;
      this.shipTrip = null;
      this.setV65(22, 0);
      this.clearGQuestAmbush();
      if (t.town && Elona.Towns && Elona.Towns.isTown(t.town)) {
        await this.travelToTown(t.town);
      }
      this.setV65(850, t.wid | 0 || 4);
      this.worldMap = { x: t.wx | 0, y: t.wy | 0 };
      this.log('你回到了海面上。');
      if (this.onMapChange) this.onMapChange(this.map);
      return true;
    }

    /** 野外地图里还有活着的敌人吗（用于自动收场） */
    encounterEnemiesLeft() {
      if (!this.encounterTrip || !this.charas) return 0;
      let n = 0;
      for (const c of this.charas) {
        if (!c || (c.index | 0) === 0) continue;
        if ((c.get(0) | 0) !== 1) continue;
        if ((c.get(9) | 0) > -1) continue;             // 非敌对（同伴等）
        n++;
      }
      return n;
    }

    /**
     * 0-DG：当前世界地图格上的 site（入口格精确判定）。
     * var_65(850) 是当前所在的世界 id。
     *
     * 0-Y0：删掉「找不到就回退到 4 号世界再找一次」的旧分支 —— 源码 245653
     *   `if ( var_132(30, cnt) != var_65(850) ) { continue }` 明确只认同一世界的
     *   据点。旧分支会让玩家在 44 / 70 世界地图上按坐标踩到北提里斯的城镇，
     *   这正是「所有城镇和固定据点都堆在第一张世界地图上」的直接原因之一。
     */
    siteUnderFoot() {
      const w = this.worldMap;
      if (!w) return null;
      if (!(Elona.Sites && Elona.Sites.ready && Elona.Sites.ready())) return null;
      const cur = (this.getV65(850) | 0) || 4;
      return Elona.Sites.at(cur, w.x, w.y, this);
    }

    /**
     * 0-DG：世界地图上按回车 —— 进入脚下的 site。
     *   城镇（site kind 3）→ travelToTown；正站在出发城镇上 → 直接回城。
     *
     * 0-FC：脚下**没有站点也没有城镇**时 → 进入「野外地图」。
     *   源码 237303-237460：世界地图（var_126(6)==1）按确认键，
     *   `if ( var_503(1) != 15 ) { var_65(20) = 2 }` —— 目标地图 id 2 即「野外」。
     *   野外地图由 240076-240572 的 `if ( var_65(20) == 2 )` 段程序化生成
     *   （34×22，按玩家脚下地形分森/草原/荒野/砂丘/湿原/雪原/水上/平地）。
     * @returns {boolean} 是否消费了按键
     */
    worldEnter() {
      const w = this.worldMap;
      if (!w) return false;
      if (this.transitioning) return true;          // 正在换图，忽略本次输入
      const wid = (this.getV65(850) | 0) || 4;
      const site = this.siteUnderFoot();
      // 0-Y0：跨世界入口（提里斯关所 / 古代庭园 / 乌尔姆·雷宗）按主线进度
      //   解锁后切换世界地图。源码 389328-389332 明确 65(44) ↔ 70、71(70) ↔ 44。
      if (site && Elona.WorldUnlock) {
        const gate = Elona.WorldUnlock.gateFor(wid, site.id | 0);
        if (gate) {
          if (!Elona.WorldUnlock.isUnlocked(this, gate.to)) {
            this.log(Elona.WorldUnlock.lockedMessage(this, gate.to));
            return true;
          }
          this.travelToWorld(gate.to).catch(() => { });
          return true;
        }
      }
      // 0-Y0：var_65(26) = var_132(3, var_65(20))（237616）；城镇 site 的
      //   field 3 全是 3 → 按进入方向 var_65(35) 落到四边缘之一。
      //   pendingEntrance 由 loadMap 一次性消费，读档 / 楼梯 / 传送不受影响。
      const armEntrance = (mapId, mode) => {
        this.pendingEntrance = {
          mode: mode | 0, dir: this.getV65(35) | 0,
          mapId: mapId | 0, sub: this.getV65(22) | 0,
          override: null,   // var_65(60/61) 剧情固定落点，本项目暂无等价来源
        };
      };
      // 0-HM：从世界地图进入地城（ネフィア）时记下世界落点，
      //   出地城 / 上行到地表时要回到世界地图（原版 237429-237435 的
      //   `var_126(6) >= 20` 分支 → `var_65(20) = var_65(850)`）。
      this.dungeonFromWorld = null;
      if (!site) {
        // 0-Y0：只认当前世界的城镇（var_132(30) == var_65(850)）
        const townList = (Elona.Towns && Elona.Towns.ofWorld)
          ? Elona.Towns.ofWorld(wid) : ((Elona.Towns && Elona.Towns.LIST) || []);
        const town = townList.find((t) => t.wx === w.x && t.wy === w.y);
        // 0-FC：空白格 → 野外地图（原版 var_65(20)=2）
        if (!town) { this.enterWilderness(); return true; }
        this.worldMap = null;
        if (this.map && this.map.name === town.name) { this.log(`你回到了 ${this.townName(town)}。`); return true; }
        armEntrance(town.id, 3);
        this.travelToTown(town.name);
        return true;
      }
      const cur = Elona.Towns && Elona.Towns.byId(site.id);
      const kind = site.fields ? (site.fields[0] | 0) : 0;
      const siteType = site.fields ? (site.fields[16] | 0) : 0;
      if (!cur && ((kind >= 20 && kind <= 27) || siteType === 74)) {
        this.dungeonFromWorld = { x: w.x | 0, y: w.y | 0, worldId: wid };
      }
      this.worldMap = null;                          // 进入 site = 离开世界地图
      if (cur && this.map && this.map.name === cur.name) {   // 就是当前所在地
        // 0-Z3：出城（enterWorldMap）不清城镇地图对象（项目结构差异，原版会释放），
        //   但再进城必须与原版同口径 —— 按 var_65(35) 重新落四边缘，
        //   而不是把玩家留在出城前的旧位置。复现：出城 → 上移一格 → 下移回城格
        //   → 回车，var_65(35) 已更新为 0（向下），应落上边缘。
        const e = (Elona.Entrance && typeof Elona.Entrance.place === 'function')
          ? Elona.Entrance.place(this, this.map, {
            mode: site.fields ? (site.fields[3] | 0) : 3,
            dir: this.getV65(35) | 0,
            mapId: site.id | 0, sub: this.getV65(22) | 0,
            override: null,
          }) : null;
        if (e) {
          this.player.x = e.x;
          this.player.y = e.y;
          this.player.set(A.MAP, 0);
          if (this.syncCharaCells) this.syncCharaCells();
        }
        // 0-Z3：原版再进城会重载地图并跑旅行结算（248724）；本项目保留城镇
        //   地图对象不重建，但结算必须补上，否则绕行回城不吃 300 里经验。
        if (Elona.Travel) {
          try { Elona.Travel.onEnterMap(this, this.getV65(19) | 0); } catch (e2) { /* 结算失败不影响进城 */ }
        }
        this.log(`你回到了 ${this.townName(cur)}。`);
        return true;
      }
      armEntrance(site.id, site.fields ? (site.fields[3] | 0) : 0);
      this.enterSite(site);
      return true;
    }

    /**
     * 0-FC：进入野外地图（map id 2）。
     *   地形取玩家当前所在的世界地图格子的图块 id（源码 var_65(62)，343586 赋值）。
     * @returns {Promise<boolean>}
     */
    async enterWilderness() {
      if (this.transitioning || !Elona.WildMap) return false;
      const w = this.worldMap;
      // 玩家脚下的图块 id（世界地图的 cell[0]）
      let tileId = 0;
      if (w && Elona.WorldMap && typeof Elona.WorldMap.tileAt === 'function') {
        tileId = Elona.WorldMap.tileAt(w.x, w.y) | 0;
      }
      const wid = (this.getV65(850) | 0) || 4;
      const level = Math.max(1, this.getV65(189) | 0 || this.player.level | 0 || 1);
      const built = Elona.WildMap.build(this, { tileId, level, worldId: wid });
      if (!built) return false;

      this.transitioning = true;
      try {
        if (!this.tileAttrs) this.tileAttrs = (await Elona.Data.tileAttributes()).tilesets;
        if (!Elona.ItemDB.data) await this.loadAllTables();
        // 记录进入前的位置，便于从野外返回世界地图
        this.wildTrip = {
          wx: w ? w.x : 0, wy: w ? w.y : 0, worldId: wid,
          town: this.map ? this.map.name : null,
        };
        this.worldMap = null;
        this.applyWildernessMap(built, level);
        this.restoreParty();

        // 0-FC：野外地图没有出口楼梯 —— 原版 343336-343419 是「走到地图边缘再往外走」离图，
        //   由 movePlayer 的越界分支处理（confirmLeaveMap → leaveWilderness）。

        if (this.onMapChange) this.onMapChange(this.map);
        this.log(`你走进了${built.name}。`);
        return true;
      } catch (e) {
        this.log('进入野外失败：' + e.message);
        this.wildTrip = null;
        return false;
      } finally {
        this.transitioning = false;
      }
    }

    /**
     * 240205-240310 / 237623-237626：从海图「潜入海底」。
     *   原版在海域按确认键进入 map 2，世界 id 47 时地形分支变成「海底」，
     *   并按当前海域撒帆立贝 / 文蛤 / 帝王蟹 / 海螺等特产。
     */
    async enterSeabed() {
      if (this.transitioning || !Elona.WildMap) return false;
      if ((this.getV65(850) | 0) !== 47 || (this.getV65(20) | 0) !== 47) return false;
      const area = ((this.getV65(697) | 0) % 100) || (this.seaVoyage && this.seaVoyage.area) || 11;
      const level = Math.max(1, (this.getV65(189) | 0) || (this.player.level | 0) || 1);
      const built = Elona.WildMap.build(this, {
        tileId: 0, level, worldId: 47, terrain: 'seabed', seaArea: area,
      });
      if (!built) return false;
      this.transitioning = true;
      try {
        if (!this.tileAttrs) this.tileAttrs = (await Elona.Data.tileAttributes()).tilesets;
        if (!Elona.ItemDB.data) await this.loadAllTables();
        this.wildTrip = {
          wx: this.player.x | 0, wy: this.player.y | 0,
          worldId: 47, town: this.map ? this.map.name : null,
          fromSea: true, seaArea: area, seaMef: this.mef,
        };
        this.applyWildernessMap(built, level);
        this.restoreParty();
        if (this.onMapChange) this.onMapChange(this.map);
        this.log('你从船上跳入海中，潜到了海底。');
        return true;
      } catch (e) {
        this.log(`潜水失败：${e.message}`);
        this.wildTrip = null;
        return false;
      } finally {
        this.transitioning = false;
      }
    }

    /**
     * 0-FC：把 WildMap.build 的结果装载成当前地图。
     *   世界地图按回车进入野外（enterWilderness）与世界地图遭遇（startWorldEncounter）
     *   共用同一套地形/物品/怪物，保证「袭击事件进入的地图」与手动进入的野外一致。
     * @param {object} built Elona.WildMap.build(...) 的返回值
     * @param {number} level 生成等级
     */
    applyWildernessMap(built, level) {
      // 0-S0：野外（2 号）是非持久图，但**进来之前**那张图可能是持久城镇，
      //   要先按 `*label_2461` 把它的地面物品存进 mapGround，否则回城时找不到快照。
      this.stashPersistMapLive();
      this.cleanupMapTempCharas();
      this.stashGroundItems();
      this.map = new Elona.GameMap(built.json, this.tileAttrs);
      this.mef = new Elona.Mef();
      this.groundItems = [];
      this.resetCharasForMap();
      this.player.x = built.entry.x; this.player.y = built.entry.y;
      this.syncCharaCells();

      // 地面物品（随机落点）
      for (const it of built.items) {
        const spot = this.wildFloorCell(built.json.width, built.json.height, built.entry, built.exit);
        if (!spot) continue;
        const item = Elona.ItemDB.create(this, {
          itemId: it.id === undefined ? -1 : it.id,
          t638: it.t638 || 0,
          t639: it.t639 || 0,
          level: level,
          container: -1,
        });
        if (!item) continue;
        item.f[5] = spot.x; item.f[6] = spot.y;
        item.f[21] = it.noOwner ? 0 : 1;   // 海底 var_639 那一组源码不写 var_99(21)
        // 240246-240280：地域特产按 rnd(4) 加价值与重量
        if (it.valueAdd) item.f[1] = (item.f[1] | 0) + (it.valueAdd | 0);
        if (it.weightAdd) item.f[7] = (item.f[7] | 0) + (it.weightAdd | 0);
        // 0-R0 / A519：生成路径同样受 400 地面槽限制
        if (this.pushGroundItem(item)) this.refreshGroundCell(spot.x, spot.y);
      }
      // 怪物
      for (const m of built.monsters) {
        const spot = this.wildFloorCell(built.json.width, built.json.height, built.entry, built.exit);
        if (!spot) continue;
        try {
          const c = Elona.CharaFactory.create(this, m.id, m.level, spot.x, spot.y);
          if (c) { c.set(9, -3); c.set(69, -3); }
        } catch (_) { /* 单只失败不影响地图 */ }
      }
      this.syncCharaCells();

      this.setV65(20, Elona.WildMap.WORLD_MAP);   // var_65(20) = 2（野外）
      this.setV65(22, 1);
      this.dungeonDepth = 0;
      this.questMap = null;
    }

    /**
     * 0-Z★：进入**同一个 site 的子图**（87 研讨班教室 / 96 拉斯基利斯谷各段）。
     *   源码 237258-237279 只改 `var_65(22)`，随后重跑 map_init 载入同一 site 的
     *   另一张 map_initcustom 文件（mapfile() 按 var_65(22) 决定文件名）。
     *   这里 loadMap 新文件后把 (var_65(20), var_65(22)) 覆写回去 —— 子图没有
     *   静态 id 注册（map_ids.json 只有 ras0/semi1），loadMap 自己的推断会写错。
     */
    async enterSiteSubMap(siteId, sub) {
      if (this.transitioning) return false;
      const S = Elona.Sites;
      const sid = siteId | 0, s = sub | 0;
      if (!S || s < 1) return false;
      const file = S.fileOf(sid, s);
      if (!file) return false;
      await S.mapNames();
      if (!S.hasMapSync(file)) {
        this.log(`这个区域（${file}）尚未提取，无法进入。`);
        return false;
      }
      this.transitioning = true;
      try {
        if (!this.tileAttrs) this.tileAttrs = (await Elona.Data.tileAttributes()).tilesets;
        await this.stashPersistMapLive();
        this.worldMap = null;
        await this.loadMap(file);
        this.setV65(20, sid);
        this.setV65(22, s);
        this.pendingSite = sid;
        this.dungeonDepth = 0;
        // 换子图 = 全新场景（原版 map_init 会重建 NPC 与地形）
        this.resetCharasForMap();
        const restored = PERSIST_MAP_IDS.has(sid)
          ? await this.restorePersistMapLive(sid, s)
          : false;
        if (!restored) {
          this.mef = new Elona.Mef();
          this.spawnMapInitNpcs(sid);
          // 0-Z9z：阿穆尔暗笼 74 的分叉楼梯（每层随机两条下一层之一）
          if (sid === 74) this.applySite74Stairs(s);
        }
        this.syncCharaCells();
        this.restoreParty();
      } finally {
        this.transitioning = false;
      }
      return true;
    }

    /**
     * 0-Z★：固定 site 的上行楼梯走出地图 —— 回到世界地图的原入口格。
     *   原版 237429-237435：离开时 `var_65(20) = var_65(850)`（回到所属世界区域）。
     */
    async leaveFixedSite() {
      if (this.transitioning) return false;
      this.transitioning = true;
      try {
        await this.stashPersistMapLive();
        const ret = this.siteReturn || null;
        const wid = (ret && ret.worldId) || (this.getV65(850) | 0) || 4;
        this.siteReturn = null;
        this.pendingSite = 0;
        this.setV65(20, 0);
        this.setV65(22, 0);
        this.dungeonDepth = 0;
        if (Elona.WorldMap && typeof Elona.WorldMap.load === 'function') await Elona.WorldMap.load(wid);
        if (Elona.Sites) { await Elona.Sites.load(); Elona.Sites.bindGame(this); }
        if (Elona.RandDungeon) Elona.RandDungeon.onEnterWorld(this, wid);
        if (Elona.Sites && Elona.Sites.buildWorldFeats) Elona.Sites.buildWorldFeats(this, wid);
        this.setV65(850, wid);
        const wx = ret ? (ret.x | 0) : (this.getV65(5) | 0);
        const wy = ret ? (ret.y | 0) : (this.getV65(6) | 0);
        this.worldMap = { x: wx, y: wy };
        this.setV65(5, wx);
        this.setV65(6, wy);
        if (this.onMapChange) this.onMapChange(this.map);
      } finally {
        this.transitioning = false;
      }
      return true;
    }

    /** 0-FC：从野外地图返回世界地图（走到地图边缘继续前进时调用，原版 343336-343419） */
    async leaveWilderness() {
      const trip = this.wildTrip;
      if (!trip) return false;
      if (this.transitioning) return true;
      this.transitioning = true;
      try {
        const trip0 = this.wildTrip;
        this.wildTrip = null;
        this.setV65(20, 0);
        this.setV65(22, 0);
        this.dungeonDepth = 0;
        // 240205 / 237623：从海底回来是回到**海面**（map 47），不是大陆世界地图。
        if (trip0.fromSea) {
          const area = trip0.seaArea | 0;
          await this.loadMap('sea' + area);
          this.setV65(20, 47); this.setV65(22, area); this.setV65(850, 47);
          this.player.x = trip0.wx | 0; this.player.y = trip0.wy | 0;
          this.syncCharaCells();
          this.mef = trip0.seaMef || new Elona.Mef();
          this.log('你浮出水面，回到了船上。');
          if (this.onMapChange) this.onMapChange(this.map);
          return true;
        }
        // A49：按 var_65(850) 载入对应世界地图（野外可能属于非北ティリス的世界）
        const wid = (this.getV65(850) | 0) || trip.worldId || 4;
        if (Elona.WorldMap && typeof Elona.WorldMap.load === 'function') await Elona.WorldMap.load(wid);
        if (Elona.Sites) { await Elona.Sites.load(); Elona.Sites.bindGame(this); }
        // 0-FA：*label_2469 / *label_2470 —— 回到大地图时刷新随机地城入口
        if (Elona.RandDungeon) {
          Elona.RandDungeon.onEnterWorld(this, wid);
        }
        this.worldMap = { x: trip.wx | 0, y: trip.wy | 0 };
        this.log('你回到了世界地图。');
        return true;
      } finally {
        this.transitioning = false;
      }
    }

    /**
     * 0-FC：在野外 / 委托地图上朝地图外走时的离开确认。
     *   原版 343362-343416：`「<var_494(0)>」を去る？` → y/n；
     *   委托地图额外警告（343367-343385）：
     *     - 1006 收获 / 1009 音乐会 / 1013 撤除陷阱 →「注意！現在のクエストは現時点で終了となる。」
     *     - 其余未完成委托 →「注意！現在のクエストは失敗に終わってしまう。」
     *   确认后：野外 → 世界地图原坐标（237463-237465 的 `var_65(20) = var_65(850)`）；
     *   委托地图 → 委托城镇（237483 的 `var_65(20) = var_65(66)`）。
     */
    confirmLeaveMap() {
      if (this._leavePrompt) return;                 // 确认窗已弹出，忽略连按
      const isWild = !!this.wildTrip;
      const qm = this.questMap;
      const P = Elona.Panels;
      let title;
      if (isWild) {
        title = '离开这片野外吗？';
      } else {
        const tname = (Elona.Quest && Elona.Quest.TYPE_NAMES && qm)
          ? (Elona.Quest.TYPE_NAMES[qm.type] || '委托') : '委托';
        const q = qm ? ((Elona.Quest.activeQuests(this) || []).find((x) => x.id === qm.questId)) : null;
        const finished = !!(q && q.status === 3);
        title = `离开这个${tname}现场吗？`;
        if (q && !finished) {
          title += (qm.type === 1006 || qm.type === 1009 || qm.type === 1013)
            ? '（注意：委托将在此结束）'
            : '（注意：委托将被判定为失败）';
        }
      }
      if (!P || !P.openConfirm) {                    // 无 UI（测试环境）→ 直接离开
        if (isWild) this.leaveWilderness(); else this.abandonQuestMap();
        return;
      }
      this._leavePrompt = true;
      P.openConfirm(title, (yes) => {
        this._leavePrompt = false;
        if (!yes) return;
        if (isWild) this.leaveWilderness();
        else this.abandonQuestMap();
      }, { yes: '离开', no: '留下' });
    }

    /**
     * 0-FC：离开未完成的委托地图 = 放弃委托（原版 343394-343411）。
     *   1006 / 1009 / 1013 结束本次委托（343394-343400 的 `var_65(801)=0` / `var_65(84)=0`）；
     *   其余类型走失败结算（343376-343385「任务将失败」）。
     */
    async abandonQuestMap() {
      const qm = this.questMap;
      if (!qm) return;
      const q = (Elona.Quest && Elona.Quest.activeQuests)
        ? (Elona.Quest.activeQuests(this) || []).find((x) => x.id === qm.questId)
        : null;
      // 343376-343411：歼灭委托离开时只是警告「会失败」，并不立刻调用失败结算；
      // var_65(60/61) 保存落点后 goto *label_2459 回城。本项目按一次性地图处理：
      // 离图即销毁整张图，可以从入口再次进入，但会重新生成（不保留进度）。
      const timed = qm && (qm.type === 1006 || qm.type === 1009 || qm.type === 1013);
      if (timed && q && q.status === 1 && Elona.Quest.fail) {
        Elona.Quest.fail(this, q);
        this.log('委托结束了……');
      } else if (q && q.status === 1) {
        this.log('你暂时离开了委托现场。');
      }
      await this.leaveQuestMap();
    }

    /**
     * 进入世界地图上的 site。
     *   城镇（kind 3）→ travelToTown（会重建 NPC）
     *   地产/固定地图（kind 5 / 31 / 101..105 等）→ 直接加载对应地图文件
     *   ネフィア（kind 20..27）→ 随机迷宫（enterDungeon，与 *label_2475 同类）
     */
    /**
     * 0-FE：进入农田（var_132(16) == 103 / crop_1）时的地图刷新。
     *   249018-249042 堆肥箱转化（每次只转化一个）+ 按栽培等级触发野兽灾害。
     */
    onEnterFarmMap() {
      const F = Elona.Farm;
      if (!F || !this.map || !this.player) return;
      if (F.mapType(this) !== 103) return;
      F.compostTick(this);
      // 249205-249339：minor 更新 —— 作物按经过天数成长（农田 ×2）＋ 害獣啃食
      //   与源码同序：堆肥箱（249018）→ 作物刷新（249205）→ 野兽灾害（249293）。
      const gr = F.refreshOnEnter(this);
      if (gr && gr.eaten > 0) this.log(`有 ${gr.eaten} 株作物被野兽啃掉了。`);
      // 0-FE/0-FF：野兽灾害属于 `renew_major`（*label_2467），农田的间隔是 120 小时
      //   （249265-249267 `var_126(3) = now + 120`），所以只在「距上次刷新满 5 天」时掷一次，
      //   否则反复进出农田就能刷神器之种。
      const key = 'farm:' + (this.getV65(20) | 0);
      if (!F.renewDue(this, key)) return;
      if (F.raidChance(this)) F.beastRaid(this);
    }

    async enterSite(site) {
      if (!site || this.transitioning) return false;
      const S = Elona.Sites;
      const kind = site.fields[0] | 0;
      // 0-DF：优先显示日文名（原版 mapname(id) 的输出），缺失时退回英文
      const nameZh = (S && S.nameOf(site.id, 'ch')) || '';
      const nameEn = (S && S.nameOf(site.id)) || ('site ' + site.id);
      const siteLabel = nameZh || nameEn;
      const wasWorldMap = !!this.worldMap;
      if (!wasWorldMap) this.stashPersistMapLive();
      // 0-Z★：记下从世界地图进来的入口格 —— 固定 site 的上行楼梯（leaveFixedSite）
      //   要按 237429-237435 `var_65(20) = var_65(850)` 回到这里。
      if (wasWorldMap) {
        this.siteReturn = {
          worldId: this.getV65(850) | 0,
          x: this.worldMap.x | 0,
          y: this.worldMap.y | 0,
        };
      }
      this.worldMap = null;

      if (kind === 3) {
        const town = Elona.Towns && Elona.Towns.byId(site.id);
        if (town) { await this.travelToTown(town.name); return true; }
      }

      // 0-FS：自宅 —— site 7（kind 5）。map_init 238842 用家的等级决定地图文件
      //   （home0..home6），与「女仆宅邸 61 / 避难所 30」这类固定 kind 5 据点区分开。
      if ((site.id | 0) === 7 || (site.player && (site.type | 0) === 7)) {
        if (!Elona.Home) return false;
        const ok = await Elona.Home.enter(this, 1);
        if (ok) this.log(`你进入了${siteLabel}。`);
        return ok;
      }

      // 0-Z9z：魂之限（site 74 / 阿穆尔暗笼）已改为**原版 60 层固定图**
      //   （242665-243608：1 层 3haka / 2 层 3haka2 / 之后 meiq10G·11G·12G·16G），
      //   由 SITE_SUBMAP_IDS + sites.fileOf(74, sub) 处理，不再走随机地城。

      // 0-Z95：塞尔塔火山 78 虽然是 kind 20，但它是 160/161 两层固定图
      //   （244356-244369 `map_initcustom "kazan"/"kazan2"`），必须走下面的
      //   固定图分支，不能当成随机地城 —— 否则创焰龙 659 永远不会出现。
      if (kind >= 20 && kind <= 27 && (site.id | 0) !== 78 && (site.id | 0) !== 74) {
        // 237321-237331：金字塔（37）需要招待状（var_65(250+212) != 0）才可进入
        if ((site.id | 0) === 37 && (this.getV65(250 + 212) | 0) === 0) {
          if (wasWorldMap && this.siteReturn) {
            this.worldMap = { x: this.siteReturn.x, y: this.siteReturn.y };
            this.siteReturn = null;
          }
          this.log('你没有前往金字塔的招待状。');
          return false;
        }
        // 0-FA：*label_2462 `map_init`（237835-237842）把层数钳制在
        //   [var_132(17) 入口危险度, var_132(10) 最深层]，网页版此前固定从第 1 层起。
        const start = Math.max(1, (S && S.minLevel(site.id)) || 1);
        const bottom = Math.max(start, (S && S.maxLevel(site.id)) || (start + 2));
        this.dungeonFloors = {};
        this._floorKey = null;
        this.dungeonSiteId = site.id | 0;
        this.dungeonMinDepth = start;
        this.dungeonMaxDepth = bottom;
        this.dungeonCleared = (site.fields[20] | 0) === -1;
        this.dungeonAwake = (site.fields[32] | 0) !== 0;
        // 0-FB：kind（20..27）决定怪物种族分布与挖墙掉落表；type 8 才是随机地城
        this.dungeonKind = kind | 0;
        this.isRandomDungeon = (site.fields[16] | 0) === 8;
        this.dungeonMedalSeed = 0;
        this.dungeonCoreSeed = 0;
        // var_132(6)：该地城的最深到达层数（觉醒之宝玉 359904 要求为 0 才可活性化）
        if (site.dyn) site.fields[6] = Math.max(site.fields[6] | 0, start);
        const p = this.player;
        if (!this.townSnapshot) {
          this.townSnapshot = {
            map: this.map ? this.map.name : 'vernis', x: p.x, y: p.y,
            charas: this.charas.slice(), items: this.groundItems.slice(),
          };
        }
        // 0-Z35：原版换图时 `var_65(20) = var_65(64)` 发生在 map_init **之前**
        //   （237493-237565），剧情链与楼层生成都要读新地图 id；旧实现先 enterDungeon
        //   再写 var_65(20)，导致 map 3/49/76 的剧情规则在进层时读到的是上一张地图。
        this.setV65(20, site.id | 0);
        await this.enterDungeon(start, false, { fromEntrance: true });
        this.setV65(20, site.id | 0);
        this.log(`你进入了${siteLabel}。入口的危险度是 ${start} 层相当，最深层 ${bottom} 层。`);
        return true;
      }

      // 玩家建筑（0-CY）：地图取自建筑对应的固定地图 id（var_132(15)）
      // 0-DB：原版按 **site 类型**（var_132(16)）决定 map_initcustom 的文件名（238053-238145），
      // 之前误用 Sites.fileOf(151) → 落到 _default('vernis')，导致「进自己的博物馆却进了 Vernis」。
      // 0-Z★：同一 site 有多张子图时（87 / 96），从世界地图进来一律是主图 sub 1 ——
      //   此时 var_65(22) 还是上一个地图残留的值（城镇支线可能留下 3、4），
      //   直接用会把玩家丢进 ras03 / 教室。源码进 site 时 `var_65(22) = 1`。
      const entrySub = SITE_SUBMAP_IDS.has(site.id | 0)
        ? (SITE_ENTRY_FLOOR[site.id | 0] || 1)
        : this.getV65(22);
      const file = (site.player && site.map)
        ? ((S && S.estateFile(site.type)) || (S ? S.fileOf(site.map) : 'vernis'))
        : (S ? S.fileOf(site.id, entrySub) : 'vernis');
      await S.mapNames();
      if (!S.hasMapSync(file)) {
        this.log(`${siteLabel} 的地图（${file}）尚未提取，无法进入。`);
        return false;
      }
      this.pendingSite = site.id | 0;
      // 0-Z83：这条分支原先没有置 transitioning，loadMap 的 await 窗口里
      // 渲染循环会拿旧 game.map 画出上一张地图（见 main.js:62 的门控）。
      this.transitioning = true;
      try {
        await this.loadMap(file);
      } finally {
        this.transitioning = false;
      }
      this.setV65(20, site.id | 0);
      // 0-Z95：多子图 site 的 var_65(22) 必须是**入口层**（78 → 160、83 → 140），
      //   不能一律写 1，否则上下楼会算到不存在的层。
      this.setV65(22, entrySub);
      this.dungeonDepth = 0;
      // 换图 = 全新地图，角色池清空（原版 relocate_chara 的效果）
      this.resetCharasForMap();
      const isPersistSite = !site.player && PERSIST_MAP_IDS.has(site.id | 0) && (site.id | 0) !== 7;
      const restoredPersist = isPersistSite
        ? await this.restorePersistMapLive(site.id | 0, 1)
        : false;
      if (!restoredPersist) {
        this.mef = new Elona.Mef();
        // A49：map_init 里不走城镇表的固定 NPC（拉娜的诺恩 / 中央神殿的守卫）
        this.spawnMapInitNpcs(site.id);
        // 0-Z9z：阿穆尔暗笼 74 的分叉楼梯
        if ((site.id | 0) === 74) this.applySite74Stairs(entrySub);
        // 0-Z95：塞尔塔火山 78 的角色直接写在 .obj 里（kind==1），不像其它
        //   固定图由 map_init 的 `characreate` 摆放 —— loadMap 只处理地形与
        //   地面物品，这里按 objects 补出角色。创焰龙『凡赛斯达』659 就在
        //   kazan2 的 (8,6)；等级按当前层数（源码 `calcobjlv(var_65(22))`）。
        if (file === 'kazan' || file === 'kazan2') {
          let slot = 57;
          const flv = Math.max(1, this.getV65(22) | 0);
          for (const o of (this.map.objects || [])) {
            if (!o || (o[4] | 0) !== 1) continue;
            try {
              const c = Elona.CharaFactory.create(this, o[0] | 0, flv, o[1] | 0, o[2] | 0, { index: slot++ });
              if (c) { c.set(9, -3); c.set(69, -3); }
            } catch (_) { /* 单只失败不影响地图 */ }
          }
          if (Elona.QuestCheck && Elona.QuestCheck.putTarget) Elona.QuestCheck.putTarget(this);
        }
      }
      this.syncCharaCells();
      this.restoreParty();            // 0-DG：同伴随行
      // 245601-245609：道场（地图 67）生成师范；寄放者显隐已由 restoreParty 处理
      if (!restoredPersist && Elona.School) Elona.School.onMapEnter(this);
      // 0-DB：建筑内部布置（家具 / 容量）与访客生成（238053-238145 / 236834-236875）
      //   注意：必须在 onEnterFarmMap() 之前还原 site.stock / site.feats，
      //   否则堆肥箱里的物品和农田里的作物还没还原，compostTick / 成长刷新都看不到。
      if (site.player && Elona.Property) {
        // 0-ZB2：恢复该地产自定义的图块组、门样式与装修铺砖（源码 var_132(4)/(18) 与 var_704）
        if (site.tileset !== undefined) this.map.tileset = site.tileset | 0;
        else if (site.fields && site.fields[4] !== undefined) this.map.tileset = site.fields[4] | 0;
        if (site.fields && (site.fields[18] | 0) > 0 && this.map.header) {
          this.map.header[12] = site.fields[18] | 0;
        }
        if (Elona.Home && Elona.Home.applyTiles) {
          Elona.Home.applyTiles(this, 'site:' + (site.id | 0));
        }
        // 0-EA：店内货物/金库的钱要留在原地（首次进图才摆家具）
        const init = Elona.Property.enterStock(this, site);
        // 238053-238100：var_126(18) = 该地产的陈列上限（店 10 / 田 80 / 仓库 200 …），
        //   放下限判定（dropItem）与收款机「店を拡張」都读它。
        if (site.capacity != null && this.map && this.map.header) {
          this.map.header[18] = site.capacity | 0;
        }
        if (init && init.ok) {
          // 源码进图时 `repeat 5 : gosub *label_2458`（248643-248647）
          let total = 0;
          for (let i = 0; i < 5; i++) {
            const vs = Elona.Property.spawnVisitors(this, site);
            total += (vs && vs.spawned) || 0;
          }
          if (total > 0) this.log(`${siteLabel} 里有 ${total} 位客人。`);
        }
      }
      this.onEnterFarmMap();           // 0-FE：农田刷新（堆肥箱 / 野兽灾害）
      this.checkStoryEvents();         // 0-DG：进图剧情
      this.log(`你进入了${siteLabel}。`);
      if (this.onMapChange) this.onMapChange(this.map);
      return true;
    }

    /**
     * 0-GO / 604021-604026：启动归航 / 船出倒计时（var_65(63)）。
     * 原版由归还卷轴、法术 428 与世界地图的船出写入；本项目 spell.js 428
     * 仍保留「立即归返」的既有行为，这里提供延迟归返入口，倒计时由
     * endTurn 里的 TurnCycle.worldReturn 逐回合递减并做阻止判定。
     */
    startReturnTravel(turns, destination) {
      if (!Elona.TurnCycle) return { ok: false };
      return Elona.TurnCycle.startReturn(this, turns === undefined ? 3 : turns, destination);
    }

    /** 归返（法术 428）：地下时回到进入前的城镇；否则加载归返地图（缺省 vernis）。 */
    returnToTown() {
      if (this.questMap) {
        this.leaveQuestMap();
        return { ok: true, map: 'town' };
      }
      if (this.dungeonDepth > 0) {
        this.leaveDungeon();
        this.endTurn();
        return { ok: true, map: 'town' };
      }
      const name = this.pendingMap || this.returnMap || 'vernis';
      this.pendingMap = null;
      this.loadMap(name).then(() => {
        this.log(`你归返到了 ${this.map.name}。`);
        if (this.onMapChange) this.onMapChange(this.map);
      }).catch((e) => this.log('归返失败：' + e.message));
      this.endTurn();
      return { ok: true, map: name };
    }

    // ---------- 物品使用 / 装备 ----------

    /**
     * 装备/卸下背包物品（*label_2980 / *label_2981）。
     * 已装备 → 卸下；未装备 → 放入第一个匹配空槽。
     */
    equipFromInventory(idx) {
      const p = this.player;
      const it = p.inv && p.inv[idx];
      if (!it || (it.f[0] | 0) <= 0) { this.log('没有这件物品。'); return { ok: false, reason: 'no-item' }; }
      if (it.eqSlot >= 0) {
        Elona.ItemDB.unequipItem(p, idx);
        this.log(`卸下了 ${Elona.ItemDB.name(it.id)}。`);
      } else {
        // 595523-595543：feat 161（妖精「无法装备 2s 以上的物品」）
        //   `if ( var_97(161) != 0 ) { if ( var_99(7, var_579) > 2000 ) 拒绝 }`
        if (Elona.Feat && (Elona.Feat.get(p, 161) | 0) !== 0 && (it.f[7] | 0) > 2000) {
          this.log('那太重了，装备不了。');
          return { ok: false, reason: 'too-heavy' };
        }
        if (!Elona.ItemDB.equipLocById(it.id)) {
          this.log('这件物品不能装备。');
          return { ok: false, reason: 'not-equipable' };
        }
        const n = Elona.ItemDB.equipSlot(p, idx);
        if (n < 0) { this.log('没有合适的空装备槽。'); return { ok: false, reason: 'no-slot' }; }
        this.log(`装备了 ${Elona.ItemDB.name(it.id)}。`);
      }
      if (Elona.Stats) {
        // 0-HZ：装备变化 → 完整 *label_2174 重算（先复位再叠加，避免附魔技能累加）
        if (Elona.Stats.recalcStats) Elona.Stats.recalcStats(p, this);
        else {
          Elona.Stats.applyEquipment(p, this);
          Elona.Stats.applySkillCorrections(p, this);
          Elona.Stats.refreshSpeed(p, this);
        }
      }
      if (Elona.Feat) Elona.Feat.applyWeight(p, this);
      this.endTurn();
      return { ok: true, eqSlot: it.eqSlot };
    }

    /**
     * 使用一件道具 —— ItemUse（*label_2953/2955）+ *label_2947/2948 专例的入口。
     * @param {number} idx 背包下标
     * @param {number} [modeHint] 13=使用/读 14=吃 15=饮
     */
    /**
     * 348762-348764：把药水倒在自己身上。
     * 源码在这里只是 `var_2518 = 100; goto *label_2975` —— 与「对自己投掷」是同一条例程，
     * 所以这里也直接复用 `Throw.throwItem(..., { selfPour: true })`：
     *   · 340846-340864 播「X は Y を浴びた」而不是「投げた」
     *   · 341041 自泼时不播「命中した」
     *   · 341051 淋湿 25 回合（一般药水不在 NO_WET 排除列表里）
     *   · 341227-341237 命中自己 → `gosub *label_0598` 施加效果 + 士气 +5
     *   · 340904 消耗 1 个、340869 贴图 354 的瓶子瓶塞 +1
     * 命中自己后源码直接 `goto *label_4358`，所以**不会**在脚下留下水渍。
     */
    pourOnSelf(idx) {
      const p = this.player;
      const it = p.inv && p.inv[idx];
      if (!it || (it.f[0] | 0) <= 0) { this.log('没有这件物品。'); return { ok: false, reason: 'no-item' }; }
      const nm = Elona.ItemDB ? Elona.ItemDB.name(it.id) : `#${it.id}`;
      const r = Elona.Throw.throwItem(this, p, idx, p.x, p.y, { selfPour: true });
      this.playSndList(r && r.sounds);
      if (!r.ok) {
        this.log(r.reason === 'blocked' ? '那里倒不下去。' : '没法使用。');
        return r;
      }
      // 340864「X は Y を自分にかけた。」
      this.log(`你把 ${nm} 倒在了自己身上。`);
      for (const a of (r.anims || [])) this.playCharaAnim(a);
      for (const m of (r.messages || [])) this.log(m);
      this.endTurn();
      return r;
    }

    useItem(idx, modeHint, opts) {
      const p = this.player;
      const it = p.inv && p.inv[idx];
      if (!it || (it.f[0] | 0) <= 0) { this.log('没有这件物品。'); return { ok: false, reason: 'no-item' }; }
      // 0-FX：var_58(140)!=0 期间不能做新动作（原版 label_2844 会先问「要中断吗」）
      if ((p.get(140) | 0) !== 0) {
        const nm = Elona.Actions ? Elona.Actions.rowactName(p.get(140) | 0) : '行动';
        this.log(`你正在${nm}，先做完再说。`);
        return { ok: false, reason: 'busy' };
      }
      if (it.eqSlot >= 0) { this.log('装备中的物品不能使用。'); return { ok: false, reason: 'equipped' }; }

      // 344924-345507 *label_2998/3000：打开有内容的物品（新年红包 752 / 猫窝 744 /
      //   卡包 784 / 白金币袋 1105 …）。giftpack.js 早已实现，但 useItem 没有分派入口。
      if (Elona.GiftPack && Elona.GiftPack.has && Elona.GiftPack.has(it.id | 0)) {
        const r = Elona.GiftPack.open(this, p, it);
        for (const m of (r && r.messages) || []) this.log(m);
        this.endTurn();
        return { ok: !!(r && r.ok), action: 'gift-pack', result: r };
      }

      // 井 / 圣井 / 马桶：背包里的井用「使用」动作喝水（原版 *label_2954）。
      //   地面上的井由 useGroundItem 直接调用 Well.drink，不进背包。
      if (Elona.Well && Elona.Well.isWellItem(it.id | 0)) {
        const wr = Elona.Well.drink(this, it);
        for (const m of (wr.messages || [])) this.log(m);
        if (wr.requestWish && Elona.Panels && Elona.Panels.openWish) {
          Elona.Panels.openWish(this);
        }
        this.endTurn();
        return { ok: true, action: 'well-drink', requestWish: !!wr.requestWish, result: wr };
      }

      // 0-Z47 / 源码 357248-357266：强化星维（item 1252）喂给活武器 +75 经验。
      if ((it.id | 0) === 1252 && Elona.LivingWeapon) {
        const inv = p.inv || [];
        let target = null;
        // 0-Z48：优先用调用方指定的目标（UI 物品选择窗 *label_2824 传来的槽号/实例）
        const want = opts && opts.target;
        if (typeof want === 'number') target = inv[want | 0] || null;
        else if (want && want.f) target = want;
        if (target && (!Elona.LivingWeapon.isAlive(target)
          || Elona.LivingWeapon.level(target) >= Elona.LivingWeapon.MAX_LEVEL)) target = null;
        // 未指定目标时收集候选：多个则交给 UI 选择（源码 *label_2824 的喂养目标窗）
        if (!target) {
          const cand = [];
          for (let i = 0; i < inv.length; i++) {
            const c = inv[i];
            if (Elona.LivingWeapon.isAlive(c) && Elona.LivingWeapon.level(c) < Elona.LivingWeapon.MAX_LEVEL) {
              cand.push(i);
            }
          }
          if (!cand.length) { this.log('没有可以喂养的活武器。'); return { ok: false, reason: 'no-living-weapon' }; }
          if (cand.length > 1 && !(opts && opts.autoTarget)) {
            return { ok: false, reason: 'pick-living-weapon', candidates: cand };
          }
          target = inv[cand.reduce((best, i) => (Elona.LivingWeapon.exp(inv[i]) > Elona.LivingWeapon.exp(inv[best]) ? i : best), cand[0])];
        }
        const r = Elona.LivingWeapon.feedStarfiber(this, target);
        it.f[0] = (it.f[0] | 0) - 1;
        // 0-Z9z：置空而不是 splice（玩家装备槽值 = 背包下标+1）
        if (it.f[0] <= 0) inv[idx] = null;
        this.log(r.canLevel ? '活武器吸足了血，可以升级了！' : '活武器吸收了强化星维，成长了一点。');
        this.endTurn();
        return { ok: true, action: 'feed-living-weapon', canLevel: !!r.canLevel, exp: r.exp };
      }

      // 0-ZB0 / 源码 348861-348987：永恒之力武器（ibit(15)）。
      //   按 T 使用会先确认「消耗最大 SP 发动无差别全域攻击魔法？」，
      //   然后冻结全图地砖、对全图每个单位造成冷气伤害并附加 16 号死亡宣告。
      if (Elona.ItemDB && Elona.ItemDB.ibit && Elona.ItemDB.ibit(15, it) === 1) {
        const run = (confirmed) => {
          if (!confirmed) return { ok: false, reason: 'cancelled' };
          if ((p.get(52) | 0) <= 0) {
            this.log('你太疲惫了，发动失败！');                      // 348877
            this.endTurn();
            return { ok: false, reason: 'exhausted' };
          }
          if ((this.getV65(20) | 0) === 40 || this.worldMap
            || (this.getV65(20) | 0) === 37 || (this.getV65(20) | 0) === 41) {
            this.log('什么也没有发生……');                          // 348886
            this.endTurn();
            return { ok: false, reason: 'no-effect' };
          }
          if (this.playSnd) { try { this.playSnd(106); } catch (_) { /* 无声卡 */ } }
          this.log('周围的空气一瞬间冻结了！');                      // 348892
          if (Elona.Status && Elona.Status.dmgsp) Elona.Status.dmgsp(p, p.get(53) | 0);
          const map = this.map;
          const W = map ? (map.width | 0) : 0, H = map ? (map.height | 0) : 0;
          const R = (n) => this.rng ? (this.rng.rnd(n) | 0) : 0;
          const freeze = (t) => {
            if ([594, 168, 165, 171, 174].indexOf(t) >= 0) return 187;
            if ([637, 628, 642].indexOf(t) >= 0) return 185;
            if ([184, 209, 214, 216, 186, 189, 190].indexOf(t) >= 0) return 186;
            if (t >= 396 && t <= 560) return 408;
            if (t > 560 && t <= 670) return 670;
            if (t === 701 || t === 671) return t;
            let n = 45;
            if (R(10) === 0) n = 57;
            if (R(8) === 0) n = 56;
            return n;
          };
          for (let y = 0; y < H; y++) {
            for (let x = 0; x < W; x++) {
              const cell = map.cell(x, y);
              if (cell) cell[0] = freeze(cell[0] | 0);
            }
          }
          const magic = p.skill ? (p.skill(174) | 0) : 0;
          const dmg = 1000 + Math.max(1, Math.min(99999, idiv(magic * magic, 3)));
          for (const c of (this.charas || [])) {
            if (!c || (c.get(0) | 0) !== 1 || (c.hp | 0) <= 0) continue;
            if ((c.x | 0) < 0 || (c.x | 0) >= W || (c.y | 0) < 0 || (c.y | 0) >= H) continue;
            // 348916-348930：主人不在场时代理者挡下攻击
            let target = c;
            const guard = c.get(167) | 0;
            if (c.index !== 0 && guard > 0 && R((c.get(50) | 0) + 1) < R((target.get(50) | 0) + 1)) {
              const g2 = this.charas.find((z) => z && (z.index | 0) === guard);
              if (g2) {
                target = g2;
                this.log(`${(Elona.Chara && Elona.Chara.nameOf ? Elona.Chara.nameOf(c) : (c.name || '伙伴'))}替${(Elona.Chara && Elona.Chara.nameOf ? Elona.Chara.nameOf(g2) : (g2.name || '他人'))}挡住了！`);
              }
            }
            if (Elona.Status && Elona.Status.addbuff) {
              Elona.Status.addbuff(this, target, 16, magic * 20, 2, p);
            }
            if (Elona.Battle && Elona.Battle.applyDamage) {
              Elona.Battle.applyDamage(target, dmg, this, p, 51, 1000);
            }
            // 348961-348973：魔法反射
            if ((target.get(94) | 0) > 0 && ((p.index | 0) >= 16 || (target.index | 0) >= 16)) {
              const back = Math.max(1, Math.min(p.get(51) | 0,
                idiv(dmg * (target.get(94) | 0), 200) + 1));
              if (Elona.Battle && Elona.Battle.applyDamage) {
                Elona.Battle.applyDamage(p, back, this, target, 51, 1000);
              }
              this.log(`${(Elona.Chara && Elona.Chara.nameOf ? Elona.Chara.nameOf(target) : (target.name || '它'))}反射了一部分魔法。`);
            }
          }
          // 348980-348987：把换过的图块同步进记忆（var_704(x,y,2)）
          for (let y = 0; y < H; y++) {
            for (let x = 0; x < W; x++) {
              const cell = map.cell(x, y);
              if (cell && cell[2] !== undefined) cell[2] = cell[0] | 0;
            }
          }
          this.endTurn();
          return { ok: true, action: 'eternal-force', dmg };
        };
        if (opts && opts.confirmed) return run(true);
        if (Elona.Panels && Elona.Panels.openChoiceList) {
          Elona.Panels.openChoiceList('要消耗全部 SP 发动无差别全域攻击魔法吗？',
            [{ text: '发动', value: 1 }, { text: '取消', value: 0 }],
            (v) => { if (v === 1) run(true); });
          return { ok: true, action: 'eternal-force-prompt' };
        }
        return run(true);                                            // 无 UI 环境时直接执行
      }

      // 0-Z47 / 源码 348992-349960：按 T 使用活武器，经验满时进入升级选项。
      if (Elona.LivingWeapon && Elona.LivingWeapon.isAlive(it)) {
        const lv = Elona.LivingWeapon.level(it);
        const need = Elona.LivingWeapon.expNeeded(lv);
        if (lv >= Elona.LivingWeapon.MAX_LEVEL) {
          this.log('这把武器已经成长到极限了。');
          return { ok: false, reason: 'max-level' };
        }
        if (Elona.LivingWeapon.exp(it) < need) {
          this.log('这把武器还没吸足血。');
          return { ok: false, reason: 'need-exp' };
        }
        const options = Elona.LivingWeapon.upgradeOptions(this, it);
        this.pendingLivingUpgrade = { invIndex: idx, options };
        this.log('它吸足了血，可以成长了！');
        return { ok: true, action: 'living-weapon-upgrade', options, invIndex: idx };
      }
      // 0-FZ / A27：*label_2647 的配方窗口由「使用錬金術の道具」(127) 进入；
      //   m 键只负责 *label_2582 的素材查看窗口（此前由素材窗按 r 进调合）。
      if ((it.id | 0) === 127 && Elona.Panels && Elona.Panels.openCraft) {
        Elona.Panels.openCraft(this);
        return { ok: true, action: 'craft' };
      }
      // 0-GZ / A66：348814-348815 —— refitem(id,9)==59500（合成の壺 789 / 賢者の錬金釜 790）
      //   原版同样跳到 *label_2646 → *label_2647 的调合窗口，而不是走普通物品效果。
      if (Elona.ItemDB && (Elona.ItemDB.ref(it.id, 9) | 0) === 59500
        && Elona.Panels && Elona.Panels.openCraft) {
        Elona.Panels.openCraft(this);
        return { ok: true, action: 'craft' };
      }
      // 348849-348852：赌场家具 —— `var_99(3) == 312/313/314/315` 时
      //   直接 `var_2064 = 1; gosub *label_2589`（庄家对话）→ *label_2601 的
      //   ブラックジャック。四件物品（パチスロ / カジノテーブル / スロット / ダーツ）
      //   用的是同一段流程，只是贴图不同。
      if (Elona.Gamble && Elona.Panels && Elona.Panels.openCasino) {
        const id = it.id | 0;
        if (id === 312 || id === 313 || id === 314 || id === 315) {
          Elona.Panels.openCasino(this);
          return { ok: true, action: 'casino' };
        }
      }
      // 348762-348764：52000 类别（药水）——**除了 1120 与 587 雪**——原版不是直接结算，
      //   而是把药水「倒在自己身上」：`var_2518 = 100; goto *label_2975`，走完整投掷例程。
      //   于是喝药水必然命中自己（命中即施加效果）、按 341051 淋湿 25 回合、瓶塞 +1
      //   （340869），并按投掷流程消耗 1 个（340904）；命中自己后 341237 直接
      //   `goto *label_4358`，因此**不会**在脚下留下水渍。
      if (Elona.ItemDB && (Elona.ItemDB.ref(it.id, 5) | 0) === 52000
        && (it.id | 0) !== 1120 && (it.id | 0) !== 587) {
        return this.pourOnSelf(idx);
      }
      // 348766-348798：`ibit(7)` 物品的**通用冷却**（宝玉 / 神像 / 各种一次性神器）。
      //   源码在效果本体（`var_1302` 分派）之前无条件执行，所以「用失败」也照样进入冷却。
      //   三个字段的分工：
      //     f[9]  下次可以使用的**绝对时刻**（小时）
      //     f[27] 冷却**时长**（创建时写死，如 682 的 72 小时 / 686 的 720 小时）
      //     f[33] 「必须先睡一觉」的判定时刻（冷却 ≥ 24 小时才写）
      //   睡眠中（`var_65(250+56) == 100`）会强制把冷却推到满，于是睡醒即解锁
      //   （312240-312242：起床时清 306、把 626 推到当前时刻）。
      //   排除 1097：源码里存款箱走 `var_486 = 24` 的窗口，根本不进 `*label_3016`，
      //   若在这里上冷却，银行会被 2400 小时的冷却锁死。
      if (Elona.ItemDB && Elona.ItemDB.ibit && Elona.ItemDB.ibit(7, it)
        && (it.id | 0) !== 1097) {
        const cg = this.itemCooldownGate(idx, it, opts);
        if (cg) return cg;
      }
      // 物品使用效果（*label_3016，349962-364788）：按 var_99(19) 分派。
      // 目前覆盖「坐具」(44)、「人偶/小魔像」(61)、「书架」(74)、「烟」(90)、「调味料」(93)；
      // 其余效果由下方各专例分支处理。
      if (Elona.ItemFx) {
        const fr = Elona.ItemFx.dispatch(this, it, {
          onGround: !!(opts && opts.onGround),
          // effect 115 需要目标与「真的要攻击吗」的确认，由 UI 透传。
          // 0-EP：`null` 是「邻格没有人」这个**已确定的结果**，不能退化成「尚未选择」，
          //   所以这里必须原样透传（`'target' in opts`）。
          target: (opts && 'target' in opts) ? opts.target : undefined,
          dir: (opts && opts.dir) || undefined,
          confirm: !!(opts && opts.confirm),
        });
        if (fr) return fr;
      }
      // 生产工具（var_99(19) = 1..4）→ 打开生产窗口（348854-348859）
      if (Elona.Produce) {
        const kit = Elona.Produce.kitTypeOf(it);
        if (kit) {
          return {
            ok: true, action: 'produce', kit,
            skill: Elona.Produce.kitSkill(kit),
            item: Elona.ItemDB.name(it.id),
          };
        }
      }
      // 种子（refitem(id,9) == 58500）→ 播种（*label_3020，364910-364957）
      if (Elona.Farm && Elona.Farm.isSeed(it)) {
        const fr = Elona.Farm.plant(this, idx);
        if (fr && fr.ok) this.endTurn();
        return fr || { ok: false };
      }
      // 0-CQ：进化 —— 吃下『リトルシスター』(319) 的尸体（226245-226275）
      //   尸体 f[23]==319 且 f[31]!=1 时触发；每 3 次耐久+1、每 6 次力量+1，
      //   并把技能 100..399 的潜力各 +rnd(10)+1。
      if (Elona.Evolve && Elona.Evolve.isEvolveCorpse(it)) {
        const r = Elona.Evolve.evolve(this, p);
        this.log(r.message);
        if ((it.f[0] | 0) > 0) it.f[0]--;
        this.endTurn();
        return { ok: true, evolve: r };
      }
      // 0-DB：劳动器具（1294 奴隷グルグル / 1293 奴隷バタバタ）→ 收容所内积累劳动能量
      //   （358394-358425 → var_65(91)=107/108 → *label_2932 → 311143-311165 / 311249-311261）
      if (Elona.Camp && Elona.Camp.WORK_TOOLS && Elona.Camp.WORK_TOOLS[it.id | 0]) {
        const wr = Elona.Actions.startWork(this, it.id | 0);
        return wr;
      }
      // 0-DB：操作面板（1199）→ 收容所的运营面板（233292-233301 的站点菜单）
      //   源码里站点菜单项 24=収容 / 25=労働強度変更 / 26=労働エナジー交換
      if ((it.id | 0) === 1199 && Elona.Camp && Elona.Camp.campOf && Elona.Camp.campOf(this)) {
        return { ok: true, action: 'camp-manage', message: '' };
      }
      // 0-CZ/0-DA：载具产权书 → 陆上呼出（326255-326314）/ 海上出航（326316-326410）
      if (Elona.Vehicle && Elona.Vehicle.isVehicle(it)) {
        const vr = Elona.Vehicle.isLandVehicle(it)
          ? Elona.Vehicle.callLand(this, it)
          : Elona.Vehicle.sail(this, it);
        this.log(vr.message);
        if (vr.ok) {
          this.endTurn();
          // 0-Z9i / 326410：出航后真正进入海图（sea<城镇地图号>），
          //   并撒下 100 个事件点；原版由 world_update 换图完成。
          if (vr.area) {
            const pr = this.enterSeaMap(vr.area);
            if (pr && pr.catch) pr.catch((e) => this.log(`进入海图失败：${e.message}`));
          }
        }
        return vr;
      }
      // 0-FS：家の権利書 344 / 引越しの権利書 897（232700-232845）
      //   站在世界地图的空白格上读 → 就地建/搬自己的家（site 7），然后立刻进屋。
      if (Elona.Home && Elona.Home.isDeed(it)) {
        const hr = Elona.Home.build(this, it);
        if (hr.ok) {
          if (this.worldMap) this.advanceClock();
          else this.endTurn();
          const pr = Elona.Home.enter(this, 1);
          if (pr && pr.catch) pr.catch((e) => this.log('进入新家失败：' + e.message));
        } else {
          this.log(hr.message);
        }
        return hr;
      }
      // 0-CY / 0-FF：产权书（521 博物館 / 1296 収容所 / 522 店 / 542 畑 / 543 倉庫 /
      //            572 牧場 / 712 ダンジョン / 909 廃モンスター牧場）
      //   232700-232920：**只能在世界地图上**、对着一个没有其它据点的格子读，
      //   读完就在该格生成据点（var_132(16) = 建筑类型），而不是在城镇里就地建造。
      if (Elona.Property && Elona.Property.isBuildItem(it)) {
        const pr = Elona.Property.build(this, it, { confirmed: !!(opts && opts.confirm) });
        this.log(pr.message);
        if (pr.ok) {
          if (this.worldMap) this.advanceClock();
          else this.endTurn();
        }
        return pr;
      }
      // 0-CX：深淵魔術書(1249) → 打开深淵法术菜单。
      //   0-FY：解読用石/古書物(687) 按源码 *label_2947 改为「分回合解读」，
      //   读完才由 Elona.Abyss.decode 转成深淵魔力，不再按一下立刻到账。
      if (Elona.Abyss) {
        if ((it.id | 0) === Elona.Abyss.BOOK_ID) {
          return { ok: true, action: 'abyss-book', menu: Elona.Abyss.menu(this),
            power: Elona.Abyss.power(this) };
        }
      }
      // 0-CW：暗之棺（903）→ 召唤死灵（var_1302 == 63，355947-356064）
      if (Elona.Necro && Elona.Necro.isCoffin(it)) {
        const nr = Elona.Necro.summon(this, it, {});
        this.log(nr.message);
        if (nr.ok) {
          this.endTurn();
          return { ok: true, action: 'summon-undead', chara: nr.chara, learned: nr.learned };
        }
        return nr;
      }
      // 0-CF：捕获玉（685 monster ball / 699 little ball）
      //   699 走 340989-341008 的专用分支：目标必须是リトルシスター(319)，
      //   没有「球等级 >= 目标等级 / HP <= 1/10」这些 685 判定，成功直接入队。
      if ((it.id | 0) === 699) {
        if (!Elona.Throw || !Elona.Throw.captureLittle) {
          this.log('现在无法使用小妹妹捕获球。');
          return { ok: false, reason: 'no-throw' };
        }
        const target = (Elona.Party && Elona.Party.findCaptureTarget)
          ? Elona.Party.findCaptureTarget(this, this.player) : null;
        const cap = Elona.Throw.captureLittle(this, this.player, target);
        this.log(cap.message || (cap.ok ? '小妹妹成为了同伴。' : '捕获失败。'));
        if ((it.f[0] | 0) > 0) it.f[0]--;
        this.endTurn();
        return { ok: cap.ok, capture: cap };
      }
      if ((it.id | 0) === 685) {
        if (!Elona.Party || !Elona.Party.capture) {
          this.log('现在无法使用捕获玉。');
          return { ok: false, reason: 'no-party' };
        }
        const cap = Elona.Party.capture(this, it);
        this.log(cap.message);
        if (cap.ok) {
          if ((it.f[0] | 0) > 0) it.f[0]--;
          this.endTurn();
        } else if (cap.reason === 'no-target') {
          return { ok: false, reason: 'no-target' };
        } else if (cap.reason === 'full') {
          return { ok: false, reason: 'full' };
        } else {
          // 失败也消耗一颗
          if ((it.f[0] | 0) > 0) it.f[0]--;
          this.endTurn();
        }
        return { ok: cap.ok, capture: cap };
      }
      // 【A108 修正】作物管理セット（1174）不再走「合并栽培面板」。
      //   源码里它是独立的效果 106（364336-364491）：站在作物格上使用 →
      //   5 种手入れ方式（txtsetplant 5）→ 扣 SP 10 / 照料余力减半 / 种类升阶。
      //   项目 `itemfx_use.js` 的 eff106 已按源码实现，这里不再抢先拦截，
      //   让它继续走下面的 ItemFx.dispatch。收获则回到源码的「撞进作物格」入口
      //   （*label_2818/2819，295890-295948），施肥仍是 920 的效果 65。
      // 0-FE：有機肥料（920，var_1302 == 65，364292-364334）→ 成长期作物直接催熟（253）
      if (Elona.Farm && (it.id | 0) === Elona.Farm.FERTILIZER) {
        const fr = Elona.Farm.fertilize(this);
        if (fr.ok) {
          if ((it.f[0] | 0) > 0) it.f[0]--;
          this.endTurn();
        }
        return fr;
      }
      // 0-FE：クミロミの活性化の宝玉（682，var_1302 == 31，364492-364534）
      //   → 种子期/成长期成长一级；枯萎复苏；成熟拒绝；72 小时冷却
      if (Elona.Farm && (it.id | 0) === Elona.Farm.JEWEL) {
        const jr = Elona.Farm.reviveOrGrow(this, undefined, undefined, it);
        if (jr.ok) this.endTurn();
        return jr;
      }
      // 0-GX：赤/青ガシャポン（413/414）—— 源码 300916-300964（*label_2848）。
      //   消耗 40/41 号材料各 1 个，在脚下排出 415（普通）/416（稀有）扭蛋球；
      //   机器本身不消耗（道具说明：何度でも使用することができる）。
      if ((it.id | 0) === 413 || (it.id | 0) === 414) {
        const mid = (it.id | 0) === 413 ? 40 : 41;
        const have = (Elona.Material && Elona.Material.get) ? Elona.Material.get(this, mid) : 0;
        const mname = (Elona.Material && Elona.Material.name) ? Elona.Material.name(mid, 'jp') : `材料${mid}`;
        if (have <= 0) {
          this.log(`你没有${mname}……`);
          return { ok: false, reason: 'no-material' };
        }
        const doGasha = () => {
          Elona.Material.remove(this, mid, 1);
          const outId = (it.id | 0) === 413 ? 415 : 416;
          const made = Elona.ItemDB.createItem(outId, 1, this.rng);
          made.f[5] = p.x | 0;
          made.f[6] = p.y | 0;
          // 0-R0 / A519：itemcreate 的地面槽上限（400），满则销毁这一个
          if (this.pushGroundItem(made)) this.refreshGroundCell(made.f[5], made.f[6]);
          this.log('有什么东西滚到了脚边。');
          this.endTurn();
        };
        if (Elona.Panels && Elona.Panels.openConfirm) {
          Elona.Panels.openConfirm(`要使用${mname}扭一下吗？`, (yes) => { if (yes) doGasha(); }, { title: 'ガシャポン' });
          return { ok: true, action: 'gasha', pending: true };
        }
        doGasha();
        return { ok: true, action: 'gasha' };
      }
      // ヤカテクトの預金箱（1097）→ 银行窗口（358530-358661）
      if (Elona.Economy && (it.id | 0) === Elona.Economy.BANK_ITEM) {
        return { ok: true, action: 'bank', idx };
      }
      // 【A120】徵税士の納税箱（616）→ 纳付清单（源码 344762-344770：
      //   使用 616 时 `var_486 = 24, 2`，进入「納付」模式只列 615/1084/1085）。
      //   615 請求書本身没有使用效果，缴费必须从 616 的窗口走。
      if (Elona.Economy && (it.id | 0) === Elona.Economy.TAX_BOX) {
        return { ok: true, action: 'taxbox', idx };
      }
      // 0-DH / 0-Z51：調教鞭（746）—— 源码 355547 先用 *label_2893 选相邻一格的角色，
      //   再进入 txtsettamer 管教菜单；此前直接列全部同伴，跳过了方向箭头。
      if ((it.id | 0) === (Elona.Companion ? Elona.Companion.ITEM.WHIP : 746)) {
        const tg = opts && opts.target;
        if (!tg) {
          if (!(opts && opts.dir)) {
            return { ok: true, action: 'tamer-whip', needTarget: true, idx, allowSelf: false };
          }
          this.log('那个方向没有可以管教的对象。');
          return { ok: false, reason: 'no-target' };
        }
        if ((tg.get(9) | 0) === -3) {
          this.log('敌对着呢，不是调教的时候。');
          return { ok: false, reason: 'hostile' };
        }
        return { ok: true, action: 'tamer-whip', target: tg, idx };
      }
      // 0-FK：能力複合機（684，效果 32，364518-364670）→ 基因合成（同伴二阶段选择）
      if (Elona.GeneMachine && (it.id | 0) === Elona.GeneMachine.ITEM) {
        if (!Elona.Companion || !Elona.Companion.allies(this).length) {
          this.log('你身边没有同伴。');
          return { ok: false, reason: 'no-ally' };
        }
        return { ok: true, action: 'gene-machine', item: it, idx };
      }
      // 0-DG：床 / 寝具 → 睡觉（311707-311713：`あなたは眠り込んだ。` → *label_2935 起床结算）
      if (Elona.Companion && Elona.Companion.isBed(it.id)) {
        const sr = Elona.Actions.sleepInBed(this, idx);
        if (sr.ok) this.endTurn();
        return sr;
      }
      // 0-DG：听诊器（478）→ 同伴贴图下方显示 HP/MP/斗志 条
      //   0-EP：正常路径已由 core/itemfx_use.js 的 effect 5 接管（cbit 966 + __hpbar），
      //   这里只剩「itemfx_use.js 未加载」时的兜底。
      if ((it.id | 0) === (Elona.Companion ? Elona.Companion.ITEM.STETHOSCOPE : 478)) {
        const list = Elona.Companion.activeAllies(this);
        if (!list.length) { this.log('你身边没有同伴。'); return { ok: false, reason: 'no-ally' }; }
        const on = !list[0].__hpbar;
        for (const c of Elona.Party.members(this)) c.__hpbar = on;
        this.log(on ? '你给同伴戴上了听诊器（显示 HP 条）。' : '你取下了听诊器。');
        return { ok: true, hpbar: on };
      }
      // 0-DG：指挥旗（865）→ 打开战术指示（全体同伴的战斗模式）
      if ((it.id | 0) === (Elona.Companion ? Elona.Companion.ITEM.FLAG : 865)) {
        if (!Elona.Companion.activeAllies(this).length) {
          this.log('附近没有同伴。');
          return { ok: false, reason: 'no-ally' };
        }
        return { ok: true, action: 'tactical', scope: 'all' };
      }
      // 0-DG：绳扣（634）→ 同伴掉队时立即传送回身边
      //   0-EP：正常路径已由 core/itemfx_use.js 的 effect 23 接管（cbit 968 + __leash），
      //   这里只剩「itemfx_use.js 未加载」时的兜底。
      if ((it.id | 0) === (Elona.Companion ? Elona.Companion.ITEM.LEASH : 634)) {
        const p0 = this.player;
        for (const c of Elona.Companion.activeAllies(this)) {
          if (typeof c.__leash !== 'boolean') c.__leash = true;
          c.__leash = !c.__leash;
        }
        this.log('绳扣已切换：同伴掉队时会' + (Elona.Companion.activeAllies(this)[0] && Elona.Companion.activeAllies(this)[0].__leash ? '' : '不') + '被拉回身边。');
        return { ok: true };
      }
      // 魔杖（refitem(id,5) == 56000）→ Wand.use（342598 的 *label_2986）
      if (Elona.Wand && Elona.Wand.isWand(it)) {
        return Elona.Wand.use(this, idx, opts);
      }
      // 乐器（refitem(id,5) == 60000 或 959 号）→ 演奏（319815-319866 的 var_1302 == 183 分支）
      if (Elona.Perform && Elona.Perform.isInstrument(it)) {
        const pf = Elona.Perform.use(this, idx);
        if (pf && pf.ok) return Object.assign({ ok: true, action: 'perform' }, pf);
        return pf || { ok: false };
      }
      // 钓竿（refitem(id,5) == 59000）→ 钓鱼（319897-320018 的 var_1302 == 185 分支）
      if (Elona.Fishing && Elona.ItemDB.ref(it.id, 5) === 59000) {
        const rf = Elona.Fishing.useRod(this, idx);
        if (rf && rf.ok) return Object.assign({ ok: true }, rf);
        return rf || { ok: false };
      }
      const cat = Elona.ItemDB.ref(it.id, 5);
      let mode = modeHint;
      if (!mode) mode = cat === 52000 ? 15 : ((cat === 57000 || cat === 91000) ? 14 : 13);
      // 食物（57000 / 91000 / f24==35）：*label_2944 → *label_2304 的结算
      const edible = cat === 57000 || cat === 91000 || (it.f[24] | 0) === 35;
      if (mode === 14 && edible) {
        return this.eatFood(p, it);
      }
      // 0-Z76 / 315269-315334 + 318499-318648：宝物地图(621，效果 1136)
      //   阅读不消耗地图（只有被诅咒时 1/5 概率碎裂）；首次在世界地图阅读时
      //   随机生成埋藏点 f[25]/f[26] 与所属大陆 f[27]，并弹出 7×5 局部世界地图窗。
      if ((it.id | 0) === 621) {
        return this.readTreasureMap(idx, opts);
      }
      // 书物（54000）：*label_2947 —— 分回合阅读；魔法书读完加魔力库存，
      //   783 食谱学配方、687 古书解读成深淵魔力（0-FY 补齐）。
      if (cat === 54000) {
        if (opts && opts.instant) return this.readSpellbook(p, it);
        return this.beginReading(idx, opts);
      }
      const r = Elona.ItemUse.use(this, p, it, mode, p);
      if (!r || !r.implemented) {
        // 55000（普通书物/日记）走 *label_2948 → *label_2759 的双页正文阅读：
        //   只有特殊用途的书会被 ItemUse 接管，剩下的都是可翻页阅读的正文书。
        if (cat === 55000 && Elona.Panels && Elona.Panels.openItemBook) {
          return Elona.Panels.openItemBook(this, it);
        }
        // 有已知但未实现的使用效果（itemfx.json）时给出准确说明
        const hint = Elona.ItemFx ? Elona.ItemFx.describe(it) : null;
        const msg = hint
          || ((r && r.special) ? '这个物品需要专用的阅读/使用例程（尚未移植）。' : '什么也没有发生。');
        this.log(msg);
        return Object.assign({ ok: false, hint: hint || undefined }, r);
      }
      this.log(`使用了 ${Elona.ItemDB.name(it.id)}。`);
      // 0-BT：药水专例消息（Potion.dispatch 的 messages）
      if (r.messages && r.messages.length) {
        for (const m of r.messages) this.log(m);
      }
      // 0-BS：resistmod/resistmodh 效果消息（itemuse.json entry.resist）
      if (r.resist && r.resist.length) {
        for (const rr of r.resist) if (rr.message) this.log(rr.message);
      }
      // 使用是一次行动；效果若为 UI 请求（如鉴定卷轴 411）由表现层消费
      this.endTurn();
      return Object.assign({ ok: true }, r);
    }

    /**
     * 0-Z76 / 315269-315334 + 318499-318648：阅读宝物地图(621，效果 1136)。
     *   · 盲目(cbit 978) / 混乱(cbit 979, 3/4) 时无法阅读；不消耗地图。
     *   · 必须在世界地图上阅读（47 海域 / 91 艾姆威尔拒绝）。
     *   · 诅咒/堕落(f[17] <= -1) 时 1/5 概率碎裂并消耗 1 张。
     *   · 首次阅读（f[25]==0 || f[27]==0）且堆叠 >1 时先 item_separate 拆出 1 张，
     *     再随机找避开中枢区域 [50..73, 39..54] 且至少一个方向连续 3 格为非水非阻挡的坐标，
     *     写入 f[25]=x、f[26]=y、f[27]=大陆编号（1=北提里斯4 / 2=南提里斯44 / 3=失落伊尔瓦70）。
     *   · 校验 f[27] 与当前世界匹配后播放 snd 59，返回 { action: 'treasure-map' } 由 UI 弹窗。
     */
    readTreasureMap(idx, opts) {
      const p = this.player;
      let it = p && p.inv && p.inv[idx];
      if (!it || (it.f[0] | 0) <= 0) return { ok: false, reason: 'no-item' };
      const C = Elona.Status && Elona.Status.cbit;
      if (C && C(p, 978)) {
        this.log('你什么也看不见。');
        return { ok: false, reason: 'blind' };
      }
      if (C && C(p, 979) && this.rng.rnd(4) !== 0) {
        this.log('你摇摇晃晃的，无法集中精神阅读。');
        return { ok: false, reason: 'confused' };
      }
      const onWorld = !!this.worldMap || (this.map && this.map.header && (this.map.header[6] | 0) === 1);
      if (!onWorld) {
        this.log('需要在世界地图上阅读。');
        return { ok: false, reason: 'not-world' };
      }
      const wid = (this.getV65(850) | 0) || 4;
      if (wid === 47) {
        this.log('这不是航海图。');
        return { ok: false, reason: 'sea-map' };
      }
      if (wid === 91) {
        this.log('这不是艾姆威尔的地图。');
        return { ok: false, reason: 'ether-map' };
      }
      if ((it.f[17] | 0) <= -1 && this.rng.rnd(5) === 0) {
        it.f[0] = (it.f[0] | 0) - 1;
        if ((it.f[0] | 0) <= 0) p.inv[idx] = null;
        this.log('被诅咒的地图一碰就碎掉了。');
        return { ok: false, reason: 'cursed-crumble', crumbled: true };
      }

      if ((it.f[25] | 0) === 0 || (it.f[27] | 0) === 0) {
        if ((it.f[0] | 0) > 1 && !(opts && opts.onGround) && Elona.ItemDB && Elona.ItemDB.separate) {
          idx = Elona.ItemDB.separate(p, idx);
          it = p.inv[idx];
        }
        const WM = Elona.WorldMap;
        const W = (WM && WM.width) ? (WM.width | 0) : 95;
        const H = (WM && WM.height) ? (WM.height | 0) : 55;
        const ts = (WM && WM.tileset !== undefined) ? (WM.tileset | 0) : 0;
        const attrs = (this.tileAttrs && this.tileAttrs[String(ts)]) || {};
        const hasCells = !!(WM && WM.cells && typeof WM.tileAt === 'function');
        const D4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
        let tx = 4, ty = 3;
        for (let tries = 0; tries < 1000; tries++) {
          const cx = 4 + this.rng.rnd(Math.max(1, W - 8));
          const cy = 3 + this.rng.rnd(Math.max(1, H - 6));
          if (cx >= 50 && cy >= 39 && cx <= 73 && cy <= 54) continue;
          let good = false;
          if (!hasCells) {
            good = true;
          } else {
            for (const [dx, dy] of D4) {
              let dirOk = true;
              for (let k = 0; k < 3; k++) {
                const tid = WM.tileAt(cx + dx * k, cy + dy * k) | 0;
                const a7 = (attrs[String(tid)] && attrs[String(tid)][7]) | 0;
                if ((tid >= 264 && tid < 363) || (a7 & 4) !== 0) {
                  dirOk = false;
                  break;
                }
              }
              if (dirOk) { good = true; break; }
            }
          }
          tx = cx; ty = cy;
          if (good) break;
        }
        it.f[25] = tx;
        it.f[26] = ty;
        // 318565-318575：只有 4 / 44 / 70 三个大陆会写 f[27]=1/2/3，其余保持 0
        if (wid === 4) it.f[27] = 1;
        else if (wid === 44) it.f[27] = 2;
        else if (wid === 70) it.f[27] = 3;
      }

      const f27 = it.f[27] | 0;
      if (f27 === 1 && wid !== 4) {
        this.log('这是北提里斯的地图。请在北提里斯阅读。');
        return { ok: false, reason: 'wrong-world', needWorld: 4 };
      }
      if (f27 === 2 && wid !== 44) {
        this.log('这是南提里斯的地图。请在南提里斯阅读。');
        return { ok: false, reason: 'wrong-world', needWorld: 44 };
      }
      if (f27 === 3 && wid !== 70) {
        this.log('这是失落伊尔瓦的地图。请在失落伊尔瓦阅读。');
        return { ok: false, reason: 'wrong-world', needWorld: 70 };
      }

      this.log('这张地图似乎标记了某个地方……');
      if (this.playSnd) this.playSnd(59);
      return {
        ok: true,
        action: 'treasure-map',
        item: it,
        x: it.f[25] | 0,
        y: it.f[26] | 0,
        world: wid,
        f27,
      };
    }

    /**
     * 0-Z47：选择活武器升级附魔后由 UI 调用。optionValue 来自
     * Elona.LivingWeapon.upgradeOptions() 的 value（源码 var_484 的负值）。
     */
    chooseLivingUpgrade(optionValue) {
      const pend = this.pendingLivingUpgrade;
      if (!pend || !Elona.LivingWeapon) return { ok: false, reason: 'no-pending' };
      const it = (this.player.inv || [])[pend.invIndex];
      if (!it || !Elona.LivingWeapon.isAlive(it)) {
        this.pendingLivingUpgrade = null;
        return { ok: false, reason: 'no-item' };
      }
      const r = Elona.LivingWeapon.levelUp(this, it, optionValue);
      this.pendingLivingUpgrade = null;
      for (const m of (r.messages || [])) this.log(m);
      if (r.ok) this.endTurn();
      return r;
    }

    /** 放弃本次活武器升级（源码 Shift/Esc 取消，348630） */
    cancelLivingUpgrade() {
      this.pendingLivingUpgrade = null;
      return { ok: true };
    }

    /**
     * 使用**脚下**的物品（0-DF）。
     *
     * 源码 296199 的 `repeat 2`：cnt=0 遍历地图物品（inv_getheader -1）、cnt=1 遍历背包，
     * 所以 t 键（var_486=14）的使用列表是「脚下物品 + 背包物品」。
     * 这里把该物品临时移入背包末尾以复用 useItem 的全部专例；
     * 使用后若物品仍存在且未进入 rowact（床/家具这类不消耗），再放回原格。
     */
    useGroundItem(it, opts) {
      if (!it || (it.f[0] | 0) <= 0) return { ok: false, reason: 'no-item' };
      const p = this.player;
      // 0-Z9j / *label_2954（314963）：原版的井是**地面物件**，var_579 指向地面槽，
      //   直接在那件物品上喝水，不需要、也从来没有「临时塞进背包」这一步。
      //   这里按同样的口径直接调用，避免井的 350000g 被算进玩家负重。
      if (Elona.Well && Elona.Well.isWellItem(it.id | 0)) {
        const wr = Elona.Well.drink(this, it);
        for (const m of (wr.messages || [])) this.log(m);
        if (wr.requestWish) return { ok: true, action: 'wish', result: wr };
        this.endTurn();
        return { ok: true, action: 'well-drink', result: wr };
      }
      const x = it.f[5] | 0, y = it.f[6] | 0;
      const gi = (this.groundItems || []).indexOf(it);
      if (gi < 0) return this.useItem(p.inv.indexOf(it));
      this.groundItems.splice(gi, 1);
      let slot = -1;
      for (let k = 0; k < p.inv.length; k++) {
        if (!p.inv[k] || (p.inv[k].f[0] | 0) <= 0) { slot = k; break; }
      }
      if (slot === -1) { p.inv.push(it); slot = p.inv.length - 1; } else { p.inv[slot] = it; }
      const r = this.useItem(slot, 0, Object.assign({ onGround: true }, opts || {}));
      // 未消耗且没进入 rowact → 放回地面
      const still = p.inv.indexOf(it);
      if (still >= 0 && (it.f[0] | 0) > 0 && (p.get(140) | 0) === 0) {
        p.inv[still] = null;
        it.f[5] = x; it.f[6] = y;
        this.groundItems.push(it);
        if (it.townOwned) it.f[21] = it.f[21] || 1;
      }
      // 0-Z9h：`useItem` 里的 endTurn 是在「物品还在背包」时算的负重；
      //   井（350000g）这类地面家具放回地面后必须立刻重算，否则 var_58(43) 会
      //   残留 355.2s 的假负重（并把档位顶到 4）。
      if (Elona.Feat && Elona.Feat.applyWeight) {
        try { Elona.Feat.applyWeight(p, this); } catch (e) { /* 缺表时保留旧值 */ }
      }
      this.refreshGroundCell(x, y);
      return r;
    }

    /**
     * 开始进食 —— *label_2944（313507-313545）。
     *   var_58(140)=1（进食中）、141=8 回合（feat 225 → 4，食物 812 → 1）、
     *   142=物品下标；物品在吃完前不消耗。
     *   var_58(140) 已为 1 时拒绝（原版 rowact 中不能再次进食）。
     */
    eatFood(p, it) {
      if ((p.get(140) | 0) === 1) {
        this.log('你正在进食，先吃完再说。');
        return { ok: false, reason: 'busy' };
      }
      if ((p.get(22) | 0) > 10000) {
        this.log('你现在太饱了，吃不下。');
        return { ok: false, reason: 'too-full' };
      }
      let turns = 8;
      if (p.index === 0 && Elona.Feat && Elona.Feat.get && Elona.Feat.get(p, 225)) turns = 4;
      if (it.id === 812) turns = 1;
      p.set(140, 1);
      p.set(141, turns);
      p.set(142, p.inv.indexOf(it));
      this.log(`你开始进食 ${Elona.ItemDB.name(it.id)}（${turns} 回合）。`);
      this.endTurn();
      return { ok: true, started: true, turns };
    }

    /**
     * 0-DH：一緒に食事 —— 与同伴分享一份食物（源码动作 84，421144-421189）。
     *   原版先弹食物选择窗（`var_486 = 23, 17`），选中后两人共用一份：
     *   营养增加量减半、技能经验两人各得一份（合计 200%）。
     */
    startShareMeal(g, ally, it) {
      if (!ally) return { ok: false, message: '没有同伴。' };
      const p = this.player;
      if (!it || (it.f[0] | 0) <= 0) return { ok: false, message: '没有可以吃的东西。' };
      if ((p.get(22) | 0) > 10000 || (ally.get(22) | 0) > 10000) {
        this.log('（有一方还很饱，吃不下。）');
        return { ok: false, reason: 'too-full' };
      }
      this._mealShare = { ally };
      const r = this.eatFood(p, it);
      if (!r.ok) this._mealShare = null;
      else this.log(`（和${ally.name}一起分着吃。）`);
      return r;
    }

    /** 每回合推进进食（原版 rowact 的 var_58(141)--） */
    advanceEating(p) {
      if (!p || (p.get(140) | 0) !== 1) return null;
      const left = (p.get(141) | 0) - 1;
      p.set(141, left);
      if (left > 0) return { turnsLeft: left };
      return this.finishEating(p);
    }

    /**
     * 0-GM / 203900-203915：教程提示窗口的文案（原版 `var_1280` → gosub *label_0262）。
     * 原版用 ie_guide.bmp 画窗口；本项目用日志/Panel 文本呈现，只还原取词与变量展开。
     * @param {number|string} id 教程编号（exhelp.txt 的 %N 类别）
     */
    showGuide(id) {
      const r = Elona.IdleTalk && Elona.IdleTalk.guide(this, id);
      if (!r || !r.text) return null;
      for (const row of r.text.split('\n')) {
        if (row.trim()) this.log(row.trim());
      }
      return r;
    }

    /**
     * 吃完结算 —— *label_2944 的完成段（313546-313587）+ *label_2304（225137-226114）。
     *   营养、水分、SP、食物技能成长、消耗 1 个物品。
     */
    finishEating(p) {
      const who = (p.index | 0) === 0 ? '你'
        : (typeof p.name === 'function' ? (p.name('zh') || p.name('en') || '某人') : (p.name || '某人'));
      const idx = p.get(142) | 0;
      const it = p.inv && p.inv[idx];
      p.set(140, 0); p.set(141, 0); p.set(142, 0);
      if (!it || (it.f[0] | 0) <= 0) {
        this.log('进食结束了。');
        return { ok: false, reason: 'no-item' };
      }
      const id = it.id;
      const f20 = it.f[20] | 0;
      const f26 = it.f[26] | 0;
      const cursed = (it.f[17] | 0) <= -1;
      const rotten = (it.f[24] | 0) === 35 && (it.f[27] | 0) < 0;   // 225511-225519

      // 营养：默认 2500；带饮料 +2500；1128/1129 大幅减少；味道 f26>0 时 ×175%
      // 225759-226004: 草药 422/423/424/426 为 500，427 为 20000，738 为 750
      let gain = 2500;
      if (id === 422 || id === 423 || id === 424 || id === 426) gain = 500;
      else if (id === 427) gain = 20000;
      else if (id === 738) gain = 750;
      if (Elona.ItemDB.ref(id, 10) === 1) gain += 2500;
      if (id === 1128) gain = idiv(gain, 20);
      if (id === 1129) gain = idiv(gain, 25);
      if (f26 > 0) gain = idiv(gain * 175, 100);
      if (cursed) gain = idiv(gain, 2);                 // 226092-226094：诅咒食物营养减半
      // 0-DH：一緒に食事（421144-421189「仲良く料理を分け合った…」）——
      //   同一份食物两人分，満腹度增加量减半、经验两人各得一份（总 200%）。
      const shared = this._mealShare && this._mealShare.ally;
      if (shared) gain = idiv(gain, 2);
      // 0-GX / 226061-226065：非腐烂尸体的「物种被吃效果」（var_59 = 12 → *label_3105）。
      //   例：硬如铁的肉 dmgcon、有毒肉、马肉 / 巨魔肉技能经验、以太腐蚀、寄生等。
      // A173（本轮修正）：源码条件为 `var_99(3)==204 & var_99(31)!=1`——
      //   f[31]==1 表示尸体已被处理过（见 itemfx_use.js:749），处理后不再触发物种效果。
      //   此前只判了 id==204 && !rotten（rotten 是 f[24]/f[27] 的另一回事），漏了 f[31]，
      //   导致处理过的尸体仍会触发 417 等种族的 resistmod 等特殊效果。
      if (id === 204 && !rotten && (it.f[31] | 0) !== 1 && Elona.EatFX && Elona.EatFX.ready()) {
        const efx = Elona.EatFX.apply(this, p, it.f[23] | 0);
        if (efx) {
          if (efx.nutrition !== null && efx.nutrition !== undefined) gain = efx.nutrition | 0;
          for (const m of efx.messages) this.log(m);
        }
      }
      p.set(22, (p.get(22) | 0) + gain);

      // 每日任务（225173-225468 吃食）：只有玩家自己吃才判定（源码 var_243==0）。
      //   喝饮料（313572）在下面「附带的饮料」分支里判定——源码同样嵌在那个
      //   `refitem(id,10)==1 && var_58(446) < 12000` 的块内。
      if ((p.index | 0) === 0 && Elona.DailyQuest) {
        if (Elona.DailyQuest.checkEat) Elona.DailyQuest.checkEat(this, it);
      }

      // 0-Z13 / 226805-226831：妊娠阶段 2 —— 每次进食按营养推进怀孕进度，
      //   到 -12000000 登记出生事件（由 endTurn 的 Birth.tickBirths 消费）。
      if (Elona.Birth && Elona.Birth.onEat) Elona.Birth.onEat(this, p, gain);

      // 57000 类食物回复 SP（226112-226114）
      if (Elona.Status && Elona.Status.healsp) {
        Elona.Status.healsp(p, 5 + f26 * 3 + f20 * 3);
      }

      // 226113-226150：**大妖精（物种 261）吐种子**。
      //   条件： eater 是物种 261、友好（`var_58(9) == 10`）、本次营养增量 ≥ 1000、
      //   且 cbit 974（「睡醒后还没吐过」，311877 起床时置位）仍在。
      //   产出：恒 417（蔬菜之种）；计数 `var_65(250+393)` ÷3 整除 → 554 否则 418；
      //         ÷5 整除 → 419 否则 553。吐完清 cbit 974，必须再睡一觉才能吐第二次。
      if ((p.get(27) | 0) === 261 && (p.get(9) | 0) === 10 && gain >= 1000
        && Elona.Status && Elona.Status.cbit && Elona.Status.cbit(p, 974)) {
        const cnv = (this.getV65(393) | 0) + 1;
        this.setV65(393, cnv);
        const spit = (iid, q) => {
          let m = null;
          try { m = Elona.ItemDB.createItem(iid, 1, this.rng); } catch (_) { m = null; }
          if (!m) return;
          m.f[4] = q | 0;                                  // itemcreate 的第 5 参数 = var_641
          m.f[5] = p.x | 0; m.f[6] = p.y | 0;
          if (this.pushGroundItem) {
            if (this.pushGroundItem(m) && this.refreshGroundCell) this.refreshGroundCell(m.f[5], m.f[6]);
          } else if (this.groundItems) {
            this.groundItems.push(m);
          }
        };
        spit(417, 2);                                       // 226125
        spit(cnv % 3 === 0 ? 554 : 418, cnv % 3 === 0 ? 0 : 2);   // 226128-226135
        spit(cnv % 5 === 0 ? 419 : 553, cnv % 5 === 0 ? 0 : 2);   // 226136-226143
        if (Elona.Status.cbitmod) Elona.Status.cbitmod(p, 974, 0);
        if (this.txtef) this.txtef(9);                       // 226145 txtef 9
        const who2 = (typeof p.name === 'function') ? (p.name('zh') || p.name('en') || '妖精') : (p.name || '妖精');
        this.log(`「唔噗」${who2}吐出了种子。`);
      }

      // 0-DH：分享用餐 —— 同伴也吃到同一份（营养减半的那一半、技能经验各一份）
      if (shared) {
        const ally = shared;
        this._mealShare = null;
        if (ally && (ally.get(0) | 0) === 1) {
          ally.set(22, (ally.get(22) | 0) + gain);
          if (Elona.Status && Elona.Status.healsp) {
            Elona.Status.healsp(ally, 5 + f26 * 3 + f20 * 3);
          }
          if (Elona.Stats && Elona.Stats.skillExp) {
            for (const e of this.foodSkillGrowth(it, f20, f26)) {
              Elona.Stats.skillExp(ally, e.id, ally, e.rotten ? idiv(e.exp, 3) : e.exp, 1, 0, this);
            }
          }
          if (Elona.Companion) Elona.Companion.addHappiness(ally, 1);
          this.log(`${ally.name}也一起吃了（营养 +${gain}）。`);
        }
      }

      // 313561-313583：附带的饮料补充水分
      if (Elona.ItemDB.ref(id, 10) === 1 && (p.get(446) | 0) < 12000) {
        p.set(446, (p.get(446) | 0) + 2000);
        this.log(`${who}连附带的饮料也喝完了。`);
        // 313572：每日任务 1「喝些饮料」（源码嵌在同一块内，且要求 var_243==0）
        if ((p.index | 0) === 0 && Elona.DailyQuest && Elona.DailyQuest.checkDrink) {
          Elona.DailyQuest.checkDrink(this, it);
        }
      }

      // 食物技能成长（*label_2304）：先按食物类型取基础值，再按味道 f26 修正
      if (Elona.Stats) {
        if (f20 > 0 && Elona.Stats.modGrowth) {
          Elona.Stats.modGrowth(p, 18, p, idiv(f20, 2) + 3, this);   // 225469-225471
        }
        for (const e of this.foodSkillGrowth(it, f20, f26)) {
          // 226066-226075：腐烂食物（f27 < 0）技能经验 ×1/3
          const exp = rotten ? idiv(e.exp, 3) : e.exp;
          Elona.Stats.skillExp(p, e.id, p, exp, 1, 0, this);        // 226088
        }
        // 225147-225169：人肉（ibit 18）—— 八维 + 速度全部大幅成长，
        //   玩家 6000、NPC 10000（本项目的「人肉料理」由 cook.js 置 ibit 18）
        if (Elona.ItemDB.ibit && Elona.ItemDB.ibit(18, it) === 1) {
          const ex = (p.index | 0) === 0 ? 6000 : 10000;
          for (let s = 10; s <= 18; s++) {
            Elona.Stats.skillExp(p, s, p.index | 0, ex, 0, 0, this);
          }
          this.log(`${who}感到了人肉带来的力量……`);
        }
      }

      // 0-BS：食物的耐性效果（*label_2304 内的 resistmod/resistmodh 调用，
      // start.hsp 195109/195294；物品侧调用点由 extract_itemuse.py 第二遍提取到 itemuse.json，58 处）
      const eatEntry = Elona.ItemUse.entryOf(id, 12);
      if (eatEntry && eatEntry.resist && Elona.Resist) {
        for (const rr of eatEntry.resist) {
          const delta = Elona.ItemUse.evalNum(rr.delta);
          if (delta === null) continue;   // 无法求值的表达式：不做处理（不臆造）
          const fn = rr.kind === 'resistmodh' ? Elona.Resist.resistModH : Elona.Resist.resistMod;
          const out = fn(p, rr.ele, delta);
          if (out.message) this.log(out.message);
        }
      }

      // 226013-226059：尸体（204）—— 人型尸体的三种反应
      //   `refchara(f[23], 8, 1)` 的种族标签含 `/man/` 才是人肉（226014-226016）：
      //     · 吃了人肉 → var_65(250+30)++（食人次数）
      //     · feat 41「食人」→「这是你最爱的人肉！」（不扣狂气、不混乱）
      //     · 否则 → 狂气 -15、混乱 150，且 1/5 概率觉醒 feat 41（226034-226045）
      //     · 非人型尸体 + 有 feat 41 →「虽然你更想吃人肉……」
      if (id === 204) {
        const species = it.f[23] | 0;
        const tag = (Elona.EnchantFX && Elona.EnchantFX.raceTag)
          ? Elona.EnchantFX.raceTag(species) : '';
        const isMan = tag.indexOf('/man/') >= 0;
        const cannibal = (Elona.Feat && Elona.Feat.get) ? (Elona.Feat.get(p, 41) | 0) : 0;
        if (isMan) {
          this.setV65(280, (this.getV65(280) | 0) + 1);      // 226017
          if (cannibal) {
            this.log('这是你最爱的人肉！');                    // 226022
          } else {
            this.log('这是人肉……呜呃！');                      // 226029
            if (Elona.Status && Elona.Status.dmgsan) Elona.Status.dmgsan(p, 15, this);
            if (Elona.Resist && this.dmgconTable) {
              Elona.Resist.dmgcon(this, this.dmgconTable, p, 11, 150);
            }
            if (this.rng.rnd(5) === 0) {                       // 226034-226045
              Elona.Feat.set(p, 41, 1);
              this.log('你觉得自己好像能接受人肉了……（取得特性「食人」）');
            }
          }
        } else if (cannibal) {
          this.log('虽然你更想吃人肉……');                     // 226055
        }
      }

      // 0-GM / 226445-226465：738 フォーチュンクッキー —— 读了饼干里的签文
      //   先 gosub *label_0263 取 %COOKIE2；祝福（f17>=1）或普通（f17==0 且 rnd(2)）
      //   再取 %COOKIE1 覆盖 var_122；最后只输出最后一次的结果。
      if (id === 738 && (p.index | 0) < 16 && Elona.IdleTalk) {
        const bless = it.f[17] | 0;
        this.log(`${who}读了饼干里的签文。`);
        let fortune = Elona.IdleTalk.cookie(this, 2);
        if (bless >= 1 || (bless === 0 && this.rng.rnd(2) !== 0)) {
          const second = Elona.IdleTalk.cookie(this, 1);
          if (second) fortune = second;
        }
        if (fortune && fortune.text) this.log(fortune.text);
      }

      // 313650-313664：饼类食物有概率噎住（var_58(263) = 100 + rnd(100)）
      if ((id === 755 && this.rng.rnd(3)) || (id === 756 && this.rng.rnd(10) === 0)
        || (id === 1107 && this.rng.rnd(3) === 0) || (id === 1108 && this.rng.rnd(3) === 0)) {
        p.set(263, 100 + this.rng.rnd(100));
        this.log(`${who}被饼噎住了！`);
      }
      if (rotten) {
        this.log(`${who}吃下了腐烂的食物……`);
        // 225511-225519 / 224970-225015：腐烂食物 → 麻痹 100 + 混乱 200；
        // 附魔 42「可以令你消化腐烂的食物」(cbit14) 完全免疫。
        if (Elona.Status && Elona.Status.cbit && Elona.Status.cbit(p, 14)) {
          this.log('但是，你并没有吃坏肚子。');
        } else if (Elona.Resist && this.dmgconTable) {
          Elona.Resist.dmgcon(this, this.dmgconTable, p, 3, 100);
          Elona.Resist.dmgcon(this, this.dmgconTable, p, 5, 200);
        }
      }

      // 0-HW / 226178-226708: 食材/食品固有效果（耐性、混乱、SAN、经验、以太病减轻等）
      if (Elona.IngredientFX && Elona.IngredientFX.apply) {
        const ifx = Elona.IngredientFX.apply(this, p, it);
        if (ifx && ifx.messages) {
          for (const m of ifx.messages) this.log(m);
        }
      }

      // 226709-226804：食物附魔的食用效果（体力/魔力吸取、属性与技能经验、
      //   潜力回复、属性维持 buff、终结、时停）
      if (Elona.EnchantFX && Elona.EnchantFX.applyFood) {
        const fx = Elona.EnchantFX.applyFood(this, p, it);
        if (fx.length) {
          const kinds = fx.map((x) => x.kind);
          if (kinds.indexOf('apocalypse') >= 0) this.log('你感到世界在扭曲……（终结发动）');
          if (kinds.indexOf('time-stop') >= 0) this.log('时间停止了。');
          if (kinds.indexOf('potential') >= 0) this.log('你的潜力发生了变化。');
          if (kinds.indexOf('growth-buff') >= 0) this.log('你感到成长变得容易了。');
        }
      }

      it.f[0] = (it.f[0] | 0) - 1;
      if (it.f[0] <= 0) it.f[0] = 0;
      this.log(`${who}吃完了 ${Elona.ItemDB.name(id)}（营养 +${gain}）。`);
      // 226079 chara_anorexia：患拒食症（cbit 986）时进食必定呕吐（201928-201933）。
      let vomited = null;
      if (Elona.Vomit && Elona.Status && Elona.Status.cbit(p, 986)) {
        vomited = Elona.Vomit.vomit(this, p);
        if (vomited) for (const m of vomited.messages) this.log(m);
      }
      // 314918-314921：吃太多（満腹度 > 12000*2）时有 1/5 概率呕吐
      if (Elona.Vomit) {
        const over = !vomited ? Elona.Vomit.afterEat(this, p) : null;
        if (over) { vomited = over; for (const m of over.messages) this.log(m); }
      }
      return { ok: true, gain, rotten, cursed, nutrition: p.get(22), vomited: !!vomited };
    }

    /**
     * 0-EY：投掷食物命中角色时的「瞬间进食」（341640-341647 → label_2945/2946）。
     * 把外部物品临时挂到进食者背包上，复用 finishEating 的全部结算（营养 / 经验 /
     * 附魔 / 拒食症呕吐），再撤掉临时槽；物品耗尽后由调用方从地面容器移除。
     */
    eatItemNow(eater, it) {
      if (!eater || !it || (it.f[0] | 0) <= 0) return { ok: false, reason: 'no-item' };
      const inv = eater.inv || (eater.inv = []);
      let idx = -1;
      for (let i = 0; i < inv.length; i++) {
        if (!inv[i] || (inv[i].f[0] | 0) <= 0) { idx = i; break; }
      }
      if (idx < 0) { idx = inv.length; inv.push(it); } else { inv[idx] = it; }
      eater.set(142, idx);
      const res = this.finishEating(eater);
      if (inv[idx] === it) inv[idx] = null;
      return res;
    }

    /** 食物 → 技能经验表（225170-225380、225710-226000） */
    foodSkillGrowth(it, f20, f26) {
      const type = idiv(it.f[25] | 0, 1000);
      let list;
      // 225710-226000: 草药固有成长（422..427）
      if (it.id === 425) {
        // 225710: 胃石草（ストマフィリア）全属性 130
        list = [[10, 130], [11, 130], [17, 130], [16, 130], [12, 130],
          [13, 130], [14, 130], [15, 130], [18, 130]];
      } else if (it.id === 422) {
        // 225759: 力量耐久草（キュラリア）：筋力・体质各 600、速度 20、其他各 10
        list = [[10, 600], [11, 600], [17, 10], [16, 10], [12, 10],
          [13, 10], [14, 10], [15, 10], [18, 20]];
      } else if (it.id === 423) {
        // 225810: 魔力意志草（モージア）：魔力・意志各 600、速度 20、其他各 10
        list = [[10, 10], [11, 10], [17, 10], [16, 600], [12, 10],
          [13, 10], [14, 10], [15, 600], [18, 20]];
      } else if (it.id === 424) {
        // 225861: 灵巧感知草（マグラ）：灵巧・感知各 600、速度 20、其他各 10
        list = [[10, 10], [11, 10], [17, 10], [16, 10], [12, 600],
          [13, 600], [14, 10], [15, 10], [18, 20]];
      } else if (it.id === 426) {
        // 225912: 魅力学习草（アルラウネ）：魅力・学习各 600、速度 20、其他各 10
        list = [[10, 10], [11, 10], [17, 600], [16, 10], [12, 10],
          [13, 10], [14, 600], [15, 10], [18, 20]];
      } else if (it.id === 427) {
        // 225963: 梦境草/原种（夢の絵の具）：全属性各 50、速度 300
        list = [[10, 50], [11, 50], [17, 50], [16, 50], [12, 50],
          [13, 50], [14, 50], [15, 50], [18, 300]];
      } else if (type === 1 || it.id === 571) {
        list = [[10, 30], [11, 40], [17, 10]];
      } else if (type === 8) {
        list = [[17, 20], [13, 20], [15, 20]];
      } else if (type === 2 || it.id === 1103) {
        list = [[15, 50], [14, 50]];
      } else if (type === 3 || it.id === 1102) {
        list = [[16, 50], [17, 20], [13, 30]];
      } else if (type === 5) {
        list = [[10, 25], [12, 25], [14, 25], [11, 25]];
      } else if (type === 6) {
        list = [[16, 40], [12, 30], [14, 30]];
      } else if (type === 4) {
        list = [[14, 40], [12, 40], [13, 20]];
      } else if (type === 7 || type === 9) {
        list = [[11, 60], [12, 40]];
      } else {
        // 225745-225748：普通食物，全属性小幅成长
        list = [[10, 130], [11, 130], [17, 130], [16, 130], [12, 130],
          [13, 130], [14, 130], [15, 130], [18, 130]];
      }
      return list.map(([id, base]) => {
        let exp = base + (type === 0 ? 0 : f20);
        // 225475-225491：味道修正
        if (f26 > 0) {
          if (f26 < 3) exp = idiv(exp, 2);
          else exp = idiv(exp * (50 + f26 * 20), 100);
        }
        return { id, exp };
      });
    }

    /**
     * 0-FX：开始读书 —— *label_2947（313738-313760）。
     *   var_400 = 难度：783 教材 50；687 古书 50 + f25*50 + f25²*20；
     *             法术书 var_83(4, spellId)（本项目 actions.json 的 f[4]）
     *   var_58(141) = var_400 / (2 + 読書150) + 1   ← 阅读技能越高读得越快
     *   var_58(142) = 书；之后每回合递减，减到 0 才走 313864 的结算。
     */
    beginReading(idx, opts) {
      const p = this.player;
      const it = p.inv && p.inv[idx];
      if (!it) return { ok: false, reason: 'no-item' };
      const A = Elona.Actions;
      if (!A) return this.readSpellbook(p, it);
      const entry = Elona.ItemUse.entryOf(it.id, 13);
      const spellId = entry && entry.spell ? (entry.spell | 0) : 0;
      const eid = it.id | 0;
      let diff;
      if (eid === 783) diff = 50;
      else if (eid === 687) {
        const n = it.f[25] | 0;
        diff = 50 + n * 50 + n * n * 20;
      } else diff = (spellId && Elona.Spell) ? (Elona.Spell.field(spellId, 4) | 0) : 100;
      // 313780-313785：书的祝福/诅咒修正 —— 祝福 `×100/120`，诅咒 `×150/100`
      const bless = it.f[17] | 0;
      if (bless >= 1) diff = idiv(diff * 100, 120);
      else if (bless <= -1) diff = idiv(diff * 150, 100);
      if (diff <= 0) diff = 100;
      const lit = p.skill ? (p.skill(150) | 0) : 0;   // 読書
      const turns = idiv(diff, 2 + lit) + 1;
      const started = A.begin(this, 2, turns, { idx, id: eid, spellId, diff });
      if (!started.ok) { this.log(started.message || '现在不能读书。'); return started; }
      // 313765：`item_separate var_579` —— 读的是「拆出来的那一份」，
      //   读完 removeitem 1 才不会把整叠一起烧掉。
      if (Elona.ItemDB && Elona.ItemDB.separate && (it.f[0] | 0) > 1) {
        try { Elona.ItemDB.separate(p, idx); } catch (e) { /* 槽位异常时保持原样 */ }
      }
      const verb = eid === 687 ? '解读' : (eid === 783 ? '研究' : '读');
      this.log(`你开始${verb}${Elona.ItemDB.name(eid)}。（约 ${turns} 回合）`);
      this.endTurn();
      return { ok: true, action: 'reading', spellId, turns, reading: true };
    }

    /**
     * 0-FX：持续行动完成结算 —— 只有 var_58(141) 减到 0 且没被中断才会进来。
     * 由 core/actions.js 的通用倒计时调用。
     */
    completeRowAct(type, payload) {
      const pl = payload || {};
      const A = Elona.Actions;
      if (type === 2) {
        const it = (this.player.inv || [])[pl.idx] || null;
        if (!it || (it.f[0] | 0) <= 0) return { ok: false, reason: 'book-gone' };
        return this.settleReading(it, pl.spellId | 0);
      }
      if (type === 12 && Elona.Craft && Elona.Craft.finish) {
        // 0-FY：調合（*label_2659 → *label_2658）—— 回合数已在 rowact 里消耗完
        return Elona.Craft.finish(this, pl);
      }
      if (type === 10 && pl.campMode) {
        // 0-FY：*label_2932 的建设(101) 分支
        if ((pl.campMode | 0) === 101) return this.completeCampRowAct(pl);
        // 0-FZ：14 伐採 / 103 采摘 / 104 训练 / 102 拉门（311614-311800）
        if (Elona.Camp && Elona.Camp.rowactFinish) return Elona.Camp.rowactFinish(this, pl);
        return this.completeCampRowAct(pl);
      }
      if (type >= 26 && type <= 28 && Elona.Work) {
        // 0-GB：按 *label_2927 结算（配额削减 + 歇了口气），不再凭空发金币
        return Elona.Work.finish(this, type, pl);
      }
      if (type === 29 && Elona.Work) {
        return Elona.Work.begFinish(this, pl);
      }
      // 0-GC：特技型持续行动的完成段（19-23 / 33 / 30 / 31 / 16 / 18）
      if (Elona.Social && ((type >= 19 && type <= 23) || type === 33
        || type === 30 || type === 31 || type === 16 || type === 18)) {
        return Elona.Social.finish(this, type, pl);
      }
      if (typeof pl.onDone === 'function') return pl.onDone(this, type, pl);
      this.log(`你完成了${A ? A.rowactName(type) : '行动'}。`);
      return { ok: true, type };
    }

    /** 0-FY：书页消耗（类方法入口，实现见模块级 consumeBookPage） */
    consumeBookPage(it, force) { return consumeBookPage(it, force); }

    /**
     * 0-FY：*label_2932 的 101 建设 / 104 训练完成段（311715-311724 / 311770-311785）。
     *   101 调用 *label_2979 在世界地图落地据点；本项目接到 Property.build，
     *   若该道具不是产权书则只把 f[21] 标成「已建成」（差异见 0-FY.6）。
     */
    completeCampRowAct(pl) {
      const mode = pl.campMode | 0;
      const p = this.player;
      if (this.setV65) this.setV65(91, 0);
      if (mode === 101) {
        const it = (p.inv || []).find((x) => x && (x.f[0] | 0) > 0 && (x.id | 0) === (pl.itemId | 0));
        if (it) {
          it.f[21] = 3;                       // var_99(21) = 3：已建成
          if (Elona.Property && Elona.Property.isBuildItem(it) && Elona.Property.build) {
            const r = Elona.Property.build(this, it, { confirmed: true });
            this.log(r && r.ok ? `你建好了避难所。${r.message || ''}` : '避难所组装完了，但这里放不下据点。');
          } else {
            this.log('你建好了避难所。');
          }
        } else {
          this.log('你建好了避难所。');
        }
      } else if (mode === 104) {
        // 0-FZ：训练经验改由 Camp.rowactTick 每回合发放（311351-311400），
        //   完成段（311770-311785）只播报并把 var_2392 清零。
        this.log('你完成了训练。');
        if (this.setV65) this.setV65(2392, 0);
      } else {
        this.log('你完成了工作。');
      }
      return { ok: true, mode };
    }

    /**
     * 0-FY：读书每回合的 *label_2217（215469-215570）判定。
     *   var_1442 = 1；按 (読書150 × 属性能力 × 4 + 250) 与书的难度互掷，
     *   失败时 rowactend + 书页 -1，并附带吸魔 / 混乱 / 召唤等副作用。
     *   返回 {failed:true} 时由 Actions.tickRowAct 提前结束 rowact（不结算）。
     */
    tickReading(pl) {
      const p = this.player;
      if (!pl) return null;
      const it = (p.inv || [])[pl.idx] || null;
      if (!it || (it.f[0] | 0) <= 0) return { failed: true, reason: 'book-gone' };
      // 212051-212052（*label_2153）：`skillexp 150, 0, 15, 10, 100` ——
      //   313768 在读的**每一回合**、成败判定（313786 的 *label_2217）**之前**调用，
      //   所以这一页读崩了也照样涨「読書」。此前只在读完时给经验，读失败一点不长，
      //   与原版不符。
      if (Elona.Stats && Elona.Stats.skillExp) {
        Elona.Stats.skillExp(p, 150, 0, 15, 10, 100, this);
      }
      const diff = Math.max(1, pl.diff | 0);
      const lit = p.skill ? (p.skill(150) | 0) : 0;                 // 読書
      const ability = Math.max(1, p.skill ? (p.skill(16) | 0) : 1); // var_82(16)
      const r = (n) => this.rng.rnd(Math.max(1, n | 0));
      let bad = false;
      // var_58(253) 盲目 / var_58(254) 混乱：原版必失败 / 3/4 失败
      const blind = Elona.Status && Elona.Status.cbit ? (Elona.Status.cbit(p, 978) | 0) : 0;
      if (blind) bad = true;
      else if (r((lit + ability) * ability * 4 + 250) < r(diff + 1)) {
        if (r(7) === 0) bad = true;
        if (ability * 10 < diff && r(ability * 10 + 1) < r(diff + 1)) bad = true;
        if (ability * 20 < diff && r(ability * 20 + 1) < r(diff + 1)) bad = true;
        if (ability * 30 < diff && r(ability * 30 + 1) < r(diff + 1)) bad = true;
      }
      if (!bad) return { failed: false };
      // 失败演出（215525-215570 的三选一；召唤怪物分支本项目不生成怪，折算为提示）
      if (r(4) === 0) {
        // 215530-215534：先提示被吸魔，再对玩家执行 dmgmp var_243, var_58(56, var_243)
        //   （按最大 MP 扣除，MP 扣成负值时在 dmgmp 内触发魔力反噬）
        this.log('你被吸走了魔力！');
        const drain = Math.max(1, p.mpMax | 0);
        if (Elona.Status && Elona.Status.dmgmp) {
          Elona.Status.dmgmp(p, drain, this);
        } else {
          p.mp = (p.mp | 0) - drain;
        }
      } else if (r(4) === 0) {
        this.log('太难懂了！头脑一片混乱。');
      } else {
        this.log('魔力之涡发生了异变，阅读被迫中断。');
      }
      const gone = consumeBookPage(it, false);
      if (gone) this.log(`${Elona.ItemDB.name(it.id)}化作了尘土。`);
      return { failed: true, reason: 'vortex', consumed: gone };
    }

    /**
     * 阅读结算 —— *label_2947（313802-313931）。
     *   783 レシピ：学配方 var_500(f[23])++，书必定消失；
     *   687 古書物：深淵魔力 += (f[25]+1)*100（上限 100000），f[26]=1、f[9]=1，不消耗；
     *   其它魔法书：gain = (rnd(51)+50) * (90 + 暗記165 + (暗記>0)*20) / 200 + 100，
     *     上限 999；skillgain(法术技能, 1, gain)；已读标记 var_498(2,bookId)=1；
     *     同伴获得 skillexp 150 / 400 与 165 / (10 + 难度/2)；最后 f[9]--。
     * 【已核对】313864 增益用的是 var_82(165)（暗記），而回合数 313751 用
     *   var_82(150)（読書）—— 0-FX 文档曾把 165 记成偏差，实为源码正确行为。
     * 【注】分回合阅读由 beginReading / completeRowAct 承接；本函数也是
     *   opts.instant 的立即结算入口。
     */
    settleReading(it, spellId) {
      const p = this.player;
      const eid = it.id | 0;
      const bname = Elona.ItemDB.name(eid);

      // 0-Z16 / 326218-326245：遗产权书 511（效果 1128）——var_65(97)+=3。
      //   源码在 var_243 != 0（NPC 使用）时无事发生；玩家侧给 3 次继承权。
      if ((spellId | 0) === 1128 || eid === 511) {
        // 326229：源码读权书时 `snd 24`（音效素材在 sndtable 24 项）
        this.playSnd(24);
        if (Elona.Heirloom && Elona.Heirloom.claim) {
          const r = Elona.Heirloom.claim(this);
          if (r && r.ok) {
            this.log(`你被认可为遗产继承人（+3）。现在你可以继承 ${r.total} 件遗产。`);
            return { ok: true, effect: 1128, claim: true, rights: r.total };
          }
        }
        return { ok: false, reason: 'no-heirloom', effect: 1128 };
      }

      // 313802-313827：レシピ（教材）
      if (eid === 783) {
        if ((it.f[25] | 0) === 0) {
          this.log('这张纸片上没有写任何配方。');
          return { ok: false, reason: 'empty-recipe' };
        }
        const rid = it.f[23] | 0;
        if (!this.knownRecipes) this.knownRecipes = {};
        // 313832：`var_500(var_99(23, var_579))++` —— 是累加而不是置 1
        this.knownRecipes[rid] = (this.knownRecipes[rid] | 0) + 1;
        // 313833：item_identify 1（先鉴定，再销毁）
        if (Elona.ItemDB && Elona.ItemDB.identify) Elona.ItemDB.identify(it, 1);
        // 313834：removeitem 1 —— 只去掉正在读的这一份（前面已 item_separate）
        if ((it.f[0] | 0) > 1) it.f[0] = (it.f[0] | 0) - 1;
        else consumeBookPage(it, true);
        const rname = (Elona.Craft && Elona.Craft.recipeName)
          ? Elona.Craft.recipeName(rid) : ('#' + rid);
        this.log(`你记住了「${rname}」的配方！${bname}化作了飞灰。`);
        return { ok: true, recipe: rid, learned: true, recipeName: rname };
      }

      // 313828-313863：古書物 / 解読用石
      if (eid === 687) {
        if (!Elona.Abyss || !Elona.Abyss.decode) {
          this.log('你无法解读这本书。');
          return { ok: false, reason: 'no-abyss' };
        }
        const ab = Elona.Abyss.decode(this, it);
        this.log(`你解读了 ${bname}！${ab.message || ''}`);
      // 313880-313910：解读古書物时视野内**其他**同伴获得 150（400）。
      //   源码 `if (cnt == 0) continue`，读者本人不吃这一份；687 不再给 165。
      if (Elona.Stats && Elona.Stats.skillExp && this.charas) {
        for (const c of this.charas) {
          if (!c || c === p || (c.get(0) | 0) !== 1) continue;
          if (Math.max(Math.abs(c.x - p.x), Math.abs(c.y - p.y)) > 5) continue;
          Elona.Stats.skillExp(c, 150, c.index | 0, 400, 0, 0, this);
        }
      }
        return Object.assign({ ok: true, decoded: true, book: eid }, ab);
      }

      // 313765-313790：读书的每回合收益（読書 15 点）在 tickReading 里发，
      //   所以「读完」这一步不再重复给 150 经验（315315 的 25 点属于即时阅读/卷轴路径）。
      if (!spellId) { this.log('这本书无法解读。'); return { ok: false, reason: 'no-spell' }; }
      const readSkill = p.skill(165) | 0;                 // 暗記（313864）
      let gain = idiv((this.rng.rnd(51) + 50) * (90 + readSkill + (readSkill > 0 ? 20 : 0)), 200) + 100;
      if (gain > 999) gain = 999;
      if (Elona.Stats && Elona.Stats.skillGain) {
        Elona.Stats.skillGain(p, p.index, spellId, 1, gain, this);
      }
      const stock = p.spellStock ? p.spellStock[spellId - 400] : 0;
      // var_498(2, bookId) = 1（已读过的书，313877-313880）
      if (!this.readBooks) this.readBooks = {};
      this.readBooks[eid] = 1;
      // item_identify（313904）
      if (Elona.ItemDB && Elona.ItemDB.identify) Elona.ItemDB.identify(it, 1);
      // 315317-315319：魔法书（1292/709/549/411/398/390/389/388/384/242/17）
      //   且已有「暗記」潜力时再练 165（50），并给威力/魔力加成。
      const MEMORIZE_BOOKS = [1292, 709, 549, 411, 398, 390, 389, 388, 384, 242, 17];
      if (MEMORIZE_BOOKS.indexOf(eid) >= 0 && (p.skill(165) | 0) > 0
        && Elona.Stats && Elona.Stats.skillExp) {
        Elona.Stats.skillExp(p, 165, p.index | 0, 50, 0, 0, this);
      }
      const gone = consumeBookPage(it, false);
      this.log(`你读完了 ${bname}，魔力库存 +${gain}（当前 ${stock}）。${gone ? '书化作了尘土。' : ''}`);
      return { ok: true, spellId, gain, stock, bookGone: gone };
    }

    readSpellbook(p, it) {
      const entry = Elona.ItemUse.entryOf(it.id, 13);
      const spellId = entry && entry.spell ? (entry.spell | 0) : 0;
      // 315315：即时阅读（不分回合的那条 *label_2955 路径）——
      //   `skillexp 150, var_243, 25, 2`。分回合读书的对应收益是每回合 15 点
      //   （212052，见 tickReading），两者不会叠加。
      if (Elona.Stats && Elona.Stats.skillExp) {
        Elona.Stats.skillExp(p, 150, 0, 25, 2, 0, this);
      }
      const r = this.settleReading(it, spellId);
      this.endTurn();
      return r;
    }

    /**
     * 射线魔法的颜色（按法术名里的属性关键词，用于渲染层的光束）。
     * 源码没有显式色表（用的是 anime.bmp 的动画编号），这里按属性给近似色。
     */
    beamColor(id) {
      const S = Elona.Spell;
      const nm = (S && S.actionName) ? (S.actionName(id) || {}) : {};
      const s = `${nm.ch || ''}${nm.jp || ''}`;
      if (/冷|冰|水/.test(s)) return '#8fd8ff';
      if (/火|热|炎|獄|狱/.test(s)) return '#ff9a4a';
      if (/雷|电|電/.test(s)) return '#ffe76a';
      if (/暗|冥|幽|死/.test(s)) return '#b48cff';
      if (/幻/.test(s)) return '#ff9ad8';
      if (/毒/.test(s)) return '#a6e05a';
      if (/音|声|聲/.test(s)) return '#ffd9a0';
      if (/魔/.test(s)) return '#c9a6ff';
      return '#dff0ff';
    }

    /**
     * 玩家咏唱法术/能力 —— *label_2950 的玩家路径（315507-315573）。
     * 消耗：MP（calcspellcostmp）+ 魔力库存（calcspellcoststock）；
     * 失败率：calcspellfail（var_1430）；效果：Spell.cast（前置检查 + *label_2960）。
     * @param {number} id 法术/能力 id（400-599）
     */
    castPlayerSpell(id, opts) {
      const p = this.player;
      const S = Elona.Spell;
      if (!S) return { ok: false, reason: 'no-spell' };
      const slot = id - 400;
      const stock = p.spellStock ? (p.spellStock[slot] | 0) : 0;
      if (stock <= 0) { this.log('你还没有习得这个法术。'); return { ok: false, reason: 'no-stock' }; }

      const f1 = S.field(id, 1);
      const f3cls = idiv(S.field(id, 3) | 0, 1000) * 1000;      // var_938 目标类别
      let target = p;
      // 315755-315770：var_938 == 3000 || 10000（自身/以自身为中心的球形范围魔法，如 431/432/433）
      //   无需事先锁定敌人，直接以施法者自身为中心发动。
      const selfOnly = f1 === 0 || f1 === 4 || f1 === 5 || idiv(f1, 1000) === 1
        || f3cls === 3000 || f3cls === 10000;
      if (!selfOnly) {
        // 【A115】目标选择统一走瞄准 UI：源码 315663-315707 在 `var_938 == 8000`
        //   时先「どの方向？」（*label_2893 八方向箭头）取该格角色，邻格没人则
        //   `var_2421 = 1` 继续咏唱（对地/落空）。因此优先使用瞄准结果
        //   `opts.target`（可能是 null = 那一格没人）；没有瞄准信息时
        //   （快捷槽直发 / AI / 控制台）才先取手动锁定目标，再退化成「最近的敌人」。
        const hasAim = !!(opts && 'target' in opts);
        if (hasAim) {
          const t = opts.target;
          target = (t && (t.get(0) | 0) === 1 && (t.hp | 0) > 0) ? t : null;
          // 方向系（8000）允许「那一格没人」→ 对地发动（315679）；其它类别必须有目标
          if (!target && f3cls !== 8000) {
            this.log('那里没有可以瞄准的目标。');
            return { ok: false, reason: 'no-target' };
          }
        } else if (f3cls === 8000) {
          // 玩家还没有选方向 —— 交给 UI 打开箭头（315670「どの方向？」）
          return { ok: false, reason: 'need-direction', spell: id };
        } else if (f3cls === 7000) {
          // 地面指定（7000）：无 opts.tile 时交给下面的 precheck 返回 need-tile
          target = null;
        } else {
          // 300333-300382（*label_2836）：**统一走默认索敌**校验锁定槽 ——
          //   目标离场 / 已死亡 → 清槽；锁定的是同伴 → 也是清槽重挑
          //   （候选表按 敌对→中立→非同伴 三轮筛，同伴/盟友永远不作为默认目标）。
          //   0-Z98：此前这里是直接读 Aim.target() 并原样使用，锁定槽只要残留一个
          //   同伴的 index（读档、槽位复用、同伴占用了旧的怪物槽），攻击魔法就会
          //   「默认打同伴」——正是这次报告的现象。
          target = (Elona.Aim && Elona.Aim.autoLock) ? Elona.Aim.autoLock(this, p) : null;
          if (!target) target = Elona.Throw ? Elona.Throw.nearestEnemy(this, p, 20) : null;
          if (!target) { this.log('没有可以瞄准的目标。'); return { ok: false, reason: 'no-target' }; }
        }
      }
      // 地面指定（var_83(3,id) 的类别 7000）：玩家侧先选方向再咏唱（315674-315683）
      const tile = (opts && opts.tile) || null;
      const pre = S.precheck ? S.precheck(this, p, id, target, tile) : { ok: true, target, tile };
      if (!pre.ok && pre.reason === 'need-tile') return { ok: false, reason: 'need-tile' };
      if (!pre.ok) {
        // 315794「射程距離外だ。」/ 315720「その場所は見えない。」
        this.log(pre.reason === 'out_of_range' ? '射程距离外。'
          : (pre.reason === 'no_los' ? '那个地方看不见。' : '咏唱中止。'));
        return { ok: false, reason: pre.reason };
      }
      // 315779-315785（*label_2838）：对非敌对目标（var_58(9, target) >= 0）施放单体攻击/指向法术前确认
      const finalTarget = pre.target || target;
      if (!selfOnly && finalTarget && finalTarget !== p && (finalTarget.get(9) | 0) >= 0
        && (f3cls === 2000 || f3cls === 6000 || f3cls === 9000)
        && !(opts && opts.confirmed)) {
        if (Elona.attackConfirm) {
          Elona.attackConfirm(this, finalTarget, (ok) => {
            if (ok) {
              this.castPlayerSpell(id, Object.assign({}, opts || {}, { target: finalTarget, confirmed: true }));
            }
          });
          return { ok: false, reason: 'confirm-attack', spell: id, target: finalTarget };
        }
      }
      // 214650-314656：艾赫卡托尔（神 4）信徒 —— 消耗 = cost/10 + rnd(cost+1)，最低 1
      //（wiki「魔法技能」页记作「艾赫卡托尔流魔术：咏唱消耗在 0.1~1.1 倍间浮动」）
      let mpCost = S.calcSpellCostMp(id, p, this);
      if ((p.get(61) | 0) === 4) {
        mpCost = idiv(mpCost, 10) + this.rng.rnd(mpCost + 1);
        if (mpCost < 1) mpCost = 1;
      }
      // 314655-314658：物种 1041（异世界猎豹）咏唱不消耗 MP（玩家物种恒 0，仅照抄分支）
      const freeCast = (p.get(27) | 0) === 1041;
      if (!freeCast && p.mp < mpCost && !(opts && opts.overcast)) {
        // 314562-314582：「マナが足りないが、それでも詠唱を試みる？」——
        // 允许超量施法（MP 扣成负值 → 魔力反噬）。UI 钩子由 main.js 注入；
        // 无钩子时退回旧行为（拒绝）。
        if (Elona.overcastConfirm) {
          Elona.overcastConfirm(this, id, (ok) => {
            if (ok) this.castPlayerSpell(id, Object.assign({}, opts || {}, { overcast: true }));
          });
          return { ok: false, reason: 'overcast', spell: id, mpCost };
        }
        this.log('MP 不足。');
        return { ok: false, reason: 'no-mp' };
      }
      const stockCost = S.calcSpellCostStock(id, p, this);

      // 消耗（314641-314645 玩家库存扣除；314658-314661 MP 走 dmgmp ——
      //   魔力漏出增幅 + MP 变负时的「魔力反噬」都在 dmgmp 内结算）
      if (!freeCast) Elona.Status.dmgmp(p, mpCost, this);
      p.spellStock[slot] = Math.max(0, stock - stockCost);

      const succRate = S.calcSpellFail(id, p, this);
      if (this.rng.rnd(100) >= succRate) {
        this.log('咏唱失败了。');
        this.endTurn();
        return { ok: false, reason: 'fail', failed: true };
      }
      const nameObj = S.actionName(id);
      const nm = nameObj ? (nameObj.ch || nameObj.en || nameObj.jp || `#${id}`) : `#${id}`;
      this.log(`你咏唱了 ${nm}。`);
      const r = S.cast(this, p, id, pre.target || target, tile);
      // 射线/球形/吐息/单体魔法箭/治疗/buff 等动画统一由 Spell.effectType* 内部 pushEffect 触发。
      // 314529-314536 → *label_2157：咏唱成功后练「法术技能」+「咏唱」，
      //   属性经验由 skillexp 按 var_83(0, 法术id) 递归给出（31933-31937）。
      if ((!r || r.ok !== false) && S.grantCastExp) {
        S.grantCastExp(this, p, id, pre.target || target);
      }
      // 效果自带的台词（406/407/412/429/430/461/464/465/466 …）
      if (r && r.message) this.log(r.message);
      for (const m of ((r && r.messages) || [])) this.log(m);
      if (r && r.request && Elona.consumeSpellRequest) Elona.consumeSpellRequest(r);
      this.endTurn();
      return r;
    }

    /**
     * 发动能力 / 特殊技能 —— *label_2958（315507-315573）。
     * 实现在 core/ability.js（便于单测），这里只做转发。
     * @param {number} id 600..879 为能力（需 var_98 已解锁）；300/301 为特殊技能
     */
    useAbility(id, opts) {
      if (!Elona.Ability) return { ok: false, reason: 'no-ability' };
      return Elona.Ability.use(this, id, opts);
    }

    // ---------- 射击 / 投掷 ----------

    /**
     * f 键（*label_2839 → *label_3005）。
     * 2836 会先用 `var_58(29, 主角)`（= 手动锁定的目标），没有才自动索敌，
     * 所以这里先看锁定目标，未锁定/已失效时才退化成「最近的敌人」。
     */
    fireAtNearest() {
      const p = this.player;
      const lock = Elona.Aim ? Elona.Aim.target(this) : null;
      if (lock && lock.chara) return this.fireAtTarget(lock.chara);
      const target = Elona.Throw ? Elona.Throw.nearestEnemy(this, p, 20) : null;
      if (!target) { this.log('没有可以射击的目标。'); return { ok: false, reason: 'no-target' }; }
      return this.fireAtTarget(target);
    }

    /**
     * 向指定目标射击 —— 与 fireAtNearest 共用同一结算（*label_2839 → *label_3005）。
     * 供 `*` 手动锁定目标后使用。
     */
    fireAtTarget(target) {
      const p = this.player;
      if (!target || (target.get(0) | 0) !== 1 || (target.hp | 0) <= 0) {
        this.log('目标已经不在了。');
        return { ok: false, reason: 'no-target' };
      }
      const r = Elona.Battle.rangedAttack(this, p, target);
      if (!r.ok) {
        const msg = {
          'no-weapon': '你没有装备射击武器。',
          'no-ammo': '需要装填箭矢或子弹。',
          'mismatch': '弹药的种类不匹配。',
        }[r.reason] || '无法射击。';
        this.log(msg);
        return r;
      }
      const a = r.result;
      if (!a) { this.log('射击失败。'); this.endTurn(); return r; }
      if (!a.hit) this.log(`你向 ${target.name} 射击 —— 未命中。`);
      else this.log(`你向 ${target.name} 射击${a.critical ? '（会心一击！）' : ''} —— ${a.dmg} 点伤害，剩余 HP ${target.hp}`);
      if (target.hp <= 0) {
        this.log(`${target.name} 被击倒了。`);
        // 0-GH：近战 / 远程 / 法术 / 能力统一走 Battle.onDeath
        //   （经验、招募、盗窃、暗棺、竞技场、掉落、坐骑、士气、委托）
        const dth = Elona.Battle.onDeath(this, target, this.player);
        if (Elona.Quest && dth && dth.quest) {
          for (const pr of dth.quest) {
            this.log(`委托进度：${Elona.Quest.progressText(this, pr.quest)}` +
              (pr.completed ? '（可以报告了）' : ''));
            // 野外达成（1008 讨伐 / 1010 特定怪）也要提示回委托人处报告；
            // 委托地图内由 QuestMap.onKill 统一提示，避免重复。
            if (pr.completed && !this.questMap) {
              const who = (pr.quest && pr.quest.clientName) || '委托人';
              this.log(`日志已更新。回去找${who}汇报委托，领取报酬吧。`);
            }
          }
        }
        // 委托地图的完成判定已统一挂到 Battle.onDeath（覆盖法术/能力/同伴击杀），
        // 这里不再重复调用，避免出现两条相同的「日志已更新」提示。
      }
      this.endTurn();
      return r;
    }

    /**
     * 开始投掷：选择背包下标后进入目标选择模式。
     * @param {number} idx 背包下标；投掷脚下物品时传 -1 并给出 item
     * @param {object} [item] 物品本体（地面物品）
     */
    beginThrow(idx, item) {
      if (!Elona.Throw) return { ok: false, reason: 'no-module' };
      const chk = item ? Elona.Throw.canThrowItem(this.player, item)
        : Elona.Throw.canThrow(this.player, idx);
      if (!chk.ok) {
        const msg = {
          'no-item': '没有这件物品。', equipped: '装备中的物品不能投掷。',
          'no-drop': '那是你重要的物品，无法投掷。', 'too-heavy': '太重了，投不出去……！',
          occupied: '这个怪物球里已经装了生物。',
        }[chk.reason] || '无法投掷。';
        this.log(msg);
        return chk;
      }
      this.throwState = item ? { itemIndex: -1, item } : { itemIndex: idx };
      return { ok: true, awaitingTarget: true };
    }

    /** 投掷到指定格 */
    throwAt(tx, ty) {
      if (!this.throwState) return { ok: false, reason: 'no-throw' };
      const idx = this.throwState.itemIndex;
      const item = this.throwState.item || null;
      this.throwState = null;
      const r = Elona.Throw.throwItem(this, this.player, idx, tx, ty, item ? { item } : undefined);
      // 表现层：源码在该例程里穿插的 `snd N` 全部按编号回放（340797/340812/340817 的失败音也在此列）
      this.playSndList(r && r.sounds);
      if (!r.ok) {
        this.log(r.reason === 'blocked' ? '那里投不过去。' : '投掷失败。');
        return r;
      }
      // 340898：投掷物飞行动画（var_1117 = 15 → *label_2111）
      this.throwFlyFx(r, r.itemId);
      // animeload（命中专例 87/10 等）→ 角色格上的动画
      for (const a of (r.anims || [])) this.playCharaAnim(a);
      // 0-Z9r：源码 340855 用 `itemname(var_579,1)` 传的是**物品实例**，
      // 已烹饪食物（f[26]>0）会显示料理名（乌冬面）。此前传数字 id 只得到原材料名（面粉）。
      // throwState.item 就是投出的那件实例；回退到背包槽位，再退到 id 名。
      const thrown = item || (this.player && this.player.inv
        ? this.player.inv[idx] : null);
      const nm = (thrown && Elona.ItemDB && Elona.ItemDB.instanceName)
        ? Elona.ItemDB.instanceName(thrown)
        : (Elona.ItemDB ? Elona.ItemDB.name(r.itemId) : `#${r.itemId}`);
      // 340846-340864：投掷「X は Y を投げた」/ 自泼「X は Y を浴びた」（var_2518）
      if (r.verb === 'pour') this.log(`你把 ${nm} 倒在了自己身上。`);
      else this.log(`你投出了 ${nm}${r.missed ? '（落点偏移）' : ''}。`);
      if (r.captured) {
        const c = r.captured;
        if (c.ok) this.log(c.little ? '小妹妹成为了同伴。'
          : `捕获成功！（生物 ${c.creatureId} / Lv ${c.level}）`);
        else {
          const msg = c.message || {
            immune: '那个生物无法捕获。', 'ball-level': '怪物球的等级不足。',
            'too-strong': '需要先把它削弱到濒死。', area: '这里无法捕获。',
            nothing: '什么也没有发生……', 'party-full': '同伴人数已达上限。',
          }[c.reason] || '捕获失败。';
          this.log(msg);
        }
      }
      if (r.placed) this.log('物品落在了地上。');
      // 0-GR：命中角色的效果文案（かばう / 命中 / 决斗 / 寄生 …）
      for (const m of (r.messages || [])) this.log(m);
      // 0-GR：341854-341858 貯金箱被打碎后散落金币
      if (r.ground && r.ground.gold > 0) this.log(`存钱罐碎了，散落 ${r.ground.gold} 枚金币。`);
      if (r.effect.includes('fire')) this.log('燃起了火焰！');
      if (r.effect.includes('acid')) this.log('溅出了酸液！');
      if (r.effect.includes('smoke')) this.log('烟雾弥漫开来。');
      // 340898-340902：原版投掷的飞行动画（*label_2111）在本**次行动内**同步演完，
      //   之后才轮到其他角色。这里把回合推进延后到动画结束，避免「物品还在飞、
      //   目标已经走开」的观感（会让人误以为投掷落空）。
      this.deferEndTurnForFx(280);
      return r;
    }

    /**
     * 延迟推进回合，等飞行动画播完（投掷用）。
     *
     * 源码里 `gosub *label_2111` 是同步演出（HSP 的 await 式等待），玩家行动全部
     * 结算完毕才进入 `*label_4353` 的角色行动扫描；所以「NPC 先动、道具后到」
     * 在原版不会发生。网页的演出是异步的，因此把 endTurn 挂到动画结束之后。
     *
     * 没有渲染器（Node 测试 / 无动画环境）时立即推进，保持同步语义，
     * 免得既有测试要等 setTimeout。
     */
    deferEndTurnForFx(ms) {
      const wait = Math.max(0, ms | 0);
      if (!Elona.renderer || typeof setTimeout !== 'function' || !wait) {
        this.endTurn();
        return;
      }
      const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
      this.turnLock = now + wait;
      if (this._turnTimer) clearTimeout(this._turnTimer);
      this._turnTimer = setTimeout(() => {
        this._turnTimer = null;
        this.turnLock = 0;
        this.endTurn();
      }, wait);
    }

    /** 动画未播完时锁定输入（main.js 的键盘入口会检查） */
    isTurnLocked() {
      if (!this.turnLock) return false;
      const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
      return now < this.turnLock;
    }

    /** 装填/切换弹药（A 键 → label_2852 301414-301501） */
    cycleAmmo() {
      const p = this.player;
      let slot = -1;
      for (let n = 0; n < 30; n++) {
        if (Math.floor(p.get(100 + n) / 10000) === 11) { slot = n; break; }
      }
      if (slot < 0) { this.log('你没有装备弹药。'); return { ok: false, reason: 'no-ammo' }; }
      const idx = (p.get(100 + slot) % 10000) - 1;
      const ammo = p.inv && p.inv[idx];
      if (!ammo) { this.log('弹药槽是空的。'); return { ok: false, reason: 'empty' }; }
      // 特殊弹选择（var_99(9)）；普通弹药只有「通常弹」一种
      const cur = (ammo.f[9] === undefined ? -1 : (ammo.f[9] | 0));
      const types = [];
      for (let n = 0; n < 15; n++) {
        const v = ammo.f[40 + n * 2];
        if (!v) break;
        if (Math.floor(v / 10000) === 9) types.push(n);
      }
      if (!types.length) { this.log(`${Elona.ItemDB.name(ammo.id)}：通常弹（无限）。`); return { ok: true, type: -1 }; }
      const next = types.indexOf(cur) + 1;
      const sel = next >= types.length ? -1 : types[next];
      ammo.f[9] = sel;
      this.log(sel === -1 ? '当前弹药：通常弹（无限）。' : `当前弹药：特殊弹 #${sel + 1}。`);
      return { ok: true, type: sel };
    }

    // ---------- 表现效果（mef type 7 事件） ----------

    /** 事件 21：粒子飞散（*label_4376 209864-209928 的近似表现） */
    addParticles(x, y) {
      this.effects.push({ kind: 'particles', x, y, t: (typeof performance !== 'undefined' ? performance.now() : Date.now()) });
    }

    updateEffects(now) {
      if (!this.effects.length) return;
      const t = now || (typeof performance !== 'undefined' ? performance.now() : Date.now());
      // 0-GW：光束动画有自己的时长（e.dur），不能一律按 900ms 清掉
      this.effects = this.effects.filter((e) => t - e.t < Math.max(900, (e.dur | 0) + 600));
    }

    // ---------- 表现层：音效 / 角色动画 / 投掷轨迹 ----------

    /**
     * 播放原版 `snd N`。
     * 编号→文件名见 `js/sndtable.js`（由 start.hsp 的 sndload 表生成，307 项）。
     * 纯表现：没有音频层、浏览器未解锁自动播放、素材缺失都只静默返回，不影响逻辑。
     */
    playSnd(n) {
      const id = n | 0;
      if (!id) return;
      if (!Elona.Audio || typeof Elona.Audio.playIndex !== 'function') return;
      try { Elona.Audio.playIndex(id); } catch (e) { /* 无声卡 */ }
    }

    /** 批量播放（投掷结果里的 sounds 序列，按源码出现顺序） */
    playSndList(list) {
      if (!list || !list.length) return;
      for (const n of list) this.playSnd(n);
    }

    /**
     * 原版 `animeload N, chara` —— 在角色所在格播放第 N 号动画。
     * 素材是 `assets/graphic/anime{N}.bmp`：96×96 一帧、从左到右（多行时先行后列），
     * 原版以 gmode 2（加算）绘制，所以黑色即透明；渲染层用 `lighter` 复现。
     * 帧间隔按源码 `var_1072`（毫秒/帧，源码多处临时抬到 50），这里取 50ms。
     */
    playCharaAnim(a) {
      if (!a || !(a.id | 0)) return;
      const idx = a.chara | 0;
      if (idx < 0) return;
      let ch = null;
      for (const o of (this.charas || [])) {
        if (o && (o.index | 0) === idx) { ch = o; break; }
      }
      if (!ch || (ch.get(0) | 0) !== 1) return;
      const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
      // 0-ZAd：`delay`（毫秒）用于按源码顺序串起同一个技能的多个 animeload
      //   （如魔仪迦的 40 → 92×2 → 43×3）。renderer 对 age < 0 的帧直接跳过。
      this.effects.push({ kind: 'anime', t: now + (a.delay | 0), id: a.id | 0, x: ch.x, y: ch.y,
        dur: 50 * 12 });
    }

    /**
     * 340898-340902：`var_1117 = 15`（投掷物飞行特效编号）+ `gosub *label_2111`。
     * 网页用「物品图标从投掷者抛物线飞向落点」表现（*label_2111 是原版的
     * gcopy/gzoom 逐帧叠加，无法搬过来）。
     */
    throwFlyFx(r, itemId) {
      if (!r || !r.from) return;
      const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
      this.effects.push({ kind: 'throwfly', t: now, dur: 260, itemId: itemId | 0,
        x0: r.from.x | 0, y0: r.from.y | 0,
        x1: r.target ? (r.target.x | 0) : (r.from.x | 0),
        y1: r.target ? (r.target.y | 0) : (r.from.y | 0) });
    }

    /**
     * A522：能力过场立绘（源码 210326-210350 / 317679 / 321438）。
     *   var_1330 = var_58(7,c)%1000 + var_58(435,c)*1000 + refchara(var_58(27,c),5)*10000
     *   （`%` 是源码的 `\` 取余）；玩家自己（槽 0）时 var_1330 = -1，不显示。
     *   源码 `exist user\graphic2\cutinN.bmp`：文件不存在则退化为 snd 177 + animeload 92，
     *   存在则设 var_1117=66 走 *label_2111 的 10 帧旋转演出。
     *   本项目素材已镜像 9 张（cutin4/222/253/254/447/50447/525/526/60222），
     *   编号计算与存在性检测在此完成；实际绘制由 renderer.drawCutin 按帧复现 grotate。
     * @param {object} c 能力使用者（var_243）
     * @returns {number} 算出的 cutin 编号（-1 表示不显示）
     */
    playCutin(c) {
      if (Elona.Options && Elona.Options.values && (Elona.Options.values.cutin_select | 0) !== 0) {
        return -1;
      }
      const no = this.cutinNo(c);
      if (no < 0) return -1;                     // 源码：var_243==0 → -1
      // 素材存在性：本项目已知 9 张；未在集合内的编号按源码 exist 失败处理。
      if (CUTIN_KNOWN.indexOf(no) < 0) {
        this.playSnd(177);                       // 源码：文件不存在 → snd 177
        return no;
      }
      const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
      this.playSnd(177);                         // 210340 / 317683：切图同时 snd 177
      this.effects.push({ kind: 'cutin', t: now, dur: 1000, no: no | 0 });
      return no;
    }

    /** 立绘编号（210326-210350 的 var_1330）；-1 = 玩家自己，不显示 */
    cutinNo(c) {
      if (!c || (c.index | 0) === 0) return -1;
      const field7 = c.get ? (c.get(7) | 0) : 0;
      const field435 = c.get ? (c.get(435) | 0) : 0;
      const species = c.get ? (c.get(27) | 0) : 0;
      // refchara(种族,5) 走 *label_3105 的 creature-special 分派；本项目只对
      // 已有 cutin 素材的种族还原高位，其余返回 0（= 没有对应过场图）。
      let hi = 0;
      if (Elona.CharaFactory && Elona.CharaFactory.ref) {
        try {
          const rec = Elona.CharaFactory.ref(species);
          hi = rec && rec.fields ? (rec.fields['5'] | 0) : 0;
        } catch (e) { hi = 0; }
      }
      const idiv = (a, b) => (b === 0 ? 0 : Math.trunc(a / b));
      return ((field7 % 1000) + 1000) % 1000 + field435 * 1000 + hi * 10000;
    }

    /**
     * 是否有可用的过场立绘（源码 `exist user\graphic2\cutinN.bmp`）。
     * 没有时源码改播 `repeat 2 animeload 92`，所以技能动画表需要先问这里。
     */
    cutinExists(c) {
      if (Elona.Options && Elona.Options.values && (Elona.Options.values.cutin_select | 0) !== 0) {
        return false;
      }
      const no = this.cutinNo(c);
      return no >= 0 && CUTIN_KNOWN.indexOf(no) >= 0;
    }

    // ---------- 地面物品 ----------
    /** 取 (x,y) 上的第一件地面物品 */
    groundItemAt(x, y) {
      for (const it of this.groundItems) {
        if (it && it.f[0] > 0 && it.f[5] === x && it.f[6] === y) return it;
      }
      return null;
    }

    /** 更新格子的“有物品”标记（var_704(x,y,4)；本实现用 1/0 近似原版的图块打包值） */
    refreshGroundCell(x, y) {
      const cell = this.map && typeof this.map.cell === 'function' ? this.map.cell(x, y) : null;
      if (!cell) return;
      cell[4] = this.groundItemAt(x, y) ? 1 : 0;
    }

    /**
     * 找一个能放下角色的空格（对应 `*label_2236` 的落点搜索，219237-219330）。
     *   先试指定格，再按 `±rnd(cnt+1)` 随机偏移，最后环形兜底。
     *   `walkable()` 已把「有角色」「阻挡地形/特性」都算进去，所以不会重叠。
     * @returns {{x:number,y:number}|null}
     */
    findFreeCharaCell(x, y) {
      if (!this.map) return { x: x | 0, y: y | 0 };
      const cx = x | 0, cy = y | 0;
      const ok = (tx, ty) => {
        if (!this.map.inBounds(tx, ty)) return false;
        // 有角色占位（cell[1]）或阻挡地形 → 不能放
        if (typeof this.map.walkable === 'function') {
          if (!this.map.walkable(tx, ty)) return false;
        } else if (typeof this.map.check === 'function') {
          const r = this.map.check(tx, ty);
          if (!(r && r.walkable)) return false;
        }
        // 再按角色坐标兜底（cell[1] 在换图/调试移动后可能还没同步）
        for (const c of (this.charas || [])) {
          if (c && (c.get(0) | 0) === 1 && (c.x | 0) === tx && (c.y | 0) === ty) return false;
        }
        return true;
      };
      if (ok(cx, cy)) return { x: cx, y: cy };
      const R = (n) => (this.rng ? this.rng.rnd(Math.max(1, n | 0)) : 0);
      for (let cnt = 1; cnt <= 40; cnt++) {
        const tx = cx + R(cnt + 1) - R(cnt + 1);
        const ty = cy + R(cnt + 1) - R(cnt + 1);
        if (ok(tx, ty)) return { x: tx, y: ty };
      }
      for (let r = 1; r <= 12; r++) {
        for (let dy = -r; dy <= r; dy++) {
          for (let dx = -r; dx <= r; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
            if (ok(cx + dx, cy + dy)) return { x: cx + dx, y: cy + dy };
          }
        }
      }
      return null;
    }

    /**
     * 0-R0 / A519：已占用的地面槽数（`var_99(0, 5080..5479)` 中非空的堆）。
     * 上限见模块常量 `GROUND_SLOTS`（400）。
     */
    groundStackCount() {
      let n = 0;
      for (const it of (this.groundItems || [])) if (it && (it.f[0] | 0) > 0) n++;
      return n;
    }

    /**
     * 0-R0 / A519：**生成路径**的落格（对应 `itemcreate` 里的 `inv_getfreeid(-1)`）。
     *
     * 源码 29726-29736：地面槽满时提示
     * 「Too many item data! Some items in this area are destroyed.」并调 `item_compress`
     * 销毁若干低价值堆来腾位置。本项目 `groundItems` 不是定长槽表，无法给某一堆
     * 「腾位置」而不丢玩家东西，所以取最小惊讶的做法：**销毁这一个新物品**，
     * 同一次生成只提示一次（`groundOverflowWarned`）。
     *
     * @param {object} it   新生成的地面物品
     * @param {object} [opt] { warn: false } 静默（不给提示）
     * @returns {boolean} 是否真的放到地上
     */
    pushGroundItem(it, opt) {
      if (!it || (it.f[0] | 0) <= 0) return false;
      if (this.groundStackCount() >= GROUND_SLOTS) {
        it.f[0] = 0;
        if (!opt || opt.warn !== false) {
          if (!this.groundOverflowWarned) {
            this.groundOverflowWarned = true;
            this.log('物品太多了！附近的一些物品被破坏了。');
          }
        }
        return false;
      }
      this.groundItems.push(it);
      return true;
    }

    /**
     * 把背包第 idx 件物品放到地面 —— 0-GW 按 *label_2979（342404-342451）补齐：
     *   - opt.silent（var_2264 == 1，偷窃/收纳路径，311723）：先尝试与脚下同类堆
     *     合并（342410-342412 的 item_stack，516「水」不合并）；没合并成则
     *     写入状态 3（var_99(21)=3）、序号 var_99(9) = var_65(27)+5 并 var_65(27)++、
     *     序号 > 50 时 var_99(26)=10（342426-342433）。
     *   - 非静默：原版不做地面合并、总是新堆（342413-342425）；地面槽满时
     *     「The place is too crowded. You can't drop stuff anymore.」拒绝放置
     *     （0-R0 / A519：400 槽上限见 `GROUND_SLOTS` / `groundStackCount()`）。
     *   - 营火 255 落地 → var_126(20)=1 的等价标志（342482）。
     * 342452-342470：放在**自己信仰的神**的祭坛上的水 → 祝福的水。
     */
    dropItem(c, idx, x, y, opt) {
      opt = opt || {};
      const it = c.inv && c.inv[idx];
      if (!it || (it.f[0] | 0) <= 0 || it.eqSlot >= 0) return false;
      it.f[5] = x;
      it.f[6] = y;
      if (opt.silent) {
        // 342410-342412：item_stack(-1, …) —— 与同格同类同品质堆合并（水 516 除外）
        if ((it.f[3] | 0) !== 516) {
          const tgt = (this.groundItems || []).find((o) => o && (o.f[0] | 0) > 0
            && (o.f[3] | 0) === (it.f[3] | 0) && (o.f[4] | 0) === (it.f[4] | 0)
            && (o.f[5] | 0) === (x | 0) && (o.f[6] | 0) === (y | 0));
          if (tgt) {
            tgt.f[0] = (tgt.f[0] | 0) + (it.f[0] | 0);
            c.inv[idx] = null;
            this.refreshGroundCell(x, y);
            return true;
          }
        }
      }
      // 0-R0 / A519：342413-342421 —— 合并失败后取地面空槽 `inv_getfreeid(-1)`，
      //   400 槽全满则拒绝放置（物品留在背包），提示
      //   「The place is too crowded. You can't drop stuff anymore.」。
      //   源码顺序：先试 item_stack，再判空槽，最后才写状态 3 / 序号（342427-342432），
      //   所以这里必须在下面的 silent 状态写入之前判。
      if (this.groundStackCount() >= GROUND_SLOTS) {
        this.log('这里已经没有空间再放东西了！');
        return false;
      }
      // 297435-297443：自家地产的陈列上限（var_126(18)，店=10、田/牧场=80、仓库=200…）。
      //   超过上限时只有家具（类别 60000）还能放。注意源码用的是 `>`（先判后放）。
      {
        const cap = (this.map && this.map.header && (this.map.header[18] | 0)) || 0;
        if (cap !== 0 && this.groundStackCount() > cap) {
          const cat = (Elona.ItemDB && Elona.ItemDB.ref)
            ? (Elona.ItemDB.ref(it.f[3] | 0, 5) | 0) : 0;
          if (cat !== 60000) {
            this.log('不能再放更多东西了。');
            return false;
          }
        }
      }
      if (opt.silent) {
        it.f[21] = 3;                                   // 342427
        const serial = (this.getV65 ? (this.getV65(27) | 0) : 0) + 5;   // 342428
        it.f[9] = serial;
        if (this.setV65) this.setV65(27, (this.getV65(27) | 0) + 1);    // 342429
        if (serial > 50) it.f[26] = 10;                 // 342430-342432
      }
      it.f[21] = (it.f[21] === 3) ? 3 : -1;             // 所有者 = 地面（保留偷窃状态）
      c.inv[idx] = null;
      this.groundItems.push(it);
      this.refreshGroundCell(x, y);
      // 342447-342451：自家店铺（type 102）扔在样本柜台（var_593(0, tile)==37）上时打 ibit(21)
      if (Elona.Property && Elona.Property.currentSite) {
        const ps = Elona.Property.currentSite(this);
        if (ps && (ps.type | 0) === 102 && this.map && this.map.cell && this.map.attr) {
          const cell = this.map.cell(x, y);
          if (cell && (this.map.attr(cell[0] | 0, 0) | 0) === 37
            && Elona.ItemDB && Elona.ItemDB.ibitmod) {
            Elona.ItemDB.ibitmod(21, it, 1);
          }
        }
      }
      if ((it.f[3] | 0) === 255) this.campfireFlag = true;   // 342482 / var_126(20)=1
      // 342452-342470：放在**自己信仰的神**的祭坛上的水 → 祝福的水
      if (Elona.Faith && Elona.Faith.blessWater(this, c, it)) {
        this.log('水受到了祝福。');
      }
      return true;
    }

    /**
     * 0-CI/0-CP：偷窃脚下的**有主物品**（城镇预设物品）—— 对应原版 311077-311690。
     *
     * 流程（*label_2932 var_65(91)==105 的 rowact 10）：
     *   startSteal：var_58(140)=10、var_58(141)=2+limit(重量/500,0,50)、
     *     var_58(142)=物品、var_58(152)=主人，「◯◯に目星をつけた。」
     *   tickSteal（每回合，311402-311613）：
     *     - 陷阱物品 688/689 rnd(15)==0 → 9999 伤害并中断
     *     - make_sound(x, y, 5, 8)：可能吵醒附近睡眠 NPC（194162）
     *     - 目击判定（311478-311520）：`p = rnd(能力+1)*(80+(看不见PC)*50+欧氏距离*20)/100`，
     *       冒险者（槽<57）p×2/3；`rnd(感覚+1) > p` 被发现 → 台词 + modimp -5，
     *       一轮后「盗みを見咎められた！」karma -5、主人 -2/modimp -20、gohostile → 中断
     *     - 主人死亡 / owner 角色类型 20 / 不可偷 ibit(5) / 重量>=力量*500 / 使用中 → 中断
     *       （主人距离 >=3 不中断，311555-311567）
     *   finishSteal（311614-311690）：背包满则等待；金钱(54)全数转入 gold；
     *     其余整件拷贝入包（ibit 9 赃物、f[21]=0）；经验 300 = limit(重量/25,0,450)+50；
     *     var_65(250+45)++；karma>=-30 时 rnd(3)==0 → 良心呵责 karma -1
     * 偷窃能力（每回合重算，311435-311447）：`窃盗(300)*5 + 器用(12) + 25`；
     *   夜间（>=19 或 <7）×15/10；品质修正 f[4]==3 ×8/10、==4 ×5/10、>4 /25。
     *
     * stealAt() 为同步复合（startSteal + 推进到结束），供测试与一次性调用。
     */
    /**
     * 地面物品是否「有主」（不能白拿 / 可以偷）。
     *
     * 源码的唯一判据是 `var_99(21) == 1`（296771 偷窃列表；296070-296088 的
     * 「那不是你的东西」）。本项目的 `townOwned` 只是读图时打的辅助标记，
     * 会在存档 / 换图（mapGround）往返中丢失，故两处都要看。
     */
    isOwnedItem(it) {
      if (!it) return false;
      return (it.f[21] | 0) === 1 || !!it.townOwned;
    }

    stealTargets(c, x, y) {
      // 0-Z4 / 305110-305231 *label_2893：目标格由 8 方向箭头选定（回车=当前格）。
      // 未指定坐标时退回脚下，兼容既有一次性调用与测试。
      const tx = (x === undefined || x === null) ? (c.x | 0) : (x | 0);
      const ty = (y === undefined || y === null) ? (c.y | 0) : (y | 0);
      const out = [];
      for (const it of this.groundItems) {
        if (!it || (it.f[0] | 0) <= 0) continue;
        if ((it.f[5] | 0) !== tx || (it.f[6] | 0) !== ty) continue;
        if (!this.isOwnedItem(it)) continue;
        out.push(it);
      }
      return out;
    }

    /**
     * 目标格上的角色（原版 `var_704(x, y, 1) - 1`）。
     * 偷窃窗口的第 2 页列的就是这个角色的背包（296211-296215）。
     */
    charaOnCell(x, y) {
      return liveCharaAt(this, x, y);
    }

    /**
     * 某角色身上可以偷的物品（`var_486 == 27` 的第 2 页，296206-296220）。
     * 原版这一页直接 `inv_getheader(对象)` 列出全部非空堆，**不排除装备中**
     * （`var_2258 = 1`，296223-296228）；装备中的物品偷到手时会先卸下
     * （311651-311660）。
     */
    stealInvTargets(npc) {
      const out = [];
      if (!npc || !Array.isArray(npc.inv)) return out;
      for (let k = 0; k < npc.inv.length; k++) {
        const it = npc.inv[k];
        if (it && (it.f[0] | 0) > 0) out.push(it);
      }
      return out;
    }

    /**
     * `itemusingfind(item, 1)`（29443-29462）：是否有其他角色正在使用该物品。
     * 只看“有剩余回合的 rowact”，并排除 11/13/15… 这些仅做姿态的行进类型；
     * `prm_581 == 1` 表示排除玩家自己（偷窃不会被自己的行动挡住）。
     */
    itemUsingFind(item, excludePlayer) {
      const EXCLUDED = [11, 13, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 29, 30, 31, 32, 33];
      for (let i = (excludePlayer ? 1 : 0); i < 245; i++) {
        const c = this.charas[i];
        if (!c || (c.get(0) | 0) !== 1) continue;
        const ra = c.get(140) | 0;
        if (!ra || (c.get(141) | 0) <= 0) continue;
        if (EXCLUDED.indexOf(ra) >= 0) continue;
        const ref = (c.inv || [])[c.get(142) | 0];
        if (ref === item) return i;
      }
      return -1;
    }

    /** 偷窃能力 var_399（311435-311447） */
    stealPower(c, item) {
      const stealSkill = Elona.Stats && Elona.Stats.sorg ? (Elona.Stats.sorg(c, 300) | 0) : 0;
      const dex = Elona.Stats && Elona.Stats.sorg ? (Elona.Stats.sorg(c, 12) | 0) : 0;
      let power = stealSkill * 5 + dex + 25;
      const hour = this.getV65(13) | 0;
      if (hour >= 19 || hour < 7) power = idiv(power * 15, 10);
      const fixlv = (item && item.f[4]) | 0;
      if (fixlv === 3) power = idiv(power * 8, 10);
      else if (fixlv === 4) power = idiv(power * 5, 10);
      else if (fixlv > 4) power = idiv(power, 25);
      return power;
    }

    /**
     * 一轮目击判定（311478-311520）→ {discovered, by, shouts}
     *
     * 逐条对照源码：
     *   · 循环 16..244，跳过睡眠（251!=0）、`var_58(256)>=60`、cbit 992；
     *   · 距离 `dist()` > 5 跳过；
     *   · 主人原本就敌对（var_58(69)==-3）时只判主人；
     *   · 非主人站在「璐璐薇写真 1098」所在格时跳过（种族 306/356 例外，311471-311477）；
     *   · `p = rnd(能力+1) * (80 + 看不见PC*50 + 距离*20) / 100`；冒险者槽(<57) ×2/3；
     *   · `rnd(感覚+1) > p` → 发现：每条发现者各 modimp -5、`var_58(79)=520`。
     *   源码**不会**在这里把发现者变成敌对 —— 只有物品主人与守卫会敌对（311526-311536）。
     */
    stealWitness(c, item) {
      const R = (n) => (this.rng ? this.rng.rnd(Math.max(1, n | 0)) : 0);
      const out = { discovered: false, by: null, shout: '', shouts: [], discoverers: [] };
      const power = this.stealPower(c, item);
      const ownerIdx = (this._steal && this._steal.owner) | 0;
      const owner = (ownerIdx >= 16 && ownerIdx < 245) ? this.charas[ownerIdx] : null;
      // 311430-311433：主人原本就敌对时只判主人
      const ownerHostile = owner && (owner.get(69) | 0) === -3;
      for (let i = 16; i < 245; i++) {
        const n = this.charas[i];
        if (!n || (n.get(0) | 0) !== 1) continue;
        if ((n.get(251) | 0) !== 0) continue;               // 睡眠中无察觉
        if ((n.get(256) | 0) >= 60) continue;
        if (Elona.Status && Elona.Status.cbit && Elona.Status.cbit(n, 992)) continue;
        const dx = n.x - c.x, dy = n.y - c.y;
        const d = Math.trunc(Math.sqrt(dx * dx + dy * dy));
        if (d > 5) continue;
        if (ownerHostile && i !== ownerIdx) continue;
        if (i !== ownerIdx) {
          // 311470-311477：站在璐璐薇写真上的角色不参与目击（种族 306/356 例外）
          if (this.groundItemAt(n.x | 0, n.y | 0)) {
            let has1098 = false;
            for (const it of (this.groundItems || [])) {
              if (it && (it.f[0] | 0) > 0 && (it.id | 0) === 1098
                && (it.f[5] | 0) === (n.x | 0) && (it.f[6] | 0) === (n.y | 0)) { has1098 = true; break; }
            }
            const sp = n.get(27) | 0;
            if (has1098 && sp !== 306 && sp !== 356) continue;
          }
        }
        const canSee = !(Elona.Spell && Elona.Spell.fovLos) || Elona.Spell.fovLos(this, n.x, n.y, c.x, c.y);
        let pr = idiv(R(power + 1) * (80 + (canSee ? 0 : 50) + d * 20), 100);
        if ((i | 0) < 57) pr = idiv(pr * 2, 3);
        const percep = Elona.Stats && Elona.Stats.sorg ? (Elona.Stats.sorg(n, 13) | 0) : 0;
        if (R(percep + 1) > pr) {
          out.discovered = true;
          out.discoverers.push(n);
          if (!out.by) out.by = n;
          const role = n.get(150) | 0;
          // 311484-311512：被看见时是「窃盗を見咎めた」，只听到动静是「不審な物音」
          const line = canSee
            ? (role === 14
              ? `「你这家伙，在干什么！」（${n.name}）`
              : `「卫兵！卫兵！」（${n.name}）`)
            : `${n.name}察觉到了可疑的动静。`;
          out.shouts.push(line);
          if (!out.shout) out.shout = line;
          if (Elona.NPC && Elona.NPC.modImp) Elona.NPC.modImp(n, -5, this);
          else n.set(17, (n.get(17) | 0) - 5);
          n.set(79, 20 + 100 * 5);
        }
      }
      return out;
    }

    /**
     * 开始偷窃（rowact 10 建立，311077-311095）。
     * @param {object} c 玩家
     * @param {object|null} pick 选中的物品（省略时取第一件）
     * @param {number} [x] 目标格（地面物品用）
     * @param {number} [y] 目标格
     * @param {object|null} [ownerNpc] 从角色背包偷时的对象（var_486==27 第 2 页）
     */
    startSteal(c, pick, x, y, ownerNpc) {
      if (!c) return { ok: false, message: '没有对象。' };
      if ((c.get(140) | 0) !== 0) return { ok: false, message: '你正在忙别的事情。' };
      let it = null;
      let ownerIdx = 0;
      let fromInv = false;
      if (ownerNpc && (ownerNpc.get(0) | 0) === 1 && (ownerNpc.index | 0) !== 0) {
        // 296206-296220：第 2 页 = 目标角色的背包
        const inv = this.stealInvTargets(ownerNpc);
        it = (pick && inv.indexOf(pick) >= 0) ? pick : null;
        if (!it) return { ok: false, reason: 'no-target', message: '对方身上没有可以偷的东西。' };
        ownerIdx = ownerNpc.index | 0;
        fromInv = true;
      } else {
        const targets = this.stealTargets(c, x, y);
        if (!targets.length) {
          return { ok: false, reason: 'no-target', message: '那个方向没有可偷的东西。' };
        }
        // 319566：先 `var_486 = 27` 打开物品窗口，选中哪件就偷哪件；
        //   未指定时退回第一件（兼容一次性调用与测试）。
        it = (pick && targets.indexOf(pick) >= 0) ? pick : targets[0];
      }
      c.set(140, 10);
      c.set(141, 2 + limit(idiv(it.f[7] | 0, 500), 0, 50));
      c.set(142, 0);
      this._steal = {
        item: it, owner: ownerIdx, fromInv, stolen: 0,
        discovered: false, by: null, shout: '',
      };
      const name = Elona.ItemDB ? Elona.ItemDB.name(it) : ('item ' + it.id);
      return {
        ok: true, action: 'steal', item: name, rowact: 10,
        message: `你盯上了 ${name}，开始行窃……`,
      };
    }

    /**
     * 每回合推进（rowact 10，由 Actions.tickRowAct 调用）。
     *
     * 源码顺序（604654 先递减，再进 *label_2932）：
     *   `var_58(141)--` → 若仍 > 0 才做「陷阱 / 声音 / 目击 / 有效性」检查，
     *   否则直接进入结算。旧实现先检查再递减，等于多判一回合的目击。
     *
     * @returns {{done?:boolean, interrupted?:boolean, stolen?:number, discovered?:boolean, message:string}}
     */
    tickSteal() {
      const c = this.player;
      const st = this._steal;
      if (!c || !st || !st.item) {
        if (c) { c.set(140, 0); c.set(141, 0); }
        return null;
      }
      // 604654：先扣剩余回合；到 0 直接结算（本轮不再做检查）
      const left = (c.get(141) | 0) - 1;
      c.set(141, Math.max(0, left));
      if (left <= 0) return this.finishSteal(c);

      const it = st.item;
      const R = (n) => (this.rng ? this.rng.rnd(Math.max(1, n | 0)) : 0);
      const abort = (msg, extra) => {
        c.set(140, 0); c.set(141, 0);
        this._steal = null;
        return Object.assign({ interrupted: true, message: msg }, extra || {});
      };
      // 311402-311421：陷阱物品（铁处女 688 / 断头台 689）
      if ((it.id | 0) === 688 && R(15) === 0) {
        if (Elona.Battle && Elona.Battle.applyDamage) Elona.Battle.applyDamage(c, 9999);
        else c.hp = 0;
        return abort('铁处女突然合上了！');
      }
      if ((it.id | 0) === 689 && R(15) === 0) {
        if (Elona.Battle && Elona.Battle.applyDamage) Elona.Battle.applyDamage(c, 9999);
        else c.hp = 0;
        return abort('断头台突然落了下来！');
      }
      // 311448：make_sound(x, y, 5, 8) —— 开始动手的瞬间发出响动，可能吵醒附近的人
      if (Elona.Status && Elona.Status.makeSound) {
        for (const m of Elona.Status.makeSound(this, c.x, c.y, 5, 8, 0, 0)) this.log(m);
      }
      // 311478-311544：目击判定 + 被发现后果
      const wit = this.stealWitness(c, it);
      if (wit.discovered) {
        st.discovered = true; st.by = wit.by; st.shout = wit.shout;
        for (const line of wit.shouts) this.log(line);
        this.log('你偷东西被发现了！');
        // 311525：modkarma 0, -5（含 feat 162/169 的修正）
        if (Elona.Intimacy && Elona.Intimacy.modKarma) Elona.Intimacy.modKarma(this, -5);
        else c.set(49, (c.get(49) | 0) - 5);
        // 311526-311535：物品主人（不是每个目击者）转为敌对，好感 -20
        const ownerIdx = st.owner | 0;
        const owner = (ownerIdx >= 16 && ownerIdx < 245) ? this.charas[ownerIdx] : null;
        if (owner && (owner.get(0) | 0) === 1
          && (owner.get(27) | 0) !== 202 && (owner.get(251) | 0) === 0) {
          owner.set(9, -2);
          if (Elona.Intimacy && Elona.Intimacy.hostileAction) {
            Elona.Intimacy.hostileAction(this, c, owner);   // 194439：瞪眼 → 激怒 → 锁定玩家
          } else {
            owner.set(9, -3);
            owner.set(201, 80);
            owner.set(29, c.index | 0);
          }
          if (Elona.NPC && Elona.NPC.modImp) Elona.NPC.modImp(owner, -20, this);
          else owner.set(17, (owner.get(17) | 0) - 20);
        }
        // 311536：gohostile —— 只有守卫职业（14/16/24/1010/1026）转为敌对。
        //   旧实现把 8 格内所有 NPC 都写成 -3，导致他们与城镇守卫互相敌对。
        if (Elona.Intimacy && Elona.Intimacy.gohostile) Elona.Intimacy.gohostile(this);
        else this.stealGohostile();
        return abort('你中止了行窃。',
          { discovered: true, by: wit.by, shout: wit.shout });
      }
      // 311538-311612：目标/物品有效性检查（只显示第一条失败原因）
      const ownerIdx = st.owner | 0;
      const owner = st.fromInv && ownerIdx >= 16 && ownerIdx < 245 ? this.charas[ownerIdx] : null;
      if (owner) {
        if ((owner.get(0) | 0) !== 1) return abort('目标已经死了。你中止了行窃。');
        if ((owner.get(150) | 0) === 20) return abort('那东西偷不了。你中止了行窃。');
        // 311559-311568：主人离得太远（地面上看 losses sight）
        const dx = (owner.x | 0) - (c.x | 0), dy = (owner.y | 0) - (c.y | 0);
        if (Math.trunc(Math.sqrt(dx * dx + dy * dy)) >= 3) {
          return abort('找不到目标。你中止了行窃。');
        }
      }
      if ((it.f[0] | 0) <= 0) return abort('你中止了行窃。');
      if (Elona.ItemDB && Elona.ItemDB.ibit && Elona.ItemDB.ibit(5, it)) {
        return abort('那东西偷不了。你中止了行窃。');
      }
      // 311583：重量 >= 当前力量(var_82(10))*500 → 太重
      if ((it.f[7] | 0) >= (c.skill(10) | 0) * 500) {
        return abort('太重了拿不动。你中止了行窃。');
      }
      // 311593：其他人正在使用该物品 / 已设置的家具
      const using = this.itemUsingFind(it, true);
      const installedFurniture = Elona.ItemDB && Elona.ItemDB.ref
        && (Elona.ItemDB.ref(it.id | 0, 5) | 0) === 25000 && (it.eqSlot | 0) >= 0;
      if (using !== -1 || installedFurniture) {
        return abort('那件物品正在被其他人使用。你中止了行窃。');
      }
      return { keep: true, left, message: '' };
    }

    /** 31654 gohostile：守卫职业（150 = 14/16/24/1010/1026）全部转为敌对 */
    stealGohostile() {
      for (let i = 57; i < 245; i++) {
        const c = this.charas[i];
        if (!c || (c.get(0) | 0) !== 1) continue;
        const job = c.get(150) | 0;
        if (job !== 14 && job !== 16 && job !== 24 && job !== 1010 && job !== 1026) continue;
        c.set(9, -3);
        c.set(201, 80);
        c.set(79, 18 + 100 * 2);
      }
    }

    /** 结算（311614-311696） */
    finishSteal(c) {
      const st = this._steal;
      const it = st && st.item;
      if (!it) { c.set(140, 0); c.set(141, 0); return { done: true, stolen: 0, message: '' }; }
      const R = (n) => (this.rng ? this.rng.rnd(Math.max(1, n | 0)) : 0);
      const ownerIdx = st.owner | 0;
      const owner = st.fromInv && ownerIdx >= 16 && ownerIdx < 245 ? this.charas[ownerIdx] : null;
      if (owner && (owner.get(0) | 0) !== 1) {
        c.set(140, 0); c.set(141, 0); this._steal = null;
        return { interrupted: true, message: '目标已经不在了。你中止了行窃。' };
      }
      // 311631-311638：背包没有空位 → 提示，但不结束（下回合重试）
      let slot = -1;
      for (let k = 0; k < c.inv.length; k++) {
        if (!c.inv[k] || (c.inv[k].f[0] | 0) <= 0) { slot = k; break; }
      }
      if (slot === -1 && c.inv.length >= 40) {
        return { keep: true, message: '背包里已经没有地方放东西了。' };
      }
      // 311640-311649：难度 Abnormal（var_65(273)==1）时背包按 20 件判满
      if ((this.getV65(273) | 0) === 1) {
        let used = 0;
        for (const x of c.inv) if (x && (x.f[0] | 0) > 0) used++;
        if (used > 20) return { keep: true, message: '背包已经满了。' };
      }
      const name = Elona.ItemDB ? Elona.ItemDB.name(it) : ('item ' + it.id);
      const amount = (it.id | 0) === 54 ? (it.f[0] | 0) : 1;
      const gx = it.f[5] | 0, gy = it.f[6] | 0;
      // 311650-311660：清「使用中」旗标；装备中的物品先卸下并重算主人
      if (Elona.ItemDB && Elona.ItemDB.ibitmod) Elona.ItemDB.ibitmod(12, it, 0);
      if (owner && (it.eqSlot | 0) >= 0) {
        const eqIdx = owner.inv.indexOf(it);
        if (eqIdx >= 0 && Elona.ItemDB && Elona.ItemDB.unequipItem) {
          Elona.ItemDB.unequipItem(owner, eqIdx);
        }
        it.eqSlot = -1;
        if (Elona.Stats && Elona.Stats.recalcStats) {
          try { Elona.Stats.recalcStats(owner, this); } catch (e) { /* 缺表时忽略 */ }
        }
      }
      let got = null;
      let movedWhole = false;
      if ((it.id | 0) === 54) {
        // 311628-311629 / 311674-311678：金钱整叠进钱包
        c.set(30, (c.get(30) | 0) + amount);
        it.f[0] = (it.f[0] | 0) - amount;
      } else {
        // 311661-311663：item_copy → 新物品（赃物 ibit 9、无主 f[21]=0）
        if (amount >= (it.f[0] | 0)) {
          // 整叠拿走（常见：地面家具/单个物品）——直接移动实例
          got = it;
          it.f[0] = amount;
          movedWhole = true;
        } else if (Elona.Shop && Elona.Shop.cloneItem) {
          got = Elona.Shop.cloneItem(it, amount);
          it.f[0] = (it.f[0] | 0) - amount;
        } else {
          got = Elona.Item.fromJSON(JSON.parse(JSON.stringify(it.toJSON())));
          got.f[0] = amount;
          it.f[0] = (it.f[0] | 0) - amount;
        }
        got.eqSlot = -1;
        got.f[21] = 0;
        got.townOwned = false;
        if (Elona.ItemDB && Elona.ItemDB.ibitmod) Elona.ItemDB.ibitmod(9, got, 1);
        if (slot === -1) { c.inv.push(got); slot = c.inv.length - 1; } else { c.inv[slot] = got; }
        if (Elona.ItemDB && Elona.ItemDB.stack) Elona.ItemDB.stack(c, slot);
      }
      // 311665-311668：源容器减量；归零时清格子（地面）/清槽位（角色背包）
      if (st.fromInv && owner) {
        if (movedWhole || (it.f[0] | 0) <= 0) {
          const k = owner.inv.indexOf(it);
          if (k >= 0) owner.inv[k] = null;
        }
      } else if (movedWhole || (it.f[0] | 0) <= 0) {
        this.groundItems = this.groundItems.filter((x) => x !== it);
        this.refreshGroundCell(gx, gy);
      }
      if ((it.id | 0) !== 54) this.playSnd(14 + R(2));
      // 311683：label_2225 —— 重算负重
      if (Elona.Feat && Elona.Feat.applyWeight) {
        try { Elona.Feat.applyWeight(c, this); } catch (e) { /* 缺表时忽略 */ }
      }
      // 经验 300（311684）
      if (Elona.Stats && Elona.Stats.skillExp) {
        Elona.Stats.skillExp(c, 300, c.index | 0, limit(idiv(it.f[7] | 0, 25), 0, 450) + 50, 0, 0, this);
      }
      this.setV65(345, (this.getV65(345) | 0) + 1);   // var_65(250+45) 偷窃计数
      // 良心呵责（311686-311695）
      let conscience = false;
      if ((c.get(49) | 0) >= -30 && R(3) === 0) {
        conscience = true;
        c.set(49, (c.get(49) | 0) - 1);
      }
      c.set(140, 0); c.set(141, 0);
      this._steal = null;
      return {
        done: true, stolen: 1, name,
        discovered: st.discovered, by: st.by, shout: st.shout, conscience,
        message: (it.id | 0) === 54 ? `你偷到了 ${amount} 枚金币。` : `你偷到了 ${name}。`,
      };
    }

    /**
     * 同步复合偷窃（startSteal + 推进至结束），供测试与一次性调用。
     * @returns {{stolen:number, discovered:boolean, by:object|null, names:string[]}}
     */
    stealAt(c) {
      const out = { stolen: 0, discovered: false, by: null, names: [] };
      const st0 = this.startSteal(c);
      if (!st0.ok) { out.reason = st0.reason || 'start-fail'; out.message = st0.message; return out; }
      for (let guard = 0; guard < 100; guard++) {
        const r = this.tickSteal();
        if (!r) break;
        if (r.message) out.message = r.message;
        if (r.discovered) { out.discovered = true; out.by = r.by; out.shout = r.shout; }
        if (r.stolen) {
          out.stolen += r.stolen;
          if (r.name) out.names.push(r.name);
        }
        if (r.done || r.interrupted) break;
      }
      return out;
    }


    /**
     * 0-CQ：死亡惩罚（var_1302==6，609826-609905）—— 玩家死亡时结算。
     *   刻死纹（cbit 1036）：
     *     已有 → 「刻まれた死紋の色が変わっていく…！」；karma<-30 → modkarma +10；
     *       八维 10..17 各 skillexp -1000（经验下降，可能降级）
     *     没有 → 「死紋が刻まれていなかった…」+ 获得刻死纹（cbitmod 1036,1）
     *   首次死亡习得特殊能力 869（var_98(269)=1）
     *   var_65(85)>=20000 → modcorrupt -2000（以太病好转；本实现为直接减 var_65(85)）
     *   丢失 refitem(id,10)==1 的物品（除 333）「◯◯を失った。」
     *   decfame(0,10)（32223-32231）：损失 = 声望/10+5 ± 抖动，声望下限 0
     */
    deathPenalty() {
      const p = this.player;
      const msgs = [];
      const R = (n) => (this.rng ? this.rng.rnd(Math.max(1, n | 0)) : 0);
      const C = Elona.Status && Elona.Status.cbit;
      const CM = Elona.Status && Elona.Status.cbitmod;
      if (C && C(p, 1036)) {
        msgs.push('刻まれた死紋の色が変わっていく…！（刻死纹的颜色开始变化……）');
        if ((p.get(49) | 0) < -30) p.set(49, (p.get(49) | 0) + 10);
        if (Elona.Stats && Elona.Stats.skillExp) {
          for (let id = 10; id <= 17; id++) {          // 八维 skillexp -1000
            if ((p.skill(id) | 0) === 0) continue;
            Elona.Stats.skillExp(p, id, p.index | 0, -1000, 0, 0, this);
          }
        }
      } else {
        msgs.push('死紋が刻まれていなかったので能力値の減少はないが…。（没有刻死纹，能力值不会下降……）');
        if (CM) CM(p, 1036, 1);
        msgs.push('あなたの身体に死紋が刻まれた！（你的身体被刻上了死纹！）');
      }
      msgs.push('【刻死紋状態で死亡すると能力値が永続低下する。睡眠を取るまで消えない。】');
      // 特殊能力 869（var_98(269)=1）
      if (Elona.Feat && Elona.Feat.flag && Elona.Feat.setFlag && Elona.Feat.flag(p, 269) === 0) {
        Elona.Feat.setFlag(p, 269, 1);
        msgs.push('あなたは新しい能力を得た。（你习得了新的能力。）');
      }
      // modcorrupt -2000（609877）—— 走 Weather.modCorrupt 以触发 195607-195656 的病征缓解
      if ((this.getV65(85) | 0) >= 20000) {
        if (Elona.Weather && Elona.Weather.modCorrupt) Elona.Weather.modCorrupt(this, -2000);
        else this.setV65(85, Math.max(0, (this.getV65(85) | 0) - 2000));
      }
      // 丢失「掉落 flag」物品（refitem(id,10)==1，除 333，609880-609896）
      for (const it of (p.inv || [])) {
        if (!it || (it.f[0] | 0) <= 0) continue;
        if ((it.id | 0) === 333) continue;
        if (Elona.ItemDB && Elona.ItemDB.ref && Elona.ItemDB.ref(it.id, 10) === 1) {
          const nm = Elona.ItemDB.name(it);
          msgs.push(`${nm}を失った。（你失去了 ${nm}。）`);
          it.f[0] = 0;
        }
      }
      // decfame(0, 10)（32223-32231）
      const fame = p.get(34) | 0;
      let loss = idiv(fame, 10) + 5;
      loss = loss + R(idiv(loss, 2) + 1) - R(idiv(loss, 2) + 1);
      p.set(34, Math.max(0, fame - loss));
      msgs.push(`名声値を${loss}失った。（你失去了 ${loss} 点声望。）`);
      return { messages: msgs, fameLoss: loss };
    }

    /**
     * map_placecharaonentrance（227797-227945）—— 把角色放到地图的「入口」附近。
     *
     * 入口类型 `type`（原版 prm_1085）：
     *   1 / 2  → 用 `var_126(5)` / `var_126(4)` 记录的入口坐标（编码 y*1000+x）
     *   3      → 按地图类型 `var_65(35)` 与地图 id `var_65(20)` 的硬编码表（各地图专属位置）
     *   4      → 地图中心
     *   8      → 下方中央
     *   5      → 随机位置
     *   6      → 出生点 `var_65(5)/(6)` 附近随机
     *   7      → 使用调用方事先给的坐标（this._placeX / this._placeY）
     * `jitter`（prm_1086）> 0 时坐标再叠加 ±rnd(jitter) 的抖动。
     *
     * @param {number} charaIndex 要放置的角色槽
     * @param {number} type 入口类型
     * @param {number} [jitter]
     * @returns {{ok:boolean, x:number, y:number}}
     */
    placeCharaOnEntrance(charaIndex, type, jitter) {
      const c = this.charas[charaIndex | 0];
      if (!c) return { ok: false, x: 0, y: 0 };
      const H = this.map.header || [];
      const W = this.map.width | 0, Hh = this.map.height | 0;
      const R = (n) => (this.rng ? this.rng.rnd(Math.max(1, n | 0)) : 0);
      const jit = jitter | 0;
      let x = 0, y = 0;
      const t = type | 0;
      if (t === 1 || t === 2) {
        const v = H[t === 1 ? 5 : 4] | 0;
        x = v % 1000; y = Math.floor(v / 1000);
        if (jit) { x += R(jit) - R(jit); y += R(jit) - R(jit); }
      } else if (t === 3) {
        // 按地图类型（var_65(35)）取基准，再按地图 id 覆盖（原版 227819-227915）
        const mt = this.getV65(35) | 0;
        const id = this.getV65(20) | 0;
        if (mt === 1) { x = W - 2; y = Math.floor(Hh / 2); }
        else if (mt === 2) { x = 1; y = Math.floor(Hh / 2); }
        else if (mt === 3) { x = Math.floor(W / 2); y = Hh - 2; }
        else { x = Math.floor(W / 2); y = 1; }
        // 各地图的专属坐标（原版硬编码表，只列本项目会用到的那几个）
        const FIX = {
          15: [mt === 2 ? 1 : W - 2, mt === 2 ? 14 : 22],      // palmia
          33: [mt === 2 ? 1 : (mt === 3 ? 28 : 5), mt === 2 ? 3 : (mt === 0 ? 22 : 32)],
          36: [mt === 2 ? 25 : 58, mt === 2 ? 1 : 21],
          92: [mt === 2 ? 1 : 39, mt === 2 ? 44 : 67],
          95: [mt === 2 ? 1 : 78, mt === 2 ? 33 : 54],
          96: [mt === 2 ? 1 : 42, mt === 2 ? 34 : 27],
          25: [1, 14],
        };
        if (FIX[id]) { x = FIX[id][0]; y = FIX[id][1]; }
        // 玩家上一格（var_65(60)/(61)）优先
        if ((this.getV65(60) | 0) !== -1) {
          const px = this.getV65(60) | 0, py = this.getV65(61) | 0;
          if (px !== 0 || py !== 0) { x = px; y = py; }
        }
      } else if (t === 4) {
        x = Math.floor(W / 2); y = Math.floor(Hh / 2);
      } else if (t === 8) {
        x = Math.floor(W / 2); y = Hh - 2;
      } else if (t === 5) {
        x = R(W - 5) + 2; y = R(Hh - 5) + 2;
      } else if (t === 6) {
        x = (this.getV65(5) | 0) + R(1); y = (this.getV65(6) | 0) + R(1);
      } else if (t === 7) {
        x = this._placeX | 0; y = this._placeY | 0;
      } else {
        x = Math.floor(W / 2); y = Math.floor(Hh / 2);
      }
      x = Math.max(0, Math.min(W - 1, x));
      y = Math.max(0, Math.min(Hh - 1, y));
      c.x = x; c.y = y;
      if (this.map.cell) {
        const cell = this.map.cell(x, y);
        if (cell) cell[1] = c.index + 1;
      }
      if (this.syncCharaCells) this.syncCharaCells();
      return { ok: true, x, y };
    }

    /**
     * relocate_chara（194307-194437）—— 把角色 `src` 的整份数据搬到槽位 `dst`。
     *
     * 原版逐字段搬运（var_58 500 项 / var_82 1200 技能 / var_99 70 物品字段 / var_63 10 个名字），
     * 本项目角色是对象（字段都在实例里），因此「搬数据」= 把对象放到 `dst` 槽并改写 index。
     * 仍需复现的附带行为：
     *   ① src 是玩家坐骑 → 结束骑乘并把 src 对齐到玩家
     *   ② src 有「被载者」（var_58(168) != 0）→ 被载者落到 src 当前格并解除
     *   ③ dst == -1 → 找 57..244 空槽；**全满时随机淘汰一个 var_58(150)==0 的角色**腾位置
     *   ④ keepPos == 1 → 保留 dst 原有的坐标/关系/状态（并把 src 放到 dst 原位）
     *   ⑤ 搬运后把能力值在 100..500 之外的部分重置为 100（194418-194430 的耐性规范化）
     *
     * @param {number} src 源槽位
     * @param {number} dst 目标槽位（-1 = 自动找空位）
     * @param {number} [keepPos] 1 = 保留目标位置
     * @returns {{ok:boolean, dst:number, reason?:string}}
     */
    relocateChara(src, dst, keepPos) {
      src = src | 0;
      const c = this.charas[src];
      if (!c) return { ok: false, dst: -1, reason: 'no-chara' };
      // ① 坐骑
      if (this.rideIndex !== undefined && this.rideIndex === src) {
        this.rideIndex = -1;
        c.x = this.player.x; c.y = this.player.y;
      }
      // ② 被载者
      const riderIdx = c.get(168) | 0;
      if (riderIdx !== 0) {
        const rider = this.charas[c.get(167)];
        if (rider) {
          const cell = this.map && this.map.cell ? this.map.cell(c.x, c.y) : null;
          if (cell) cell[1] = rider.index + 1;
          rider.x = c.x; rider.y = c.y;
          if (Elona.AI && Elona.AI.tagEnd) Elona.AI.tagEnd(c);
        }
        c.set(167, 0); c.set(168, 0);
      }
      // ③ 找空槽（dst == -1）
      let target = dst | 0;
      if (target === -1) {
        for (let i = 57; i < 245; i++) {
          const o = this.charas[i];
          if (!o || (o.get(0) | 0) === 0) { target = i; break; }
        }
        if (target === -1) {
          // 全满 → 随机淘汰一个「无角色类型」的角色（原版 chara_vanquish）
          for (let t = 0; t < 200; t++) {
            const i = 57 + (this.rng ? this.rng.rnd(245 - 57) : 0);
            const o = this.charas[i];
            if (o && (o.get(0) | 0) === 1 && (o.get(150) | 0) === 0) {
              o.set(0, 0);                      // vanquish
              target = i;
              break;
            }
          }
          if (target === -1) return { ok: false, dst: -1, reason: 'full' };
        }
      }
      const old = this.charas[target];
      // ④ keepPos：保存目标位原有的位置/关系/状态
      let saved = null;
      if (keepPos === 1) {
        saved = old
          ? { x: old.x, y: old.y, rel: old.get(9) | 0, s201: old.get(201) | 0, s50: old.get(50) | 0 }
          : null;
      }
      // 清源槽 → 放到目标槽
      this.charas[src] = null;
      if (old && old !== c) old.set(0, 0);      // 目标位原有角色废弃
      this.charas[target] = c;
      c.index = target;
      // 关系/状态复位（原版 194412-194416：keepPos 恢复，否则清 29/201）
      if (keepPos === 1 && saved) {
        c.x = saved.x; c.y = saved.y;
        c.set(9, saved.rel);
        c.set(201, saved.s201);
        c.set(50, saved.s50);
      } else {
        c.set(29, 0);
        c.set(201, 0);
      }
      // ⑤ 能力值规范化（194418-194430）：
      //   技能 50..60 的等级若落在 (100, 500) 区间内 → 重置为 100；
      //   区间外保留原值，超过 500 的钳到 500；同时经验与成长率清零（只写等级部分）。
      //   条件：非牧场场景（var_65(193) != 200）且（目标槽 < 16 或 cbit(960) != 1）。
      if ((this.getV65(193) | 0) !== 200) {
        const important = (Elona.Status && Elona.Status.cbit) ? Elona.Status.cbit(c, 960) === 1 : false;
        if (target < 16 || !important) {
          if (c.potential) {
            for (let sk = 50; sk < 61; sk++) {
              const lv = (Elona.Stats && Elona.Stats.sorg) ? (Elona.Stats.sorg(c, sk) | 0) : 0;
              let v = 100;
              if (lv >= 500 || lv <= 100) v = lv;
              if (v > 500) v = 500;
              c.potential[sk] = v * 1000000;
            }
          }
        }
      }
      // 地图占用
      if (this.map && this.map.cell) {
        const cell = this.map.cell(c.x, c.y);
        if (cell) cell[1] = c.index + 1;
      }
      if (this.syncCharaCells) this.syncCharaCells();
      return { ok: true, dst: target };
    }

    /**
     * 拾取脚下全部地面物品；only 指定时只拾取该件（0-FZ 的 103 采摘完成用）。
     * @param {object} [opts] `{ harvest: true }` —— only 指定的那件也要能转入 103 采摘
     *   （g 键的拾取列表：玩家在某格里选中一件作物时，源码同样会开始收获）。
     */
    pickupAt(c, only, opts) {
      let picked = 0;
      let pickedCampfire = false;   // 0-GW：本轮拾起过营火 255（342366-342385）
      let pickedWeight = 0;
      let blocked = false;
      let harvest = false;          // 0-FZ：本轮转入了 103 采摘
      const onWorld = !!(this.worldMap && typeof this.worldMap === 'object');
      const wid = onWorld ? ((this.getV65 ? (this.getV65(850) | 0) : 0) || 4) : 0;
      const cx = onWorld ? (this.worldMap.x | 0) : (c.x | 0);
      const cy = onWorld ? (this.worldMap.y | 0) : (c.y | 0);
      const rest = [];
      for (const it of this.groundItems) {
        if (!it || it.f[0] <= 0) continue;
        if (only && it !== only) { rest.push(it); continue; }
        if (onWorld) {
          if ((it._worldId | 0) !== wid) { rest.push(it); continue; }
        } else if (it._worldId) {
          rest.push(it); continue;
        }
        if ((it.f[5] | 0) !== cx || (it.f[6] | 0) !== cy) { rest.push(it); continue; }
        // 0-CI：城镇预设物品（有主）不能白拿 → 留给 stealAt 处理
        if (this.isOwnedItem(it)) { rest.push(it); continue; }
        // 341874-341935：金币（54）/白金币（55）**不进背包**，直接累加到
        //   var_58(30)/var_58(31)（HUD 的 gp / pp 字段）；白金币另外累计 var_65(291)。
        //   白金币持有 >=100 时无法再获得（var_65(250+23)==2/5 的地图除外）。
        {
          const iid = it.f[3] | 0;
          if (iid === 54 || iid === 55) {
            const n = it.f[0] | 0;
            const map23 = this.getV65 ? (this.getV65(273) | 0) : 0;
            const ppFull = iid === 55 && (c.get(31) | 0) >= 100 && map23 !== 2 && map23 !== 5;
            if (ppFull) {
              this.log('注意！白金币达到 100 枚以上时，无法再获得新的白金币。');
              rest.push(it);
              continue;
            }
            const nm = (Elona.ItemDB && Elona.ItemDB.instanceName)
              ? Elona.ItemDB.instanceName(it) : (iid === 54 ? '金币' : '白金币');
            it.f[0] = 0;
            if (iid === 54) {
              c.set(30, (c.get(30) | 0) + n);
              // 341920-341934：数量 >1、体力满(var_58(58)==100)且骑乘中(var_58(168)!=0)
              //   → 把一半金币分给坐骑 var_58(30, var_58(167))
              if (n > 1 && (c.get(58) | 0) === 100 && (c.get(168) | 0) !== 0) {
                const mount = this.charas ? this.charas[c.get(167) | 0] : null;
                if (mount && typeof mount.set === 'function') {
                  const half = Math.trunc(n / 2);
                  mount.set(30, (mount.get(30) | 0) + half);
                  c.set(30, (c.get(30) | 0) - half);
                  this.log(`${c.name || '你'}将金币分给了伙伴。`);
                }
              }
            }
            else {
              c.set(31, (c.get(31) | 0) + n);
              if (this.setV65) this.setV65(291, (this.getV65(291) | 0) + n);
            }
            this.log(`你拾取了 ${nm}。`);
            if (iid === 55 && (c.get(31) | 0) >= 100 && map23 !== 2 && map23 !== 5) {
              this.log('注意！白金币达到 100 枚以上时，无法再获得新的白金币。');
            }
            picked++;
            continue;
          }
        }
        // 0-FZ / 341990-342030：未收获作物（f[21]==4、类别 57000）不直接捡起，
        //   而是启动 103 采摘持续行动（回合数按重量 / 筋力·自然计算）。
        //   采集任务（1006）的田里作物就带这个标记（见 questmap.js:219）。
        //   0-Z36：`opts.harvest` 时即使指定了 only 也走这一档（g 键列表选中作物 → 采摘）
        if ((!only || (opts && opts.harvest)) && !harvest
          && (it.f[21] | 0) === 4 && (c.get(140) | 0) === 0) {
          const cat = (Elona.ItemDB && Elona.ItemDB.ref)
            ? (Elona.ItemDB.ref(it.id, 5) | 0) : 0;
          if (cat === 57000 && Elona.Camp && Elona.Camp.beginHarvest) {
            const hr = Elona.Camp.beginHarvest(this, it);
            if (hr && hr.ok) { harvest = true; rest.push(it); continue; }
          }
        }
        if (harvest) { rest.push(it); continue; }   // 开始采摘后本回合不再捡其它物品
        // 297590-297608：var_99(21)==2 是「无法搬动」的标记（行商/船商掉落的 361 提包，
        //   见 loot.js 222902）。源码在这里 `goto *label_4363` 中止拾取并提示
        //   「それは持ち運べない。」。提包只能就地用 o 键打开（容器面板会列出地面容器）。
        if ((it.f[21] | 0) === 2) {
          if (!blocked) { this.log('那是搬不动的。'); blocked = true; }
          rest.push(it);
          continue;
        }
        // 341920-341958：药水栓（1299）**不进背包**，直接加到库存计数器 var_65(689)。
        // 它是「货币式」的消耗品，装填发射器时按 4 个一组扣（353000-353013）。
        if ((it.f[3] | 0) === 1299) {
          const n = it.f[0] | 0;
          it.f[0] = 0;
          if (this.setV65) this.setV65(689, (this.getV65(689) | 0) + n);
          this.log(`[药水栓：${this.getV65 ? (this.getV65(689) | 0) : n} 个]`);
          picked++;
          continue;
        }
        pickedWeight += (it.f[7] | 0) * (it.f[0] | 0);
        let slot = -1;
        for (let k = 0; k < c.inv.length; k++) {
          if (!c.inv[k] || (c.inv[k].f[0] | 0) <= 0) { slot = k; break; }
        }
        if (slot === -1) {
          c.inv.push(it);
          if (Elona.ItemDB) Elona.ItemDB.stack(c, c.inv.length - 1);
        } else {
          c.inv[slot] = it;
          if (Elona.ItemDB) Elona.ItemDB.stack(c, slot);
        }
        it.f[21] = 0;                      // 所有者 = 玩家/角色
        // 341961-341969：玩家拾起时去掉「非売品」标记（f[32]==100，204 号除外）
        // 与样本柜台前缀 ibit(21)。
        if ((c.index | 0) === 0) {
          if ((it.f[3] | 0) !== 204 && (it.f[32] | 0) === 100) it.f[32] = 0;
          if (Elona.ItemDB && Elona.ItemDB.ibitmod) Elona.ItemDB.ibitmod(21, it, 0);
        }
        delete it._worldId;
        // 0-BY：唯一物品重复 → 化为星尘（convertartifact 222003-222063）
        if (Elona.ItemDB && Elona.ItemDB.convertArtifact) {
          const slotIdx = c.inv.indexOf(it);
          const conv = Elona.ItemDB.convertArtifact(c, slotIdx, this);
          if (conv) this.log(`${conv.name} 化成了星尘。`);
        }
        // 0-GW / 342338：逐件拾取播报（「(名前)は(物品)を拾った。」；NPC 的 _s 分支
        //   342355-342365 由 AI 拾取承担，本项目 NPC 不拾取，见 docs/02 A517）
        {
          const nm = (Elona.ItemDB && Elona.ItemDB.instanceName)
            ? Elona.ItemDB.instanceName(it) : String(it.f[3] | 0);
          this.log(`你拾取了 ${nm}。`);
          if ((it.f[3] | 0) === 255) pickedCampfire = true;
        }
        picked++;
      }
      this.groundItems = rest;
      this.refreshGroundCell(c.x, c.y);
      // 0-GW / 342366-342385：玩家拾起营火 255 后，若地面（inv -1）再无 255 →
      //   var_126(20)=0 + 重选 BGM（label_0069）。本项目无 BGM 模块，只清标志；
      //   判定放在地面列表重建之后，避免把刚拾走的算进去。
      if (pickedCampfire && this.campfireFlag
        && !this.groundItems.some((o) => o && (o.f[0] | 0) > 0 && (o.f[3] | 0) === 255)) {
        this.campfireFlag = false;
      }
      // 0-N0 / A519：342386-342395 玩家拾取后的地产排名刷新，
      //   位于 342398 的负重重算之前（保持源码顺序）。
      if (picked > 0 && (c.index | 0) === 0) {
        this.refreshPropertyRank();
      }
      // 0-GW / 342398：`gosub *label_2225` 重算负重（feat.js 的 applyWeight，
      //   var_58(43/44/45)）；endTurn 里还有一份，这里保持源码顺序
      if (picked > 0 && Elona.Feat && Elona.Feat.applyWeight) {
        try { Elona.Feat.applyWeight(c, this); } catch (e) { /* 缺表时静默 */ }
      }
      // 1006：拾取作物即累计重量
      if (picked > 0 && this.questMap && this.questMap.type === 1006 && Elona.QuestMap) {
        const hr = Elona.QuestMap.onPickup(this, pickedWeight);
        if (hr && hr.message) this.log(hr.message);
      }
      this.pendingHarvest = harvest;    // 0-FZ：通知 Actions.get 本回合已转入采摘
      return picked;
    }

    /**
     * 0-N0 / A519：342386-342395 玩家拾取后的地产排名刷新。
     *
     * 原版在 `*label_2978` 收尾（`var_243 == 0` 且 `var_577 == 0`）按地图类型重算：
     *   `var_132(16, var_65(20)) == 101` → `*label_2450`（235700-235760，博物馆）
     *   `var_65(20) == 7`               → `*label_2452`（235890-235940，自宅）
     * 两者都会写回排名分（var_65(123) / var_65(124)）并在位次变化时提示。
     *
     * 本项目已分别有 `Property.museumScore`（503 标本 / 504 卡片、去重、
     * `10000 - sqrt(总价)*70`、下限 100）与 `Home.recalcValue`（家具/家宝/地基
     * 三项、上限 10000），但**只在 depositMuseum / 家菜单里调用**，拾取地面藏品
     * 或家具后排名不会变。这里把地面物品纳入后复用这两个函数。
     *
     * @returns {object|null} 刷新结果；地图类型不匹配时返回 null
     */
    refreshPropertyRank() {
      const mapId = this.getV65 ? (this.getV65(20) | 0) : 0;
      // var_132(16, mapId)：0-L0 起由 Sites.field 统一提供；自建建筑的 type
      // 记在 g.propertySites，地图 id 151（博物馆）/150（店）作兜底。
      let estateType = (Elona.Sites && Elona.Sites.field)
        ? (Elona.Sites.field(16, mapId, this) | 0) : 0;
      if (estateType !== 101 && mapId === 151) estateType = 101;
      if (estateType !== 102 && mapId === 150) estateType = 102;

      if (estateType === 101 && Elona.Property && Elona.Property.museumScore) {
        // 235706-235717：只统计地面上的标本 503 / 卡片 504，且卡片要 var_99(22)!=0。
        const ground = (this.groundItems || []).filter((it) => it && (it.f[0] | 0) > 0
          && ((it.id | 0) === 503 || (it.id | 0) === 504)
          && ((it.id | 0) !== 504 || (it.f[22] | 0) !== 0));
        // 项目自有的博物馆库存（depositMuseum 写入）与地面藏品一起评分，
        // 避免拾取后把已有收藏的排名覆盖成空馆分数。
        let stored = [];
        const sites = this.propertySites || {};
        for (const k in sites) {
          const s = sites[k];
          if (s && (s.type | 0) === 101 && Array.isArray(s.items)) stored = stored.concat(s.items);
        }
        const items = ground.concat(stored);
        const before = this.getV65 ? (this.getV65(123) | 0) : 0;
        const score = Elona.Property.museumScore(items);
        if (this.setV65) this.setV65(123, score);                    // 235738
        // 235740-235750：位次变动提示（ranktitle(3)）
        if (before !== score && Elona.Rank && Elona.Rank.changeText) {
          const txt = Elona.Rank.changeText(before, score, 3, 'jp');
          if (txt) this.log(txt);
        }
        return { kind: 'museum', before, score, count: items.length };
      }

      // 235890-235936：自宅（地图 7）且 var_65(22)==1 → 家具/家宝/地基评分
      if (mapId === 7 && this.getV65 && (this.getV65(22) | 0) === 1
        && Elona.Home && Elona.Home.recalcValue) {
        const r = Elona.Home.recalcValue(this);
        return r ? Object.assign({ kind: 'home' }, r) : null;
      }
      return null;
    }

    /** 移除一件地面物品（被烧毁/冻碎后） */
    removeGroundItem(it) {
      const x = it.f[5], y = it.f[6];
      const i = this.groundItems.indexOf(it);
      if (i >= 0) this.groundItems.splice(i, 1);
      this.refreshGroundCell(x, y);
    }

    /**
     * 0-GM / 604861-605014：`*label_4358` 的 turn_end:pc 收尾链。
     *
     * 源码把这段挂在「玩家一次行动结束」上；本项目 endTurn() 已经承担了
     * 时间推进（603094-603157）、状态结算（215805-216701）、行动计（603075-603092）、
     * 委托递减、mef、事件队列（603050-603060）、负重刷新（193826）、升级（604850-604858）
     * 与 NPC AI，所以这里只补原先缺席的几处每回合状态推进：
     *   604869-604879  var_58(191,0)==8 → 日志更新提示 + 191 += 1000
     *   604880-604885  var_65(98) 计时器跨 10000 + var_65(91)=100
     *   604886-604892  负重档 >=3 时 1/20 概率的超重压伤
     *   604898-604990  var_65(801) / 663 递减、664 找种族 1014 的跟踪者
     *   604991-605010  var_65(623)>9999 → evadd 18 + 生成 4 个 945
     * 未知字段（var_17 / var_126(6)）与原本就由 NPC AI 处理的动画延迟用保守近似，
     * 详见 docs/02 A492。
     */
    /**
     * 0-N0 / A200：605002 的 `var_126(6) != 1` —— 当前地图是不是世界地图。
     *   0-M0 起 `header[6]` 由 `Sites.field(0, mapId)` 抄表（等价 var_126(6)），
     *   世界地图 site 4 的 col0 = 1；col0 直接查表作为兜底。
     *   旧写法 `getV65(20) === 2` 指的是地图 id 2（野外，col0 = 4），不是世界地图。
     */
    isWorldMapType() {
      const mapId = this.getV65 ? (this.getV65(20) | 0) : 0;
      const h6 = (this.map && this.map.header) ? (this.map.header[6] | 0) : 0;
      const col0 = (Elona.Sites && Elona.Sites.field)
        ? (Elona.Sites.field(0, mapId, this) | 0) : 0;
      return h6 === 1 || col0 === 1 || !!(this.isWorldMap && this.isWorldMap());
    }

    turnEndTail(actor) {
      const pc = actor || this.player;
      if (!pc || typeof pc.get !== 'function') return null;
      const out = { journal: false, timer98: false, crush: 0, timer801: 0, tracker: 0, ambush: false };

      // 604869-604879：日志有更新（任务 8「运动到轻度疲劳」：SP < 50）
      if ((pc.get(191) | 0) === 8 && (pc.get(52) | 0) < 50) {
        pc.set(191, (pc.get(191) | 0) + 1000);
        this.log('日志已更新。');
        out.journal = true;
      }

      // 604880-604885：var_65(98) 的跨阈值计时（gosub *label_2932 由 Quest.tick 覆盖）
      const t98 = this.getV65(98) | 0;
      if (t98 !== 0 && t98 < 10000) {
        this.setV65(98, t98 + 10000);
        this.setV65(91, 100);
        out.timer98 = true;
      }

      // 604886-604907 的超重压伤由 Travel.cargoHurt 在 endTurn 中统一结算
      //   （见本文件 9116 行）。这里曾有一份独立的重复判定，导致触发概率翻倍
      //   且伤害公式误用「当前 HP」替代负重 var_58(43)，已移除。

      // 604898-604990：限时召唤/追踪计时器
      const t801 = this.getV65(801) | 0;
      if (t801 > 0) {
        const left = t801 - 1;
        this.setV65(801, left);
        out.timer801 = left;
        const alive = (pc.get(0) | 0) === 1;
        if (!alive || left === 0) {
          this.setV65(664, 0);                       // 追踪结束
        } else {
          // 604937-604960：在活跃角色里找种族 1014，写入 var_65(664)
          let found = 0;
          const list = this.charas || [];
          for (let i = 0; i < list.length; i++) {
            const c = list[i];
            if (!c || i === (pc.index | 0) || (c.get && (c.get(0) | 0) !== 1)) continue;
            if (c.get && (c.get(27) | 0) === 1014) { found = i; break; }
          }
          this.setV65(664, found);
          if (found && (this.getV65(663) | 0) === 0) this.setV65(663, left + 1);
          out.tracker = found;
        }
      } else if ((this.getV65(663) | 0) > 0) {
        // 604985-604990：663 是 801 的镜像计时，单独递减
        const left = (this.getV65(663) | 0) - 1;
        this.setV65(663, left > 0 ? left : 0);
        out.timer801 = left;
      }

      // 605000-605013：var_65(623) > 9999 且 `var_126(6) != 1`（非世界地图）
      //   → evadd 18 + 生成 4 个 1800 级 945 观众冲场。
      //   0-N0：旧写法按 `getV65(20) === 2` 判定「世界地图」，但地图 id 2 是野外
      //   （site 2 的 var_132(0) = 4），世界地图是 id 4 系（var_132(0) = 1）；
      //   `this.isWorldMap` 在本项目也不存在。该条件因此几乎恒为真，
      //   站在世界地图上也会冲场。0-M0 起 `header[6]` 已由 `Sites.field(0, mapId)`
      //   抄表（等价 var_126(6)），这里按源码直接判它，并保留 col0 兜底。
      const isWorld = this.isWorldMapType();
      if ((this.getV65(623) | 0) > 9999 && !isWorld) {
        if (this.events && typeof this.events.add === 'function') this.events.add(18, 0, 0);
        if (Elona.CharaFactory && typeof Elona.CharaFactory.create === 'function') {
          for (let i = 0; i < 4; i++) {
            // 0-HX：randWalkableCell 在没有地图桩/无空格时返回 null，退到玩家脚下
            const spot = (this.randWalkableCell && typeof this.randWalkableCell === 'function')
              ? (this.randWalkableCell() || { x: pc.x, y: pc.y }) : { x: pc.x, y: pc.y };
            const c = Elona.CharaFactory.create(this, 945, 1800, spot.x, spot.y);
            if (c && typeof c.set === 'function') {
              c.set(201, 300); // 行动延迟 300
              c.set(29, 0);   // 目标清 0
              if (Elona.Status && Elona.Status.setCbit) Elona.Status.setCbit(c, 964, 1);
            }
          }
        }
        this.setV65(623, -9999);
        out.ambush = true;
      }
      return out;
    }

    /**
     * 0-GM / 605015-605199：`*label_4359` 的 pc_turn_init 开局链。
     *   · 605020-605022 神谕提示（1/1000，本项目无 txtgod，只记录概率位）
     *   · 605023      var_65(808) 每回合清零
     *   · 605024-605030 随从/坐骑坐标同步（var_65(183)、var_58(167)）
     *   · 605031-605037 以太侵蚀 >= 20000 的致死已在 endTurn 的 Weather 分支实现
     *   · 605038-605120 var_65(30) 自动行走校验（本项目无自动行走，按设计跳过）
     *   · 605121-605170 var_1231/2364/2845 三个一次性提示（由 UI 层按需显示）
     *   · 605171-605199 var_253 的动画刷新（Canvas 重写）
     */
    turnStartInit() {
      const pc = this.player;
      const out = { oracle: false, followers: 0 };
      if (!pc) return out;
      if ((this.getV65(185) | 0) && this.rng && this.rng.rnd(1000) === 0) {
        out.oracle = true;
        if (Elona.Faith && Elona.Faith.godMessage) Elona.Faith.godMessage(this, pc, 12); // 605020
      }
      this.setV65(808, 0);
      // 随从 / 坐骑坐标跟随玩家
      const ids = [this.getV65(183) | 0, pc.get(167) | 0];
      for (const idx of ids) {
        if (!idx || idx === (pc.index | 0)) continue;
        const c = (this.charas || [])[idx];
        if (!c) continue;
        c.x = pc.x; c.y = pc.y;
        out.followers++;
      }
      return out;
    }

    /**
     * 结束一个回合：回合数 +1，先结算玩家异常状态，再推进所有 NPC 行动。
     *
     * 说明：玩家与 NPC 的异常状态都「每回合结算一次」，对应原版主回合循环中
     * 对每个角色调用 label_2224(215805-216701)。NPC 在 AI.runAll 内逐个结算，
     * 玩家在此处结算（endTurn 只在真正消耗回合的动作后才被调用，故不会重复结算）。
     *
     * 【0-GM / 604167-604581 `*label_4356` 的回合前处理】
     *   604167-604340  buff / 以太病 / 天气 / 地面效果 → Weather.tickTurn、mef.tick、
     *                  Status.statusTick、Vomit.tickTurn、Potion.tickTurn（上方各分支）；
     *   604341-604360  var_58(280+cnt*3+2) 的 buff 计时递减与 16 号 buff 致死
     *                  → Status.statusTick 的 buff 到期处理；
     *   604361-604390  地图 74 的守卫刷新 / evadd 91 → QuestMap.tick 与 EventQueue；
     *   604391-604460  醉酒（85）、眩晕（251）、行动阻断（263/256/181/buff 57）
     *                  → AI.runAll 的行动计与 Actions.requestInterrupt；
     *   604461-604520  踩到 1098 的随机异常与 dmgcon → mef.tick / Resist.dmgcon；
     *   604521-604581  醉酒 NPC 搭话与寻衅（var_58(257)）→ npc.talk / Relation.modimp。
     *   「行动被跳过」在原版是 goto *label_4358，本项目由 TurnGauge.tick 的
     *   行动计返回 0 次来等效表达，详见 docs/02 A492。
     */
    /**
     * 605294-605313：主循环里每回合检查的 feat 触发。
     *   · feat 210「药物成瘾」：`rnd(5) == 0` → 随手抓起背包里的一瓶药水喝掉
     *     （源码 `var_59 = 15 ; var_60 = item id ; gosub *label_0598`，即饮用路径）
     *   · feat 214「周围空间扭曲」：`rnd(250) == 0` → 施放 408（随机传送自己）
     * 两者都只对玩家生效，且失败不阻塞回合。
     */
    tickFeatTurnEvents() {
      const p = this.player;
      if (!p || !Elona.Feat || !Elona.Feat.get) return;
      // ---- feat 210 ----
      if (Elona.Feat.get(p, 210) && this.rng.rnd(5) === 0) {
        try {
          const inv = p.inv || [];
          const idx = inv.findIndex((it) => it && (it.f[0] | 0) > 0
            && Elona.ItemDB && Elona.ItemDB.ref(it.id, 5) === 52000);
          if (idx >= 0) {
            this.log('你忍不住喝掉了什么……');
            this.useItem(idx, 15);
          }
        } catch (e) { /* 忽略，不让成瘾把回合卡死 */ }
      }
      // ---- feat 214 ----
      if (Elona.Feat.get(p, 214) && this.rng.rnd(250) === 0) {
        try {
          if (Elona.Spell && Elona.Spell.cast) Elona.Spell.cast(this, p, 408, p);
        } catch (e) { /* 忽略 */ }
      }
    }

    endTurn() {
      this.turn++;
      // 609737：难度（var_65(189)）取到达过的最高地图层数，只升不降（遭遇的危险度基准）
      if ((this.getV65(189) | 0) < (this.getV65(22) | 0)) {
        this.setV65(189, this.getV65(22) | 0);
      }
      // 605347-605348：回合开始时清零「同回合连续被击次数」（var_58(444)）
      //   dmghp 198553-198560 用它做防连击减伤：>=50 开始递减，>=200 强制 1 点
      if (this.player && this.player.set) this.player.set(444, 0);
      if (this.state !== STATE.PLAY) return;
      // 312702-312704：有门生时，道场修行计数器 var_65(188) 每回合 +1（上限 100000）
      if (Elona.School) Elona.School.tickTurn(this);
      // 0-GM / 605015-605199：pc_turn_init 的每回合状态（808 清零、随从坐标同步等）
      this.turnStartInit();
      // 0-GU / 605349-605415：主循环尾部的常驻检查
      //   濒死习得「命乞い」（605402-605415）与真实时间的「已玩 N 小时」播报（605383-605396）
      if (Elona.MainLoop) Elona.MainLoop.tick(this);
      // 0-Z13 / 609072-609205：出生事件 93 —— 阶段 2 进食完成后在事件队列消费，
      //   把母亲的男/女生命核心转成子嗣（含 207-220 继承、白鹳 690）。
      if (Elona.Birth && Elona.Birth.tickBirths) Elona.Birth.tickBirths(this);
      // 0-GO / 603956-604166：*label_4354 的回合开始（速度修正复位、回合计数、
      //   每 10 回合的技能/SP 成长）与 *label_4355 的 var_65(63) 归航倒计时。
      //   归航成功时原版 goto *label_2459 中断本回合，这里 loadMap 后直接 return，
      //   不再重复调用 endTurn（returnToTown 内部已有一次 endTurn）。
      if (Elona.TurnCycle) {
        Elona.TurnCycle.beginAction(this, 0);
        Elona.TurnCycle.playerPeriodic(this);
        // 0-Z3 / 604895-604908：玩家回合结算的货物压伤（档 3+ 且 1/20）
        if (Elona.Travel) Elona.Travel.cargoHurt(this);
        const wr = Elona.TurnCycle.worldReturn(this);
        if (wr && wr.travel && wr.destination) {
          const dest = wr.destination;
          this.pendingMap = dest;
          this.loadMap(dest).then(() => {
            this.log(`归返到了 ${this.map.name}。`);
            if (this.onMapChange) this.onMapChange(this.map);
          }).catch((e) => this.log('归返失败：' + e.message));
          if (this.onTurn) this.onTurn(this.turn);
          return;
        }
      }
      // 0-R3 / 251443-252302：*label_2476 的每回合地图事件（源码 604168 处 gosub）。
      //   按地图 id / 深度分派（诺伊尔的守卫、地图 41 监狱、地图 81 跟踪者、地图 11 传令等）。
      //   0-Z9g：大地图旅行时 this.map 还是出发城镇的地图，这些「地图事件」不该在
      //   世界地图上按旅行回合触发 20 次，所以世界地图期间跳过。
      if (!this.worldMap && Elona.MapTurnEvent) Elona.MapTurnEvent.tick(this);
      // 605294-605313：每回合的 feat 触发（药物成瘾 / 空间扭曲）
      this.tickFeatTurnEvents();
      // 时间推进（603094-603157）：每个行动约 7~21 时间单位，60 单位 = 1 分钟
      this.advanceClock();
      // 0-FY：行动计累加（603075-603092）+ *label_4353 的行动次数结算。
      //   返回 { 角色 index: 本回合行动次数 }，玩家恒为 0（按键已执行）。
      const budgets = Elona.TurnGauge ? Elona.TurnGauge.tick(this) : null;
      // 委托期限（*label_4288）：跨日递减剩余天数，归零则失败
      if (Elona.Quest) {
        const qrs = Elona.Quest.tick(this);
        if (qrs) for (const qr of qrs) {
          this.log(`委托失败：${Elona.Quest.TYPE_NAMES[qr.type] || '委托'}（${qr.clientName}）。`);
        }
      }

      // 护送：委托人跟随玩家（城镇/世界地图移动期间）
      if (Elona.Quest && Elona.Quest.tickEscort && !this.questMap) {
        const ef = Elona.Quest.tickEscort(this);
        if (ef) for (const q of ef) this.log(`护送失败：${q.clientName} 下落不明。`);
      }

      // 委托专用地图：护送跟随 / 时限（*label_2415/2416/2422）
      if (this.questMap && Elona.QuestMap) {
        const qr = Elona.QuestMap.tick(this);
        if (qr) {
          for (const msg of (qr.messages || [])) this.log(msg);
          if (qr.failed) this.leaveQuestMap();
          else if (qr.timeUp && qr.completed) this.leaveQuestMap();
        }
      }

      // 玩家异常状态的每回合结算（毒/出血扣血、睡眠回血、各状态强度递减…）
      if (Elona.Status && this.player) {
        Elona.Status.statusTick(this, this.player);
      }
      // 0-CD：队伍/宠物的跟随与临时护卫到期
      if (Elona.Party && this.player && this.player.hp > 0) {
        Elona.Party.tick(this);
      }
      // 进食 / 阅读等 rowact 的每回合推进（var_58(140)=1 时 var_58(141)--）
      if (this.player && this.player.hp > 0) this.advanceEating(this.player);
      // 休息 / 挖墙等 rowact 的每回合推进（var_58(140)=3/4/5/9，见 core/actions.js）
      if (this.player && this.player.hp > 0 && Elona.Actions && Elona.Actions.tickRowAct) {
        Elona.Actions.tickRowAct(this);
      }
      // 以太病累积（604172-604199）：天气=以太风且室外时按概率累积
      if (this.player && this.player.hp > 0 && Elona.Weather && Elona.Weather.tickTurn) {
        // 0-CR：以太侵蚀 >= 20000 → 每回合 999999 无属性伤害（605036）
        if ((this.getV65(85) | 0) > 20000) {
          if (Elona.Battle && Elona.Battle.applyDamage) Elona.Battle.applyDamage(this.player, 999999);
          else this.player.hp = 0;
          this.log('以太侵蚀超过了极限，你的身体开始崩溃！（受到 999999 伤害）');
        }
        Elona.Weather.tickTurn(this);
      }
      // 过量进食 → 呕吐（604582-604587）／水分过量 → 失禁（604588-604592）。
      // 原版在**角色循环**里对 var_243 逐人判定，这里同样遍历全地图角色。
      {
        const list = (this.charas && this.charas.length) ? this.charas : [];
        const seen = new Set();
        for (const c of list) {
          if (!c || seen.has(c) || (c.hp | 0) <= 0) continue;
          seen.add(c);
          if (Elona.Vomit && Elona.Vomit.tickTurn) {
            const v = Elona.Vomit.tickTurn(this, c);
            if (v) for (const m of v.messages) this.log(m);
          }
          if (Elona.Potion && Elona.Potion.tickTurn) {
            const w = Elona.Potion.tickTurn(this, c);
            if (w) for (const m of w.messages) this.log(m);
          }
        }
        // 玩家不在 charas 里时补一次
        const p = this.player;
        if (p && (p.hp | 0) > 0 && !seen.has(p)) {
          if (Elona.Vomit && Elona.Vomit.tickTurn) {
            const v = Elona.Vomit.tickTurn(this, p);
            if (v) for (const m of v.messages) this.log(m);
          }
          if (Elona.Potion && Elona.Potion.tickTurn) {
            const w = Elona.Potion.tickTurn(this, p);
            if (w) for (const m of w.messages) this.log(m);
          }
        }
      }
      // 地面魔法效果（mef）每回合结算 —— 主循环 604202-604340（类型 3/5/6/13-22）
      if (this.mef && this.player && this.player.hp > 0) {
        const mr = this.mef.tick(this, this.player);
        if (mr && mr.dmg > 0) this.log(`地面效果造成了 ${mr.dmg} 点伤害。`);
        if (mr && mr.wet) this.log('你被液体浸湿了。');
      }
      // mef type 7 计数（603032-603036）→ 归零时 delmef → evadd 21
      if (this.mef && this.mef.tickType7) this.mef.tickType7(this);
      // 0-DB：建筑内的环境消息（*label_2476 的 252220-252300 段）
      //   博物馆的访客窃窃私语 / 访客评价，店的顾客嘈杂声
      if (Elona.Property && Elona.Property.ambientMessage) {
        const amb = Elona.Property.ambientMessage(this);
        if (amb) this.log(amb);
      }
      // 事件队列：每回合处理队尾一条（603050-603060）
      if (this.events) this.events.process(this);
      if (this.player && this.player.hp <= 0) {
        this.state = STATE.DEAD;
        // 0-Z29 / 606547-606570：原版死亡时会问「遺言は？」，
        //   留空则从 `user/lastwords.txt` 随机取一句（txtsetlastword 9707-9712）。
        //   网页版没有输入框，直接取随机遗言写进消息栏 —— 与「留空」分支等价。
        if (!this._diedWords && Elona.LastWords) {
          this._diedWords = true;
          const lw = Elona.LastWords.dying('', this);
          if (lw) this.log(lw);
        }
        // 0-FI：Loss 模式（201186）玩家死亡 → var_65(196)=4，存档作废
        if (Elona.GameMode) {
          const gm = Elona.GameMode.onPlayerDeath(this);
          if (gm && gm.deleteSave) this.log('【失落模式】存档已作废，本次冒险到此结束。');
        }
        // 0-HV：竞技场里倒下**没有**死亡惩罚（220442 `var_65(70) == 0` 才 `evadd 6`）
        const inArena1 = !!(Elona.Arena && Elona.Arena.inArena && Elona.Arena.inArena(this));
        // 0-CQ：死亡惩罚（var_1302==6，609826-609905）
        if (!inArena1 && this.deathPenalty) {
          for (const m of this.deathPenalty().messages) this.log(m);
        }
        // 0-CC：竞技场中倒下 → 记败场（不扣金币/装备，只掉排名，宠物战额外扣名声）
        if (Elona.Arena && Elona.Arena.onPlayerDown) {
          const ar = Elona.Arena.onPlayerDown(this);
          if (ar && ar.message) this.log(ar.message);
          if (ar && ar.leaveMap) {
            const pr = this.leaveArenaMap();
            if (pr && pr.catch) pr.catch((e) => this.log('离开竞技场失败：' + e.message));
            if (this.onTurn) this.onTurn(this.turn);
            return;
          }
        }
        this.log('你被异常状态击倒了……');
        if (this.onTurn) this.onTurn(this.turn);
        return;
      }
      // 负重档位（var_58(45)）→ 速度惩罚（var_58(39)）→ refreshspeed（*label_2225）
      if (Elona.Feat && this.player) Elona.Feat.applyWeight(this.player, this);
      // 604850-604858：玩家经验足够则升级（*label_2145）
      if (Elona.Stats && this.player) {
        const lv = Elona.Stats.checkLevelUp(this.player, this);
        if (lv.levels) this.log(`你升级了！当前等级 ${this.player.level}。`);
      }

      // 野外遭遇（343587-343805）：野外地图每回合按地块/天气/载重掷骰，
      //   命中后在身边生成怪物（类型 1/2/3/4/5/8，见 core/encounter.js）
      if (this.player && this.player.hp > 0 && Elona.Encounter) {
        const enc = Elona.Encounter.tick(this);
        if (enc && enc.spawned && enc.spawned.length && this.onEncounter) this.onEncounter(enc);
      }
      // NPC 回合 —— 对应原版 ai_check（更正后的完整行为见 core/ai.js 顶部说明）
      if (Elona.AI) {
        Elona.AI.runAll(this, budgets);
        if (this.player.hp <= 0) {
          this.state = STATE.DEAD;
          // 0-HV：竞技场里倒下没有死亡惩罚（见上一条分支）
          const inArena2 = !!(Elona.Arena && Elona.Arena.inArena && Elona.Arena.inArena(this));
          // 0-CQ：死亡惩罚（var_1302==6，609826-609905）
          if (!inArena2 && this.deathPenalty) {
            for (const m of this.deathPenalty().messages) this.log(m);
          }
          if (Elona.Arena && Elona.Arena.onPlayerDown) {
            const ar = Elona.Arena.onPlayerDown(this);
            if (ar && ar.message) this.log(ar.message);
            if (ar && ar.leaveMap) {
              const pr = this.leaveArenaMap();
              if (pr && pr.catch) pr.catch((e) => this.log('离开竞技场失败：' + e.message));
            }
          }
          this.log('你倒下了……');
        }
      }
      // 野外遭遇战：敌人全灭 → 回到世界地图
      if (this.encounterTrip && this.encounterTrip.type && this.encounterEnemiesLeft() === 0) {
        this.log('敌人已经全部倒下。');
        this.leaveEncounter();
      }
      // 跳帮白刃战：甲板上的海盗全灭 → 回到海面
      if (this.shipTrip && this.shipEnemiesLeft() === 0) {
        this.log('海盗已经全部倒下。');
        this.leaveShipInterior();
      }
      // 0-GM / 604861-605014：turn_end:pc 的收尾状态（日志更新 / 801 计时 / 伏兵事件）
      this.turnEndTail();
      if (this.onTurn) this.onTurn(this.turn);
    }

    // ---------- NPC / 战斗 ----------
    /**
     * 生成一个 NPC —— 使用与玩家相同的「种族数据 → 潜力 → 属性」链路
     * 但**未**包含原版 NPC 生成（*label_2237）的等级缩放、装备生成、掉落等逻辑，
     * 属于最小可用实现，仅用于验证战斗公式。
     */
    async spawnMonster(raceKey, x, y, level) {
      const rc = this.charaData || (this.charaData = await Elona.Data.table('race_class'));
      const race = rc.races[raceKey] || {};
      const S = Elona.Stats;
      const idx = this.charas.length;
      const c = new Elona.Chara(idx);
      // 显示中文名（Elona.RaceName 本地化表；raw 键名仍保存在 c.raceName）
      c.name = (Elona.RaceName ? Elona.RaceName.zh(raceKey) : (race.jpName || raceKey));
      c.raceName = raceKey;
      c.set(A.ACTIVE, 1);
      c.level = level || 1;
      const ctx = { level: c.level, creatureId: 0, year: this.year, rng: this.rng };
      let pot = {};
      let body = (race.init || {}).body1 || '';
      // 与 CharaFactory 同一条种族 ops 路径（否则这个调试用生成器会漏掉种族耐性/肢体）
      if (Elona.CharaFactory && Elona.CharaFactory.applyRaceClass) {
        await Elona.CharaFactory.loadTables();
        const info = Elona.CharaFactory.applyRaceClass(this, c, raceKey, null);
        pot = info.pot || {};
        if (info.body) body = info.body;
      } else {
        for (const k in (race.skills || {})) S.skillInit(pot, parseInt(k, 10), race.skills[k], ctx);
      }
      c.potential = pot;
      S.syncSkillValues(c, pot);
      if (body) Elona.ItemDB.initSlots(c, body);
      const st = S.calcMaxStats(c, { creatureId: 0 });
      c.hpMax = st.hpMax; c.mpMax = st.mpMax; c.spMax = st.spMax;
      c.hp = st.hpMax; c.mp = st.mpMax; c.sp = st.spMax;
      c.x = x; c.y = y;
      // 属性中与防御相关的字段（来源见 elf 数据 var_58 初始化，NPC 暂用种族默认值）
      c.set(70, 0); c.set(71, 0); c.set(76, 100); c.set(77, 100);
      // 敌对标志 —— var_58(9) = -3（gohostile 行 31654-31662 确认）
      c.set(9, -3);
      c.set(201, 80);
      this.charas[idx] = c;
      this.syncCharaCells();
      return c;
    }

    /**
     * type 7 召唤的宿主钩子（spell.js effectType7 调用）—— 用 CharaFactory 建怪（同步）。
     * 见 core/monster.js：选怪 = label_3105 加权轮盘；建怪 = label_4269 的生物定义。
     */
    doSummon(caster, level) {
      if (!this.map || !Elona.CharaFactory) return null;
      const lv = Math.max(1, level | 0);
      const sid = Elona.CharaFactory.pick(this, lv, {});
      for (let k = 0; k < 8; k++) {
        const x = caster.x + this.rng.rnd(3) - 1;
        const y = caster.y + this.rng.rnd(3) - 1;
        if (!this.map.walkable(x, y)) continue;
        const m = Elona.CharaFactory.create(this, sid, lv, x, y);
        if (caster.get(9) >= 0) m.set(9, caster.get(9));
        return m;
      }
      return null;
    }

    /**
     * 攻击目标角色 —— 对应 *label_3006 多段武器攻击驱动（Battle.attackSeq）。
     * 装备槽为空时自动退化为格闘（var_1322 == 106），与源一致。
     */
    attackTarget(target) {
      const p = this.player;
      // 0-ZAe：源码里「Xを攻撃した。」是在 dmghp **之前**打印的，因此击杀播报
      //   （dmghp 内）总在攻击行之后。本项目 attackSeq 内部会先结算伤害/死亡，
      //   先把这段时间产生的消息缓存起来，写完攻击行再回放，保证顺序与源码一致。
      const buf = [];
      const origLog = this.log;
      this.log = (t) => { buf.push(String(t == null ? '' : t)); };
      let r;
      try {
        r = Elona.Battle.attackSeq(this, p, target);
      } finally {
        this.log = origLog;
      }
      const attacks = r.attacks || [];
      if (r.magic) {
        this.log(`特殊攻击（法术 ${r.spell}）→ ${target.name}`);
        for (const m of buf) this.log(m);
        this.endTurn();
        return r;
      }
      for (const a of attacks) {
        if (!a || !a.hit) {
          this.log(`攻击 ${target.name} —— 未命中（命中${a ? a.hitPower : 0} vs 回避${a ? a.evaPower : 0}）`);
          continue;
        }
        const crit = a.critical ? '（会心一击！）' : '';
        // 0-ZAe：与源码一致 —— 先写「攻击了 X」，再由 DamageShow.flush 把
        //   "(N)"（txtmore）接到同一行末尾，例如「你攻击了亡灵。(17)」
        this.log(`你攻击了${target.name}。${crit}`);
        if (Elona.DamageShow && Elona.DamageShow.flush) Elona.DamageShow.flush(this, target);
      }
      // 回放攻击期间产生的消息（击杀播报 / 受击副作用 / 委托进度等）
      for (const m of buf) this.log(m);
      if (target.hp <= 0) {
        // 0-GH：近战 / 远程 / 法术 / 能力统一走 Battle.onDeath
        //   （经验、招募、盗窃、暗棺、竞技场、掉落、坐骑、士气、委托）
        //   攻击流程里已经结算过一次（幂等），这里补一次覆盖「未在 attackSeq 内致死」的情况。
        const dth = Elona.Battle.onDeath(this, target, this.player);
        if (Elona.Quest && dth && dth.quest) {
          for (const pr of dth.quest) {
            this.log(`委托进度：${Elona.Quest.progressText(this, pr.quest)}` +
              (pr.completed ? '（可以报告了）' : ''));
            // 野外达成（1008 讨伐 / 1010 特定怪）也要提示回委托人处报告；
            // 委托地图内由 QuestMap.onKill 统一提示，避免重复。
            if (pr.completed && !this.questMap) {
              const who = (pr.quest && pr.quest.clientName) || '委托人';
              this.log(`日志已更新。回去找${who}汇报委托，领取报酬吧。`);
            }
          }
        }
        // 委托地图的完成判定已统一挂到 Battle.onDeath（覆盖法术/能力/同伴击杀），
        // 这里不再重复调用，避免出现两条相同的「日志已更新」提示。
      }
      this.endTurn();
      return r;
    }

    // ---------- 存读档 ----------
    /**
     * 0-GZ：挑出需要跨存档保留的角色（原版是整个 `var_58` 一起存档）。
     *   · 同伴 / 宠物：`__ally` / `__pet`，或仍在常驻同伴表 `g.party` 里
     *   · 寄放者（道场门生、牧场家畜）：`var_58(80)` != 0 或 cbit 960
     *   · 不存：城镇 NPC（槽 57..131，每次建图由 populateTown 重建）、
     *     护送委托人（槽 236..240，由 Quest.restoreEscortFollowers 重建）、
     *     地图上的临时怪物
     *
     * 【0-HM/NPC 翻倍】此前把 `var_58(150)==3` 也当作门生标记存档，但
     *   populateTown 给城镇 NPC 写的正是 role=3（spawn(cid,x,y,role=3)），
     *   于是这些 NPC 被存进去；读档时 populateTown 重建一轮 +
     *   restoreCharasFromSave 再把存档里的旧角色放回空槽，NPC 因此翻倍。
     *   真正的门生（school.js 入门）已经打 cbit 960，住人家臣（home.js）与
     *   城镇 NPC 一样是进图重建的地图角色，都不该进存档。
     */
    collectSavedCharas() {
      const out = [];
      for (let i = 1; i < this.charas.length; i++) {
        if (i >= 236 && i <= 240) continue;
        const c = this.charas[i];
        if (!c || typeof c.get !== 'function') continue;
        const stay = !!(Elona.Status && Elona.Status.cbit && Elona.Status.cbit(c, 960) === 1);
        // 0-Z37：死灵仆从（__necro）也必须保留 —— 源码里所有 var_58 角色整块进
        //   cdata.s1（303324），死灵自然在其中；此前它既非 ally/pet、也没设
        //   var_58(80)，collectSavedCharas 会漏掉它，读档后死灵凭空消失。
        const keep = !!(c.__ally || c.__pet || c.__necro || stay || c.adventurer
          || (this.party && this.party.indexOf(c) >= 0)
          || (c.get(80) | 0) !== 0
          // 委托地图是一次性的：在地图内存档时把图上的敌人/客人一并写入本存档。
          // 离开委托图后 charas 换回城镇数组，这些临时角色不会再进后续存档。
          || (this.questMap && !this.questMap.arena && i >= 16 && (c.get(0) | 0) === 1));
        if (!keep) continue;
        out.push({
          i,
          ally: c.__ally ? 1 : 0,
          pet: c.__pet ? 1 : 0,
          stay: stay ? 1 : 0,
          c: c.toJSON(),
        });
      }
      return out;
    }

    serialize() {
      if (this._floorKey && (this.dungeonDepth | 0) > 0) {
        this.stashDungeonFloorLive();
      } else {
        this.stashPersistMapLive();
      }
      const savedCharas = this.collectSavedCharas();
      const dirtyFloors = {};
      if (this.dirtyFloorKeys && this.dungeonFloorLive) {
        for (const k of this.dirtyFloorKeys) {
          const live = this.dungeonFloorLive[k];
          if (!live) continue;
          const fdata = this.serializeFloorLive(k, live);
          if (fdata) dirtyFloors[k] = fdata;
        }
      }
      const nextSavedSet = new Set(this.savedFloorKeys || []);
      for (const k of Object.keys(dirtyFloors)) nextSavedSet.add(k);
      if (this.deletedFloorKeys) {
        for (const k of this.deletedFloorKeys) nextSavedSet.delete(k);
      }
      const nextSavedKeys = Array.from(nextSavedSet);
      const out = {
        version: 1,
        turn: this.turn,
        map: this.map ? this.map.name : null,
        // 随机迷宫没有对应的 data/maps/*.json，直接内嵌当前地图
        mapJson: this.map ? {
          name: this.map.name, width: this.map.width, height: this.map.height,
          tileset: this.map.tileset, header: this.map.header,
          cells: this.map.cells, objects: this.map.objects,
        } : null,
        dungeonDepth: this.dungeonDepth,
        player: this.player ? this.player.toJSON() : null,
        // 0-GZ：角色池里的常驻角色（同伴 / 寄放者）与常驻同伴表的槽位索引
        charas: savedCharas,
        party: (this.party || []).map((c) => (c && (c.index | 0)) || 0).filter((i) => i > 0),
        // 0-ZAb：原版 HSP 的 rnd 状态不写进存档，读档后随机序列继续往前走。
        //   这里同样**不保存** rng：旧版写出的 `rng` 字段会让读档后的掉落/挖墙
        //   从同一个位置重掷（例如每次读档都是第 4 面墙才出金币）。
        //   读档时统一 reseed，见 deserialize；任务地图也另有加盐，见 buildQuestMapFor。
        mef: this.mef ? this.mef.toJSON() : null,
        v65: this.v65,
        // 0-EA：地产表 var_132（300..449 的建筑类型）与 site 表（含 site.stock）
        v132: this.v132,
        // 0-L0 / A43：全列运行时覆盖（col → 值）
        v132Fields: this.v132Fields || {},
        propertySites: this.propertySites,
        // 0-ZAr：当前所在自建建筑（农田/牧场/店……）的 site id。
        //   原版存在 var_65(850) 一类的上下文里，网页版此前只在 enterSite 时
        //   临时写 `pendingSite`、不入档 —— 在自家农田存档后读档就找不到据点，
        //   走到地图边缘再也无法回世界地图。
        pendingSite: this.pendingSite | 0,
        // 0-FF：renew_major 的间隔计时（农田野兽灾害 / 堆肥箱按 120 小时刷新）
        farmRenew: this.farmRenew || {},
        farmMinor: this.farmMinor || {},
        // 0-FA：随机地城站点（槽位 450..499）与当前地城上下文
        randDungeon: Elona.RandDungeon ? Elona.RandDungeon.snapshot(this) : null,
        // D-015：已开启的封印门（键 `mapId:depth`），对应原版写回 mdata 的 231/11。
        //   不写入的话读档后封印门会复原、被迫再撞一次开门（与源码持久地图不一致）。
        sealOpened: this.sealOpened || {},
        dungeonSiteId: this.dungeonSiteId,
        dungeonMinDepth: this.dungeonMinDepth,
        dungeonMaxDepth: this.dungeonMaxDepth,
        dungeonCleared: this.dungeonCleared,
        dungeonAwake: this.dungeonAwake,
        dungeonFromWorld: this.dungeonFromWorld ? {
          x: this.dungeonFromWorld.x | 0,
          y: this.dungeonFromWorld.y | 0,
          worldId: this.dungeonFromWorld.worldId | 0,
        } : null,
        floorKey: this._floorKey || null,
        savedFloorKeys: nextSavedKeys,
        // 0-FC：野外地图的返回点（worldMap 不入档，但 wildTrip 要）
        wildTrip: this.wildTrip ? {
          wx: this.wildTrip.wx | 0, wy: this.wildTrip.wy | 0,
          worldId: this.wildTrip.worldId | 0, town: this.wildTrip.town || null,
        } : null,
        // 0-HD：世界地图步行模式的光标（在世界地图上存档时读回来还在原处）
        worldMap: this.worldMap ? { x: this.worldMap.x | 0, y: this.worldMap.y | 0 } : null,
        // 0-FB：kind / 随机地城标记 / 觉醒核心种子 / 小徽章骰
        dungeonKind: this.dungeonKind,
        isRandomDungeon: this.isRandomDungeon,
        dungeonMedalSeed: this.dungeonMedalSeed,
        dungeonCoreSeed: this.dungeonCoreSeed,
        materials: this.materials,      // var_497 材料库存（core/material.js）
        // 0-FS：自宅的楼层状态（每层的地面物品 / 人物，源码 inv_<地图id>_<100+层>.s2）
        homeFloor: this.homeFloor | 0,
        homeFloors: this.homeFloors || {},
        homeNpcs: this.homeNpcs || {},
        homeTiles: this.homeTiles || {},
        partTimeUntil: this.partTimeUntil | 0,
        // 0-FY：var_500 已学配方 / var_498(2,id) 已读过的书
        knownRecipes: this.knownRecipes || {},
        readBooks: this.readBooks || {},
        // 0-Z39：kitem.s1 的 var_498(0)/(1) 与「已取得宝玉」判重表
        knownItems: (Elona.ItemDB && Elona.ItemDB.known) ? Elona.ItemDB.known : {},
        itemReadCounts: this.itemReadCounts || {},
        faithObtained: this.faithObtained || {},
        // 0-Z39：gdatan.s1 的队伍名（var_492(0)）与 news.log（var_440）
        teamName: this.teamName || '',
        news: this.news || [],
        // 0-Z47：魔法书预订列表（源码 var_498(2)>1 的已预约书）
        reservedBooks: this.reservedBooks || [],
        // 0-Z38 / var_499(0, species)：按物种累计击杀数（存档块 cnt6）
        killCounts: this.killCounts || {},
        // 0-Z40 / gene.s1 + shop3.s2：基因与遗产随存档槽保存。
        // Gene 按数字槽（0..7）从全局存储取对应快照；Heirloom 取当前全局记录。
        legacy: {
          geneSlot: this._geneSlotForSave | 0,
          gene: (Elona.Gene && Elona.Gene.load)
            ? Elona.Gene.load(this._geneSlotForSave | 0) : null,
          heirloom: (Elona.Heirloom && Elona.Heirloom.load) ? Elona.Heirloom.load() : null,
        },
        // 0-Z40 / shopN.s2：按商店编号的店主库存快照（换城/读档不重新进货）
        shopStocks: this.shopStocks || {},
        // 0-GA：var_515 牌组张数 / 已获得的一次性能力
        cardDeck: this.cardDeck || {},
        learnedAbilities: this.learnedAbilities || {},
        groundItems: (this.groundItems || []).filter((it) => it && it.f).map((it) => it.toJSON()),
        // 0-S0：持久图的地面物品快照（= 原版 tmp\inv_<mapId>_<100+子层>.s2）。
        //   不进存档的话，读档后回城镇会重新生成、把玩家丢的东西冲掉。
        mapGround: this.mapGround || {},
        // 0-GX：四次元ポケット（463）与神託用的黑星记录（413）必须进存档，
        // 否则读档后口袋里的物品全部丢失、神託列表清空。
        pocket: this.pocket ? {
          items: (this.pocket.items || []).filter((it) => it && it.f).map((it) => it.toJSON()),
          cap: this.pocket.cap | 0,
          weight: this.pocket.weight | 0,
        } : null,
        artifactLog: (Elona.ItemDB && Elona.ItemDB.artifactLog) ? Elona.ItemDB.artifactLog : [],
        events: this.events ? this.events.toJSON() : null,
        facing: this.facing,
        quests: this.quests,
        questSeq: this._questSeq,
        questMap: this.questMap ? {
          questId: this.questMap.questId, type: this.questMap.type,
          turns: this.questMap.turns,
        } : null,
        // 委托地图是一次性的：在委托图内存档时整张图已随 mapJson / groundItems /
        // charas 落盘，这里只额外记下回城用的来源地图与坐标。
        // 离开委托图后 questMap 与 townSnapshot 都被清空，之后再存档不会留下旧图数据。
        questTown: (this.questMap && !this.questMap.arena && this.townSnapshot) ? {
          map: this.townSnapshot.map,
          x: this.townSnapshot.x | 0, y: this.townSnapshot.y | 0,
        } : null,
        // map 5 sub 4「盗贼的巢穴」现场快照（原版 mdata_5_104.s2）
        townSubMap: this.townSubMap | 0,
        townSubMapSnapshots: this.townSubMapSnapshots || {},
        // 0-HV：竞技场里存的档 —— 记下 var_65(66..69) 的返回点，
        //   读档后补一段上行楼梯，玩家自己走上去就能出图（原版 605109 禁的是宠物竞技场存盘）
        arena: (this.questMap && this.questMap.arena && this.arenaReturn) ? {
          map: this.arenaReturn.map,
          x: this.arenaReturn.x | 0, y: this.arenaReturn.y | 0,
          mode: this.questMap.mode || 'duel',
          petMode: !!this.questMap.petMode,
        } : null,
        townPos: this.townPos,
        // 补齐 gdata/adata 及各模块运行时持久状态（避免读档丢失）
        arenaData: this.arenaData || null,
        arenaStats: this.arenaStats || null,
        arenaDays: this.arenaDays || null,
        arenaHidden: this.arenaHidden || null,
        arenaWins: this.arenaWins | 0,
        petWins: this.petWins | 0,
        playtimeHours: this.playtimeHours | 0,
        concertScore: this.concertScore || null,
        tidyCount: this.tidyCount | 0,
        slaveOffer: this.slaveOffer || null,
        randomEventState: this.randomEventState
          ? (typeof this.randomEventState.toJSON === 'function' ? this.randomEventState.toJSON() : this.randomEventState)
          : null,
        shelterReturn: this.shelterReturn || null,
        v126: this.v126 || null,
        mapVar126: this.mapVar126 || null,
        evoGauge: this.evoGauge | 0,
        extraMap: this.extraMap || null,
        casino: this.casino || null,
        messages: this.messages.slice(-50),
        // 0-HE：存档槽列表用的元数据（主角名 / 等级 / 所在地图 / 地下层数）。
        //   写进存档文件本身，换浏览器打开时即使只有磁盘存档也能直接显示。
        meta: {
          name: this.player ? (this.player.name || '') : '',
          level: this.player ? (this.player.level | 0) : 0,
          map: this.map ? this.map.name : '',
          mapLabel: this.mapLabel(),
          depth: this.dungeonDepth | 0,
        },
        savedAt: new Date().toISOString(),
      };
      try {
        Object.defineProperty(out, '_floorSync', {
          value: {
            dirtyFloors,
            deletedFloors: Array.from(this.deletedFloorKeys || []),
            copyFromSlot: this.currentSaveSlot || null,
            onSaved: (slot) => this.markFloorsSaved(slot),
          },
          enumerable: false,
          configurable: true,
          writable: true,
        });
      } catch (e) { /* ignore */ }
      return out;
    }

    /**
     * 0-HE / 0-ZAv：当前所在地图的显示名，对应源码
     *   `var_494(0) = mapname(var_65(20))`（237983）。
     * 城镇取汉化名；自宅 home0..home6、玩家自建地产与固定站点按 mapname() 口径
     * 反查中文名；地下另附层数。此前非城镇直接画 `map.name`（内部文件名），
     * 于是消息栏下方出现 vernis / home0 这类英文。
     */
    mapLabel() {
      if (!this.map) return '';
      const name = this.map.name || '';
      let base = name;
      const town = (Elona.Towns && Elona.Towns.byName) ? Elona.Towns.byName(name) : null;
      if (town) {
        base = this.townName(town) || name;
      } else if (/^home\d+$/.test(name)) {
        // 源码 mapname(7) = 「わが家」
        base = (Elona.Sites && Elona.Sites.nameOf)
          ? (Elona.Sites.nameOf(7, undefined, this) || '我的家') : '我的家';
      } else if (Elona.Sites) {
        const S = Elona.Sites;
        const sites = this.propertySites || {};
        for (const k of Object.keys(sites)) {
          const s = sites[k];
          if (!s || !s.type || !S.estateFile) continue;
          if (S.estateFile(s.type) === name) { base = s.nameJp || s.name || name; break; }
        }
        if (base === name && S.all) {
          const all = S.all();
          if (all) {
            for (const k of Object.keys(all)) {
              const s = all[k];
              if (!s || s.mapFile !== name) continue;
              const label = S.nameOf(s.id, undefined, this);
              if (label) { base = label; break; }
            }
          }
        }
      }
      const d = this.dungeonDepth | 0;
      return d > 0 ? `${base} B${d}` : base;
    }

    /**
     * 0-GZ：读档恢复角色池（collectSavedCharas 的逆过程）。
     *   旧存档没有 `charas` 字段时按「只有玩家」处理，行为与之前一致。
     *   槽位若已被当前地图的角色占用（城镇 NPC 57..131 等），改放到空槽，
     *   避免覆盖；party 里的槽位索引通过「旧槽位 → 角色」映射重新绑定。
     */
    restoreCharasFromSave(data) {
      const list = Array.isArray(data.charas) ? data.charas : [];
      const bySlot = new Map();
      for (const rec of list) {
        if (!rec) continue;
        let c;
        try { c = Elona.Chara.fromJSON(rec.c || rec); } catch (e) { continue; }
        const oldSlot = (rec.i | 0) || (c.index | 0);
        if (oldSlot <= 0) continue;
        let idx = oldSlot;
        if (this.charas[idx] && this.charas[idx] !== c) idx = this.freeCharaSlot(idx);
        c.index = idx;
        if (rec.ally) c.__ally = true;
        if (rec.pet) c.__pet = true;
        if (rec.stay && Elona.Status && Elona.Status.cbitmod) {
          Elona.Status.cbitmod(c, 960, true);
        }
        this.charas[idx] = c;
        bySlot.set(oldSlot, c);
      }
      this.party = [];
      if (Array.isArray(data.party)) {
        for (const i of data.party) {
          const c = bySlot.get(i | 0);
          if (c && this.party.indexOf(c) < 0) this.party.push(c);
        }
      }
      // 0-Z98：同伴关系必须是 10（源码 *label_4274 / 590142-590152 入队时归一化）。
      //   旧存档里有 rel=0 的同伴（早期创建路径漏写），在 0 关系下会被
      //   索敌/攻击魔法当成「中立 NPC」选成默认目标，也会让部分友好判定失效。
      for (const c of this.party) {
        if (!c || !c.get) continue;
        c.__ally = true;
        if ((c.get(9) | 0) < 10) c.set(9, 10);
        if ((c.get(69) | 0) < 10) c.set(69, 10);
      }
      // 0-Z98：玩家存档里的锁定槽如果指向同伴（旧版索引复用的残留），清掉它。
      //   原版的锁定目标永远是敌人/中立 NPC，同伴不会被当成锁定目标。
      const pl = this.player;
      if (pl && pl.get) {
        const lk = pl.get(29) | 0;
        if (lk > 0) {
          const t = this.charas.find((x) => x && (x.index | 0) === lk);
          if (t && (t.__ally || t.__pet || (t.get(9) | 0) >= 10)) pl.set(29, 0);
        }
      }
      // 原版进图时按当前位置决定同伴/寄放者是否在场（var_58(0)=1/9）
      // 0-HF：读档不经过 *label_2459，不能把 var_58(166) 复活额度重置成 1（301992-301995）
      this.restoreParty({ skipReviveReset: true, fromLoad: true });
      // 道场：师范（物种 519）不随存档保存，进图时按原版重新生成
      if (Elona.School && Elona.School.onMapEnter) Elona.School.onMapEnter(this);
    }

    /** 0-GZ：找空闲角色槽 —— 优先 16..56，其次 132..235，最后 241..244 / 1..15 */
    freeCharaSlot(preferred) {
      const ranges = [[16, 56], [132, 235], [241, 244], [1, 15]];
      for (const [a, b] of ranges) {
        for (let i = a; i <= b; i++) {
          const c = this.charas[i];
          if (!c || (c.get(0) | 0) === 0) return i;
        }
      }
      return preferred > 0 ? preferred : 1;
    }

    async deserialize(data) {
      this.tileAttrs = (await Elona.Data.tileAttributes()).tilesets;
      await Elona.ItemDB.load();
      await Elona.ItemDB.loadIconTable();  // 0-HP：96 高的大件图标表（读档路径也必须加载）
      await Elona.ItemDB.loadCand();   // 物品候选轮盘 *label_0598（tools/extract_itemcand.py）
      await Elona.ItemDB.loadEnchant();// 附魔表 var_649/var_653/var_651
      this.dmgconTable = (await Elona.Data.table('dmgcon')).conditions;
      await Elona.Status.loadTable();
      await Elona.BuffEffects.loadTable();
      await Elona.Stats.loadCreatureBits();
      await Elona.Spell.loadTable();
      await Elona.Battle.loadWeaponRange();
      await Elona.ItemUse.loadTable();
      if (Elona.Cook && Elona.Cook.load) await Elona.Cook.load();
      if (Elona.EatFX) await Elona.EatFX.load();   // 0-GX：被吃时的物种特殊效果（var_59=12）
      await Elona.Resist.loadTable();   // 0-BS：resist_msgs（resistmod/resistmodh 提示文本）
      if (Elona.Relation && Elona.Relation.loadWords) await Elona.Relation.loadWords();  // 0-BV：关系阶段名表
      await Elona.CharaFactory.loadTables();
      await Elona.EquipGen.loadTable();   // NPC/怪物装备生成表 *label_2234
      await Elona.Feat.loadTable();       // feat 表 *label_0043/0044/2607
      await Elona.Feat.loadAbilities();   // 能力解锁条件 *label_2229
      if (Elona.NPC) await Elona.NPC.loadTable();
      // 0-Z35：读档路径也要把主线表 fetch 进缓存（击杀结算走同步 tableSync）
      if (Elona.StoryKill) await Elona.StoryKill.load();
      if (Elona.StoryMap) await Elona.StoryMap.load();
      this.townNpcTable = await Elona.Data.table('town_npcs');
      const json = data.mapJson || await Elona.Data.map(data.map);
      this.map = new Elona.GameMap(json, this.tileAttrs);
      this.dungeonDepth = data.dungeonDepth | 0;
      // 地形对象（kind==2）需重建；kind==0 的物品来自存档，避免重复生成
      if (Elona.MapFeat && Elona.MapFeat.applyObjects) {
        Elona.MapFeat.applyObjects(this, json.objects);
      }
      this.player = Elona.Chara.fromJSON(data.player);
      this.charas = [this.player];
      this.party = [];
      this.turn = data.turn || 0;
      this.messages = data.messages || [];
      // 0-FU2 / 0-ZAb：**不恢复**随机数状态。
      //   原版 HSP 的 rnd 状态不写进存档；恢复它会让同一存档每次读档后的
      //   第一次随机结果完全相同（例如每次读档后第一口井水都召唤怪物，
      //   或城镇挖墙总是第 4 面才出金币）。
      //   旧档里可能还留着 rng 字段，直接忽略；用 fresh 熵 + 自增 nonce 重播，
      //   保证连续读档、甚至同一毫秒读档都会得到不同的随机序列。
      if (this.rng && typeof this.rng.randomizeFresh === 'function') {
        this.rng.randomizeFresh();
      } else if (this.rng && typeof this.rng.randomize === 'function') {
        this.rng.randomize((Date.now() ^ (Math.random() * 0xffffffff)) | 0);
      }
      this.mef = data.mef ? Elona.Mef.fromJSON(data.mef) : new Elona.Mef();
      this.v65 = data.v65 || {};
      // 0-HD：世界地图步行模式的光标（旧存档没有该字段时按「不在世界地图」处理）
      this.worldMap = data.worldMap ? { x: data.worldMap.x | 0, y: data.worldMap.y | 0 } : null;
      if (this.worldMap && Elona.WorldMap && Elona.WorldMap.load) {
        // 存档在世界地图上：读档后要重新载入对应世界地图的位图/站点表
        await Elona.WorldMap.load((this.getV65(850) | 0) || 4);
      }
      // 0-Z99：读档时先按存档内容还原「委托地图」标记，再做迷雾恢复。
      //   读档可能发生在委托地图里（此时 this.questMap 还指着当前场景）；
      //   若不先覆盖，Fov.restoreFromSave → MapTileset.isOpen 会把城镇也当成
      //   「非开放地图」，读档回城镇后整张图都是迷雾。
      this.questMap = data.questMap
        ? { type: data.questMap.type | 0, questId: data.questMap.questId, arena: !!data.arena }
        : null;
      // 0-HD：恢复迷雾记忆 —— 必须在 v65 就位之后（MapTileset 的 fogTile/isOpen 要用地图 id）
      if (Elona.Fov && Elona.Fov.restoreFromSave) Elona.Fov.restoreFromSave(this);
      // 0-EA：地产表与自建建筑（旧存档没有这两项时按「没有地产」处理）
      this.worldLook = null;                    // 0-FT：瞬态，不进存档
      this.v132 = data.v132 || {};
      // 0-L0 / A43：旧存档没有 v132Fields，按「无覆盖」处理（静态表照常生效）
      this.v132Fields = data.v132Fields || Object.create(null);
      // 0-Z18：读档不走 loadMap，按存档里的 var_132(29) 恢复节日图标记，
      // 否则 populateTown 会把节日临时 NPC 当成普通城镇重建。
      if (Elona.FestivalMap) Elona.FestivalMap.restoreMeta(this);
      this.propertySites = data.propertySites || {};
      // 0-ZAr：自建建筑上下文必须与 map / propertySites 一起恢复，否则读档后
      //   `Property.currentSite()` 恒为 null，农田边缘走不回世界地图。
      this.pendingSite = data.pendingSite | 0;
      this.farmRenew = data.farmRenew || {};
      this.farmMinor = data.farmMinor || {};
      // 0-FS：自宅的楼层状态（旧存档缺字段时按「还没进过家」处理）
      this.homeFloor = Math.max(1, data.homeFloor | 0 || 1);
      this.homeFloors = data.homeFloors || {};
      this.homeNpcs = data.homeNpcs || {};
      this.homeTiles = data.homeTiles || {};
      this.partTimeUntil = data.partTimeUntil | 0;
      // 0-FY：旧存档缺字段时按「还没学过配方 / 没读过书」处理
      this.knownRecipes = data.knownRecipes || {};
      this.readBooks = data.readBooks || {};
      // 0-Z39：旧存档缺字段时按「没有任何已知物品 / 新闻」处理
      if (Elona.ItemDB) Elona.ItemDB.known = data.knownItems || {};
      this.itemReadCounts = data.itemReadCounts || {};
      this.faithObtained = Object.create(null);
      if (data.faithObtained && typeof data.faithObtained === 'object') {
        for (const k of Object.keys(data.faithObtained)) {
          if (data.faithObtained[k]) this.faithObtained[k] = 1;
        }
      }
      this.teamName = data.teamName || '';
      this.news = Array.isArray(data.news) ? data.news.slice(0, 20) : [];
      this.reservedBooks = Array.isArray(data.reservedBooks) ? data.reservedBooks.slice() : [];
      // 0-Z38 / var_499：按物种累计击杀数（旧存档无此字段时为空）
      this.killCounts = data.killCounts || {};
      // 0-Z40：读档时把存档里的基因/遗产写回全局继承入口（旧档缺字段时保持原全局数据）。
      if (data.legacy) {
        const ls = data.legacy.geneSlot | 0;
        this._geneSlotForSave = ls;
        if (data.legacy.gene && Elona.Gene && Elona.Gene.put) Elona.Gene.put(ls, data.legacy.gene);
        if (data.legacy.heirloom && Elona.Heirloom && Elona.Heirloom.put) Elona.Heirloom.put(data.legacy.heirloom);
      }
      this.shopStocks = Object.create(null);
      if (data.shopStocks && typeof data.shopStocks === 'object') {
        for (const k of Object.keys(data.shopStocks)) {
          if (data.shopStocks[k]) this.shopStocks[k] = data.shopStocks[k];
        }
      }
      this.cardDeck = data.cardDeck || {};
      this.learnedAbilities = data.learnedAbilities || {};
      // 0-FA：随机地城站点与当前地城上下文（旧存档缺字段时按空表处理）
      if (Elona.RandDungeon) Elona.RandDungeon.restore(this, data.randDungeon);
      if (Elona.Sites && Elona.Sites.bindGame) Elona.Sites.bindGame(this);
      // D-015：恢复已开启的封印门（旧存档无该字段时按「都没开过」处理，保持兼容）。
      this.sealOpened = Object.create(null);
      if (data.sealOpened && typeof data.sealOpened === 'object') {
        for (const k of Object.keys(data.sealOpened)) {
          if (data.sealOpened[k]) this.sealOpened[k] = 1;
        }
      }
      this.dungeonSiteId = data.dungeonSiteId | 0;
      this.dungeonMinDepth = Math.max(1, data.dungeonMinDepth | 0 || 1);
      this.dungeonMaxDepth = data.dungeonMaxDepth | 0;
      this.dungeonCleared = !!data.dungeonCleared;
      this.dungeonAwake = !!data.dungeonAwake;
      this.dungeonFromWorld = data.dungeonFromWorld ? {
        x: data.dungeonFromWorld.x | 0,
        y: data.dungeonFromWorld.y | 0,
        worldId: data.dungeonFromWorld.worldId | 0,
      } : null;
      this.dungeonFloors = {};
      this.dungeonFloorLive = Object.create(null);
      // 读档：探索记忆以存档为准（restoreFromSave 会把当前地图的 cell[2]/seen 同步回来），
      //   先清空上一局的缓存，避免旧布局的已探索区域盖掉存档里的迷雾。
      this.fogMemory = Object.create(null);
      this.currentSaveSlot = (data && data._loadedSlot) ? String(data._loadedSlot) : null;
      this.savedFloorKeys = new Set(Array.isArray(data.savedFloorKeys) ? data.savedFloorKeys : []);
      this.dirtyFloorKeys = new Set();
      this.deletedFloorKeys = new Set();
      this._floorKey = data.floorKey || ((this.dungeonDepth > 0 && this.dungeonSiteId)
        ? (this.dungeonSiteId + ':' + (this.dungeonDepth | 0))
        : null);
      // 0-FC：野外地图返回点
      this.wildTrip = data.wildTrip ? {
        wx: data.wildTrip.wx | 0, wy: data.wildTrip.wy | 0,
        worldId: data.wildTrip.worldId | 0, town: data.wildTrip.town || null,
      } : null;
      // 0-FB
      this.dungeonKind = data.dungeonKind | 0;
      this.isRandomDungeon = !!data.isRandomDungeon;
      this.dungeonMedalSeed = data.dungeonMedalSeed | 0;
      this.dungeonCoreSeed = data.dungeonCoreSeed | 0;
      // 材料库存 var_497：旧存档没有该字段时按空库存处理
      this.materials = Array.isArray(data.materials) ? data.materials.slice() : new Array(400).fill(0);
      if (Elona.Material) Elona.Material.ensure(this);
      if (Elona.Weather) Elona.Weather.init(this);   // 旧存档缺 var_65(17)/(18) 时补默认值
      this.groundItems = (data.groundItems || []).map((o) => Elona.Item.fromJSON(o)).filter(Boolean);
      for (const it of this.groundItems) this.refreshGroundCell(it.f[5], it.f[6]);
      // 0-S0：持久图的地面物品快照（旧存档没有该字段 → 空表，回图时按首次进入生成）
      this.mapGround = Object.create(null);
      if (data.mapGround && typeof data.mapGround === 'object') {
        for (const k of Object.keys(data.mapGround)) {
          if (Array.isArray(data.mapGround[k])) this.mapGround[k] = data.mapGround[k];
        }
      }
      // 0-GX：四次元ポケット / 黑星记录（旧存档没有时按空处理）
      this.pocket = data.pocket ? {
        items: (data.pocket.items || []).map((o) => Elona.Item.fromJSON(o)).filter(Boolean),
        cap: data.pocket.cap | 0 || 10,
        weight: data.pocket.weight | 0,
      } : null;
      if (Elona.ItemDB) Elona.ItemDB.artifactLog = Array.isArray(data.artifactLog) ? data.artifactLog : [];
      this.events = data.events && Elona.EventQueue ? Elona.EventQueue.fromJSON(data.events) : new Elona.EventQueue();
      this.facing = data.facing === undefined ? 2 : (data.facing | 0);
      // 委托表 var_434（旧存档只有 questBoard/activeQuest，做最小迁移）
      this.quests = Array.isArray(data.quests) ? data.quests : [];
      this._questSeq = data.questSeq | 0;
      if (!this.quests.length && data.questBoard && Array.isArray(data.questBoard.quests)) {
        this.quests = data.questBoard.quests
          .filter((q) => q && q.type)
          .map((q) => ({
            id: q.id, clientIndex: q.clientIndex, clientName: q.clientName,
            map: data.questBoard.map, mapId: MAP_IDS_SAVE[data.questBoard.map] || 0,
            created: data.questBoard.generated || 0,
            refreshAt: (data.questBoard.generated || 0) + 24,
            type: q.type === 'kill' ? 1001 : (q.type === 'deliver' ? 1004 : 0),
            subtype: 0, difficulty: q.difficulty || 1,
            rewardGold: q.rewardGold || 0, rewardItem: 0,
            status: 0, daysLeft: 3, targetClientIndex: -1, targetName: '',
            itemId: q.itemId || 0, targetData: 0, targetCreature: 0,
            progress: 0, category: 1, deliverCount: 0, requiredLevel: 0,
            rewardFactor: 100, need: q.need || 1, lastDay: 0, failed: false,
          }));
      }
      if (Elona.Quest && Elona.Quest.syncActive) Elona.Quest.syncActive(this);
      if (!this._questSeq) {
        this._questSeq = this.quests.reduce((m, q) => Math.max(m, q.id | 0), 0);
      }
      // 城镇 NPC 不写入存档，读档后按原版固定表重建（否则委托人/委托都会消失）
      this.questMap = null;
      this.townSubMap = data.townSubMap | 0;
      this.townSubMapSnapshots = data.townSubMapSnapshots || {};
      if (data.questMap && Elona.QuestMap) {
        const qq = this.quests.find((x) => x && x.id === data.questMap.questId
          && (x.status === 1 || x.status === 3));
        if (qq) {
          // 委托地图是一次性的，但存档时若正身处其中，mapJson / groundItems / charas
          // 已经保存了整张图的现场。这里直接沿用，既不重新生成也不读旧快照。
          this.questMap = {
            questId: qq.id, type: qq.type,
            turns: data.questMap.turns | 0,
            entry: null, exit: null, clientIndex: -1,
          };
          // 回城信息只保留来源地图与坐标；城镇角色/物品由持久图缓存恢复。
          this.townSnapshot = data.questTown ? {
            map: data.questTown.map,
            x: data.questTown.x | 0, y: data.questTown.y | 0,
          } : null;
          this.syncQuestMapVars(qq);
          this.setV65(66, this.map.name);
          this.setV65(20, 0);
          this.dungeonDepth = 0;
          this.setV65(22, 0);
        }
      }
      // 0-HV：在竞技场里存的档 —— 恢复返回点并补一段上行楼梯
      if (data.arena && data.arena.map) {
        this.questMap = {
          arena: true, mapName: data.map,
          mode: data.arena.mode || 'duel', petMode: !!data.arena.petMode,
        };
        this.arenaReturn = {
          map: data.arena.map, x: data.arena.x | 0, y: data.arena.y | 0,
        };
        this.arenaSlots = { opponents: [], pets: [] };
        this.arena = null;
        const M = Elona.MapFeat;
        const cx = Math.floor((this.map.width | 0) / 2);
        const cy = Math.floor((this.map.height | 0) / 2);
        if (M && M.write && this.map.walkable(cx, cy)) {
          M.write(this, cx, cy, 232, M.TYPE.STAIRS_UP, 0, 0);
        }
      }
      this.townPos = data.townPos || {};
      this.arenaData = data.arenaData ? Object.assign({}, data.arenaData) : null;
      this.arenaStats = data.arenaStats ? Object.assign({}, data.arenaStats) : null;
      this.arenaDays = data.arenaDays ? Object.assign({}, data.arenaDays) : null;
      this.arenaHidden = data.arenaHidden ? Object.assign({}, data.arenaHidden) : null;
      this.arenaWins = data.arenaWins | 0;
      this.petWins = data.petWins | 0;
      this.playtimeHours = data.playtimeHours | 0;
      this.playtimeMark = undefined;
      this.concertScore = data.concertScore ? Object.assign({}, data.concertScore) : null;
      this.tidyCount = data.tidyCount | 0;
      this.slaveOffer = data.slaveOffer ? Object.assign({}, data.slaveOffer) : null;
      this.randomEventState = data.randomEventState
        ? (Elona.RandomEvent && Elona.RandomEvent.State && typeof Elona.RandomEvent.State.fromJSON === 'function'
          ? Elona.RandomEvent.State.fromJSON(data.randomEventState)
          : Object.assign({}, data.randomEventState))
        : null;
      this.shelterReturn = data.shelterReturn ? Object.assign({}, data.shelterReturn) : null;
      this.v126 = data.v126 ? Object.assign({}, data.v126) : null;
      this.mapVar126 = data.mapVar126 ? Object.assign({}, data.mapVar126) : null;
      this.evoGauge = data.evoGauge | 0;
      this.extraMap = data.extraMap ? Object.assign({}, data.extraMap) : null;
      this.casino = data.casino ? Object.assign({}, data.casino) : null;
      const savedTown = Elona.Towns && Elona.Towns.byName(this.map.name);
      const curMapId = this.getV65(20) | 0;
      const curSubId = (this.getV65(22) | 0) || 1;
      const isPersistNonTown = !savedTown && PERSIST_MAP_IDS.has(curMapId) && curMapId !== 7
        && !(Elona.Property && Elona.Property.currentSite && Elona.Property.currentSite(this));
      if (!this.questMap && (this.dungeonDepth | 0) === 0 && !(this.townSubMap | 0) && (savedTown || isPersistNonTown)) {
        this.charas = [this.player];
        const restoredPersist = await this.restorePersistMapLive(curMapId, curSubId);
        if (!restoredPersist) {
          if (savedTown) this.populateTown(this.map.name);
          else if (isPersistNonTown) this.spawnMapInitNpcs(curMapId);
        }
        if (savedTown) {
          if (Elona.Quest && Elona.Quest.restoreEscortFollowers) {
            Elona.Quest.restoreEscortFollowers(this);
          }
          Elona.Quest.ensure(this);
        }
      }
      // 0-GZ：恢复角色池里的同伴 / 寄放者（旧存档没有 charas 字段时为空操作）
      this.restoreCharasFromSave(data);
      // 跨存档地城楼层持久化：若存档时正处于地城某层，按需恢复该层现场与本地怪物
      if (!this.questMap && (this.dungeonDepth | 0) > 0 && this._floorKey) {
        let floorData = null;
        if (this.currentSaveSlot && this.savedFloorKeys.has(this._floorKey)
          && Elona.Save && typeof Elona.Save.loadFloor === 'function') {
          try { floorData = await Elona.Save.loadFloor(this.currentSaveSlot, this._floorKey); } catch (e) { /* ignore */ }
        }
        if (!floorData && data._floorSync && data._floorSync.dirtyFloors) {
          floorData = data._floorSync.dirtyFloors[this._floorKey] || null;
        }
        if (floorData) {
          const restored = this.deserializeFloorData(floorData);
          if (restored) {
            for (let i = 1; i < restored.charas.length; i++) {
              const c = restored.charas[i];
              if (!c) continue;
              let idx = (c.index | 0) || i;
              if (idx <= 0 || this.charas[idx]) idx = this.freeCharaSlot(Math.max(57, idx));
              c.index = idx;
              this.charas[idx] = c;
            }
            this.dungeonFloorLive[this._floorKey] = restored;
          }
        }
      }
      // 0-HM：在「盗贼的巢穴」等城镇子地图里存的档 —— 按快照还原现场，不能重建敌人
      if (this.townSubMap && this.townSubMapSnapshots) {
        const sub = this.townSubMap | 0;
        const townId = this.getV65 ? (this.getV65(20) | 0) : 0;
        const snapKey = townId ? `${townId}:${sub}` : String(sub);
        const snap = this.townSubMapSnapshots[snapKey] || this.townSubMapSnapshots[sub];
        if (snap && snap.map) {
        this.map = new Elona.GameMap(snap.map, this.tileAttrs);
        this.groundItems = (snap.items || []).map((o) => Elona.Item.fromJSON(o)).filter(Boolean);
        this.resetCharasForMap();
        for (const o of (snap.charas || [])) {
          try {
            const c = Elona.Chara.fromJSON(o);
            if (!c) continue;
            const idx = c.index | 0;
            if (idx > 0) this.charas[idx] = c;
            else this.charas.push(c);
          } catch (e) { /* 单个坏档角色忽略 */ }
        }
        this.player.x = snap.x | 0;
        this.player.y = snap.y | 0;
        this.dungeonDepth = sub;
        this.dungeonMinDepth = sub;
        this.dungeonMaxDepth = sub;
        this.dungeonSiteId = 0;
        this.restoreParty();
        }
      }
      this.syncCharaCells();
      this.state = STATE.PLAY;
      this._diedWords = false;          // 0-Z29：读档后允许再留一次遗言
      if (this.player) this.player._equipChanged = false;   // 0-Z31：换装备的回合结算是瞬态
      return true;
    }
  }

  Game.STATE = STATE;
  Game.DIRS = DIRS;
  Elona.Game = Game;
})(window);
