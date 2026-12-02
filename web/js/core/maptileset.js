'use strict';
/**
 * 地图图块集参数 —— 原版 `#deffunc map_tileset`（start.hsp 227405-227690）
 *
 * 原版在每次 map_init 时调用 `map_tileset var_126(12)`，按「地图类型」一次性决定：
 *   var_1618 / var_1619 / var_1620  基础地面图块（地形生成用，本项目多数未用到）
 *   var_1471                        隐藏通道被挖开后的默认地面（A4）
 *   var_812                         未探索区域的「雾」图块（map_setfog 写入 var_704(x,y,2)）
 *
 * 本项目此前把地图类型（header[12]）当成 tileset 统一写成了 1，这是两回事：
 *   header[2]  = 图块图形集（graphic/mapN.bmp），原版这些地图确实都是 1
 *   header[12] = map_tileset 的参数（var_126(12) = var_132(18, mapId)），A4 要用它
 * 这里按 var_132(18, mapId) 取回真实类型，再按源码分支给出 var_1471 / var_812。
 */
(function (global) {
  const Elona = global.Elona = global.Elona || {};

  /** var_812（雾图块）：[基础值, 随机范围, 概率分母]，用法 `base + (rnd(div)==0) * rnd(range)` */
  const FOG = {
    0: [529, 1, 1],
    1: [396, 4, 2],
    2: [529, 1, 1],
    3: [535, 1, 1],       // var_1619(469) + 66
    4: [528, 1, 1],       // 227650 起：具体地形还会细分，这里取初始值
    6: [529, 1, 1],
    7: [530, 1, 1],
    10: [531, 1, 1],
    11: [530, 1, 1],
    13: [534, 1, 1],      // 227685-227687：var_812=534 / var_1618=45（雪地）
    15: [535, 1, 1],
    16: [555, 1, 1],
    17: [531, 1, 1],
    18: [531, 1, 1],
    19: [535, 1, 1],
    20: [533, 1, 1],
    96: [697, 1, 1],
    97: [553, 1, 1],
    98: [542, 1, 1],
    99: [702, 1, 1],
    100: [530, 1, 1],
    101: [530, 1, 1],
    200: [531, 1, 1],
    300: [528, 1, 1],
  };

  /** var_1471（隐藏通道默认地面）：[基础值, 随机范围, 概率分母] */
  const HIDDEN = {
    0: [33, 4, 2],
    3: [41, 1, 1],
    6: [45, 3, 2],
    7: [68, 1, 1],
    10: [33, 4, 2],
    11: [212, 1, 1],
    15: [38, 5, 2],
    16: [102, 1, 1],
    17: [14, 1, 1],
    18: [15, 1, 1],
    19: [38, 1, 1],
    20: [23, 1, 1],
    96: [351, 1, 1],
    97: [154, 2, 1],
    98: [23, 1, 1],
    99: [178, 1, 1],
    100: [103, 1, 1],
    101: [100, 1, 1],
    200: [33, 4, 2],
  };

  function rngOf(g) {
    return (g && g.rng) ? g.rng : (Elona.rng || { rnd: (n) => Math.floor(Math.random() * n) });
  }
  function mapIdOf(g) {
    return (g && g.getV65) ? (g.getV65(20) | 0) : 0;
  }

  /**
   * var_126(12)：map_tileset 的参数。
   *   原版 237968：`var_126(12) = var_132(18, var_65(20))`。
   *   本项目提取的 .idx 里该字段为 0，所以优先用 world_sites 的 fields[18]；
   *   程序生成的地图（如随机地城 header[12]=2）直接用自己的值。
   */
  function mapType(g) {
    const m = g && g.map;
    if (!m) return 0;
    const h = (m.header && (m.header[12] | 0)) || 0;
    if (h) return h;
    const S = Elona.Sites;
    if (S && S.get) {
      const rec = S.get(mapIdOf(g), g);
      const f = rec && rec.fields;
      if (f && f[18] !== undefined && f[18] !== null) return f[18] | 0;
    }
    return h;
  }

  /** var_126(6)：地图 kind（1=大陆 3=城镇 5=自家 … 20..27=ネフィア） */
  function kindOf(g) {
    const m = g && g.map;
    if (!m) return 0;
    const h = (m.header && (m.header[6] | 0)) || 0;
    if (h) return h;
    const S = Elona.Sites;
    return (S && S.kindOf) ? (S.kindOf(mapIdOf(g)) | 0) : 0;
  }

  /**
   * 整图揭示的地图（245630-245640）：
   *   mapId 40 / 6 / 30 / 32 / 34 / 84 / 93 / 35，
   *   kind 1/2/3/5（大陆 / 野外 / 城镇 / 自家），
   *   mapId 13 且 var_65(70)==1009。
   * 这些地图 map_setfog 之后会把记忆图块整体写成真实图块，等于没有迷雾。
   */
  function isOpen(g) {
    // 委托地图（原版 var_65(20)==13，本项目用 g.questMap 标记）：
    //   245630-245640 只把「派对会场（var_65(70)==1009）」列为整图揭示；
    //   1008/1010 载入的是城镇底图（kind 3），同样整图揭示；
    //   其余委托图（1001/1006/1013）必须走迷雾，否则一进图就看见全部区域。
    const qm = g && g.questMap;
    if (qm) {
      if (qm.arena) return true;            // 竞技场地图（kind 2）本来就是整图可见
      const t = qm.type | 0;
      return t === 1009 || t === 1008 || t === 1010;
    }
    const id = mapIdOf(g);
    const k = kindOf(g);
    if (id === 40 || id === 6) return true;
    if (k === 1 || k === 2 || k === 3 || k === 5) return true;
    if (id === 30 || id === 32 || id === 34 || id === 84 || id === 93 || id === 35) return true;
    if (id === 13 && (g.getV65 && (g.getV65(70) | 0) === 1009)) return true;
    return false;
  }

  /** `base + (rnd(div)==0) * rnd(range)` —— 对应 var_1471 / var_812 的取法 */
  function pick(spec, rng) {
    if (!spec) return 0;
    const base = spec[0] | 0;
    const range = Math.max(1, spec[1] | 0);
    const div = Math.max(1, spec[2] | 0);
    if (range <= 1) return base;
    if (rng.rnd(div) === 0) return base + rng.rnd(range);
    return base;
  }

  /**
   * 隐藏通道被挖开后的默认地面（var_1471）。
   * 源码用完即取：`var_1471 + (rnd(var_1471(2)) == 0) * rnd(var_1471(1))`。
   */
  function hiddenGround(g) {
    const id = mapIdOf(g);
    const t = mapType(g);
    const rng = rngOf(g);
    // 227630：地图 76 有专门覆盖（且与 prm 是否为 0 有关）
    if (id === 76) return pick(t === 0 ? [211, 1, 1] : [202, 1, 1], rng);
    // 227551：300 → map 88 时为 316，否则 0
    if (t === 300) return id === 88 ? 316 : 0;
    return pick(HIDDEN[t] || [33, 1, 1], rng);
  }

  /** 未探索区域的雾图块（var_812） */
  function fogTile(g) {
    const t = mapType(g);
    return pick(FOG[t] || [531, 1, 1], rngOf(g));
  }

  /**
   * var_812 的三元组 [base, range, div]（228466 的逐格取法）。
   * 与 fogTile 的区别：这里**不掷骰**，交给 GameMap.initFog 逐格取变体。
   */
  function fogSpec(g) {
    const t = mapType(g);
    const spec = FOG[t] || [531, 1, 1];
    return [spec[0] | 0, Math.max(1, spec[1] | 0), Math.max(1, spec[2] | 0)];
  }

  /**
   * 判断一个记忆图块值是否属于本图的「雾图块」变体。
   *   var_812 在部分地图会随机取变体（如地图类型 1 取 396..399），
   *   读档重建 seen 时不能只比较 fogTile() 当时的某一个具体值。
   */
  function isFog(g, tile) {
    const spec = FOG[mapType(g)] || [531, 1, 1];
    const base = spec[0] | 0;
    const range = Math.max(1, spec[1] | 0);
    const t = tile | 0;
    return t >= base && t < base + range;
  }

  /**
   * 完整 `map_tileset` 参数表（start.hsp 227419-227690）。
   * 返回 { wall, fog, roomWall, roomFloor, ground, doorTile }，
   * 其中除 doorTile 为整数外，其余均为三元组 [base, range, div]。
   */
  function tilesetSpec(prm, mapId, opt) {
    const p = prm | 0;
    const id = mapId | 0;
    const o = opt || {};
    const depth = o.depth | 0;
    const maxDepth = o.maxDepth | 0;

    let doorTile = 726;
    let wall = [396, 1, 1];
    let fog = [531, 1, 1];
    let roomWall = [462, 1, 1];
    let roomFloor = [13, 1, 1];
    let ground = [33, 1, 1];

    if (id === 53 && depth === 5) doorTile = 730;
    if ((id === 60 && depth === maxDepth) || (id === 80 && depth !== 100)) doorTile = 728;
    if (id === 92 || id === 95 || id === 96) doorTile = 734;
    if (p === 12) doorTile = 733;
    if (p === 8) doorTile = 728;
    if (p === 9) doorTile = 730;
    if (p === 14) doorTile = 734;

    if (p === 1) {
      // 227646-227649：世界地图类，房间墙写成 -1（不画墙），雾取 396..399
      roomWall = [-1, 1, 1]; fog = [396, 4, 2];
    }
    if (p === 4) {
      // 227650-227683：var_65(62)（当前日数）决定地表图块，不能落到默认 396。
      const day = o.day | 0;
      let base = 0;
      if (day >= 4 && day < 9) base = 7;
      if (day >= 264 && day < 363) base = 12;
      if (day >= 9 && day < 13) base = 3;
      if (day >= 13 && day < 17) base = 19;
      if ((o.worldId | 0) === 47) base = 280;
      // 227668-227679 的 var_593(0, day) 属性分支依赖“日数当作图块 id”
      // 的查表，mapmake 侧无法同步；这里不臆测，避免生成出羊圈/农田系图块。
      wall = [base, 1, 1];
      fog = [528, 1, 1];
    }
    if (p === 3) {
      roomFloor = [41, 1, 1]; ground = [41, 1, 1];
      roomWall = [469, 1, 1]; fog = [535, 1, 1];
    }
    if (p === 2) { roomWall = [462, 1, 1]; fog = [529, 1, 1]; }
    if (p === 10) {
      roomFloor = [316, 1, 1]; ground = [33, 4, 2];
      roomWall = [469, 1, 1]; wall = [469, 1, 1];
    }
    if (p === 11) {
      wall = [465, 1, 1]; fog = [530, 1, 1];
      ground = [212, 1, 1]; roomWall = [467, 1, 1]; roomFloor = [203, 1, 1];
    }
    if (p === 0) {
      wall = [469, 1, 1]; fog = [529, 1, 1];
      ground = [33, 4, 2]; roomWall = [469, 1, 1]; roomFloor = [33, 4, 2];
    }
    if (p === 6) {
      wall = [469, 1, 1]; fog = [529, 1, 1];
      ground = [45, 3, 2]; roomWall = [469, 1, 1]; roomFloor = [33, 6, 3];
    }
    if (p === 7) {
      wall = [474, 1, 1]; fog = [530, 1, 1];
      ground = [68, 1, 1]; roomWall = [474, 1, 1]; roomFloor = [66, 2, 2];
    }
    if (p === 99) {
      wall = [412, 1, 1]; fog = [702, 1, 1];
      ground = [178, 1, 1]; roomWall = [412, 1, 1]; roomFloor = [178, 1, 1];
    }
    if (p === 98) {
      wall = [476, 1, 1]; fog = [542, 1, 1];
      ground = [23, 1, 1]; roomWall = [476, 1, 1]; roomFloor = [23, 6, 8];
    }
    if (p === 97) {
      wall = [487, 1, 1]; fog = [553, 1, 1];
      ground = [154, 2, 1]; roomWall = [487, 1, 1]; roomFloor = [80, 1, 1];
    }
    if (p === 96) {
      wall = [541, 1, 1]; fog = [697, 1, 1];
      ground = [351, 1, 1]; roomWall = [541, 1, 1]; roomFloor = [351, 1, 1];
    }
    if (p === 300) {
      if (id === 88) {
        wall = [475, 1, 1]; fog = [528, 1, 1];
        ground = [316, 1, 1]; roomWall = [475, 1, 1]; roomFloor = [315, 2, 2];
      } else {
        wall = [475, 1, 1]; fog = [528, 1, 1];
        ground = [0, 1, 1]; roomWall = [475, 1, 1]; roomFloor = [0, 6, 6];
      }
    }
    if (p === 100) {
      wall = [472, 1, 1]; fog = [530, 1, 1];
      ground = [103, 1, 1]; roomWall = [473, 1, 1]; roomFloor = [132, 3, 2];
    }
    if (p === 101) {
      wall = [477, 1, 1]; fog = [530, 1, 1];
      ground = [100, 1, 1]; roomWall = [477, 1, 1]; roomFloor = [99, 1, 1];
    }
    if (p === 200) {
      wall = [468, 1, 1]; fog = [531, 1, 1];
      ground = [33, 4, 2]; roomWall = [462, 1, 1]; roomFloor = [119, 4, 2];
    }
    if (p === 19) {
      wall = [38, 1, 1]; fog = [535, 1, 1];
      ground = [38, 1, 1]; roomWall = [38, 1, 1]; roomFloor = [38, 1, 1];
    }
    if (p === 20) {
      wall = [23, 1, 1]; fog = [533, 1, 1];
      ground = [23, 1, 1]; roomWall = [23, 1, 1]; roomFloor = [23, 1, 1];
    }
    if (p === 15) {
      wall = [468, 1, 1]; fog = [535, 1, 1];
      ground = [38, 5, 2]; roomWall = [468, 1, 1]; roomFloor = [23, 6, 8];
    }
    if (p === 16) {
      wall = [493, 1, 1]; fog = [555, 1, 1];
      ground = [102, 1, 1]; roomWall = [554, 1, 1]; roomFloor = [39, 4, 2];
    }
    if (p === 17) {
      wall = [468, 1, 1]; fog = [531, 1, 1];
      ground = [14, 1, 1]; roomWall = [468, 1, 1]; roomFloor = [37, 2, 2];
    }
    if (p === 18) {
      wall = [406, 1, 1]; fog = [531, 1, 1];
      ground = [15, 1, 1]; roomWall = [406, 1, 1]; roomFloor = [168, 1, 1];
    }
    if (id === 76) {
      if (p === 0) {
        wall = [472, 1, 1]; fog = [538, 1, 1];
        ground = [211, 1, 1]; roomWall = [472, 1, 1]; roomFloor = [100, 1, 1];
      } else {
        wall = [477, 1, 1]; fog = [530, 1, 1];
        ground = [202, 1, 1]; roomWall = [477, 1, 1]; roomFloor = [202, 2, 1];
      }
    }
    if (p === 13) { fog = [534, 1, 1]; wall = [45, 1, 1]; }
    return { wall, fog, roomWall, roomFloor, ground, doorTile };
  }

  Elona.MapTileset = { mapType, kindOf, isOpen, hiddenGround, fogTile, fogSpec, isFog, tilesetSpec, pick, FOG, HIDDEN };
  if (typeof module !== 'undefined' && module.exports) module.exports = Elona.MapTileset;
})(typeof window !== 'undefined' ? window : global);
