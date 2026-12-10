'use strict';
/**
 * 玩家自宅（core/home.js）—— 家の権利書 / ハウスボード / 昇降階段 / 初始洞窟
 *
 * 【源码定位】
 *   家の権利書        232700-232845   （344 権利書 / 897 引越しの権利書 / 1134 物件移設）
 *     · 232703  var_126(6) != 1            →「ワールドマップでしか使えない」
 *     · 232707  var_503(0) != 0 | 世界47   →「その場所には建てられない」
 *     · 232717  槽位 300..449 全满        →「もうこれ以上建物は建てられない」
 *     · 232767  var_65(24) = var_99(25)    → 家的等级（rank）取自权利书的 f25
 *     · 232787  「新しい家を建てた！」→ 232810「引っ越しが完了した！」
 *   家の初期化        *label_2432 232639-232668 / map_init 238842-239933
 *     · map_initcustom "home" + var_65(24) → 地图文件 home0..home6（家の等級）
 *     · var_126(13) = 132（BGM）/ var_65(26) = 4 / var_126(12) = 3
 *     · rank 0 且 var_65(22) == 1：两个使用人（33 ラーネイレ / 34 ロミアス，role 3）
 *       与 510 形見のカバン / 547 給料箱 / 579 冷蔵庫 / 24 本（f25 = 1）
 *     · rank >= 5 且没有滞在者时补 7 位店主/使用人
 *     · var_65(22) != 1（二层以上）：脚下放一条 219 頑丈なロープ
 *   家の等級与容量     *label_2432（232639）：
 *     rank 0..6 → 容量 100/150/200/300/350/400/400，家の価値 1000..15000
 *   外装（世界地図のチップ） *label_2434（232964）：
 *     var_132(15, 7) = 143（既定）/ rank0 → 138（洞窟）/ 4 → 148 / 5 → 144 / 6 → 136
 *   ハウスボード      *label_2435（232969-235164）
 *     · 233240  var_126(6) != 5 →「ここはあなたの家ではない。」
 *     · 233247  家产清单「<地图> には N 個のアイテムと M 個の家具が…」
 *     · 菜单：家の模様替え / 家の情報 / 仲間の滞在 / 滞在者の移動 /
 *             使用人を募集する / 生成される扉変更 / タイルグループ変更 /
 *             外装変更 / お片付け機能
 *     · 233520 家の情報：価値 = (基本 var_65(76) + 家具 var_65(77) + 家宝 var_65(78)) / 3
 *     · 235039 使用人を募集する：calchirecost()*20 GP，家门口上限 = rank + 2
 *     · 234726 タイルグループ変更：var_126(2) 0→1→2→3→0（換 tileset）
 *     · 234667 生成される扉変更：var_126(12) 14→9→3→8→14
 *     · 234831 外装変更：1..33 → var_132(15) = 329 + n（家の外観チップ）
 *     · 234061 お片付け機能：地面物品全部吸到脚下（跳过 f21 = 1 / 5）
 *     · 234035 家の模様替え（*label_2444 / *label_2670）：铺地砖 / 取地砖
 *   昇降階段（家具 750 / 751）237215-237280 + 344060-344140
 *     · var_65(20) == 7 时在玩家脚下 mapitemfind 750/751，
 *       命中即 var_503(1) = 10 / 11（= 上行 / 下行楼梯）
 *     · 下楼 var_65(22)++，上楼 var_65(22)--；上到 0 层且 var_126(6) == 5（屋内）
 *       → var_65(20) = var_65(850)（回到世界地图）
 *   换图时的滞在者    237755-237780 / 237845-237866
 *     · 出图：var_58(80) != 0 的角色 var_58(0) = 9（不在场）
 *     · 进图：var_58(80) == 当前地图 → 1；自宅还要 var_58(438) == 当前层
 *
 * 【本项目约定】
 *   · 家永远是同一个 site（id 7），用权利书「搬家/升级」而不是另建一处 ——
 *     源码里家也只有一处（349…「家は一つしか持てない」）。
 *   · 楼层共用同一张 home<rank> 地图（源码 map_initcustom 只依赖 var_65(24)），
 *     但**地面物品按层分开存**（源码 inv_<地图id>_<100+层>.s2）。
 *   · 没有「回家用绳索」的效果（219 的效果 46 未移植），因此下到二层以上时
 *     若该层没有任何 750 昇り階段，会在落地点补一段上行石阶，避免卡死。
 */

(function (global) {
  const Elona = global.Elona = global.Elona || {};
  const idiv = (a, b) => (b === 0 ? 0 : ((a / b) | 0));
  const limit = (v, a, b) => (v < a ? a : (v > b ? b : v));

  const MAP_ID = 7;                  // var_65(20) == 7 即自宅
  const MAX_FLOOR = 10;              // var_132(10, 7) = 10
  const MAX_RANK = 6;

  /** *label_2432（232639-232668）+ *label_2434（232964-232983） */
  const RANKS = [
    { rank: 0, file: 'home0', cap: 100, value: 1000, chip: 138, name: '洞窟の我が家' },
    { rank: 1, file: 'home1', cap: 150, value: 3000, chip: 143, name: '小さな我が家' },
    { rank: 2, file: 'home2', cap: 200, value: 5000, chip: 143, name: '我が家' },
    { rank: 3, file: 'home3', cap: 300, value: 7000, chip: 143, name: '広い我が家' },
    { rank: 4, file: 'home4', cap: 350, value: 8000, chip: 148, name: '立派な我が家' },
    { rank: 5, file: 'home5', cap: 400, value: 10000, chip: 144, name: '豪邸' },
    { rank: 6, file: 'home6', cap: 400, value: 15000, chip: 136, name: '大豪邸' },
  ];

  /** 250641-250660：初始位置（var_65(24)==0 且 var_65(250+259)==0 时） */
  const DEFAULT_POS = { x: 22, y: 21, world: 4 };

  /** 使用人募集表（222105-222109） */
  const HIRE_CREATURE = [205, 70, 74, 41, 69, 76, 1, 1, 1];
  const HIRE_ROLE = [18, 9, 12, 5, 8, 14, 1008, 1008, 1008, 24];

  /** 门的种类（234677-234690）：和風 9 / 普通 3 / SF 8 / 片開き 14 */
  const DOOR_CYCLE = [14, 9, 3, 8];

  function hasMap(name) {
    return (Elona.Sites && Elona.Sites.hasMapSync) ? Elona.Sites.hasMapSync(name) : false;
  }

  function rank(g) {
    const r = g && g.getV65 ? (g.getV65(24) | 0) : 0;
    return limit(r, 0, MAX_RANK);
  }

  function setRank(g, r) {
    if (!g || !g.setV65) return 0;
    const v = limit(r | 0, 0, MAX_RANK);
    g.setV65(24, v);
    return v;
  }

  function def(g) { return RANKS[rank(g)] || RANKS[0]; }

  function mapFile(g, r) {
    const rr = (r === undefined || r === null) ? rank(g) : limit(r | 0, 0, MAX_RANK);
    return RANKS[rr].file;
  }

  function floor(g) {
    const f = g && g.getV65 ? (g.getV65(22) | 0) : 1;
    return limit(f || 1, 1, MAX_FLOOR);
  }

  /** 当前是否在自宅地图里（地图文件名 home0..home6，或 var_65(20) == 7） */
  function inHome(g) {
    if (!g) return false;
    if (g.map && /^home\d+$/.test(g.map.name || '')) return true;
    return (g.getV65 ? (g.getV65(20) | 0) : 0) === MAP_ID;
  }

  // ------------------------------------------------------------------ 站点

  /**
   * 自宅的 site 记录（var_132 的槽 7）。
   *   静态表里 site 7 的字段是 0:5 / 3:8 / 9:10000 / 10:10 / 11:1 / 12:1 / 16:7 / 17:1 / 21:1，
   *   坐标与外装来自 250641-250660 的条件分支（var_65(24)==0 且 var_65(259)==0）。
   *   本项目把它变成运行时记录（g.propertySites['7']），这样「搬家」只需改坐标。
   */
  function ensureSite(g) {
    if (!g) return null;
    if (!g.propertySites) g.propertySites = {};
    if (!g.v132) g.v132 = {};
    let s = g.propertySites['7'];
    if (!s) {
      s = {
        id: MAP_ID, player: true, type: MAP_ID, map: MAP_ID,
        x: DEFAULT_POS.x, y: DEFAULT_POS.y, world: DEFAULT_POS.world,
        name: '我家', nameJp: '我家', nameEn: 'Your Home',
        fileName: mapFile(g),
        fields: {
          0: 5, 1: DEFAULT_POS.x, 2: DEFAULT_POS.y, 3: 8, 4: 1,
          9: 10000, 10: MAX_FLOOR, 11: 1, 12: 1,
          15: def(g).chip, 16: MAP_ID, 17: 1, 18: 3, 21: 1, 30: DEFAULT_POS.world,
        },
      };
      g.propertySites['7'] = s;
      g.v132['7'] = MAP_ID;
    } else {
      if (!s.fields) s.fields = {};
      s.player = true;
      s.type = MAP_ID;
      s.id = MAP_ID;
    }
    // 外装与文件名随等级变化（*label_2434）
    if (!s.chipCustom) s.fields[15] = def(g).chip;
    s.fileName = mapFile(g);
    return s;
  }

  function site(g) {
    if (!g || !g.propertySites) return null;
    return g.propertySites['7'] || null;
  }

  /** 移动/新建家：改 site 7 的坐标与外装（*label_2434，232964-232983） */
  function placeSite(g, x, y, world) {
    const s = ensureSite(g);
    const w = (world === undefined || world === null) ? ((g.getV65 ? (g.getV65(850) | 0) : 0) || DEFAULT_POS.world) : (world | 0);
    s.x = x | 0; s.y = y | 0; s.world = w;
    s.fields[1] = s.x; s.fields[2] = s.y; s.fields[30] = w;
    s.fields[15] = def(g).chip;
    s.fields[18] = 3;
    s.fields[4] = 1;
    s.fileName = mapFile(g);
    return s;
  }

  // ------------------------------------------------------------------ 建造

  const DEED_NEW = 344;        // 権利書（新建/升级）
  const DEED_MOVE = 897;       // 引越しの権利書（只搬家，等级不变）
  const DEED_RELOCATE = 1134;  // 物件移設の申請書（搬家产，与家无关 → 交给 property.js）

  function isDeed(item) {
    const id = item ? ((item.id !== undefined ? (item.id | 0) : (item.f && item.f[3] | 0))) : 0;
    return id === DEED_NEW || id === DEED_MOVE;
  }

  /**
   * 使用家の権利書 —— 232700-232845。
   * @param {object} g
   * @param {object} item
   * @returns {{ok:boolean, reason?:string, message:string, rank?:number}}
   */
  function build(g, item) {
    if (!isDeed(item)) return { ok: false, reason: 'not-deed', message: '这不是家的权利书。' };
    const id = (item.id !== undefined ? (item.id | 0) : (item.f[3] | 0));
    // 232703：只能在世界地图上使用
    if (!(g && g.worldMap)) {
      return { ok: false, reason: 'not-world', needWorldMap: true,
        message: '那是只能在世界地图上使用的物品。' };
    }
    const world = (g.getV65(850) | 0) || 4;
    const x = g.worldMap.x | 0, y = g.worldMap.y | 0;
    // 232707-232716：已有据点的格子 / 海辺世界 47
    if (world === 47 || (Elona.Property && Elona.Property.cellBusy(g, world, x, y))) {
      return { ok: false, reason: 'occupied-cell', message: '那里不能建造。' };
    }
    // 232717：槽位 300..449 全满（家本身占 7 号槽，不参与这段判定，但保持同一提示）
    if (!ensureSite(g)) return { ok: false, reason: 'no-site', message: 'cannot place home' };

    const oldRank = rank(g);
    const newRank = (id === DEED_NEW)
      ? limit(((item.f && item.f[25]) | 0), 0, MAX_RANK)
      : oldRank;
    // 搬家前的旧据点位置（旧世界 + 旧格），用于刷新世界地图、抹掉旧入口
    const oldSite = site(g);
    const oldPos = oldSite ? { x: oldSite.x | 0, y: oldSite.y | 0, world: oldSite.world | 0 } : null;
    placeSite(g, x, y, world);
    if (id === DEED_NEW) {
      setRank(g, newRank);
      ensureSite(g);            // 等级变了 → 外装/容量跟着变
    }
    placeSite(g, x, y, world);
    // 232783-232790：引越し时若仍是初始洞窟，标记「已离开初始位置」
    //   （250652 的静态放置条件 var_65(24)==0 & var_65(250+259)==0 从此不再成立）
    if (id === DEED_MOVE && rank(g) === 0) g.setV65(259, 1);
    else if (rank(g) !== 0) g.setV65(259, 1);
    // 249758：世界地图的入口数特性（`cell_featset … 15, cnt\100, cnt/100`）必须重建 ——
    //   否则旧格子上仍留着 type 15 的入口，玩家在新家之外还能从旧位置进屋。
    if (Elona.Sites && Elona.Sites.buildWorldFeats) {
      Elona.Sites.buildWorldFeats(g, world);
      if (oldPos && oldPos.world && oldPos.world !== world) {
        Elona.Sites.buildWorldFeats(g, oldPos.world);
      }
      // 旧格子在同一个世界且**确实换了位置**：重建整张 bag 已经把旧格挤掉了；
      //   这里再清一次，防止别处缓存的 feat 残留（渲染/进入都读 g.worldFeats）。
      if (oldPos && oldPos.world === world && g.worldFeats && g.worldFeats[world]
        && (oldPos.x !== (x | 0) || oldPos.y !== (y | 0))) {
        delete g.worldFeats[world][oldPos.x + ',' + oldPos.y];
        delete g.worldFeats[world]['m' + oldPos.x + ',' + oldPos.y];
      }
    }
    // 232777-232800：搬家/升级后第一次进屋时，旧家的地面物品与居民会被
    //   全部堆到新家一层的中心格（源码读 inv_7_101.s2 后统一写 var_99(5/6)=中心）。
    //   只有「等级变了」或「位置变了」才需要 —— 原地重读同一张权利书不折腾行李。
    {
      const rankChanged = (id === DEED_NEW && newRank !== oldRank);
      const posChanged = !oldPos
        || oldPos.x !== (x | 0) || oldPos.y !== (y | 0) || oldPos.world !== world;
      g.homeCollapse = (rank(g) >= 1) && (rankChanged || posChanged);
    }
    // 232918：消耗一本
    item.f[0] = (item.f[0] | 0) - 1;
    if (g.refreshGroundCell) g.refreshGroundCell(item.f[5] | 0, item.f[6] | 0);
    const msg = (id === DEED_NEW) ? '新的家建好了！' : '搬家完成了！';
    g.log(msg);
    return { ok: true, site: site(g), rank: rank(g), moved: id === DEED_MOVE, message: msg };
  }

  // ------------------------------------------------------------------ 进出

  /** 进入自宅（floor 缺省 1）。对应 var_1777 = 2 → var_65(64)=7 / var_65(65)=1 */
  async function enter(g, toFloor, opts) {
    if (!g || g.transitioning) return false;
    const o = opts || {};
    const target = limit(toFloor | 0, 1, MAX_FLOOR);
    const file = mapFile(g);
    // hasMap 依赖 Sites.mapNames 的异步加载结果：首次从世界地图进屋时它还没加载，
    // 会误判「home0 尚未提取」。所以先加载，再检查地图是否存在。
    if (Elona.Sites) { await Elona.Sites.load(); await Elona.Sites.mapNames(); }
    if (!hasMap(file)) {
      g.log(`自宅的地图（${file}）尚未提取。`);
      return false;
    }
    g.transitioning = true;
    try {
      // 离开的是自宅 → 先存本层的地面物品与 NPC
      if (inHome(g)) { stashFloor(g); stashNpcs(g); }
      ensureSite(g);
      g.homeFloor = target;
      g.pendingSite = MAP_ID;
      await g.loadMap(file);
      // 地图编号 / 层数 / 所属世界
      g.setV65(20, MAP_ID);
      g.setV65(22, target);
      g.setV65(850, 4);
      g.map.header[6] = 5;                   // var_126(6) = 5（屋内，家具/告示板判定用）
      g.map.header[18] = def(g).cap;         // 道具上限（*label_2432 的 var_126(18)）
      // 238845：`var_126(12) = 3`；`*label_2432` 里 rank 4（セレブ邸）再改成 8。
      g.map.header[12] = (rank(g) === 4) ? 8 : (g.map.header[12] || 3);
      g.setV65(76, def(g).value);            // 家の基本価値（*label_2432）
      // var_132(4, 7) = 图块组（234726 的タイルグループ変更会改它）
      const s = site(g);
      if (s && s.tileset !== undefined) g.map.tileset = s.tileset | 0;
      applyTiles(g, file);                   // 装修补丁（铺过的地砖）
      // 地面物品：本层已有存档就还原，否则把地图自带的对象收作初始内容
      const firstVisit = !(g.homeFloors && Array.isArray(g.homeFloors[floorKey(target)]));
      if (firstVisit) seedItems(g);          // 238862-238878：rank 0 一层的初始家具
      for (const it of (g.groundItems || [])) {
        if (!it) continue;
        it.f[21] = -1;                       // 自宅里的东西都是自己的
        it.townOwned = false;
      }
      restoreFloor(g, target);
      // 角色：清场后还原本层 NPC，再放同伴
      if (g.resetCharasForMap) g.resetCharasForMap();
      else g.charas = [g.player];
      const npcBack = firstVisit ? 0 : restoreNpcs(g, target);
      if (firstVisit && !npcBack) seedNpcs(g);
      if (firstVisit) stashNpcs(g);
      // 0-Z★：搬家/升级后的第一次进屋 —— 旧家的物品与居民全部堆到一层中心格
      //   （源码 238868-238880：读 inv_7_101 后 `var_99(5/6) = var_126(0)/2`，
      //    并把 57..244 的 `var_58(1/2)` 与 `var_58(171/172)` 一齐写成中心）。
      if (g.homeCollapse && target === 1) {
        const n = collapseToCenter(g);
        g.homeCollapse = false;
        if (n > 0) g.log('搬家的行李都堆在了屋子中央。');
      }
      // 238892-238925：等级 5 以上（小城 / 宫殿）且家里没有任何有职能的住户时，
      //   自动配置 7 名店员/服务 NPC。
      if (target === 1 && rank(g) >= 5 && !hasStaff(g)) {
        if (seedShopNpcs(g) > 0) g.log('宅邸里已经安排好了店员。');
      }
      g.dungeonDepth = 0;
      g.questMap = null;
      g.worldMap = null;
      // 落点
      const put = (o.x !== undefined && o.y !== undefined)
        ? { x: o.x | 0, y: o.y | 0 }
        : (o.keep ? { x: g.player.x | 0, y: g.player.y | 0 } : null);
      if (put && g.map.walkable(put.x, put.y)) { g.player.x = put.x; g.player.y = put.y; }
      else if (put) {
        const spot = nearWalkable(g, put.x, put.y);
        if (spot) { g.player.x = spot.x; g.player.y = spot.y; }
      }
      g.player.set(0, 1);
      g.syncCharaCells();
      g.restoreParty();
      // 二层以上：源码在脚下放一条 219 頑丈なロープ（238912-238916）
      if (target > 1) ensureEscape(g);
      recalcValue(g);
      if (g.onMapChange) g.onMapChange(g.map);
      g.log(target === 1 ? '这里是你的家。' : `这里是家的第 ${target} 层。`);
      return true;
    } finally {
      g.transitioning = false;
    }
  }

  /** 从世界地图进入自宅（enterSite 的分支） */
  async function enterFromWorld(g) {
    return enter(g, 1);
  }

  /** 找 (x,y) 附近第一个可通行格 */
  function nearWalkable(g, x, y) {
    if (!g.map) return null;
    if (g.map.walkable(x, y)) return { x, y };
    for (let r = 1; r <= 6; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const nx = x + dx, ny = y + dy;
          if (g.map.walkable(nx, ny)) return { x: nx, y: ny };
        }
      }
    }
    return null;
  }

  /**
   * 二层以上的「保底出口」：该层既没有 750 昇り階段、也没有 219 ロープ时，
   * 在脚下补一段上行石阶（源码靠ロープ离图，本项目没有效果 46，故给石阶）。
   */
  function ensureEscape(g) {
    const hasUp = (g.groundItems || []).some((it) => it && (it.f[0] | 0) > 0 && (it.id | 0) === 750);
    const hasRope = (g.groundItems || []).some((it) => it && (it.f[0] | 0) > 0 && (it.id | 0) === 219);
    if (hasUp || hasRope) return false;
    const spot = nearWalkable(g, g.player.x | 0, g.player.y | 0);
    if (!spot) return false;
    if (spot.x === (g.player.x | 0) && spot.y === (g.player.y | 0)) {
      const alt = nearWalkable(g, spot.x + 1, spot.y) || nearWalkable(g, spot.x, spot.y + 1);
      if (alt) spot.x = alt.x, spot.y = alt.y;
    }
    const it = Elona.ItemDB && Elona.ItemDB.createItem ? Elona.ItemDB.createItem(750, 1, g.rng) : null;
    if (!it) return false;
    it.f[5] = spot.x; it.f[6] = spot.y; it.f[7] = 7500; it.f[21] = -1;
    g.groundItems.push(it);
    if (g.refreshGroundCell) g.refreshGroundCell(spot.x, spot.y);
    g.log('（这一段上行石阶是回到一层的通道。）');
    return true;
  }

  // -------------------------------------------------------------- 层与物品

  function floorKey(f) { return String(f | 0); }

  /** 把当前层的地面物品存进 g.homeFloors（源码 inv_<地图id>_<100+层>.s2） */
  function stashFloor(g) {
    if (!g || !inHome(g)) return 0;
    if (!g.homeFloors) g.homeFloors = {};
    const kept = [];
    for (const it of (g.groundItems || [])) {
      if (!it || (it.f[0] | 0) <= 0) continue;
      kept.push(it.toJSON ? it.toJSON() : it);
    }
    g.homeFloors[floorKey(floor(g))] = kept;
    return kept.length;
  }

  /** 还原某层的地面物品；返回 {restored, count} */
  function restoreFloor(g, f) {
    if (!g.homeFloors) g.homeFloors = {};
    const key = floorKey(f);
    const list = g.homeFloors[key];
    if (!Array.isArray(list)) {
      // 首次进入：把 loadMap 摆好的地图对象记为初始内容
      const kept = [];
      for (const it of (g.groundItems || [])) {
        if (!it || (it.f[0] | 0) <= 0) continue;
        kept.push(it.toJSON ? it.toJSON() : it);
      }
      g.homeFloors[key] = kept;
      return { restored: false, count: kept.length };
    }
    g.groundItems = list.map((o) => (Elona.Item && Elona.Item.fromJSON) ? Elona.Item.fromJSON(o) : o).filter(Boolean);
    // 换了家地图（等级变化）后旧坐标可能越界 —— 先夹回地图内，免得物品落到画布外
    let cx = 0, cy = 0;
    if (g.map) { cx = idiv(g.map.width, 2); cy = idiv(g.map.height, 2); }
    for (const it of g.groundItems) {
      const ix = it.f[5] | 0, iy = it.f[6] | 0;
      if (!g.map || ix < 0 || iy < 0 || ix >= g.map.width || iy >= g.map.height) {
        it.f[5] = cx; it.f[6] = cy;
      }
    }
    // 重建「格子上有物品」标记
    if (g.map) {
      for (let y = 0; y < g.map.height; y++) {
        for (let x = 0; x < g.map.width; x++) g.map.cells[y][x][4] = 0;
      }
    }
    for (const it of g.groundItems) {
      if (g.refreshGroundCell) g.refreshGroundCell(it.f[5] | 0, it.f[6] | 0);
    }
    return { restored: true, count: g.groundItems.length };
  }

  /** 本层地面物品（不含背包） */
  function floorItems(g) {
    return (g && g.groundItems) || [];
  }

  /**
   * 0-Z★：搬家后把地面物品堆到地图中心一格 —— 238868-238880 的搬家收尾。
   *   源码在 rank != 0 的自宅 map_init 里读旧家的 inv_7_101.s2，然后：
   *     `var_99(5, cnt) = var_126(0)/2 ; var_99(6, cnt) = var_126(1)/2`（物品，可叠格）
   *     `var_58(1/2/171/172, cnt) = var_126(0)/2, var_126(1)/2`（槽 57..244）
   *
   * 物品按源码全部落在中心格（地面物品本来就允许同格堆叠）；居民则**不能**同格：
   *   原版角色之间可以重迭站立，但本项目的网格/渲染是一格一人，堆在一起会导致
   *   只看得见一个人、其余被覆盖且互相遮挡寻路。所以居民改为从中心格开始按
   *   由近及远的顺序各占一个空格（BFS 顺序，保证「都在屋子中央附近」的观感）。
   */
  function collapseToCenter(g) {
    if (!g || !g.map) return 0;
    const cx = idiv(g.map.width, 2), cy = idiv(g.map.height, 2);
    let spot = g.map.walkable(cx, cy) ? { x: cx, y: cy } : nearWalkable(g, cx, cy);
    if (!spot) spot = { x: g.player.x | 0, y: g.player.y | 0 };
    // 先清空全图的「有物品」标记，再按新坐标重建
    for (let y = 0; y < g.map.height; y++) {
      for (let x = 0; x < g.map.width; x++) g.map.cells[y][x][4] = 0;
    }
    let n = 0;
    for (const it of (g.groundItems || [])) {
      if (!it || (it.f[0] | 0) <= 0) continue;
      it.f[5] = spot.x; it.f[6] = spot.y;
      if (g.refreshGroundCell) g.refreshGroundCell(spot.x, spot.y);
      n++;
    }
    // 居民 / 使用人（槽 57..244）：先收集，再各自占一个空格
    const movers = [];
    const taken = new Set();
    for (let i = 0; i < 245; i++) {
      const c = g.charas[i];
      if (!c || typeof c.get !== 'function') continue;
      const st = c.get(0) | 0;
      if (st !== 1 && st !== 2) continue;
      const isResident = i >= 57 && !c.__ally && !c.__pet && !c.__necro;
      if (isResident) movers.push(c);
      else if (st === 1) taken.add(`${c.x | 0},${c.y | 0}`);   // 宠物/玩家占位要避开
    }
    const spots = freeSpotsAround(g, spot, movers.length, taken);
    for (let k = 0; k < movers.length; k++) {
      const c = movers[k];
      const p = spots[k] || spot;                // 极端情况下（屋子塞满）才叠在中心
      c.x = p.x; c.y = p.y;
      c.set(171, p.x);
      c.set(172, p.y);
      taken.add(`${p.x},${p.y}`);
    }
    return n;
  }

  /**
   * 从中心格由近及远取 `want` 个可通行空格（不含 `taken` 里已占的坐标）。
   * 按环形半径逐圈扫描，同圈内按曼哈顿距离排序，保证聚在中心附近。
   */
  function freeSpotsAround(g, center, want, taken) {
    const out = [];
    if (!g || !g.map || want <= 0) return out;
    const W = g.map.width | 0, H = g.map.height | 0;
    const blocked = taken || new Set();
    const ok = (x, y) => {
      if (x < 0 || y < 0 || x >= W || y >= H) return false;
      if (blocked.has(`${x},${y}`)) return false;
      if (g.map.walkable && !g.map.walkable(x, y)) return false;
      return true;
    };
    const maxR = Math.max(W, H);
    for (let r = 0; r <= maxR && out.length < want; r++) {
      const ring = [];
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) + Math.abs(dy) !== r) continue;    // 只取本圈
          const x = center.x + dx, y = center.y + dy;
          if (!ok(x, y)) continue;
          ring.push({ x, y, d: dx * dx + dy * dy });
        }
      }
      ring.sort((a, b) => (a.d - b.d) || (a.y - b.y) || (a.x - b.x));
      for (const p of ring) {
        if (out.length >= want) break;
        if (blocked.has(`${p.x},${p.y}`)) continue;
        blocked.add(`${p.x},${p.y}`);
        out.push({ x: p.x, y: p.y });
      }
    }
    return out;
  }

  // ------------------------------------------------------------------ NPC

  /**
   * 家的初始人物 —— map_init 238850-238860（只在 rank 0 的一层）：
   *   `characreate -1, 33, 18, 10 : var_58(150) = 3`（風を聴く者『ラーネイレ』）
   *   `characreate -1, 34, 16, 11 : var_58(150) = 3`（異形の森の使者『ロミアス』）
   */
  function seedNpcs(g) {
    if (rank(g) !== 0) return 0;
    if (!Elona.CharaFactory || !Elona.CharaFactory.create) return 0;
    const spot = (wantX, wantY) => {
      if (g.map && g.map.walkable(wantX, wantY)) return { x: wantX, y: wantY };
      return nearWalkable(g, wantX, wantY) || { x: g.player.x | 0, y: g.player.y | 0 };
    };
    let n = 0;
    const list = [[33, 18, 10], [34, 16, 11]];
    for (let i = 0; i < list.length; i++) {
      const [cid, wx, wy] = list[i];
      const slot = 57 + i;
      const p = spot(wx, wy);
      let c = null;
      try {
        c = Elona.CharaFactory.create(g, cid, Math.max(1, g.player.level | 0), p.x, p.y, { index: slot });
      } catch (e) { c = null; }
      if (!c) continue;
      c.set(0, 1);
      c.set(9, 0);
      c.set(69, 0);
      c.set(150, 3);                 // 役割 3（住人）
      g.charas[slot] = c;
      n++;
    }
    if (n && g.syncCharaCells) g.syncCharaCells();
    return n;
  }

  /**
   * 家的初始家具 —— map_init 238862-238878（rank 0 一层）：
   *   `itemcreate -1, 510, 6, 10` + `var_99(9) = 3`   形見のカバン
   *   `itemcreate -1, 547, 15, 19` + `var_99(9) = 4`  給料箱
   *   `itemcreate -1, 579, 9, 8` + `var_99(9) = 6`    冷蔵庫
   *   `itemcreate -1, 24, 18, 19` + `var_99(25) = 1`  本（家具）
   */
  function seedItems(g) {
    if (rank(g) !== 0) return 0;
    if (!Elona.ItemDB || !Elona.ItemDB.createItem) return 0;
    const list = [
      [510, 6, 10, { f9: 3 }],
      [547, 15, 19, { f9: 4 }],
      [579, 9, 8, { f9: 6 }],
      [24, 18, 19, { f25: 1 }],
    ];
    let n = 0;
    for (const [id, x, y, extra] of list) {
      const it = Elona.ItemDB.createItem(id, 1, g.rng);
      if (!it) continue;
      it.f[5] = x; it.f[6] = y; it.f[21] = -1;
      if (extra && extra.f9 !== undefined) it.f[9] = extra.f9 | 0;
      if (extra && extra.f25 !== undefined) it.f[25] = extra.f25 | 0;
      g.groundItems.push(it);
      if (g.refreshGroundCell) g.refreshGroundCell(x, y);
      n++;
    }
    return n;
  }

  function stashNpcs(g) {
    if (!g || !inHome(g)) return 0;
    if (!g.homeNpcs) g.homeNpcs = {};
    const list = [];
    for (let i = 57; i < 245; i++) {
      const c = g.charas[i];
      if (!c || (c.get(0) | 0) === 0) continue;
      if (c === g.player) continue;
      list.push(c.toJSON());
    }
    g.homeNpcs[floorKey(floor(g))] = list;
    return list.length;
  }

  function restoreNpcs(g, f) {
    if (!g.homeNpcs || !Elona.Chara || !Elona.Chara.fromJSON) {
      if (!g.homeNpcs) g.homeNpcs = {};
      return 0;
    }
    const list = g.homeNpcs[floorKey(f)];
    if (!Array.isArray(list) || !list.length) return 0;
    let n = 0;
    for (const o of list) {
      let c = null;
      try { c = Elona.Chara.fromJSON(o); } catch (e) { c = null; }
      if (!c) continue;
      const slot = c.index | 0;
      if (slot <= 0) continue;
      c.set(0, 1);
      if (!g.map.walkable(c.x, c.y)) {
        const spot = nearWalkable(g, c.x | 0, c.y | 0);
        if (spot) { c.x = spot.x; c.y = spot.y; }
      }
      g.charas[slot] = c;
      n++;
    }
    if (n && g.syncCharaCells) g.syncCharaCells();
    return n;
  }

  // ------------------------------------------------------------------ 楼梯

  /**
   * 脚下的昇降階段家具 —— 237217-237232：
   *   `if ( var_65(20) == 7 ) { if ( mapitemfind(x, y, 751) != -1 ) …751… ; 750 … }`
   * @returns {{up:boolean, item:object}|null}
   */
  function stairsAt(g, x, y) {
    if (!g || !inHome(g)) return null;
    const xx = (x === undefined) ? (g.player.x | 0) : (x | 0);
    const yy = (y === undefined) ? (g.player.y | 0) : (y | 0);
    for (const it of (g.groundItems || [])) {
      if (!it || (it.f[0] | 0) <= 0) continue;
      if ((it.f[5] | 0) !== xx || (it.f[6] | 0) !== yy) continue;
      const id = it.id | 0;
      if (id === 751) return { up: false, item: it };
      if (id === 750) return { up: true, item: it };
    }
    return null;
  }

  /**
   * 上下自家楼层（237253-237280）：
   *   下楼 var_65(22)++ / 上楼 var_65(22)--；
   *   上到 0 层且 var_126(6) == 5 → var_65(20) = var_65(850)（回世界地图）。
   * @returns {Promise<object>}
   */
  async function useStairs(g, up, opts) {
    if (!g || g.transitioning) return { ok: false, reason: 'busy' };
    // 原版是「脚下有 750/751 才改变 var_503(1)」，光按 </> 不会换层（237217-237232）
    if (!(opts && opts.force)) {
      const st = stairsAt(g, g.player.x, g.player.y);
      if (!st || st.up !== !!up) {
        g.log(up ? '这里没有上行的楼梯。' : '这里没有下行的楼梯。');
        return { ok: false, reason: 'no-stairs' };
      }
    }
    const f = floor(g);
    if (up) {
      if (f <= 1) {
        // 237262-237275：var_126(6) == 5（屋内）→ 回世界地图
        g.setV65(26, 2);
        g.setV65(22, 0);
        g.log('你走上了楼梯。');
        const ok = await leaveHome(g);
        return { ok, up: true, map: 'world', floor: 0 };
      }
      g.setV65(26, 2);
      await enter(g, f - 1, { keep: true });
      return { ok: true, up: true, floor: f - 1 };
    }
    if (f >= MAX_FLOOR) {
      g.log('这里已经是最深的一层了。');
      return { ok: false, reason: 'bottom' };
    }
    g.setV65(26, 1);
    await enter(g, f + 1, { keep: true });
    return { ok: true, up: false, floor: f + 1 };
  }

  /** 从自宅回到世界地图（原版 var_65(20) = var_65(850)） */
  async function leaveHome(g) {
    if (!g) return false;
    stashFloor(g);
    stashNpcs(g);
    g.pendingSite = null;
    const s = ensureSite(g);
    // A49：自宅所在世界（s.world）决定载入哪张世界地图
    const wid = (s && s.world) || 4;
    if (Elona.WorldMap) await Elona.WorldMap.load(wid);
    if (Elona.Sites) { await Elona.Sites.load(); Elona.Sites.bindGame(g); }
    if (Elona.RandDungeon) {
      Elona.RandDungeon.onEnterWorld(g, wid);
    }
    g.setV65(20, 0);
    g.setV65(22, 0);
    g.worldMap = { x: (s ? s.x : DEFAULT_POS.x) | 0, y: (s ? s.y : DEFAULT_POS.y) | 0 };
    g.setV65(850, (s && s.world) || 4);
    g.log('你来到了世界地图。');
    return true;
  }

  /** 家里是否有「有职能」的住户（var_58(150) != 0，238892 的计数条件） */
  function hasStaff(g) {
    for (let i = 57; i < 245; i++) {
      const c = g.charas[i];
      if (!c || typeof c.get !== 'function') continue;
      const st = c.get(0) | 0;
      if (st !== 1 && st !== 2) continue;
      if ((c.get(150) | 0) !== 0) return true;
    }
    return false;
  }

  /**
   * 238892-238925：等级 5 以上的宅邸自动配备的店员 ——
   *   杂货店 1@(31,20) role=1006 rank=10 / 武具店 1@(9,20) role=1001 rank=12 /
   *   万事屋 1@(4,20) role=1008 rank=10 / 鉴定 41@(4,11) role=5 /
   *   调酒 70@(30,11) role=9 / 治疗 74@(30,4) role=12 / 魔法店 41@(4,4) role=1004 rank=11。
   */
  function seedShopNpcs(g) {
    if (!Elona.CharaFactory || !Elona.CharaFactory.create) return 0;
    const list = [
      [1, 31, 20, 1006, 10], [1, 9, 20, 1001, 12], [1, 4, 20, 1008, 10],
      [41, 4, 11, 5, 0], [70, 30, 11, 9, 0], [74, 30, 4, 12, 0], [41, 4, 4, 1004, 11],
    ];
    let slot = 57;
    let n = 0;
    for (const [cid, wx, wy, role, rankv] of list) {
      while (slot < 245 && g.charas[slot]) slot++;
      if (slot >= 245) break;
      const p = (g.map && g.map.walkable(wx, wy))
        ? { x: wx, y: wy }
        : nearWalkable(g, wx, wy);
      if (!p) continue;
      let c = null;
      try {
        c = Elona.CharaFactory.create(g, cid, Math.max(1, g.player.level | 0), p.x, p.y, { index: slot });
      } catch (e) { c = null; }
      if (!c) continue;
      c.set(0, 1);
      c.set(9, 0);
      c.set(69, 0);
      c.set(150, role);
      if (rankv) c.set(151, rankv);
      g.charas[slot] = c;
      slot++;
      n++;
    }
    return n;
  }

  // ---------------------------------------------------------------- 价值

  /**
   * 家の価値 —— *label_2451 / *label_2452（235860-235940）。
   *   var_65(76) 基本（*label_2432 查表）
   *   var_65(77) 家具：refitem(id, 5) == 60000 的家具，每件 +limit(価値/50, 50, 500)，上限 10000
   *   var_65(78) 家宝：按価値/1000（家具 /20、80000・77000 类 /10）排序取前 10，
   *               每件 limit(v, 100, 2000)，上限 10000
   *   var_65(124) = max(100, 10000 - (76 + 77 + 78) / 3)   ← 越小越好（位次越高）
   */
  function recalcValue(g) {
    if (!g || !g.setV65) return null;
    const base = def(g).value;
    g.setV65(76, base);
    let furn = 0;
    const heirs = [];
    for (const it of floorItems(g)) {
      if (!it || (it.f[0] | 0) <= 0) continue;
      const cat = (Elona.ItemDB && Elona.ItemDB.ref) ? (Elona.ItemDB.ref(it.id | 0, 5) | 0) : 0;
      const val = it.f[1] | 0;
      if (cat === 60000) furn += limit(idiv(val, 50), 50, 500);
      let v;
      if (cat === 60000) v = idiv(val, 20);
      else if (cat === 80000 || cat === 77000) v = idiv(val, 10);
      else v = idiv(val, 1000);
      heirs.push(v);
    }
    furn = Math.min(10000, furn);
    heirs.sort((a, b) => b - a);
    let heir = 0;
    for (let i = 0; i < Math.min(10, heirs.length); i++) heir += limit(heirs[i], 100, 2000);
    heir = Math.min(10000, heir);
    g.setV65(77, furn);
    g.setV65(78, heir);
    const score = Math.max(100, 10000 - idiv(base + furn + heir, 3));
    const before = g.getV65(124) | 0;
    g.setV65(124, score);
    return { base, furn, heir, score, before, changed: before !== score };
  }

  /** 家の情報（233520-233560 的数值部分） */
  function homeInfo(g) {
    const v = recalcValue(g) || { base: def(g).value, furn: 0, heir: 0, score: 0 };
    const stars = (n) => limit(idiv(n, 1000), 1, 10);
    const sites = (Elona.Property && Elona.Property.list) ? Elona.Property.list(g) : [];
    const stayers = countStayers(g);
    return {
      rank: rank(g), rankName: def(g).name, file: mapFile(g),
      cap: def(g).cap, floor: floor(g), maxFloor: MAX_FLOOR,
      base: v.base, furn: v.furn, heir: v.heir, score: v.score,
      stars: { base: stars(v.base), furn: stars(v.furn), heir: stars(v.heir), total: stars(idiv(v.base + v.furn + v.heir, 3)) },
      stayers, maxStayers: rank(g) + 2,
      estates: sites.length,
    };
  }

  /** 滞在者数（233223-233234：槽 57..244 中 var_58(150) != 0 的角色） */
  function countStayers(g) {
    let n = 0;
    for (let i = 57; i < 245; i++) {
      const c = g.charas[i];
      if (!c) continue;
      const st = c.get(0) | 0;
      if (st !== 1 && st !== 2) continue;
      if ((c.get(150) | 0) === 0) continue;
      n++;
    }
    return n;
  }

  // ------------------------------------------------------------ 告示板菜单

  /** 菜单项（233240-233300 的顺序与可用条件） */
  function menu(g) {
    const out = [];
    const fl = floor(g);
    // out.push({ key: 'design', label: '家の模様替え / 装修' });
    // out.push({ key: 'info', label: '家の情報 / 家的信息' });
    // out.push({ key: 'stay', label: '仲間の滞在 / 让同伴留在家里' });
    // out.push({ key: 'move', label: '滞在者の移動 / 移动滞在者' });
    // if (fl === 1) out.push({ key: 'hire', label: '使用人を募集する / 招募使用人' });
    // out.push({ key: 'door', label: '生成される扉変更 / 更换门的种类' });
    // out.push({ key: 'tileset', label: 'タイルグループ変更 / 更换图块组' });
    // out.push({ key: 'exterior', label: '外装変更 / 更换外观' });
    // out.push({ key: 'collect', label: 'お片付け機能 / 收拾地面物品' });
    out.push({ key: 'design', label: '装修' });
    out.push({ key: 'info', label: '家的信息' });
    out.push({ key: 'stay', label: '让同伴留在家里' });
    out.push({ key: 'move', label: '移动留在这的人' });
    if (fl === 1) out.push({ key: 'hire', label: '招募佣人' });
    out.push({ key: 'door', label: '更换门的种类' });
    out.push({ key: 'tileset', label: '更换图块组' });
    out.push({ key: 'exterior', label: '更换外观' });
    out.push({ key: 'collect', label: '收拾地面物品' });
    return out;
  }

  /** 233002：家产清单表头 */
  function inventoryHead(g) {
    let items = 0, furn = 0;
    for (const it of floorItems(g)) {
      if (!it || (it.f[0] | 0) <= 0) continue;
      if ((Elona.ItemDB.ref(it.id | 0, 5) | 0) === 60000) furn++;
      else items++;
    }
    const cap = (g.map && g.map.header && (g.map.header[18] | 0)) || def(g).cap;
    const name = (g.map && g.map.name) || mapFile(g);
    return `「${def(g).name}」第 ${floor(g)} 层：${items} 件道具、${furn} 件家具（道具上限 ${cap} 个）。`;
  }

  // ----------------------------------------------------------- 使用人募集

  /** 招募使用人商店前缀映射表（235084-235107） */
  const SHOP_PREFIXES = [
    { role: 1001, prefix: '武具店的', en: ' of armory' },
    { role: 1006, prefix: '杂货店的', en: ' of general store' },
    { role: 1004, prefix: '魔法店的', en: ' of magic store' },
    { role: 1008, prefix: '万事屋的', en: ' of goods store' },
    { role: 1001, prefix: '武具店的', en: ' of armory' },
    { role: 1007, prefix: '黑市的', en: ' of blackmarket' },
  ];

  /** calchirecost：店员日薪（214468-214503；优先调 Economy.hireCost） */
  function hireCost(c) {
    if (Elona.Economy && Elona.Economy.hireCost) {
      try { return Elona.Economy.hireCost(c) | 0; } catch (e) { /* 回退 */ }
    }
    const lv = (c && c.level) | 0;
    return Math.max(1, idiv(lv * lv, 10) + lv);
  }

  /**
   * 招募使用人（235039-235120 的候选生成）。
   * @returns {{ok:boolean, reason?:string, message?:string, candidates?:Array}}
   */
  function recruit(g) {
    const r = rank(g);
    if (countStayers(g) >= r + 2) {
      return { ok: false, reason: 'full', message: '家里已经挤满了人。' };
    }
    const slots = [];
    for (let i = 57; i < 245; i++) {
      const c = g.charas[i];
      if (!c || (c.get(0) | 0) === 0) { slots.push(i); }
      if (slots.length >= 8) break;
    }
    if (!slots.length) return { ok: false, reason: 'no-slot', message: '没有空位了。' };
    const R = (n) => (g.rng ? g.rng.rnd(n) : 0);
    const out = [];
    let si = 0;
    for (let cnt = 0; cnt < 10 && out.length < 4; cnt++) {
      if (R(2)) continue;                       // 235063：rnd(2) 为真则跳过
      const idx = (cnt === 0) ? 0 : R(HIRE_CREATURE.length);
      const cid = HIRE_CREATURE[idx] | 0;
      let role = HIRE_ROLE[idx] | 0;
      const slot = slots[si++];
      if (!slot) break;
      // 放置点：玩家脚下或附近空格
      const spot = (g.map && g.map.walkable && g.map.walkable(g.player.x, g.player.y))
        ? { x: g.player.x, y: g.player.y }
        : nearWalkable(g, g.player.x, g.player.y) || { x: g.player.x, y: g.player.y };
      let c = null;
      try {
        c = Elona.CharaFactory.create(g, cid, Math.max(1, g.player.level | 0), spot.x, spot.y, { index: slot });
      } catch (e) { c = null; }
      if (!c) continue;
      c.set(0, 10);                             // 235077：var_58(0) = 10（候选）
      c.set(150, role);
      c.set(9, 0); c.set(69, 0);
      // 235082-235110：店主 (cid == 1) 随机 6 种商店类型，并给名字加上商店前缀
      if (cid === 1) {
        const pidx = R(6);
        const pfx = SHOP_PREFIXES[pidx] || SHOP_PREFIXES[0];
        role = pfx.role;
        c.set(150, role);
        c.set(151, R(15) + 1);                   // 235109：var_58(151) = rnd(15) + 1（店等级）
        const baseName = c.name || '店主';
        if (baseName.indexOf(pfx.prefix) < 0) {
          c.name = pfx.prefix + baseName;
        }
      }
      // 235111-235121：重名消去（已有的 NPC 有同名的干掉本次生成的候选）
      let dup = false;
      for (let i = 57; i < 245; i++) {
        if (i === slot) continue;
        const other = g.charas[i];
        if (other && (other.get(0) | 0) !== 0 && other.name === c.name) {
          dup = true;
          break;
        }
      }
      if (dup) {
        if (Elona.Chara && Elona.Chara.vanquish) Elona.Chara.vanquish(g, slot);
        else c.set(0, 0);
        continue;
      }
      out.push({ chara: c, slot, role, cost: hireCost(c) * 20 });
    }
    if (!out.length) return { ok: false, reason: 'none', message: '今天没有人来应征。' };
    return { ok: true, candidates: out, message: '谁要来应聘？' };
  }

  /** 正式雇佣（235128-235145）：扣钱 → var_58(0) = 1 */
  function hire(g, cand) {
    if (!cand || !cand.chara) return { ok: false, message: '没有选中的人。' };
    const cost = cand.cost | 0;
    const gold = (g.player && g.player.get) ? (g.player.get(30) | 0) : 0;
    if (gold < cost) {
      for (const c of g.charas) { if (c && (c.get(0) | 0) === 10) c.set(0, 0); }
      return { ok: false, reason: 'money', message: '钱不够……' };
    }
    // 235144：扣除金币（var_58(30, 0) -= cost）
    g.player.set(30, gold - cost);
    cand.chara.set(0, 1);
    g.syncCharaCells();
    // 其它候选清场
    for (const c of g.charas) {
      if (c && (c.get(0) | 0) === 10) c.set(0, 0);
    }
    // 235161：重新计算雇工日薪（calccosthire）
    if (Elona.Economy && Elona.Economy.calcHire) Elona.Economy.calcHire(g);
    const name = cand.chara.name || '使用人';
    g.log(`你雇佣了${name}。`);
    return { ok: true, message: `你雇佣了${name}。`, chara: cand.chara, cost };
  }

  // -------------------------------------------------------------- 滞在

  /** 让同伴留在家里（233790-233800：var_58(80) = 当前地图, var_58(438) = 层） */
  function stayAlly(g, c) {
    if (!c) return { ok: false };
    c.set(80, MAP_ID);
    c.set(438, floor(g));
    c.set(171, c.x | 0);
    c.set(172, c.y | 0);
    return { ok: true, message: `${c.name} 决定留在家里。` };
  }

  /** 取消滞在 / 从工作岗位上撤下（233753-233770） */
  function unstayAlly(g, c) {
    if (!c) return { ok: false };
    c.set(80, 0);
    c.set(438, 0);
    return { ok: true, message: `${c.name} 不再留在家里。` };
  }

  function isStaying(c, mapId, fl) {
    if (!c || !c.get) return false;
    if ((c.get(80) | 0) !== (mapId | 0)) return false;
    if ((mapId | 0) === MAP_ID && fl !== undefined) return (c.get(438) | 0) === (fl | 0);
    return true;
  }

  /** 把滞在者搬到指定格（233725-233745） */
  function moveStayer(g, c, x, y) {
    if (!c || !g.map) return { ok: false };
    if (!g.map.walkable(x | 0, y | 0)) return { ok: false, message: '那个位置不能移动。' };
    const cell = g.map.cell(c.x | 0, c.y | 0);
    if (cell && cell[1] === (c.index | 0) + 1) cell[1] = 0;
    c.x = x | 0; c.y = y | 0;
    c.set(171, c.x); c.set(172, c.y);
    g.syncCharaCells();
    return { ok: true, message: `${c.name} 移动了。` };
  }

  // ------------------------------------------------------ 其它告示板功能

  /** 当前所在的玩家地产 site（店铺/农田等优先用 Property.currentSite，否则退回自宅 site 7） */
  function targetSite(g) {
    if (Elona.Property && Elona.Property.currentSite) {
      const cur = Elona.Property.currentSite(g);
      if (cur) return cur;
    }
    return ensureSite(g);
  }

  /** 234726：var_126(2) 与 var_132(4, 7/mapId) 一起 0→1→2→3→0 */
  function cycleTileset(g) {
    if (!g.map) return { ok: false };
    const cur = g.map.tileset | 0;
    const next = (cur + 1) % 4;
    g.map.tileset = next;
    const s = targetSite(g);
    if (s) {
      s.tileset = next;
      if (!s.fields) s.fields = {};
      s.fields[4] = next;
    }
    return { ok: true, tileset: next, message: `图块组改成了 map${next}。（要重新进入地图才会完全生效。）` };
  }

  /** 234667：门种类 14→9→3→8→14（var_126(12) / var_132(18)） */
  function cycleDoor(g) {
    if (!g.map) return { ok: false };
    const cur = g.map.header[12] | 0;
    const i = DOOR_CYCLE.indexOf(cur);
    const next = DOOR_CYCLE[(i < 0 ? 0 : i + 1) % DOOR_CYCLE.length];
    g.map.header[12] = next;
    const s = targetSite(g);
    if (s) {
      if (!s.fields) s.fields = {};
      s.fields[18] = next;
    }
    const names = { 9: '和风门', 3: '普通的门', 8: '机械门', 14: '单开门' };
    return { ok: true, door: next, message: `以后生成的门是${names[next] || next}。（要重新进入地图才会完全生效。）` };
  }

  /** 234831：外装 1..33 → var_132(15) = 329 + n；0 = 回退到默认 */
  function setExterior(g, n) {
    const s = targetSite(g);
    if (!s) return { ok: false };
    if (!s.fields) s.fields = {};
    // 234823-234825：首次自定义前把原外观存进 var_132(33)
    const curChip = s.fields[15] | 0;
    if (curChip < 330 || curChip > 362) {
      if (curChip > 0) s.fields[33] = curChip;
    }
    const v = n | 0;
    if (v === 0) {
      s.chipCustom = false;
      const orig = (s.fields[33] | 0) || ((s.id | 0) === MAP_ID ? def(g).chip : curChip);
      if (orig > 0) s.fields[15] = orig;
      return { ok: true, chip: s.fields[15], message: '恢复了原来的外观。' };
    }
    if (v < 1 || v > 33) return { ok: false, message: '请输入 1〜33（0 恢复默认）。' };
    s.chipCustom = true;
    s.fields[15] = 329 + v;
    return { ok: true, chip: s.fields[15], message: `外观改成了 No.${v}。` };
  }

  /** 234061：把地面物品全部吸到脚下（跳过 f21 = 1 / 5 的有主物） */
  function collectAll(g) {
    const p = g.player;
    let n = 0;
    for (const it of floorItems(g)) {
      if (!it || (it.f[0] | 0) <= 0) continue;
      const owner = it.f[21] | 0;
      if (owner === 1 || owner === 5) continue;
      const ox = it.f[5] | 0, oy = it.f[6] | 0;
      it.f[5] = p.x | 0; it.f[6] = p.y | 0;
      if (g.refreshGroundCell) g.refreshGroundCell(ox, oy);
      n++;
    }
    if (n) g.refreshGroundCell(p.x, p.y);
    return { ok: true, count: n, message: n ? `收拾了 ${n} 件掉落物品。` : '没有什么可以收拾的。' };
  }

  // ------------------------------------------------------------ 装修模式

  /**
   * 装修过的格子 —— 地图文件（data/maps/homeN.json）是只读的，换图会重新读入，
   *   所以每次铺砖都记在 `g.homeTiles[文件]["x,y"] = 图块号`，进图后再贴回去。
   *   原版把改动直接写进内存里的 var_704 并随存档保存（mdata_*.s2），
   *   本项目用「初始数据 + 补丁」达到同样效果。
   */
  function rememberTile(g, x, y, tile) {
    if (!g) return false;
    if (!g.homeTiles) g.homeTiles = {};
    const cur = (Elona.Property && Elona.Property.currentSite) ? Elona.Property.currentSite(g) : null;
    const key = (cur && (cur.type | 0) !== MAP_ID)
      ? ('site:' + (cur.id | 0))
      : ((g.map && g.map.name) || mapFile(g));
    if (!g.homeTiles[key]) g.homeTiles[key] = {};
    g.homeTiles[key][`${x | 0},${y | 0}`] = tile | 0;
    return true;
  }

  /** 进图后把装修补丁贴回去（cell[0] 当前图块 + cell[2] 记忆图块，同 233383-233384） */
  function applyTiles(g, file) {
    const patch = g && g.homeTiles && g.homeTiles[file];
    if (!patch || !g.map) return 0;
    let n = 0;
    for (const key of Object.keys(patch)) {
      const [xs, ys] = key.split(',');
      const cell = g.map.cell(parseInt(xs, 10) | 0, parseInt(ys, 10) | 0);
      if (!cell) continue;
      cell[0] = patch[key] | 0;
      cell[2] = patch[key] | 0;
      n++;
    }
    return n;
  }

  /**
   * 装修模式（*label_2444 / *label_2670）。操作与原版一致：
   *   · 光标 = **鼠标所在格**（283642-283643 `var_803 = limit(mousex-var_807,0,var_216)/48`）；
   *   · 左键铺砖、按住左键拖动连续铺（每帧铺光标格，见 233375-233389 的 repeat 循环）；
   *   · 右键取光标下的地砖（283630-283641 `var_1245 == 512`）；
   *   · 方向键移动**屏幕**（283644-283664 改的是 `var_58(1/2,0)`，即镜头锚点）；
   *   · 回车打开可用地砖一览（233370 / 283618-283621 → `*label_2679`）；
   *   · Esc 退出（283802-283808 `var_138 == var_150`）。
   */
  const design = {
    active: false, x: 0, y: 0, camX: 0, camY: 0, tile: 0, page: 0, _g: null,
    start(g) {
      if (!g || !g.map) return false;
      this.active = true;
      this._g = g;
      this.x = g.player.x | 0;
      this.y = g.player.y | 0;
      // 233372-233373：光标与镜头锚点都从玩家所在格起步
      this.camX = g.player.x | 0;
      this.camY = g.player.y | 0;
      if (!this.tile) this.tile = (g.map.cells[this.y] && g.map.cells[this.y][this.x]) ? g.map.cells[this.y][this.x][0] : 0;
      g.designSel = true;
      return true;
    },
    cancel() {
      const was = this.active;
      this.active = false;
      if (this._g) this._g.designSel = false;
      this._g = null;
      return was;
    },
    /** 光标移动（保留给控制台/测试；鼠标模式请用 moveTo） */
    move(dx, dy) {
      return this.moveTo(this.x + (dx | 0), this.y + (dy | 0));
    },
    /** 鼠标所在格 → 光标（283642-283643） */
    moveTo(x, y) {
      const g = this._g;
      if (!this.active || !g || !g.map) return false;
      const nx = limit(x | 0, 0, g.map.width - 1);
      const ny = limit(y | 0, 0, g.map.height - 1);
      if (nx === this.x && ny === this.y) return false;
      this.x = nx; this.y = ny;
      return true;
    },
    /**
     * 方向键 = 移动屏幕（283644-283664：`var_58(1/2,0) += var_2181/2182`，钳在地图内）。
     * 光标跟着屏幕一起平移，等价于「鼠标没动、屏幕滚了一格」。
     */
    moveScreen(dx, dy) {
      const g = this._g;
      if (!this.active || !g || !g.map) return false;
      const w = g.map.width | 0, h = g.map.height | 0;
      const cx = limit(this.camX + (dx | 0), 0, w - 1);
      const cy = limit(this.camY + (dy | 0), 0, h - 1);
      const mx = cx - this.camX, my = cy - this.camY;
      this.camX = cx; this.camY = cy;
      this.x = limit(this.x + mx, 0, w - 1);
      this.y = limit(this.y + my, 0, h - 1);
      return !!(mx || my);
    },
    /** 左键：铺砖（*label_2444 的 `var_704(x,y,0) = var_1663` + 233384 记忆图块） */
    paint(g) {
      return this.paintAt(g, this.x, this.y);
    },
    paintAt(g, x, y) {
      if (!this.active || !g || !g.map) return { ok: false };
      const cell = g.map.cell(x | 0, y | 0);
      if (!cell) return { ok: false };
      const t = this.tile | 0;
      if ((cell[0] | 0) === t && (cell[2] | 0) === t) return { ok: true, same: true, tile: t, x, y };
      cell[0] = t;
      cell[2] = t;
      // 地图文件是只读的数据表，换图会重新读入 → 把改过的格子记下来（g.homeTiles）
      rememberTile(g, x, y, t);
      return { ok: true, tile: t, x, y };
    },
    /**
     * 按住左键拖动：把上一格到这一格的路径补齐。
     *   原版每帧只铺光标那一格（快速拖动会漏格），这里补成连续的一串，
     *   等价于玩家一格一格拖过去的效果。
     */
    paintPath(g, x0, y0, x1, y1) {
      if (!this.active) return 0;
      let x = x0 | 0, y = y0 | 0;
      const tx = x1 | 0, ty = y1 | 0;
      const adx = Math.abs(tx - x), ady = Math.abs(ty - y);
      const sx = x < tx ? 1 : -1, sy = y < ty ? 1 : -1;
      let err = adx - ady, n = 0;
      for (let guard = 0; guard < 1024; guard++) {
        const r = this.paintAt(g, x, y);
        if (r.ok && !r.same) n++;
        if (x === tx && y === ty) break;
        const e2 = err * 2;
        if (e2 > -ady) { err -= ady; x += sx; }
        if (e2 < adx) { err += adx; y += sy; }
      }
      return n;
    },
    /** 右键：取砖（取光标格的图块 id） */
    pick(g) {
      if (!this.active || !g || !g.map) return { ok: false };
      const cell = g.map.cell(this.x, this.y);
      if (!cell) return { ok: false };
      this.tile = cell[0] | 0;
      return { ok: true, tile: this.tile };
    },
    setTile(id) {
      this.tile = id | 0;
      this.page = Math.floor(this.tile / 33);
      return this.tile;
    },
  };

  // ------------------------------------------------------------------ 导出

  Elona.Home = {
    MAP_ID, MAX_FLOOR, MAX_RANK, RANKS, DEFAULT_POS, DOOR_CYCLE,
    HIRE_CREATURE, HIRE_ROLE,
    rank, setRank, def, mapFile, floor, inHome,
    site, ensureSite, placeSite,
    isDeed, build,
    enter, enterFromWorld, leaveHome, nearWalkable,
    seedItems, seedNpcs, collapseToCenter, hasStaff, seedShopNpcs,
    stashFloor, restoreFloor, floorItems,
    rememberTile, applyTiles,
    stashNpcs, restoreNpcs,
    stairsAt, useStairs,
    recalcValue, homeInfo, countStayers,
    menu, inventoryHead,
    recruit, hire, hireCost,
    stayAlly, unstayAlly, isStaying, moveStayer,
    cycleTileset, cycleDoor, setExterior, collectAll,
    design,
  };
})(typeof window !== 'undefined' ? window : globalThis);
