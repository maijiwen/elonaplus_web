'use strict';
/**
 * 昼夜光照（core/light.js）—— 0-Z9t / 0-Z9u
 *
 * 【源码依据】start.hsp 两套独立机制：
 *
 *  ① 全图色调（*label_2468 / map_prepareTile，249342-249564）
 *     按小时算 `var_400(0..2)` RGB，再 `gfdec2` + `gmode 4 alpha 30` 把色调
 *     半透明盖在整张地图上。项目的数据表 residual_map.json + ResidualMap.lighting()
 *     已移植计算，但此前从未接入渲染（死代码）。本模块提供 render() 取值入口。
 *
 *  ② 黑暗遮罩 / 视野感（33039-33050、35805-35815、35858-35901）
 *     `var_828 = var_65(89)`（默认 70），白天 -15、夜晚 rnd(10)，
 *     火把点燃(var_65(37)==1)且地城(kind 20..27) -50；
 *     可见格上的光源 mef（`var_704(x,y,9)`，由 var_705 物品分类值写入）按
 *     `var_828 -= (6 - dist) * var_595(4, mefId)` 递减，下限 25。
 *     最后 `gmode 6 alpha var_828` 画黑色格 —— alpha 越小越亮、看得越远。
 *
 * 【关键澄清】原版"晚上视野变小"不是缩小 fov 的 7 格半径（那是固定的），
 * 而是这层黑暗遮罩随夜晚变浓、随光源变淡。因此本模块不改 Fov 半径。
 *
 * 物品 → 发光类型 id 用 `var_705(物品id)`（**不是**物品分类值 fields[5]）。
 * 全表共 324 个物品有值（items.json 的 `cat` 字段即此表），覆盖：
 *   火把 583→1、营火 48→2、烛台 158→3、灯笼 94→4、街灯 278→5、熔炉 531→6、
 *   宝石→7、镜子 299→8、★神器等宝物闪光→9、钢琴→10、蜡烛 584→12、
 *   灯笼 656→13、窗 608/609/612/644/657→17、月门 631→18、灯笼 658→19、常世樱 935→20。
 * 光晕参数（精灵列号/帧数/alpha/偏移/光强/抖动/白天发光）取 `var_595(0..6, id)`；
 * 渲染见 renderer.drawLightGlows。
 */
(function (global) {
  const Elona = global.Elona = global.Elona || {};
  const idiv = (a, b) => (b === 0 ? 0 : Math.trunc(a / b));
  const limit = (v, a, b) => (v < a ? a : (v > b ? b : v));

  const DEFAULT_BRIGHT = 70;       // var_65(89)：创建角色时置 70（213381）
  const DARK_FLOOR = 25;           // 35858-35860
  const MEF_ALPHA = 30 / 255;      // 249542 gmode 4 alpha 30

  // 24929-24946 var_595(0..6, id)：逐项抄录。字段含义见 35807-35812：
  //   [0]=光晕精灵列号（interface.bmp y=704，x=192+idx*48）
  //   [1]=额外帧数（gcopy 时 rnd(frames+1) 换帧）
  //   [2]=基准 alpha（加算合成）
  //   [3]=向上偏移像素（`pos x, y - var_595(3,id)`）
  //   [4]=光强（35809 按距离削减 var_828）
  //   [5]=alpha 抖动幅度（rnd(fv+1)）
  //   [6]=白天也发光
  const LIGHT_MEF = {
    1: { sprite: 1, frames: 1, alpha: 50, yoff: 8, strength: 8, fv: 50, always: 1 },  // 火把 583
    2: { sprite: 1, frames: 1, alpha: 70, yoff: 28, strength: 8, fv: 70, always: 1 },  // 营火 48 / 熔解炉 111
    3: { sprite: 3, frames: 0, alpha: 100, yoff: 30, strength: 8, fv: 20, always: 0 },  // 烛台 158 / 台灯 585
    4: { sprite: 3, frames: 0, alpha: 80, yoff: 0, strength: 6, fv: 40, always: 0 },   // 灯笼 94 / 南瓜灯笼 979
    5: { sprite: 11, frames: 0, alpha: 140, yoff: 48, strength: 10, fv: 20, always: 0 }, // 街灯 278
    6: { sprite: 5, frames: 1, alpha: 170, yoff: 4, strength: 2, fv: 80, always: 1 },   // 熔炉 531 / 暖炉 532 / 灶台 533
    7: { sprite: 9, frames: 1, alpha: 30, yoff: 8, strength: 2, fv: 80, always: 1 },    // 宝石类
    8: { sprite: 9, frames: 1, alpha: 30, yoff: 24, strength: 2, fv: 80, always: 1 },   // 镜子 299
    9: { sprite: 7, frames: 0, alpha: 35, yoff: 4, strength: 1, fv: 40, always: 1 },    // 宝物闪光（★神器等）
    10: { sprite: 7, frames: 0, alpha: 35, yoff: 24, strength: 1, fv: 40, always: 1 },  // 钢琴 88 / 梳妆台
    11: { sprite: 8, frames: 0, alpha: 120, yoff: 0, strength: 15, fv: 15, always: 0 },
    12: { sprite: 4, frames: 0, alpha: 50, yoff: 48, strength: 5, fv: 70, always: 1 },  // 蜡烛 584
    13: { sprite: 4, frames: 0, alpha: 50, yoff: 16, strength: 5, fv: 70, always: 1 },  // 灯笼 656
    14: { sprite: 0, frames: 0, alpha: 140, yoff: 62, strength: 10, fv: 20, always: 0 }, // 新潮街灯 586
    15: { sprite: 11, frames: 0, alpha: 100, yoff: 72, strength: 10, fv: 20, always: 0 },
    16: { sprite: 9, frames: 1, alpha: 30, yoff: 50, strength: 5, fv: 80, always: 1 },  // 圣诞树 599
    17: { sprite: 12, frames: 0, alpha: 100, yoff: 24, strength: 3, fv: 10, always: 0 }, // 窗 608/609/612/644/657
    18: { sprite: 12, frames: 0, alpha: 20, yoff: 32, strength: 2, fv: 30, always: 1 },  // 月门 631
    19: { sprite: 13, frames: 0, alpha: 70, yoff: 35, strength: 3, fv: 10, always: 0 },  // 灯笼 658
    20: { sprite: 14, frames: 5, alpha: 300, yoff: 20, strength: 2, fv: 80, always: 1 }, // 常世樱 935
  };

  /**
   * var_705(id)：物品 id → 光源 mef id。**注意不是物品的 fields[5] 分类值**，
   * 而是数据表里独立的 cat 字段（web/data/tables/items.json 的 `cat`）：
   * 火把 583→1、灯笼 658→19、熔炉 531→6、蜡烛 584→12，其余为 0。
   * 源码依据：182315 / 183372 / 184090 等 `var_705(<物品id>) = <mef id>`。
   */
  function lightMefOf(itemId) {
    const DB = Elona.ItemDB;
    if (!DB || !DB.eq) return 0;
    const e = DB.eq(itemId | 0);
    return e ? (e.cat | 0) : 0;
  }

  const V = (g, n) => (g && typeof g.getV65 === 'function' ? (g.getV65(n) | 0) : 0);
  const G = (c, n) => (c && typeof c.get === 'function' ? (c.get(n) | 0) : 0);

  function isNight(g) {
    const h = V(g, 13);
    return h > 17 || h < 6;          // 33046/35807 的 `var_65(13) > 17 | < 6`
  }

  /**
   * 全图色调（249342-249564）。返回 { rgb:[r,g,b], alpha } 供渲染器叠加。
   * 只在该地图 `var_126(14)==2`（= Sites.field(21,mapId)）时启用，
   * 否则返回 null（不叠加）。
   */
  function tone(g) {
    if (!g || !g.map || !Elona.ResidualMap || !Elona.ResidualMap.lighting) return null;
    const header = g.map.header || [];
    const enabled = (header[14] | 0) === 2;
    if (!enabled) return null;
    const hour = V(g, 13);
    const mapId = V(g, 20);
    const w = g.worldMap;
    const opt = {
      indoor: mapId !== 2 && !(w),
      worldTile: mapId === 2 ? 47 : 0,
      mapId,
      weather: V(g, 17),
      illum: (mapId === 76 && V(g, 22) === 179) ? 'B' : 'A',
    };
    const r = Elona.ResidualMap.lighting(hour, opt);
    if (!r) return null;
    const rgb = (r.rgb || [0, 0, 0]).map((v) => limit(v | 0, 0, 255));
    return { rgb, alpha: MEF_ALPHA, bright: r.bright };
  }

  /**
   * 格子上的光源 mef id —— 原版 var_704(x,y,9)。
   * 源码 29549-29561（cell_refresh）：**只扫地面物品**
   * `if (var_705(var_99(3,cnt)) != 0) var_704(x,y,9) = var_705(...)`，
   * 后出现的非零值覆盖前面的（不是取最大值），因此这里同样按顺序覆盖。
   */
  function lightAt(g, x, y) {
    let mef = 0;
    const items = (g && g.groundItems) || [];
    for (const it of items) {
      if (!it || ((it.f && it.f[5]) | 0) !== (x | 0) || ((it.f && it.f[6]) | 0) !== (y | 0)) continue;
      const v = lightMefOf(it.id);
      if (v) mef = v;                       // 29559-29561：非零才覆盖
    }
    return mef;
  }

  /* 33046-33051 的 `var_829`（夜 rnd(10) / 昼 -15）只用于 33104 玩家脚下的火把光晕
   * （`gmode 5 ..., 50 + var_829`），与 var_828 无关。网页版把火把光晕做成静态径向
   * 渐变（renderer.drawTorchLight），不复刻这 ±9 的逐帧抖动，避免画面闪烁。 */

  /**
   * 黑暗遮罩基础 alpha（不含周围地面光源的逐格衰减）。
   * 源码 33039：var_65(89) 默认 70；33041-33044：火把点燃 + 地城 kind 20..27 时 -50。
   */
  function baseDarkness(g) {
    let a = V(g, 89) || DEFAULT_BRIGHT;
    if (V(g, 37) === 1) {
      const h = (g.map && g.map.header) ? (g.map.header[6] | 0) : 0;
      if (h >= 20 && h <= 27) a -= 50;
    }
    return a | 0;
  }

  /**
   * 收集当前地图上所有生效的光源坐标与参数（半径 6 格内的可见光源物品）。
   * 源码 35805-35815：只扫地面物品（cell_refresh 写入 var_704(x,y,9)），
   * 且只在夜里（hour>17|<6）或 var_595(6,id)!=0 且格子当前可见时生效。
   */
  function collectSources(g) {
    const out = [];
    const map = g && g.map;
    const items = (g && g.groundItems) || [];
    if (!map || !items.length) return out;
    const night = isNight(g);
    const seen = new Map();
    for (const it of items) {
      if (!it || !it.f) continue;
      const x = it.f[5] | 0, y = it.f[6] | 0;
      if (map.inBounds && !map.inBounds(x, y)) continue;
      const mef = lightMefOf(it.id);
      if (!mef) continue;
      seen.set(x + ',' + y, { x, y, mef }); // 29559-29561：非零才覆盖
    }
    for (const s of seen.values()) {
      const info = LIGHT_MEF[s.mef];
      if (!info || (!night && !info.always)) continue;
      if (map.isVisible && !map.isVisible(s.x, s.y)) continue;
      out.push({ x: s.x, y: s.y, strength: info.strength | 0 });
    }
    return out;
  }

  /**
   * 逐格黑暗遮罩 alpha（0-Z9y：以光源为中心按距离 (6-dist)*strength 衰减，下限 25）。
   * 修正此前全屏共用单一 alpha 导致「放一个火把整个窗口统一变亮」的问题。
   */
  function darknessAt(g, x, y, base, sources) {
    let a = base | 0;
    if (sources && sources.length) {
      for (let i = 0; i < sources.length; i++) {
        const s = sources[i];
        const dx = x - s.x, dy = y - s.y;
        if (dx < -6 || dx > 6 || dy < -6 || dy > 6) continue;
        const d = Math.sqrt(dx * dx + dy * dy) | 0;
        if (d < 6) a -= (6 - d) * s.strength;
      }
    }
    return Math.max(DARK_FLOOR, a | 0);
  }

  /**
   * 黑暗遮罩 alpha（var_828，以玩家格或 opts.{px,py} 为参考点）。返回 0..255，越小越亮。
   */
  function darkness(g, opts) {
    if (!g || !g.player) return null;
    const o = opts || {};
    const px = o.px !== undefined ? (o.px | 0) : (g.player.x | 0);
    const py = o.py !== undefined ? (o.py | 0) : (g.player.y | 0);
    const base = baseDarkness(g);
    const sources = collectSources(g);
    return darknessAt(g, px, py, base, sources);
  }

  Elona.Light = {
    DEFAULT_BRIGHT, DARK_FLOOR, MEF_ALPHA, LIGHT_MEF,
    isNight, tone, lightAt, lightMefOf, baseDarkness, collectSources, darknessAt, darkness,
  };
})(typeof window !== 'undefined' ? window : globalThis);
