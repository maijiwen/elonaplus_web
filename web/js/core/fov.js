'use strict';
/**
 * 角色视野 / 地图迷雾 —— 原版 `*label_2114`（start.hsp 210909-211000）
 *
 * 【源码口径】
 *   1. 视野范围：固定 17×17 的圆形遮罩 var_2348 / var_1338（*label_2890，304868-304900）：
 *        dist(x, y, 8, 8) < (17-2)/2 + 1 = 8  → 半径 7 格（不含自身格）。
 *      所以「有光照且无墙」时最远看到 7 格，与用户描述一致。
 *      注意：这个遮罩与 var_58(28) 无关；var_58(28)=14 只在 *label_2890 里被夹到 1..16。
 *   2. 遮挡：fov_los(玩家, 目标格)；相邻格恒可见（core/spell.js 已按 36275 实现）。
 *   3. 失明：var_58(253,0) != 0 时只有自身格可见。
 *   4. var_65(20)==40（特殊地图）：不做遮罩与视线判定，视野内全亮。
 *   5. 可见时：var_105(x,y)=var_104，记忆图块 var_704(x,y,2)=var_704(x,y,0)。
 *
 * 【与网页版的对应】
 *   var_105 等价物 = map.vis（每帧重置）
 *   记忆图块      = cell[2]
 *   未探索        = map.seen 为 0（原版用「记忆图块 == var_812」判断）
 *
 * 每次绘制前调用 `Elona.Fov.compute(game)` 即可，不需要在移动逻辑里埋点：
 * 原版也是在绘制前的 *label_2114 里逐帧重算的。
 */
(function (global) {
  const Elona = global.Elona = global.Elona || {};

  /** 视野半径（*label_2890 的 17×17 遮罩：dist < 8 → 半径 7） */
  const RADIUS = 7;

  /** 首次进入地图时按 map_setfog / 245630 初始化迷雾（open 地图整图揭示） */
  function ensureInit(g) {
    const map = g && g.map;
    if (!map) return false;
    if (map._fovReady) return true;
    const MT = Elona.MapTileset;
    // 越界格/兜底用 `var_812` 本身（33080/33643 的 `var_838 = var_812`），即 base，
    // 不取变体；变体只在 initFog 里逐格生成。
    const spec = MT && MT.fogSpec ? MT.fogSpec(g) : null;
    const fog = spec ? spec[0] : (MT ? MT.fogTile(g) : 531);
    const open = MT ? MT.isOpen(g) : false;
    map.initFog(fog, open, spec, g && g.rng);
    // 【探索记忆保持】原版 map_init 每次都跑 map_setfog，但紧接着会用
    //   `tmp/mdata_<id>.s2`（*label_2461 写入的整张 var_704）覆盖回来，
    //   所以再次进入同一张地图时探索过的区域仍然是已探索。
    //   网页版每次 new GameMap() 都会重置记忆图块，这里按地图标识把上次的
    //   记忆图块与 seen 还原回去（键见 Game.mapFogKey）。
    const key = (typeof g.mapFogKey === 'function') ? g.mapFogKey() : null;
    map._fogKey = key;
    if (key && g.fogMemory && g.fogMemory[key]) applyMemory(map, g.fogMemory[key]);
    return true;
  }

  /** 抓取一张地图的探索记忆（记忆图块 cell[2] + 已探索位 seen） */
  function captureMemory(map) {
    const w = map.width | 0, h = map.height | 0;
    const mem = new Int32Array(w * h);
    const seen = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const row = map.cells[y];
      if (!row) continue;
      for (let x = 0; x < w; x++) {
        const c = row[x];
        const i = y * w + x;
        mem[i] = c && c[2] !== undefined ? (c[2] | 0) : 0;
        seen[i] = map.seen ? (map.seen[i] | 0) : 0;
      }
    }
    return { w, h, mem, seen };
  }

  /** 把探索记忆写回新地图（尺寸不一致时放弃） */
  function applyMemory(map, snap) {
    if (!map || !snap) return false;
    const w = map.width | 0, h = map.height | 0;
    if (snap.w !== w || snap.h !== h) return false;
    if (!map.seen) map.seen = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const row = map.cells[y];
      if (!row) continue;
      for (let x = 0; x < w; x++) {
        const c = row[x];
        const i = y * w + x;
        if (c && c[2] !== undefined) c[2] = snap.mem[i];
        map.seen[i] = snap.seen[i] ? 1 : 0;
      }
    }
    return true;
  }

  /** 当前地图的探索记录同步进 g.fogMemory（离开/重进时用于还原） */
  function syncMemory(g, map) {
    if (!g || !map) return;
    const key = map._fogKey || ((typeof g.mapFogKey === 'function') ? g.mapFogKey() : null);
    if (!key) return;
    if (!g.fogMemory) g.fogMemory = Object.create(null);
    const cur = g.fogMemory[key];
    if (!cur || cur.w !== (map.width | 0) || cur.h !== (map.height | 0)) {
      g.fogMemory[key] = captureMemory(map);
      return;
    }
    // 已探索位或记忆图块可能变化（走进新区域 / 挖掘改地形），逐格覆盖即可。
    const w = cur.w, h = cur.h;
    for (let y = 0; y < h; y++) {
      const row = map.cells[y];
      if (!row) continue;
      for (let x = 0; x < w; x++) {
        const c = row[x];
        const i = y * w + x;
        cur.mem[i] = c && c[2] !== undefined ? (c[2] | 0) : 0;
        cur.seen[i] = map.seen ? (map.seen[i] | 0) : 0;
      }
    }
  }


  /** 玩家是否失明（var_58(253) 或 cbit(7)） */
  function isBlind(p) {
    if (!p) return false;
    if ((p.get(253) | 0) !== 0) return true;
    if (Elona.Status && Elona.Status.cbit && Elona.Status.cbit(p, 7) === 1) return true;
    return false;
  }

  /**
   * 整图「已探索」（open 地图）—— 只写记忆，不动当前可见。
   *   245630-245640 在 map_setfog 之后只改 `var_704(x,y,2)`（记忆图块），
   *   从未写 `var_105`（当前光照/可见）。所以城镇是「地形全记得」，
   *   但**仍然有视野**：视野外要压暗、且看不到 NPC。
   */
  function revealAllSeen(map) {
    const n = map.width * map.height;
    for (let i = 0; i < n; i++) map.seen[i] = 1;
    for (let y = 0; y < map.height; y++) {
      const row = map.cells[y];
      for (let x = 0; x < map.width; x++) {
        const c = row[x];
        if (c[2] !== undefined) c[2] = c[0] | 0;
      }
    }
  }

  /** 计算本帧可见性（*label_2114） */
  function compute(g) {
    const map = g && g.map;
    const p = g && g.player;
    if (!map || !p) return;
    if (!ensureInit(g)) return;

    const mapId = (g.getV65 ? (g.getV65(20) | 0) : 0);
    // 245630：这些地图「记忆」全开（城镇 / 野外 / 自家…），只执行一次。
    //   注意它只写记忆图块，**不影响当前可见**（见 revealAllSeen 注释）。
    if ((map.open || mapId === 40) && !map._allRevealed) {
      revealAllSeen(map);
      map._allRevealed = true;
    }

    map.vis.fill(0);

    const px = p.x | 0, py = p.y | 0;
    if (!map.inBounds(px, py)) return;
    map.setVisible(px, py);                    // 自身格恒可见

    if (isBlind(p)) return;                    // 失明：只显示自身格

    const los = Elona.Spell && Elona.Spell.fovLos;
    const noLos = mapId === 40;                // 210955：map 40 直接 goto 可见分支
    const r2 = (RADIUS + 1) * (RADIUS + 1);    // dist < 8
    for (let dy = -RADIUS; dy <= RADIUS; dy++) {
      const y = py + dy;
      if (y < 0 || y >= map.height) continue;
      for (let dx = -RADIUS; dx <= RADIUS; dx++) {
        if (dx === 0 && dy === 0) continue;
        if (dx * dx + dy * dy >= r2) continue; // 圆形遮罩（var_1338）
        const x = px + dx;
        if (x < 0 || x >= map.width) continue;
        // 视线（fov_los）：相邻格恒可见；var_65(173)==10 时全部放行
        if (!noLos && los && !los(g, px, py, x, y)) continue;
        map.setVisible(x, y);
      }
    }
    // 玩家位置变化才需要刷新缓存（新区域被点亮 / 记忆图块更新）。
    //   整图揭示的地图（城镇 / 野外 / 自家…）本来就没有探索概念，不必占内存。
    const noFog = map.open || mapId === 40;
    if (!noFog && (map._fogSyncX !== px || map._fogSyncY !== py)) {
      map._fogSyncX = px;
      map._fogSyncY = py;
      syncMemory(g, map);
    }
  }

  /**
   * 只标记「已探索」（魔法地图 429 / 物质感知 430 用）。
   * 与 compute 不同，不改变当前帧的 vis。
   */
  function reveal(g, x, y) {
    const map = g && g.map;
    if (!map) return;
    if (!ensureInit(g)) return;
    map.markSeen(x, y);
  }

  /**
   * 读档后恢复迷雾记忆。
   *   存档里的 cell[2] 就是原版的记忆图块 var_704(x,y,2)，但 GameMap 构造后
   *   首次 initFog 会把整张图重置成雾图块。这里先抄下存档里的记忆图块，
   *   再按「记忆图块 != 雾图块」重建 seen，避免读档后探索过的区域重新被雾盖住。
   */
  function restoreFromSave(g) {
    const map = g && g.map;
    if (!map) return false;
    const MT = Elona.MapTileset;
    const spec = MT && MT.fogSpec ? MT.fogSpec(g) : null;
    const fog = spec ? spec[0] : (MT ? MT.fogTile(g) : 531);
    const open = MT ? MT.isOpen(g) : false;
    const saved = [];
    for (let y = 0; y < map.height; y++) {
      const row = map.cells[y];
      const line = [];
      for (let x = 0; x < map.width; x++) line.push(row[x][2] === undefined ? 0 : (row[x][2] | 0));
      saved.push(line);
    }
    map.initFog(fog, open, spec, g && g.rng);
    map._fogKey = (typeof g.mapFogKey === 'function') ? g.mapFogKey() : null;
    // 整图揭示的地图：initFog 已经把 seen 全部置 1，不需要再判断记忆图块
    if (open) { syncMemory(g, map); return true; }
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const m = saved[y][x];
        const c = map.cells[y][x];
        if (c[2] !== undefined) c[2] = m;
        // 0 是早期没有迷雾字段的存档的默认值，按「未探索」处理；
        // 雾图块在部分地图有多个变体，用 MapTileset.isFog 判定整族
        const unseen = m === 0 || (MT && MT.isFog ? MT.isFog(g, m) : m === fog);
        if (!unseen) map.seen[y * map.width + x] = 1;
      }
    }
    // 读档结果同步进缓存，避免之后 ensureInit 用旧缓存覆盖回来
    syncMemory(g, map);
    return true;
  }

  Elona.Fov = { RADIUS, compute, ensureInit, reveal, restoreFromSave, isBlind,
    revealAllSeen, captureMemory, applyMemory, syncMemory };
  if (typeof module !== 'undefined' && module.exports) module.exports = Elona.Fov;
})(typeof window !== 'undefined' ? window : global);
