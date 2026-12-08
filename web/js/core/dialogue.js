'use strict';
/**
 * 固定 NPC 对话脚本解释器（core/dialogue.js）
 *
 * 【源码依据】
 *   start.hsp 367818-410727 是整份源码里最长的一段连续脚本（42,910 行），
 *   结构是「按种族 id 分派」：
 *
 *     365732  var_506(1) = 0, 1
 *     365733  if ( var_58(25, var_244) == 6 ) {                     ; role/type == 6（固定居民）
 *     365734      if ( var_244 >= 16 | var_58(27, var_244) == 1034 ) {
 *     365735          var_506(1) = var_58(27, var_244), 0           ; var_506(1) = 种族 id
 *     367818  *label_3035   var_1302 = var_506(1)
 *     367824      if ( var_1302 == 2 | var_1303 ) { ... }           ; 172 个分支，按种族分派
 *     410728  *label_3039   「…（あなたの言葉を聞いていない）」
 *
 *   所以 `var_1302 == N` 里的 N 就是**种族 id**，一个分支 = 一个固定 NPC 的整段对话/任务。
 *
 * 【为什么用「指令表 + 解释器」而不是一个分支一个函数】
 *   172 个分支 42,904 行，手写既写不完也核不准。整段编译成扁平指令表后：
 *     - 与原版 goto/gosub 一一对应，每条指令带源码行号，可逐条回溯
 *     - `var_1303` 的「本分支没写台词 → 落到下一个分支」原样保留（原版就是靠它级联）
 *     - 分支之间的 `goto *label_3036 / 3037` 只是普通跳转
 *   指令表由 tools/extract_talk_scripts.py 从 start.hsp 生成到
 *   web/data/tables/talkscripts.json。
 *
 * 【对话原语 *label_3068】
 *   var_122         要显示的台词
 *   var_484(0, i)   第 i 个选项的**返回值**
 *   var_485(0, i)   第 i 个选项的**显示文本**
 *   var_701         选项计数
 *   var_2060        1 = 允许 Esc 关闭（返回 -1）
 *   var_506         选择结果（-1 = Esc）
 *   var_134         本次是「取消」而非「选择」
 *   var_2612        1 = 取消来自对话框内部（配合 var_134 结束整段对话）
 *
 * 【本模块的调用方式】
 *   const s = Elona.Dialogue.start(g, npc);      // 建立会话
 *   let ev = s.step();                          // 跑到需要 UI 为止
 *   ev = { kind:'say'|'menu'|'end'|'blocked', text, items, allowEsc, ... }
 *   s.answer(value) / s.cancel();               // 回答后继续 step()
 * 驱动方在 web/js/view/ui.js（openNpcTalk）。
 *
 * 【0-GN / 365737-365964 `*label_3031` 的开场特殊分支】
 *   365737-365742  evid 2 / 16 → 事件对话（EventQueue 与 Scene 播放）
 *   365743-365762  睡眠（var_58(256)>60）或眩晕（var_58(251)）→ npc.talk 的状态说明
 *   365763-365775  生日（var_2613）→ 日历字段见 gene.js，专用台词随场景链处理
 *   365776-365800  主线 NPC 1015/1018/1017（状态 850/860/870、地图 76）
 *                  → story.js 的场景推进与固定 NPC 分支
 *   365801-365870  NPC 886 / 1014 的剧情分支与 var_65(568/574) 条件
 *   365871-365964  对话菜单构造（var_484/485/701/2060）→ Session.menu / step()
 *   原版 goto *label_3053~3058 的剧情块由 talkscripts.json 的分支级联承载，
 *   逐条近似口径见 docs/02 A493。
 */
(function (global) {
  const Elona = global.Elona = global.Elona || {};

  /** 标准选项文本（源 9154-9168，这里只列对话里用得到的） */
  /**
   * 标准标签文本（源码里 `mes var_354` … `mes var_363` 这种「整条台词是一个变量」）
   * 汉化：补 `ch`，与 talkscripts 的 t 对象同一形状。
   */
  const STD_LABEL = {
    354: { jp: 'どうもありがとう！', en: 'Thank you very much!', ch: '非常感谢！' },
    355: { jp: '血の気が多すぎるよ。', en: "You're way too bloodthirsty.", ch: '你也太好斗了吧。' },
    356: { jp: 'さようなら。', en: 'Bye bye.', ch: '再见。' },
    357: { jp: 'さようなら。', en: 'Bye bye.', ch: '再见。' },
    358: { jp: 'また来てね…', en: 'I wish you were still here...', ch: '下次再来啊……' },
    359: { jp: 'は？？？', en: 'What???', ch: '哈？？？' },
    360: { jp: '!?!?!?', en: '!?!?!?', ch: '！？！？！？' },
    361: { jp: '宴会だ！', en: 'Party time!', ch: '开宴会啦！' },
    362: { jp: '（続ける）', en: '(More)', ch: '（继续）' },
    363: { jp: '（お金が足りない！）', en: "(You don't have enough money!)", ch: '（钱不够！）' },
  };

  /** 纯 UI 的子程序（原版是重画 / 立绘），解释器里当空操作 */
  const UI_GOSUB = { 2104: 1, 2131: 1, 2132: 1, 3068: 1, 3069: 1, 3070: 1, 3071: 1, 3072: 1 };

  /**
   * 已用原生 JS 实现的「外部子程序」—— 不再 blocked。
   *   4274  `var_581 = N : gosub *label_4274`  把临时角色收进队伍（589937）
   *   2683  选目标窗（284006）→ Elona.Select.charaList
   *   2824  选物品窗（296163）→ Elona.Select.itemList
   * 前两个会向 UI 抛 `pick_chara` / `pick_item` 事件，玩家选完再 `answer()` 续跑。
   */
  const NATIVE_GOSUB = {
    4274: 'join', 2683: 'chara', 2824: 'item', 2707: 'npc',
    2174: 'refresh', 2235: 'parts', 2143: 'partbonus', 2147: 'clampPot',
    2911: 'relocate', 2929: 'strip', 2612: 'faith', 4352: 'hour',
    // 0-Z34：*label_2225 是负重/速度重算（216702-216732），交付物品后源码必调；
    //   此前未登记 → 伊克罗交球、凯尔交角等分支在 `gosub 2225` 处整段 blocked。
    2225: 'weight',
  };

  /**
   * 场景 / 绘制类子程序 —— 本项目没有对应渲染，直接跳过但**记账**
   * （`session.skipped` 可审计；与「静默吞掉」区分开）。
   *   2104 重画、2131/2132 立绘、2111 剧情演出（5,420 行，`var_1117` 分镜）、
   *   2130 闪屏、0069 BGM（`var_131` 曲号）、2892/2896 气泡与快捷栏、3030 表情图
   */
  const SCENE_GOSUB = {
    2104: 'redraw', 2111: 'cutscene', 2130: 'flash', 2131: 'face',
    2132: 'face', 69: 'bgm', 2892: 'balloon', 2896: 'hotbar', 3030: 'face',
    // 304411-304420：*label_2879 是「存档」子程序。在禁止存档的地图里它只
    //   会打一句「ここではセーブされない」，其余情况写存档文件 —— 两者都
    //   与对话结果无关。此前没有登记，拉谢尔（639）的委托分支在 `gosub
    //   *label_2879` 处被判 blocked，第三章「沙暴之拉谢尔」的流程直接卡死。
    2879: 'save',
  };
  /** 可以安全忽略的 map/演出指令（不影响对话结果） */
  const NOOP_OPS = {
    self: 1, buf: 1, txtef: 1, tagend: 1, invheader: 1, mreset: 0,
  };

  const MAX_STEPS = 120000;    // 死循环护栏；小妹妹奖励要遍历 1500 个物品槽

  let PROG = null;             // { entry, labels, instrs }
  let BRANCHES = null;         // [{ chain, species, line, pc, ... }]
  let BY_SPECIES = null;       // 种族 → 分支（`*label_3035` 话题链）
  let BY_SERVICE = null;       // 服务号 → 分支（`*label_3033` 服务链）
  const evCache = new Map();   // 表达式缓存

  function setTable(data) {
    if (!data) return false;
    PROG = (data.program || data);
    BRANCHES = data.branches || [];
    BY_SPECIES = new Map();
    BY_SERVICE = new Map();
    for (const b of BRANCHES) {
      if (b.chain === 'service') BY_SERVICE.set(b.species | 0, b);
      else BY_SPECIES.set(b.species | 0, b);
    }
    evCache.clear();
    return Array.isArray(PROG.instrs);
  }

  function hasScript(species) {
    return !!(BY_SPECIES && BY_SPECIES.has(species | 0));
  }

  function branchOf(species) {
    return BY_SPECIES ? (BY_SPECIES.get(species | 0) || null) : null;
  }

  /** `*label_3033` 服务链的分支（服务号 = `var_58(150)`） */
  function serviceBranchOf(svc) {
    return BY_SERVICE ? (BY_SERVICE.get(svc | 0) || null) : null;
  }

  /**
   * 0-Z94：把 HSP 的取余运算符 `\` 翻成 JS 可执行的 `IMOD(a,b)`。
   *
   * HSP 的算术语义：`/` 是**整除**，`\` 是**取余**（本作源码里从不使用 `mod`）。
   * 证据（hsp/start.hsp 19958 `cnvweight`）：
   *   `"" + abs(x) / 1000 + "." + abs(x) \ 1000 / 100`
   *   先把重量拆成「整数部分 . 百位数字」，`abs(x) / 1000` 取整数部分，
   *   `abs(x) \ 1000` 必须取后三位余数，再 `/ 100` 才是百位数字。
   *   若把 `\` 当整除，`abs(x)\1000/100` 恒为 0，重量显示会全错。
   *
   * 编译后的条件字符串是源码原文（例：`V(250 + 312) \ 2 == 0`），而 `\` 在
   * JavaScript 里不是运算符 —— `new Function` 会直接抛 SyntaxError，ev() 的
   * catch 把整条表达式降级成 0，于是**所有带 `\` 的条件恒为「否」**。
   * 受影响的条件在 talkscripts.json 里有 108 条，其中包括：
   *   · 睿智之索菲亚  `250+312 \ 2 == 0`（偶数阶段才可交付）
   *   · 奈赫尔塔多    `250+440 \ 10 == 1`（魂之限的进度个位数）
   *   · 加鲁吉姆      `250+274 \ 10 == 2`（工作阶段个位数）
   *   · 卡娜维珈      `250+377 \ 3 == 0`（音乐会完成的轮次）
   *
   * 这里按「紧邻的左操作数（含函数名与配对括号） \ 右操作数」反复替换，
   * 直到表达式里没有 `\`。HSP 的 `\` 与 `*` `/` 同优先级、高于加减，
   * 与这种取「最近一个初等项」的做法一致。
   */
  function fixMod(src) {
    let s = String(src);
    if (s.indexOf('\\') < 0) return s;
    const isWord = (ch) => /[A-Za-z0-9_.]/.test(ch);
    for (let guard = 0; guard < 64 && s.indexOf('\\') >= 0; guard++) {
      const idx = s.indexOf('\\');
      // ---- 左操作数 ----
      let i = idx - 1;
      while (i >= 0 && s[i] === ' ') i--;
      if (i < 0) break;
      let leftStart;
      if (s[i] === ')') {
        let depth = 0, j = i;
        for (; j >= 0; j--) {
          if (s[j] === ')') depth++;
          else if (s[j] === '(') { depth--; if (depth === 0) break; }
        }
        let k = j - 1;
        while (k >= 0 && isWord(s[k])) k--;
        leftStart = k + 1;
      } else {
        let k = i;
        while (k >= 0 && isWord(s[k])) k--;
        leftStart = k + 1;
      }
      const left = s.slice(leftStart, i + 1);
      // ---- 右操作数 ----
      let j2 = idx + 1;
      while (j2 < s.length && s[j2] === ' ') j2++;
      let end;
      if (s[j2] === '(') {
        let depth = 0, k2 = j2;
        for (; k2 < s.length; k2++) {
          if (s[k2] === '(') depth++;
          else if (s[k2] === ')') { depth--; if (depth === 0) break; }
        }
        end = k2 + 1;
      } else {
        let k2 = j2;
        while (k2 < s.length && isWord(s[k2])) k2++;
        end = k2;
      }
      const right = s.slice(j2, end);
      if (!left || !right) break;
      s = s.slice(0, leftStart) + 'IMOD(' + left + ',' + right + ')' + s.slice(end);
    }
    return s;
  }

  /** 表达式求值：new Function 里是 sloppy 模式，所以可以用 with */
  function ev(js, S) {
    const fixed = fixMod(js);
    let fn = evCache.get(fixed);
    if (!fn) {
      try {
        fn = new Function('S', 'with (S) { return (' + fixed + '); }');
      } catch (e) {
        fn = () => 0;
      }
      evCache.set(fixed, fn);
    }
    try { return fn(S); } catch (e) { return 0; }
  }

  /**
   * 0-Z34：按顶层逗号切分表达式（`repeat VX(696), VX(695)` = 次数, 起始）。
   *   括号内的逗号不切。
   */
  function splitTopArgs(src) {
    const s = String(src || '');
    const out = [];
    let depth = 0, cur = '';
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch === '(' || ch === '[') depth++;
      else if (ch === ')' || ch === ']') depth--;
      if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
      cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }

  /**
   * 取双语文本 → 单语，并替换 `{i}` 占位符（占位符来自编译期的拼接表达式）。
   *
   * 汉化：talkscripts.json 的 `t` 对象里，`ch` 与 `jp`/`en` 同层级（`{jp, en, ch}`）。
   *   日文档（lang !== 'en'）读 `ch`，缺译回退 `jp` → `en`；
   *   英文档仍优先 `en`，缺译回退 `ch` → `jp`。
   * @param {object} [S] 求值作用域（缺失时占位符原样保留）
   */
  /**
   * 0-HY：`var_126(n)` 是**当前地图头**（core/map.js 的 `map.header`，100 个 int）。
   *
   * 指令表里有三条访问路径，必须同源，否则「写进去」和「读出来」不是一块内存：
   *   - 条件保留原文 `var_126(27) != 1000`  → scope.var_126
   *   - 表达式编译成 `VXA(126, 30)`         → scope.VXA
   *   - 赋值 `var_126(27) = 1000`           → lseta（n=126, i=27）；`+=` 则落到 raw
   * 街长 74 的政策效果（发言力 26 / 维持费 27·30 / 观光收入 25 / 预算 32）全靠它。
   */
  function hdrRead(g, i) {
    const h = (g && g.map && g.map.header) || null;
    return h ? (h[i | 0] | 0) : 0;
  }
  function hdrWrite(g, i, v) {
    const h = (g && g.map && g.map.header) || null;
    if (h) h[i | 0] = v | 0;
    return v | 0;
  }

  function pick(t, lang, S) {
    if (!t) return '';
    if (typeof t === 'string') return t;
    let str = (lang === 'en') ? (t.en || t.ch || t.jp || '') : (t.ch || t.jp || t.en || '');
    // 整条台词就是一个变量名（`mes var_362`）→ 查标准标签表（var_354..var_363）
    const std = /^var_(\d+)$/.exec(str);
    if (std && STD_LABEL[std[1] | 0]) return pick(STD_LABEL[std[1] | 0], lang, S);
    if (t.a && t.a.length && S) {
      str = str.replace(/\{(\d+)\}/g, (m, k) => {
        const ex = t.a[k | 0];
        if (ex === undefined) return '';
        // 0-HY：`_da(3)` / `_yo(3)` 这些是日文句末助词（だよ/だな…），
        //   中文里没有对应成分，求值会得到 0 并显示成「每次收300gold0。」。
        //   汉化串里它们就是 `{0}` 占位，这里直接吞掉。
        if (/^_[a-z]+\(\s*\d*\s*\)$/i.test(String(ex).trim())) return '';
        const v = ev(ex, S);
        return (v === undefined || v === null) ? '' : String(v);
      });
    }
    // A820：源码 var_390 = " gold"（9447/9451/9454），是货币单位后缀。
    // 提取器把这种裸 `var_NNNN` 当标准选项文本引用留下字面量，但 STD_LABEL 只到 363，
    // 于是菜单显示成「投资50规模（{0}var_390）」。这里按源码内联成对应语言的货币单位。
    if (str.indexOf('var_390') >= 0) {
      str = str.replace(/var_390/g, (lang === 'en') ? ' gold' : '金币');
    }
    return str;
  }

  /** `calcobjlv`（26093-26116）：生成等级。0 → 取当前地图等级 `var_65(22)` */
  function calcObjLv(g, lv) {
    const rnd = (n) => ((g && g.rng && g.rng.rnd) ? (g.rng.rnd(n) | 0) : 0);
    let v = lv <= 0 ? ((g && g.getV65) ? (g.getV65(22) | 0) : 1) : lv;
    if (g && g.getV65 && (g.getV65(20) | 0) === 30) v = 1;      // 26100：特定地图恒为 1 级
    for (let cnt = 1; cnt <= 3; cnt++) {                       // 26103：repeat 3,1
      const r = rnd(30 + cnt * 5) % Math.max(1, 30 + cnt * 5);
      if (r === 0) { v += rnd(10 * cnt) % Math.max(1, 10 * cnt); continue; }
      break;
    }
    if (lv <= 3) {                                             // 26111
      const r = rnd(4) % 4;
      if (r !== 0) v = (rnd(3) % 3) + 1;
    }
    return v;
  }

  /** `calcfixlv`（26117-26147）：生成品质 1..5（0 → 基准 2） */
  function calcFixLv(g, q) {
    const rnd = (n) => ((g && g.rng && g.rng.rnd) ? (g.rng.rnd(n) | 0) : 0);
    let v = q === 0 ? 2 : q;
    for (let cnt = 1; cnt <= 3; cnt++) {                       // 26124：repeat 3,1
      const r = rnd(30 + cnt * 5) % Math.max(1, 30 + cnt * 5);
      if (r === 0) { v++; continue; }
      if (r < 3) { v--; continue; }
      break;
    }
    if (v === 2 && (rnd(6) % 6) === 0) v++;                    // 26136
    if (v < 1) v = 1;
    if (v > 5) v = 5;
    return v;
  }

  /** `var_726(0..8)` 的神名（源码 272105-272115） */
  const GOD_NAMES = [
    { jp: '無のエイス', en: 'Eyth of Infidel', ch: '无之艾斯' },
    { jp: '機械のマニ', en: 'Mani of Machine', ch: '机械之马尼' },
    { jp: '風のルルウィ', en: 'Lulwy of Wind', ch: '风之露露薇' },
    { jp: '元素のイツパロトル', en: 'Itzpalt of Element', ch: '元素之伊兹帕罗特尔' },
    { jp: '幸運のエヘカトル', en: 'Ehekatl of Luck', ch: '幸运之艾赫卡托尔' },
    { jp: '地のオパートス', en: 'Opatos of Earth', ch: '大地之奥帕托斯' },
    { jp: '癒しのジュア', en: 'Jure of Healing', ch: '治愈之茱亚' },
    { jp: '収穫のクミロミ', en: 'Kumiromi of Harvest', ch: '收获之库米罗米' },
    { jp: '富のヤカテクト', en: 'Yacatect of Wealth', ch: '财富之雅卡泰克特' },
  ];
  function godName(id, lang) {
    const g = GOD_NAMES[id | 0];
    if (!g) return 'g' + (id | 0);
    // 汉化：非英文档读 ch，缺译回退 jp
    return (lang === 'en') ? (g.en || g.ch || g.jp) : (g.ch || g.jp || g.en);
  }

  /**
   * `*label_2929`（309872-310xxx）的入口段：让两人进入「交尾中」状态。
   *   已在进行 → 只给一句台词并收尾；
   *   未开始 → `var_58(140)=11`、`var_58(141)=25+rnd(10)`、互相记 `var_58(152)`。
   * 后续的多回合演出与结算（rowact 推进）没有移植，见差异表 A361。
   */
  function stripStart(g, p, t) {
    if (!p || !t) return { ok: false, reason: 'no-target' };
    if ((p.get(140) | 0) === 0) {
      const dur = 25 + ((g && g.rng) ? (g.rng.rnd(10) | 0) : 0);
      p.set(140, 11);
      p.set(141, dur);
      p.set(152, t.index | 0);                       // 309876
      t.set(140, 11);
      t.set(141, dur * 2);                           // 309877
      t.set(152, (p.index | 0) + 10000);             // 309878
      return { ok: true, started: true, dur };
    }
    return { ok: false, reason: 'in-progress' };
  }

  /** 选项文本：可能是 lang()、标准标签的变量名、或 NPC 名字表达式 */
  function labelText(t, S, lang) {
    if (!t) return '';
    let s = pick(t, lang);
    let m = /^var_(\d+)$/.exec(s);
    if (m) {
      const std = STD_LABEL[m[1] | 0];
      return std ? pick(std, lang) : `(var_${m[1]})`;
    }
    m = /^var_63\(0,\s*var_244\)$/.exec(s);
    if (m) return S.nameOf();
    if (s.indexOf('var_') === 0) {
      // 其它表达式形态：尽力求值
      const v = ev(s, S);
      return (typeof v === 'string' && v) ? v : s;
    }
    return s;
  }

  // ======================================================================
  // 会话
  // ======================================================================
  class Session {
    constructor(g, npc, opts) {
      opts = opts || {};
      this.g = g;
      this.npc = npc;
      this.lang = opts.lang || 'en';
      this.player = opts.player || (g && g.player) || null;
      this.target = opts.target || null;      // var_581 / var_579 对应的「临时角色」「物品」
      this.chain = opts.chain === 'service' ? 'service' : 'topic';
      // 服务链从 `*label_3033` 进入（366000），由脚本自己把
      // `var_1302 = var_58(150, var_244)` 读出来再分派
      this.pc = PROG
        ? (this.chain === 'service'
          ? ((PROG.labels && PROG.labels['3033'] !== undefined) ? (PROG.labels['3033'] | 0) : PROG.entry)
          : PROG.entry)
        : 0;
      // 分派变量：话题链按种族（var_58(27)），服务链按服务号（var_58(150)）
      this.var1302 = npc
        ? ((this.chain === 'service' ? (npc.get(150) | 0) : (npc.get(27) | 0)))
        : 0;
      this.var1303 = 0;
      this.var506 = 0;
      this.var701 = 0;
      this.var134 = 0;
      this.var2612 = 0;
      this.var2060 = 0;
      this.var244 = npc;
      this.menu = [];
      this.text = { jp: '', en: '', ch: '' };
      this.textEffect = 0;               // HSP txtef 当前颜色（8011-8018）
      this.loops = [];
      this.ret = [];             // call/ret 返回地址栈
      this.levels = [];      // flt 设定的下一件物品等级
      this.ended = false;
      this.blocked = null;
      this.pending = null;         // 等待玩家在 pick_chara / pick_item 里选
      this.tempInv = null;         // begintempinv 的临时容器（谜之科学家小妹妹报酬）
      this.var579Item = null;      // 临时容器里选中的物品（iset tgt:'sel' 用）
      this.lastJoin = null;        // 4274 的结果（测试用）
      this.startWorld = (g && g.getV65) ? (g.getV65(850) | 0) : 0;
      this.worldChanged = 0;       // A49：对话结束时 var_65(850) 相对开场的变化
      // 0-Z35：对话结束后触发的切图请求（var_2208 = 1 → *label_2459）
      this.mapTransition = null;
      this.steps = 0;
      this.log = [];
      this.trace = opts.trace ? [] : null;   // 调试用：记录走过的 pc
      this.S = this.makeScope();
    }

    makeScope() {
      const self = this;
      const g = this.g;
      const VX = Object.create(null);
      const VXA = Object.create(null);
      // 0-HM：源码的常量槽 var_1606 / var_1607（上下楼梯的图块 id，227333-227334）。
      //   Vernis 的シーナ支线用 `featset 48, 5, VX(1606), 11, 4` 在城镇里开入口
      //   （talkscripts 368673），此前 VX 全为 0 → 写进格子的是空图块，入口看不见。
      VX[1606] = 231;
      VX[1607] = 232;
      // D-014：var_1290 / var_1853 是「魂之限」（地图 74）的剧情变量。
      //   原版是全局数组，对话脚本用 `var_1290 = …` / `var_1853 = …` 直接写；
      //   本项目对话变量默认只在会话内（VX），导致 storymap.stairLeaveAlly
      //   （344604-344613）永远读不到。这里把这两个槽同步到 g，离层判定即可生效。
      for (const [key, field] of [[1290, 'var1290'], [1853, 'var1853'],
        [2405, 'anniversaryTalk']]) {
        // 跨会话：脚本再次对话时要接着上一次的进度（1034 的 2→3→4→5、637 领奖）。
        let val = (g && (g[field] | 0)) || 0;
        Object.defineProperty(VX, key, {
          enumerable: true, configurable: true,
          get: () => val,
          set: (nv) => { val = nv | 0; if (g) g[field] = val; },
        });
      }
      const rnd = (n) => ((g && g.rng) ? g.rng.rnd(n) : Math.floor(Math.random() * Math.max(1, n | 0)));

      // ---- 0-Z34：源码 #defcfunc 需要的局部工具 ----
      const idiv = (a, b) => { const d = (b | 0) || 1; return Math.trunc((a | 0) / d); };
      const limit = (v, a, b) => Math.max(a, Math.min(b, v));
      const charaAt = (i) => (g && g.charas ? (g.charas[i | 0] || null) : null);
      const skillOf = (i, n) => {
        const c = charaAt(i);
        return (c && c.get) ? (c.get(60 + (n | 0)) | 0) : 0;
      };

      const scope = {
        // ---- 跨模块访问器 ----
        V: (n) => (g && g.getV65 ? (g.getV65(n | 0) | 0) : 0),
        // raw 指令里保留源码写法 `var_65(12) + cnt`（378934 的小妹妹奖励种子）
        var_65: (n) => (g && g.getV65 ? (g.getV65(n | 0) | 0) : 0),
        /**
         * 0-HY：`var_126(n)` = 当前地图头（见上面的 hdrRead）。
         *   源码里 381451-381493（街长的 27/26/32 判定）与 4220xx（74 的政策菜单）
         *   都读它；此前 scope 里没有这个名字，条件一律算成 0，分支恒走「否」。
         */
        var_126: (n) => hdrRead(g, n),
        F: (n) => (self.var244 ? (self.var244.get(n | 0) | 0) : 0),
        // 通用带下标访问：CF(下标, 字段) / CN(下标, 名字槽) / CI(背包槽, 字段)
        CF: (i, n) => {
          const c = (g && g.charas) ? g.charas[i | 0] : null;
          return (c && c.get) ? (c.get(n | 0) | 0) : 0;
        },
        CN: (i, n) => {
          const c = (g && g.charas) ? g.charas[i | 0] : null;
          if (!c) return '';
          return (n | 0) === 0 ? (c.name || '') : '';
        },
        CI: (i, n) => {
          const it = self.itemAt(i | 0);
          return it ? (it.f[n | 0] | 0) : 0;
        },
        F581: (n) => {
          const c = self.target || (self.g && self.g.charas && self._VX
            ? self.g.charas[self._VX[581] | 0] : null);
          return (c && c.get) ? (c.get(n | 0) | 0) : 0;
        },
        P: (n) => (self.player ? (self.player.get(n | 0) | 0) : 0),
        GP: (n) => {
          if (!self.player) return '';
          return (n | 0) === 0 ? (self.player.name || '') : '';
        },
        I: (n) => {
          const it = self.item;
          return it ? (it.f[n | 0] | 0) : 0;
        },
        G: (n) => {
          const c = self.var244;
          if (!c) return '';
          if ((n | 0) === 0) return c.name || '';
          return '';
        },
        CB: (n) => (self.var244 && Elona.Status && Elona.Status.cbit
          ? (Elona.Status.cbit(self.var244, n | 0) | 0) : 0),
        /** 对任意角色取 cbit（findallyguard / get_freeally 需要） */
        CB2: (n, c) => ((c || self.var244) && Elona.Status && Elona.Status.cbit
          ? (Elona.Status.cbit(c || self.var244, n | 0) | 0) : 0),
        SK: (n) => (self.var244 && self.var244.get ? (self.var244.get(60 + (n | 0)) | 0) : 0),
        SKI: (a, n) => (self.var244 && self.var244.get ? (self.var244.get(60 + (n | 0)) | 0) : 0),
        VX: (n) => (VX[n | 0] | 0),
        VXA: (n, i, j) => {
          if ((n | 0) === 126) return hdrRead(g, i);
          // var_515(0, speciesId)：怪物卡片图鉴计数（西祖鲁支线 405330）
          if ((n | 0) === 515 && j !== undefined) {
            if ((i | 0) === 0) {
              const deck = g && g.cardDeck;
              return (deck && deck[j | 0]) ? (deck[j | 0] | 0) : 0;
            }
            return (VXA[(515 * 1000 + (i | 0)) * 1000 + (j | 0)] | 0);
          }
          // var_498(0, itemId)：已鉴定过的物品编号表（item.js 的 ItemDB.known）。
          // 谜之科学家报酬（378936）遍历全物品表，只有鉴定过的才生成。
          if ((n | 0) === 498 && j !== undefined) {
            if ((i | 0) === 0) {
              const known = Elona.ItemDB && Elona.ItemDB.known;
              return (known && known[j | 0]) ? 1 : 0;
            }
            return (VXA[(498 * 1000 + (i | 0)) * 1000 + (j | 0)] | 0);
          }
          // var_82(skill, chara) —— 全局角色技能数组。源码第二下标是**角色编号**
          //   （var_82(17, var_581) 皇女魅力判定、var_82(158, var244) 等共 7 处）。
          //   此前统一按局部数组 VXA[82*1000+skill] 读取、丢掉 chara 下标，导致
          //   魅力/技能门槛恒为 0：皇女交付永远走「不细工」分支，任务无法推进。
          if ((n | 0) === 82 && j !== undefined) {
            const c = (g && g.charas) ? g.charas[j | 0] : null;
            if (c && typeof c.skill === 'function') return (c.skill(i | 0) | 0);
            return 0;
          }
          return (VXA[(n | 0) * 1000 + (i | 0)] | 0);
        },
        // ---- 具名局部量 ----
        var1302: this.var1302,
        var1303: 0,
        var506: 0,
        var701: 0,
        var244: this.npc,
        var579: 0,
        var581: 0,
        var134: 0,
        var2612: 0,
        var2060: 0,
        stat: 0,
        cnt: 0,
        servant: 0,
        // ---- 常用函数 ----
        rnd,
        limit: (v, a, b) => Math.max(a, Math.min(b, v)),
        // 0-Z94：HSP 取余 `\`（见 fixMod）。HSP 与 C 一样，余数符号随被除数，
        //   与 JS 的 `%` 一致。
        IMOD: (a, b) => { const d = (b | 0) || 1; return (a | 0) % d; },
        sqrt: (v) => Math.sqrt(v),
        int: (v) => Math.trunc(v),
        evid: () => (Elona.Event && Elona.Event.evid ? Elona.Event.evid(g) : 0),
        refchara: (id, f) => (Elona.ItemDB && Elona.ItemDB.ref ? (Elona.ItemDB.ref(id, f) | 0) : 0),
        refitem: (id, f) => (Elona.ItemDB && Elona.ItemDB.ref ? (Elona.ItemDB.ref(id, f) | 0) : 0),
        name: (i) => (self.var244 ? (self.var244.name || '') : ''),
        he: () => (self.var244 ? (self.var244.name || '') : ''),
        nameOf: () => (self.var244 ? (self.var244.name || '') : ''),
        flag: (n) => (g && g.getV65 ? (g.getV65(n | 0) | 0) : 0),
        cbit: (n) => scope.CB(n),
        ibit: (n) => (self.item && Elona.ItemDB && Elona.ItemDB.ibit
          ? (Elona.ItemDB.ibit(n | 0, self.item) | 0) : 0),
        // ---- 源码 #defcfunc 的直接移植（0-Z34）----
        //   这些此前全是恒 0 的桩，导致「交付同伴 / 交付物品 / 购买」类支线
        //   永远走不通（例如米娅的梦要 findally(246) 找银猫、伊克罗要买 5 个球）。
        /** 193271 findally：0..15 号里状态 1 且种族 id 匹配的同伴 */
        findally: (id) => {
          for (let i = 0; i < 16; i++) {
            const c = charaAt(i);
            if (!c || !c.get || (c.get(0) | 0) !== 1) continue;
            if ((c.get(27) | 0) === (id | 0)) return i;
          }
          return -1;
        },
        /** 193256 findallyguard：同上，且带 cbit 971（守卫标记） */
        findallyguard: (id) => {
          for (let i = 0; i < 16; i++) {
            const c = charaAt(i);
            if (!c || !c.get || (c.get(0) | 0) !== 1) continue;
            if (!scope.CB2(971, c)) continue;
            if ((c.get(27) | 0) === (id | 0)) return i;
          }
          return -1;
        },
        /** 194227 get_freeally：找一个空的同伴槽（15 个以内） */
        get_freeally: () => {
          let slot = 0;
          const lim = limit(idiv((skillOf(0, 17) | 0), 5) + 1, 2, 15);
          for (let i = 1; i < lim; i++) {
            const c = charaAt(i);
            if (!c || !c.get || (c.get(0) | 0) === 0) { slot = i; break; }
          }
          let used = 0;
          for (let i = 0; i < 245; i++) {
            const c = charaAt(i);
            if (!c || !c.get || (c.get(0) | 0) !== 1 || i === 0) continue;
            if (i < 16) used++;
            const id = c.get(27) | 0;
            if (id === 447 || id === 21 || id === 100 || id === 150 || id === 47
              || id === 578 || id === 416 || id === 579) {
              if (!scope.CB2(960, c) && scope.CB2(992, c)) used++;
            }
          }
          if (used >= 15) slot = 0;
          return slot;
        },
        /** 193167 findchara：57..244 号里状态 1/2 且种族 id 匹配的角色 */
        findchara: (id) => {
          for (let i = 57; i < 245; i++) {
            const c = charaAt(i);
            if (!c || !c.get) continue;
            const st = c.get(0) | 0;
            if (st !== 1 && st !== 2) continue;
            if ((c.get(27) | 0) === (id | 0)) return i;
          }
          return 0;
        },
        /** 31560 dist：欧氏距离取整 */
        dist: (x1, y1, x2, y2) => {
          const dx = (x1 | 0) - (x2 | 0), dy = (y1 | 0) - (y2 | 0);
          return Math.trunc(Math.sqrt(dx * dx + dy * dy));
        },
        /** fov_los(x1,y1,x2,y2)：有视线 1 / 被挡 0 */
        fov_los: (x1, y1, x2, y2) => {
          const los = Elona.Spell && Elona.Spell.fovLos;
          if (!los) return 1;
          try { return los(g, x1, y1, x2, y2) ? 1 : 0; } catch (e) { return 1; }
        },
        /** instr(s, start, needle)：从 start 起找子串，找不到 -1 */
        instr: (s, start, needle) => String(s === undefined || s === null ? '' : s)
          .indexOf(String(needle === undefined ? '' : needle), start | 0),
        /** strmid(s, start, len) */
        strmid: (s, start, len) => {
          const t = String(s === undefined || s === null ? '' : s);
          const a = start | 0;
          return len === undefined ? t.slice(a) : t.substr(a, len | 0);
        },
        strlen: (s) => (typeof s === 'string' ? s.length : String(s === undefined ? '' : s).length),
        /**
         * 214425 calcinvestvalueg：公会投资额（376438）。
         * 源码里该函数只服务于「投資 50」菜单项；非公会会长对话时退回展示物品买价。
         */
        calcinvestvalueg: () => {
          const sp = (self.npc && self.npc.get) ? (self.npc.get(27) | 0) : 0;
          if (Elona.Guild && (sp === 288 || sp === 291 || sp === 292)) {
            return Elona.Guild.investCost(g) | 0;
          }
          const it = self.item;
          if (!it) return 0;
          if (Elona.Shop && Elona.Shop.unitPrice) {
            try { return Elona.Shop.unitPrice(g, it, 0) | 0; } catch (e) { /* fallthrough */ }
          }
          return (Elona.ItemDB && Elona.ItemDB.value ? Elona.ItemDB.value(it) | 0 : 0);
        },
        /** 319-333 ranktitle(cat)：var_65(cat+120)/100 → var_66 称号（公会 cat=8） */
        ranktitle: (cat) => {
          if (!Elona.Rank || !Elona.Rank.title) return '';
          try {
            return Elona.Rank.title(g, cat | 0, self.lang === 'jp' ? 'jp' : 'ch') || '';
          } catch (e) { return ''; }
        },
        /** 364-375 guildname：var_65(263/264/265) → 公会名 */
        guildname: () => (Elona.Guild
          ? Elona.Guild.name(g, undefined, self.lang === 'jp' ? 'jp' : 'ch') : ''),
        calcobjlv: () => 1,
        calcfixlv: (q) => calcFixLv(g, q === undefined ? 2 : (q | 0)),
        sorg: (n) => (self.var244 && self.var244.get ? (self.var244.get(60 + (n | 0)) | 0) : 0),
        lang: (jp, en) => (self.lang === 'jp' ? jp : en),
      };
      // 数组槽的写入走 setter
      Object.defineProperty(scope, '_setVX', {
        value: (n, v) => { VX[n | 0] = v | 0; }, enumerable: false,
      });
      this._VX = VX;
      this._VXA = VXA;
      this._scope = scope;

      // Proxy：未知标识符 → 0（并记录一次），避免一个生僻字段就整段崩掉
      this.missing = new Set();
      return new Proxy(scope, {
        has: () => true,
        get(t, p) {
          if (p in t) return t[p];
          if (p === Symbol.unscopables) return undefined;
          if (typeof p === 'string') {
            if (p in global) return global[p];
            if (!self.missing.has(p)) self.missing.add(p);
          }
          return 0;
        },
        set(t, p, v) { t[p] = v; return true; },
      });
    }

    get item() {
      if (this.var579Item) return this.var579Item;
      return this.itemAt(this._VX[579] | 0);
    }

    /** 背包第 i 格（i < 0 时返回 null） */
    itemAt(i) {
      const p = this.player;
      const inv = (p && p.inv) || [];
      return i >= 0 ? (inv[i | 0] || null) : null;
    }

    /**
     * 角色槽 n 指向的角色（0-HY）。
     *   0   → 玩家；244 → 对话对象；其余按 `_VX[n]` 到 g.charas 里取
     *   （var_581 的「临时角色」优先用 opts.target，与 scope.F581 一致）
     */
    charaOf(n) {
      const k = n | 0;
      if (k === 0) return this.player;
      if (k === 244) return this.var244;
      if (k === 581 && this.target) return this.target;
      const VX = this._VX || {};
      const idx = VX[k] | 0;
      const list = (this.g && this.g.charas) || [];
      return list[idx] || null;
    }

    /** 同步局部量到 scope（进入每条指令前调用） */
    syncScope() {
      const s = this._scope;
      s.var1302 = this.var1302;
      s.var1303 = this.var1303;
      s.var506 = this.var506;
      s.var701 = this.var701;
      s.var244 = this.var244;
      s.var134 = this.var134;
      s.var2612 = this.var2612;
      s.var2060 = this.var2060;
      // 579 / 581 是「选中的物品 / 临时角色」—— 归一化到通用槽，读写都走 VX
      s.var579 = this._VX[579] | 0;
      s.var581 = this._VX[581] | 0;
      // 0-Z34：`repeat n, start` 的 cnt 从 start 起算（源码 repeat var_696, var_695）
      const fr = this.loops[this.loops.length - 1];
      s.cnt = fr ? ((fr.start | 0) + fr.i) : 0;
    }

    /** 把 scope 上的局部量拉回会话（指令可能改了它们） */
    pullScope() {
      const s = this._scope;
      this.var1303 = s.var1303 | 0;
      this.var506 = s.var506 | 0;
      this.var701 = s.var701 | 0;
      this.var134 = s.var134 | 0;
      this.var2612 = s.var2612 | 0;
      this.var2060 = s.var2060 | 0;
      this._VX[579] = s.var579 | 0;
      this._VX[581] = s.var581 | 0;
      if (s.var244) this.var244 = s.var244;
    }

    /** 读 / 写通用槽 var_N */
    vx(n) { return this._VX[n | 0] | 0; }
    setVx(n, v) {
      this._VX[n | 0] = v | 0;
      if (n === 579) this._scope.var579 = v | 0;
      if (n === 581) this._scope.var581 = v | 0;
    }
    /** gosub 的返回值 —— 源码里的 `stat` */
    setStat(v) { this._scope.stat = v | 0; }

    /**
     * 三个「外部子程序」的原生实现。
     * @returns {null|object}  null = 已就地完成；否则返回给 UI 的事件（pick_chara / pick_item / blocked）
     */
    nativeGosub(L, d) {
      const g = this.g;
      const kind = NATIVE_GOSUB[L];
      const lang = this.lang;
      const CF = Elona.CharaFactory;

      // ---- 角色派生值刷新（*label_2174，213373-219675）----
      if (kind === 'refresh') {
        const idx = this.vx(691);
        const c = (g && g.charas) ? g.charas[idx] : null;
        if (c && CF && CF.refresh) { try { CF.refresh(g, c); } catch (e) { this.noteSkip(L); } }
        return null;
      }
      // ---- 部位清单写入（*label_2235，219133-219190）----
      if (kind === 'parts') {
        const idx = this.vx(581);
        const c = (g && g.charas) ? g.charas[idx] : null;
        // var_121(1) 是部位清单字符串（"頭|体|背|…"），由 buf 指令写入 this.buf1
        const txt = this.buf1 || '';
        if (c && Elona.CharaParts && Elona.CharaParts.apply) {
          this.partCount = Elona.CharaParts.apply(c, txt);
        }
        return null;
      }
      // ---- 部位数 → var_58(68)（*label_2143）----
      if (kind === 'partbonus') {
        const idx = this.vx(691);
        const c = (g && g.charas) ? g.charas[idx] : null;
        if (!c) return null;
        let n = 0;
        for (let i = 100; i < 130; i++) if ((c.get(i) | 0) !== 0) n++;
        c.set(68, n > 13 ? Math.max(0, Math.min(50, (n - 13) * 5)) : 0);
        return null;
      }
      // ---- 技能潜力上限（*label_2147）----
      if (kind === 'clampPot') {
        const idx = this.vx(691);
        const c = (g && g.charas) ? g.charas[idx] : null;
        if (!c) return null;
        c.potential = c.potential || {};
        const cap = (sk, hi) => {
          const v = c.potential[sk] | 0;
          if (v > hi) c.potential[sk] = Math.max(hi, Math.min(1000 * 1000000, Math.trunc(v / 2)));
        };
        for (let a = 10; a < 20; a++) cap(a, 1000 * (a === 18 ? 50000 : 20000));
        for (let a = 100; a < 112; a++) cap(a, 1000 * 20000);
        for (let a = 150; a < 191; a++) cap(a, 1000 * 20000);
        for (let a = 300; a < 302; a++) cap(a, 1000 * 20000);
        return null;
      }
      // ---- 负重 / 重量等级重算（*label_2225，216702-216732）----
      if (kind === 'weight') {
        const p = this.player;
        if (p && Elona.Feat && Elona.Feat.applyWeight) {
          try { Elona.Feat.applyWeight(p, g); } catch (e) { this.noteSkip(L); }
        }
        return null;
      }
      // ---- 角色落点搬移（*label_2911）----
      if (kind === 'relocate') {
        const idx = this.vx(243);
        const c = (g && g.charas) ? g.charas[idx] : null;
        if (!c) return null;
        const nx = c.get(3), ny = c.get(4);      // 306059-306060
        if (nx || ny) {
          c.x = nx | 0; c.y = ny | 0;
          c.set(1, nx); c.set(2, ny);
          if (idx === 0 && g.getV65 && (g.getV65(183) | 0)) {
            const f = g.charas[g.getV65(183) | 0];      // 306062-306066：跟随者同步
            if (f) { f.x = nx | 0; f.y = ny | 0; f.set(1, nx); f.set(2, ny); }
          }
          if (g.syncCharaCells) g.syncCharaCells();
        }
        return null;
      }
      // ---- 交尾状态机（*label_2929 / 309872 起）----
      if (kind === 'strip') {
        const p = this.player;
        const t = this.var244;
        this.stripResult = stripStart(g, p, t);
        return null;
      }
      // ---- 改宗（*label_2612，272612 起）----
      if (kind === 'faith') {
        const p = this.player;
        if (p && g && g.setV65) {
          g.setV65(282, (g.getV65(282) | 0) + 1);      // var_65(250+32)++
          p.set(62, 0);                                 // 272614
          p.set(63, 500);                               // 272615
          g.setV65(807, 0);
          g.setV65(549, 1);                             // var_65(250+299) = 1
        }
        const god = p ? (p.get(61) | 0) : 0;
        const name = godName(god, lang);
        this.pushLog(god === 0
          ? pick({ jp: 'あなたは今や無信仰者だ。', en: 'You are an unbeliever now.',
            ch: '你现在已成为无信仰者。' }, lang)
          : pick({ jp: 'あなたは今や' + name + 'の信者だ！', en: 'You become a follower of ' + name + '!',
            ch: '你现在已成为' + name + '的信徒！' }, lang));
        return null;
      }
      // ---- 时间推进（*label_4352 = Advance_hour）----
      if (kind === 'hour') {
        // 脚本自己已经写了 `var_65(13) += 2`；这里只跑整点结算（跨 24 点时自动进位）
        if (g && g.advanceHours) { try { g.advanceHours(0); } catch (e) { this.noteSkip(L); } }
        return null;
      }
      if (kind === 'join') {
        // 589937-590180：var_581 指向的角色入队；队伍满则该角色消失并提示
        const idx = this.vx(581);
        const c = (g && g.charas) ? g.charas[idx] : null;
        let r = null;
        if (Elona.Party && Elona.Party.joinChara) {
          try { r = Elona.Party.joinChara(g, c); } catch (e) { r = null; }
        }
        if (r && r.message) this.pushLog(r.message);
        // 0-Z9z：入队后角色被搬到同伴槽（1..15），var_581 必须跟着改。
        //   源码 *label_4274 的 get_freeally 内部会重写 var_581；
        //   旧友的重逢 397576-397578 紧接着 `cbitmod 971, var_581, 1`
        //   与 `var_691 = var_581`，用旧槽号会打空、refresh 到别人身上。
        if (r && r.ok && r.slot) {
          this._VX[581] = r.slot | 0;
          this._scope.var581 = r.slot | 0;
        }
        this.lastJoin = r;
        this.setStat(r && r.ok ? 1 : 0);
        return null;
      }
      if (kind === 'chara') {
        // 284006：按 var_1790 组列表；var_581 / var_244 参与排除
        const mode = this.vx(1790);
        const list = (Elona.Select && Elona.Select.charaList)
          ? Elona.Select.charaList(g, mode, {
            npc: this.var244,
            var581: this.vx(581),
            roomKind: this.roomKindOf(g),
            var2193: this.vx(2193),
            mapId: (g && g.map) ? (g.map.id | 0) : 0,
          })
          : [];
        const prompt = (Elona.Select && Elona.Select.charaPrompt)
          ? pick(Elona.Select.charaPrompt(mode, {
            roomKind: this.roomKindOf(g), var2193: this.vx(2193),
            mapId: (g && g.map) ? (g.map.id | 0) : 0,
          }), lang)
          : 'Who?';
        this.pending = {
          kind: 'chara', label: L, list, mode,
          evt: {
            kind: 'pick_chara', mode, label: L, line: d && d.l,
            text: prompt, items: list.map((e) => ({ v: e.v, label: e.label })),
            empty: list.length === 0,
          },
        };
        return this.pending.evt;
      }
      if (kind === 'npc') {
        // 286511 起的「NPC 一覧 / 雇用」选择窗
        const mode = this.vx(1790);
        const list = (Elona.Select && Elona.Select.npcList)
          ? Elona.Select.npcList(g, mode, {
            var581: this.vx(581),
            mapId: (g && g.getV65) ? (g.getV65(20) | 0) : 0,
            player: this.player,
          })
          : [];
        const prompt = pick({ jp: 'どのNPCを選ぶ？', en: 'Select NPC?', ch: '要选择哪个NPC？' }, lang);
        this.pending = {
          kind: 'chara', label: L, list, mode,
          evt: {
            kind: 'pick_chara', mode, label: L, line: d && d.l, kindOf: 'npc',
            text: prompt, items: list.map((e) => ({ v: e.v, label: e.label })),
            empty: list.length === 0,
          },
        };
        return this.pending.evt;
      }
      // kind === 'item'
      this.var579Item = null;
      const mode = this.vx(486);
      const sub = this._VXA[(486 * 1000) + 1] | 0;
      const list = (Elona.Select && Elona.Select.itemList)
        ? Elona.Select.itemList(g, mode, sub, {
          var1580: this.vx(1580),
          tempInv: this.tempInv,
        })
        : null;
      if (!list) {
        // 模式 22（临时背包）等没有对应实现 —— 如实报告，不拿玩家背包冒充
        const why = 'gosub-2824:mode-' + mode;
        this.blocked = why;
        return { kind: 'blocked', why, line: d && d.l, label: 2824 };
      }
      this.pending = {
        kind: 'item', label: L, list, mode, sub,
        temp: mode === 22 && Array.isArray(this.tempInv),
        evt: {
          kind: 'pick_item', mode, sub, label: L, line: d && d.l,
          text: pick(Elona.Select.itemPrompt(mode, sub), lang),
          items: list.map((e) => ({ v: e.v, label: e.label })),
          empty: list.length === 0,
        },
      };
      return this.pending.evt;
    }

    /** `var_132(16, var_65(20))`：当前所在设施的种类（用于 2683 的标题） */
    roomKindOf(g) {
      if (!g || !g.player) return 0;
      const mapId = g.getV65 ? (g.getV65(20) | 0) : 0;
      if (g.getV132) { try { return g.getV132(16, mapId) | 0; } catch (e) { return 0; } }
      const c = g.player;
      if (c && c.get && g.mapV132) { try { return g.mapV132(16, mapId) | 0; } catch (e) { /* noop */ } }
      return 0;
    }

    /**
     * 0-GB：三处「跳到主循环收尾」的 label 按源码语义接成结束事件，不再 blocked。
     *   · 4363（605329）→ 不消耗回合，直接回主循环（取消 / 收尾）
     *   · 4358（604861）→ 消耗一个回合后回主循环
     *   · 2459（236876）→ 剧情说完后的地图退出 / 场景切换（var_65(64)=var_65(850),1）
     * 其余未编进来的 label 仍如实 blocked。
     */
    missingJump(d) {
      const L = String(d.missing !== undefined ? d.missing : '?');
      if (L === '4363' || L === '4358' || L === '2459') {
        this.ended = true;
        const ev = { kind: 'end', via: L, unsupported: this.unsupported || [] };
        if (L === '4358') ev.endTurn = true;
        if (L === '2459') { ev.exitScene = true; ev.text = '（剧情结束，场景切换）'; }
        return ev;
      }
      const why = 'goto-' + L;
      this.blocked = why;
      return { kind: 'blocked', why, line: d.l, label: d.missing };
    }

    /** 记一次「本模块不渲染、直接跳过」的子程序调用（可审计，不静默） */
    noteSkip(L) {
      if (!this.skipped) this.skipped = {};
      this.skipped[L] = (this.skipped[L] | 0) + 1;
    }

    pushLog(msg) {
      if (!Array.isArray(this.log)) this.log = [];
      if (this.log.length < 200) this.log.push(msg);
    }

    // ------------------------------------------------------------------
    step() {
      if (this.ended) return { kind: 'end' };
      if (this.pending) return this.pending.evt;
      if (this.blocked) return { kind: 'blocked', why: this.blocked };
      if (!PROG) return { kind: 'blocked', why: 'no-table' };
      const ins = PROG.instrs;
      while (this.steps++ < MAX_STEPS) {
        if (this.pc < 0 || this.pc >= ins.length) return this.finish();
        const d = ins[this.pc];
        if (this.trace && this.trace.length < 20000) this.trace.push(this.pc);
        const S = this.S;
        switch (d.o) {
          case 'jf': {
            this.syncScope();
            const ok = ev(d.c, S);
            this.pullScope();
            if (!ok) {
              // 跳转目标没编进来（源码里在别的段）→ 如实报告，而不是跑到 pc = -1
              if ((d.to | 0) < 0) return this.missingJump(d);
              this.pc = d.to | 0;
            } else this.pc++;
            break;
          }
          case 'jmp':
            if ((d.to | 0) < 0) return this.missingJump(d);
            this.pc = d.to | 0;
            break;
          case 'end':
            return this.finish();
          case 'say':
            this.text = d.t;
            this.pc++;
            break;
          case 'sayok': {
            this.text = d.t;
            this.pc++;
            // txtef 效果随台词带出（源码 mes 用 var_209 绘制，随后复位白）
            const effect = this.textEffect | 0;
            this.textEffect = 0;
            return { kind: 'say', effect,
              text: pick(d.t, this.lang, (this.syncScope(), this.S)) };
          }
          case 'mreset':
            this.menu = [];
            this._scope.var701 = 0;
            this.var701 = 0;
            this.pc++;
            break;
          case 'minc':
            this.var701 = (this.var701 | 0) + 1;
            this._scope.var701 = this.var701;
            this.pc++;
            break;
          case 'mval': {
            const i = this.var701 | 0;
            this.syncScope();
            const v = ev(d.e, S) | 0;
            this.pullScope();
            if (!this.menu[i]) this.menu[i] = { v: 0, label: '' };
            this.menu[i].v = v;
            this.pc++;
            break;
          }
          case 'mlabel': {
            const i = this.var701 | 0;
            this.syncScope();
            const txt = labelText(d.t, S, this.lang);
            this.pullScope();
            if (!this.menu[i]) this.menu[i] = { v: 0, label: '' };
            this.menu[i].label = txt;
            this.pc++;
            break;
          }
          case 'show': {
            const items = this.menu.filter((x) => x && x.label);
            this.pc++;
            // 0-HY：`*label_3068` 收尾有 `var_701 = 0`（425451），菜单显示完计数器归零。
            //   不归零时，同一段脚本连弹两次菜单（街长 74：管理 → 政策）会把上一份
            //   选项也带进第二份，菜单里出现「取消/实施政策/…」+「取消/吉祥物/…」。
            this.var701 = 0;
            this._scope.var701 = 0;
            this.menu = [];
            return {
              kind: 'menu',
              text: this.pickText(),
              items: items.map((x, i) => ({ i, v: x.v, label: x.label })),
              allowEsc: (this.var2060 | 0) === 1,
            };
          }
          case 'esc':
            this.var2060 = d.v | 0;
            this._scope.var2060 = this.var2060;
            this.pc++;
            break;
          case 'self':
          case 'buf':
            // `var_121(1) = "…"` —— 文本缓冲（部位清单 / 装备部位名列表都走它）
            // 汉化：同一层级的 ch 优先，缺译回退 jp / en
            this.buf1 = (d.v && (d.v.ch || d.v.jp || d.v.en)) || (typeof d.v === 'string' ? d.v : '');
            this.pc++;
            break;
          case 'txtef': {
            // HSP txtef（8011-8018）：设置后续文字颜色 var_209。
            // 脚本里 txtef 通常紧跟 say/sayok，这里记录效果号，随台词返回给 talk.js
            // 输出时用 TextColor.mark 附加到日志（渲染层按色绘制）。
            let n = 0;
            try { n = (d.e !== undefined ? (ev(d.e, S) | 0) : (d.v !== undefined ? (d.v | 0) : 0)); }
            catch (e) { n = 0; }
            this.textEffect = n;
            this.pc++;
            break;
          }
          case 'tagend':
            this.pc++;
            break;
          case 'invheader': {
            // 29257 `#deffunc inv_getheader prm`：0 → 玩家背包（0..199）
            //   0-Z34：此前是空操作，var_695/696 恒 0 → 交付类支线（凯尔交角、
            //   伊克罗交球、雷托交绘本）的 `repeat var_696, var_695` 一次都不转。
            this.syncScope();
            const mode = d.e ? (ev(d.e, S) | 0) : 0;
            this.pullScope();
            const inv = (this.player && Array.isArray(this.player.inv)) ? this.player.inv : [];
            if (mode === 0) { this.setVx(695, 0); this.setVx(696, Math.min(200, inv.length)); }
            else if (mode === -1) { this.setVx(695, 5080); this.setVx(696, 400); }
            else { this.setVx(695, 200 + 20 * (mode - 1)); this.setVx(696, 20); }
            this.pc++;
            break;
          }
          case 'fclear':
            this.var1303 = 0;
            this._scope.var1303 = 0;
            this.pc++;
            break;
          case 'fset':
            this.var1303 = (this.var1303 | 0) + 1;
            this._scope.var1303 = this.var1303;
            this.pc++;
            break;
          case 'gset':
          case 'gadd':
          case 'ginc':
          case 'gdec': {
            if (!(this.g && this.g.setV65)) { this.pc++; break; }
            this.syncScope();
            const n = ev('(' + String(d.n) + ')', S) | 0;
            let v;
            if (d.o === 'gset') v = ev(d.e, S) | 0;
            else if (d.o === 'gadd') v = (this.g.getV65(n) | 0) + (ev(d.e, S) | 0);
            else if (d.o === 'ginc') v = (this.g.getV65(n) | 0) + 1;
            else v = (this.g.getV65(n) | 0) - 1;
            this.pullScope();
            // A49：世界移动脚本（389022-389094）通过 var_65(850) 切换世界地图。
            //   只在结束时与开场值不同才切换（脚本可能中途临时改写再还原）。
            this.g.setV65(n, v);
            if (n === 850) {
              this.worldChanged = ((v | 0) !== this.startWorld) ? (v | 0) : 0;
            }
            this.pc++;
            break;
          }
          case 'lset':
          case 'ladd':
          case 'linc':
          case 'ldec': {
            const n = d.n | 0;
            this.syncScope();
            if (d.o === 'lset') {
              // 0-Z34：`var_400 = 0,0,0,0,0,0` 是清空 var_400(0..5) 这个数组
              //   （雷托交绘本时用来记「这一册已经收到过」）。标量同时置 0。
              if (n === 400 && String(d.e || '').indexOf(',') >= 0) {
                for (const k of Object.keys(this._VXA)) {
                  const kk = k | 0;
                  if (kk >= 400000 && kk < 401000) this._VXA[k] = 0;
                }
              }
              // 0-Z72：`var_486 = 23, 8` 是 `var_486(0)=23, (1)=8` 的简写（296163
              //   *label_2824 物品选择窗）。提取器目前把整串当标量表达式落进 lset，
              //   ev("23, 8") 只取末项 8 → 被当成 mode 8，工房/波球曼等所有物品选择
              //   都报 `gosub-2824:mode-8` blocked。这里按数组初始化还原（与 400 特判同口径）。
              if (n === 486 && String(d.e || '').indexOf(',') >= 0) {
                const part = splitTopArgs(d.e);
                this._VX[486] = ev(part[0], S) | 0;
                for (let i = 0; i < part.length; i++) {
                  this._VXA[486 * 1000 + i] = ev(part[i], S) | 0;
                }
                this.pullScope();
                this.pc++;
                break;
              }
              // 0-Z9z：`lset 581, var244` 等「把角色变量赋给整型局部变量」的写法。
              //   源码里 var_244 是**角色槽号（整数）**，但本 VM 的 scope 把
              //   var244 / var581 暴露成**角色对象**，`| 0` 会得到 0（= 玩家）。
              //   旧友的重逢 397575-397577 正是 `var_581 = var_244` 后
              //   `cbitmod 971, var_581, 1`，取错对象会让 findallyguard(817) 失效。
              const lv = ev(d.e, S);
              this._VX[n] = (lv && typeof lv === 'object' && lv.index !== undefined)
                ? (lv.index | 0) : (lv | 0);
            } else if (d.o === 'ladd') this._VX[n] = (this._VX[n] | 0) + (ev(d.e, S) | 0);
            else if (d.o === 'linc') this._VX[n] = (this._VX[n] | 0) + 1;
            else this._VX[n] = (this._VX[n] | 0) - 1;
            // 0-Z72：`lset 579, stat`（item_find 结果 → 选中槽）写完会被 pullScope()
            // 用旧 var579 覆盖。写回 scope 镜像后再拉回，避免卷轴/素材槽号丢失。
            if (n === 579) this._scope.var579 = this._VX[579] | 0;
            if (n === 581) this._scope.var581 = this._VX[581] | 0;
            this.pullScope();
            this.pc++;
            break;
          }
          case 'lseta':
          case 'lsuba':
          case 'linca': {
            this.syncScope();
            const n = d.n | 0;
            const i = ev(d.i, S) | 0;
            // 0-HY：n == 126 是地图头（`var_126(27) = 1000` 之类），写 map.header
            if (n === 126) {
              const cur = hdrRead(this.g, i);
              const nv = d.o === 'lseta' ? (ev(d.e, S) | 0)
                : (d.o === 'lsuba' ? cur - (ev(d.e, S) | 0) : cur + 1);
              hdrWrite(this.g, i, nv);
              this.pullScope();
              this.pc++;
              break;
            }
            const k = n * 1000 + i;
            if (d.o === 'lseta') this._VXA[k] = ev(d.e, S) | 0;
            else if (d.o === 'lsuba') this._VXA[k] = (this._VXA[k] | 0) - (ev(d.e, S) | 0);
            else this._VXA[k] = (this._VXA[k] | 0) + 1;
            this.pullScope();
            this.pc++;
            break;
          }
          case 'cset':
          case 'cadd':
          case 'csub': {
            // 0-HY：tgt 三种取值 —— self(var_244) / player(0) / target(var_581)。
            //   此前 target 与缺省都落到 var_244，导致 `var_58(30, 0) -= 300`
            //   这类「玩家付钱」改在了 NPC 身上。
            let c;
            if (d.tgt === 'player') c = this.player;
            else if (d.tgt === 'target') c = this.charaOf(581);
            else c = this.var244;
            if (!c || !c.set) { this.pc++; break; }
            this.syncScope();
            const n = d.n | 0;
            const v = ev(d.e, S) | 0;
            this.pullScope();
            const old = c.get(n) | 0;
            c.set(n, d.o === 'cset' ? v : (d.o === 'cadd' ? old + v : old - v));
            if (n === 27 && d.o === 'cset') this.var1302 = v;
            this.pc++;
            break;
          }
          case 'gset0': {
            // var_63(n, 0) = ... —— 给玩家改名（本项目里只有 0 号有意义）
            if (!this.player || (d.n | 0) !== 0) { this.pc++; break; }
            this.syncScope();
            const v = ev(d.e, S);
            this.pullScope();
            if (typeof v === 'string' && v) this.player.name = v;
            this.pc++;
            break;
          }
          case 'iset':
          case 'isub': {
            // var_99(n, var_579) = 选中物；var_99(n, stat) = gosub 返回的物品槽
            // 0-Z72：提取器把 `var_99(n, var_1580)`（工房里「正在附魔的装备」）
            //   笼统标成 tgt:'other'，解释器此前当成选中素材 → 15 槽消除写错物品。
            //   工房段（394735-395405）的 other 一律按 var_1580 解析。
            const otherSlot = ((d.l | 0) >= 394735 && (d.l | 0) <= 395405)
              ? (this.vx(1580) | 0) : -1;
            const it = (d.tgt === 'stat') ? this.itemAt(this._scope.stat | 0)
              : ((d.tgt === 'other' && otherSlot >= 0) ? this.itemAt(otherSlot) : this.item);
            if (!it) { this.pc++; break; }
            this.syncScope();
            // 0-Z72：工房 15 槽消除写成 `var_99(40 + (15-1)*2, var_1580) = 0`，
            //   `d.n` 是表达式字符串；此前 `d.n | 0` 得 0 → 把数量字段清零。
            const n = ev('(' + String(d.n) + ')', S) | 0;
            const v = ev(d.e, S) | 0;
            this.pullScope();
            const old = (it.f[n] | 0);
            it.f[n] = d.o === 'iset' ? v : old - v;
            this.pc++;
            break;
          }
          case 'flt': {
            // `flt <等级>, <品质>` = 26150 的 #deffunc：
            //   var_636..639 = 0、var_514 = ""，然后
            //   var_640 = 等级（0 → calcobjlv(var_65(22))）、
            //   var_641 = 品质（0 → calcfixlv(2)）
            // ※ 不是 var_1023/1024 —— 那两个是 42/76 号地图的专用覆盖。
            this.syncScope();
            const a = d.a || [];
            const lv0 = a.length ? (ev(a[0], S) | 0) : 0;
            const q0 = a.length > 1 ? (ev(a[1], S) | 0) : 0;
            for (let i = 636; i <= 639; i++) this._VX[i] = 0;
            this.buf514 = '';
            this._VX[640] = lv0 === 0 ? calcObjLv(this.g, 0) : lv0;
            this._VX[641] = q0 === 0 ? calcFixLv(this.g, 2) : q0;
            this.pullScope();
            this.pc++;
            break;
          }
          case 'itemcreate': {
            this.doItemCreate(d);
            this.pc++;
            break;
          }
          case 'encadd': {
            this.doEncadd(d);
            this.pc++;
            break;
          }
          case 'itemfind': {
            this.doItemFind(d);
            this.pc++;
            break;
          }
          case 'snd':
            this.pc++;
            break;
          case 'repeat': {
            let n = -1;                    // -1 = 无限（源码里 `repeat` 不带参数）
            let start = 0;
            if (d.e) {
              this.syncScope();
              // `repeat <次数>, <起始>`：cnt 从「起始」开始（源码 var_696, var_695）
              const args = splitTopArgs(d.e);
              if (args.length >= 2) {
                n = ev(args[0], S) | 0;
                start = ev(args[1], S) | 0;
              } else {
                n = ev(d.e, S) | 0;
              }
              this.pullScope();
            }
            this.loops.push({ i: 0, n, start, body: this.pc + 1 });
            this._scope.cnt = start;
            this.pc++;
            break;
          }
          case 'loop': {
            const fr = this.loops[this.loops.length - 1];
            if (!fr) { this.pc++; break; }
            fr.i++;
            if (fr.n < 0 || fr.i < fr.n) {
              this._scope.cnt = (fr.start | 0) + fr.i;
              this.pc = fr.body;
            } else {
              this.loops.pop();
              this.pc++;
            }
            break;
          }
          case 'continue': {
            const fr = this.loops[this.loops.length - 1];
            if (fr) { this.pc = this.findLoop(fr.body); } else this.pc++;
            break;
          }
          case 'break': {
            const fr = this.loops[this.loops.length - 1];
            if (fr) { const lp = this.findLoop(fr.body); this.loops.pop(); this.pc = lp + 1; }
            else this.pc++;
            break;
          }
          case 'call': {
            const L = d.L;
            if (UI_GOSUB[L]) { this.pc++; break; }
            if (SCENE_GOSUB[L]) { this.noteSkip(L); this.pc++; break; }
            // 0-GD：脱衣 / 行為（gosub *label_2929/2930/2931）—— 玩家对当前
            //   对话 NPC 发起成对持续行动；发起方是玩家（源码对话分支的
            //   var_243=玩家 / var_244=NPC），随后脚本照常继续。
            if ((L === 2929 || L === 2930 || L === 2931) && Elona.Intimacy) {
              const type = (L === 2929) ? 11 : (L === 2930) ? 32 : 24;
              const npc = this.npc || (this.var244 || null);
              if (npc && this.g) Elona.Intimacy.beginPair(this.g, type, this.g.player, npc);
              this.pc++;
              break;
            }
            if (NATIVE_GOSUB[L]) {
              const ev0 = this.nativeGosub(L, d);
              if (ev0) return ev0;        // 需要玩家在列表里选 → 抛事件，等 answer()
              this.pc++;
              break;
            }
            // 编进同一张表的子程序（talkscripts 的 EXTRA_RANGES）→ 真 call/ret
            if (PROG.labels && PROG.labels[L] !== undefined && L !== undefined) {
              const t = PROG.labels[L] | 0;
              if (t >= 0 && t < ins.length && this.ret.length < 64) {
                this.ret.push(this.pc + 1);
                this.pc = t;
                break;
              }
            }
            // 外部子程序（本项目未移植）→ 如实报告，不假装成功
            this.blocked = 'gosub-' + L;
            return { kind: 'blocked', why: 'gosub-' + L, line: d.l, label: L };
          }
          case 'ret': {
            this.syncScope();
            if (d.e) this._scope.stat = ev(d.e, S) | 0;
            this.pullScope();
            const back = this.ret.pop();
            if (back === undefined) return this.finish();   // 主流程里的 return = 结束
            this.pc = back;
            break;
          }
          case 'characreate': {
            // `characreate <槽>, <物种|0=随机>, <x|-1/-3=自动>, <y>`（192863 的 #deffunc）
            // 走 CharaFactory（= *label_2238 + *label_2240 的移植），造完 var_581 = 槽号。
            const CF = Elona.CharaFactory;
            const a = d.a || [];
            this.syncScope();
            const slot = a[0] ? (ev(a[0], S) | 0) : 56;
            const idspec = a[1] ? (ev(a[1], S) | 0) : 0;
            const px = a[2] ? (ev(a[2], S) | 0) : -1;
            const py = a[3] ? (ev(a[3], S) | 0) : -1;
            this.pullScope();
            if (!CF || !CF.create) {
              // 没有 CharaFactory（例如纯脚本测试环境）→ 仍然如实拦住，不在 repeat 里空转
              this.blocked = 'characreate';
              return { kind: 'blocked', why: 'characreate', line: d.l, label: 'characreate' };
            }
            // 等级 / 品质来自 `flt`（var_640 / var_641）。没 flt 过就按 1 级、0 品质。
            const lv = (this._VX[640] | 0) > 0 ? (this._VX[640] | 0) : 1;
            const q = this._VX[641] | 0;
            const px2 = this.player ? (this.player.x | 0) : 0;
            const py2 = this.player ? (this.player.y | 0) : 0;
            let c = null;
            try {
              c = CF.create(this.g, idspec === 0 ? 0 : idspec, lv,
                px >= 0 ? px : px2, py >= 0 ? py : py2,
                { index: slot >= 0 ? slot : undefined, var641: q });
            } catch (e) { c = null; }
            this.setVx(581, c ? (c.index | 0) : slot);
            if (c) {
              c.set(25, q);                                // 219662：var_58(25) = var_641
              // prm_871 == -3 是「以敌对状态生成」的约定（源码里 -3 就是 var_58(9) 的敌对值，
              // 且 639 号分支生成后立刻断言 var_58(9)==-3）见差异表 A361
              if (px === -3) c.set(9, -3);
            } else {
              this.noteSkip('characreate-fail');
            }
            this.pc++;
            break;
          }
          // ---- 0-DT：原先直接跳过的常用语句 ----
          case 'cbitmod': {
            // `cbitmod <位号|变量>, <角色>, <0/1>`（280-287）
            const a = d.a || [];
            this.syncScope();
            const bit = a[0] ? (ev(a[0], S) | 0) : 0;
            // `cbitmod 974, var_244, 0` —— var_244 是**正在对话的 NPC 对象**，
            // 直接 | 0 会变成 0（= 玩家），这里单独取它的槽号。
            // 0-Z9z：`var581` 同理 —— 旧友的重逢 397575-397577 先
            //   `var_581 = var_244`（存的是角色对象）再 `cbitmod 971, var_581, 1`，
            //   按 `| 0` 取会把「守卫标记」打到玩家身上，导致
            //   `findallyguard(817)` 找不到 817、神舰的会面剧情永不触发。
            const rawCi = a[1] ? String(a[1]) : '';
            let ci = a[1] ? (ev(a[1], S) | 0) : 0;
            if (/^var_?(244|581|691|2853)$/.test(rawCi)) {
              const obj = ev(rawCi, S);
              if (obj && typeof obj === 'object' && obj.index !== undefined) {
                ci = obj.index | 0;
              } else if (/^var_?244$/.test(rawCi) && this.var244) {
                ci = this.var244.index | 0;
              }
            }
            const on = a[2] ? (ev(a[2], S) | 0) : 0;
            this.pullScope();
            const c = (this.g && this.g.charas) ? this.g.charas[ci] : null;
            if (c && Elona.Status && Elona.Status.cbitmod) Elona.Status.cbitmod(c, bit, on);
            this.pc++;
            break;
          }
          case 'modimp': {
            // `modimp <角色>, <增减>` / `modimp2 …`（193311 / 193418）
            const a = d.a || [];
            this.syncScope();
            const ci = a[0] ? (ev(a[0], S) | 0) : 0;
            const dv = a[1] ? (ev(a[1], S) | 0) : 0;
            this.pullScope();
            const c = (this.g && this.g.charas) ? this.g.charas[ci] : (ci === 0 ? this.player : null);
            const R = Elona.Relation;
            if (c && R && (d.k === 2 ? R.modimp2 : R.modimp)) {
              try {
                const r = (d.k === 2) ? R.modimp2(c, dv, this.g) : R.modimp(c, dv, this.g);
                if (r && r.message) this.pushLog(r.message);
              } catch (e) { this.noteSkip('modimp'); }
            }
            this.pc++;
            break;
          }
          case 'modrank': {
            // `modrank <类别>, <增量>, [上限]`（31760）
            const a = d.a || [];
            this.syncScope();
            const cat = a[0] ? (ev(a[0], S) | 0) : 0;
            const dv = a[1] ? (ev(a[1], S) | 0) : 0;
            const cap = a[2] ? (ev(a[2], S) | 0) : 0;
            this.pullScope();
            if (Elona.Rank && Elona.Rank.modRank) {
              const r = Elona.Rank.modRank(this.g, cat, dv, cap);
              if (r && r.changed) this.pushLog(r.text);
            }
            this.pc++;
            break;
          }
          case 'skillexp': {
            // `skillexp <技能>, <角色>, <经验>, [除数], [教师]`（31926）
            const a = d.a || [];
            this.syncScope();
            const sk = a[0] ? (ev(a[0], S) | 0) : 0;
            const ci = a[1] ? (ev(a[1], S) | 0) : 0;
            const ex = a[2] ? (ev(a[2], S) | 0) : 0;
            const div = a[3] ? (ev(a[3], S) | 0) : 0;
            const tea = a[4] ? (ev(a[4], S) | 0) : 0;
            this.pullScope();
            const c = (this.g && this.g.charas) ? this.g.charas[ci] : null;
            if (c && Elona.Stats && Elona.Stats.skillExp) {
              try { Elona.Stats.skillExp(c, sk, ci, ex, div, tea, this.g); }
              catch (e) { this.noteSkip('skillexp'); }
            }
            this.pc++;
            break;
          }
          case 'addbuff': {
            // `addbuff <角色>, <id>, <p1>, <p2>`（194682）
            const a = d.a || [];
            this.syncScope();
            const ci = a[0] ? (ev(a[0], S) | 0) : 0;
            const id = a[1] ? (ev(a[1], S) | 0) : 0;
            const p1 = a[2] ? (ev(a[2], S) | 0) : 0;
            const p2 = a[3] ? (ev(a[3], S) | 0) : 0;
            this.pullScope();
            const c = (this.g && this.g.charas) ? this.g.charas[ci] : null;
            if (c && Elona.Status && Elona.Status.addbuff) {
              try { Elona.Status.addbuff(this.g, c, id, p1, p2, this.g && this.g.player); }
              catch (e) { this.noteSkip('addbuff'); }
            }
            this.pc++;
            break;
          }
          case 'matget': {
            // `matgetmain <材料>, <数量>, <原因>`（270325）
            const a = d.a || [];
            this.syncScope();
            const mid = a[0] ? (ev(a[0], S) | 0) : 0;
            const mn = a[1] ? (ev(a[1], S) | 0) : 1;
            const why = a[2] ? (ev(a[2], S) | 0) : 0;
            this.pullScope();
            if (Elona.Material && Elona.Material.add) {
              const r = Elona.Material.add(this.g, mid, mn, why);
              if (r && r.message) this.pushLog(r.message);
            }
            this.pc++;
            break;
          }
          case 'featset': {
            // `cell_featset <x>, <y>, <id>, <type>, <sub>, [arg]`（32311）
            const a = d.a || [];
            this.syncScope();
            const x = a[0] ? (ev(a[0], S) | 0) : 0;
            const y = a[1] ? (ev(a[1], S) | 0) : 0;
            const id = a[2] ? (ev(a[2], S) | 0) : 0;
            const ty = a[3] ? (ev(a[3], S) | 0) : 0;
            const sb = a[4] ? (ev(a[4], S) | 0) : 0;
            const ag = a[5] ? (ev(a[5], S) | 0) : -1;
            this.pullScope();
            if (Elona.MapFeat && Elona.MapFeat.write) {
              try { Elona.MapFeat.write(this.g, x, y, id, ty, sb, ag); }
              catch (e) { this.noteSkip('cell_featset'); }
            }
            this.pc++;
            break;
          }
          case 'movechara': {
            // `cell_movechara <角色>, <x>, <y>`
            const a = d.a || [];
            this.syncScope();
            const ci = a[0] ? (ev(a[0], S) | 0) : 0;
            const mx = a[1] ? (ev(a[1], S) | 0) : 0;
            const my = a[2] ? (ev(a[2], S) | 0) : 0;
            this.pullScope();
            const c = (this.g && this.g.charas) ? this.g.charas[ci] : null;
            if (c) {
              c.x = mx; c.y = my;
              c.set(1, mx); c.set(2, my);
              if (this.g.syncCharaCells) this.g.syncCharaCells();
            }
            this.pc++;
            break;
          }
          case 'dmgcon': {
            // `dmgcon <角色>, <状态>, <强度>` —— 状态异常赋予
            const a = d.a || [];
            this.syncScope();
            const ci = a[0] ? (ev(a[0], S) | 0) : 0;
            const con = a[1] ? (ev(a[1], S) | 0) : 0;
            const pow = a[2] ? (ev(a[2], S) | 0) : 0;
            this.pullScope();
            const c = (this.g && this.g.charas) ? this.g.charas[ci] : null;
            if (c && Elona.Resist && Elona.Resist.dmgcon && this.g.dmgconTable) {
              try { Elona.Resist.dmgcon(this.g, this.g.dmgconTable, c, con, pow); }
              catch (e) { this.noteSkip('dmgcon'); }
            }
            this.pc++;
            break;
          }
          case 'dmgsan': {
            // `dmgsan <角色>, <伤害>`（201480-201505）：以太/理智伤害 → var_58(86)
            const a = d.a || [];
            this.syncScope();
            const ci = a[0] ? (ev(a[0], S) | 0) : 0;
            const dmg = a[1] ? (ev(a[1], S) | 0) : 0;
            this.pullScope();
            const c = (this.g && this.g.charas) ? this.g.charas[ci] : null;
            const rnd = (n) => ((this.g && this.g.rng) ? this.g.rng.rnd(Math.max(1, n | 0)) : 0);
            // 201481：san 满 100 且等级 >= 4 时免疫
            if (c && !((c.get(58) | 0) !== 100 && (c.get(25) | 0) >= 4)) {
              let per = Math.trunc((Elona.Stats && Elona.Stats.sorg ? Elona.Stats.sorg(c, 54) : 0) / 50);
              if (per <= 0) per = 1;
              let v = Math.trunc(dmg / per);
              if (ci < 16 && this.g && this.g.getV65 && this.g.getV65(166)) v = v - rnd(4) - 1;
              if ((c.get(257) | 0) > 0) v--;
              if (v > 0) c.set(86, (c.get(86) | 0) + v); else v = 1;
              if ((c.get(86) | 0) > 100) c.set(86, 100);
              if (rnd(10) === 0 || rnd(v + 1) > 5 || rnd((c.get(86) | 0) + 1) > 50) {
                if (Elona.Resist && Elona.Resist.dmgcon && this.g.dmgconTable) {
                  try { Elona.Resist.dmgcon(this.g, this.g.dmgconTable, c, 11, 100); }
                  catch (e) { this.noteSkip('dmgsan'); }
                }
              }
            }
            this.pc++;
            break;
          }
          case 'dmgspt': {
            // `dmgspt <角色>, <伤害>`（201451-201458）：SP 伤害，可为负（下限判定是 >=-50）
            const a = d.a || [];
            this.syncScope();
            const ci = a[0] ? (ev(a[0], S) | 0) : 0;
            const dmg = a[1] ? (ev(a[1], S) | 0) : 0;
            this.pullScope();
            const c = (this.g && this.g.charas) ? this.g.charas[ci] : null;
            if (c && c.set) {
              // 201452：buff 70 期间免疫
              const guarded = Elona.Status && Elona.Status.findbuff
                && Elona.Status.findbuff(c, 70) !== -1;
              if (!guarded && (c.get(52) | 0) >= -50) c.set(52, (c.get(52) | 0) - dmg);
            }
            this.pc++;
            break;
          }
          case 'rowactend': {
            // `rowactend <角色>`（192931-192939）：清 140/141/142；角色 0 时连全局一起清
            this.syncScope();
            const ci = d.e ? (ev(d.e, S) | 0) : 0;
            this.pullScope();
            const c = (this.g && this.g.charas) ? this.g.charas[ci] : null;
            if (c && c.set) {
              c.set(140, 0); c.set(141, 0); c.set(142, 0);
              if (ci === 0) { this.rowactSkill = 0; this.rowactParam = 0; }
            }
            this.pc++;
            break;
          }
          case 'modkarma': {
            // `modkarma <角色>, <增减>` —— 只有玩家（角色 0）的业值有意义（var_58(49)）
            const a = d.a || [];
            this.syncScope();
            const ci = a[0] ? (ev(a[0], S) | 0) : 0;
            const dv = a[1] ? (ev(a[1], S) | 0) : 0;
            this.pullScope();
            if (ci === 0 && this.player && this.player.set) {
              this.player.set(49, (this.player.get(49) | 0) + dv);
            }
            this.pc++;
            break;
          }
          case 'rideend': {
            if (Elona.Riding && Elona.Riding.end) {
              try { Elona.Riding.end(this.g); } catch (e) { this.noteSkip('ride_end'); }
            }
            this.pc++;
            break;
          }
          case 'dmghp': {
            // `dmghp <角色>, <伤害>, [属性], [技能]` → Battle.applyDamage（197974 的移植）
            const a = d.a || [];
            this.syncScope();
            const ci = a[0] ? (ev(a[0], S) | 0) : 0;
            const dmg = a[1] ? (ev(a[1], S) | 0) : 0;
            const attr = a[2] ? (ev(a[2], S) | 0) : 0;
            this.pullScope();
            const t = (this.g && this.g.charas) ? this.g.charas[ci] : null;
            if (t && Elona.Battle && Elona.Battle.applyDamage) {
              try {
                Elona.Battle.applyDamage(t, dmg, this.g, this.player, attr);
                if (this.g.syncCharaCells) this.g.syncCharaCells();
              } catch (e) { this.noteSkip('dmghp'); }
            } else this.noteSkip('dmghp');
            this.pc++;
            break;
          }
          case 'skillgain': {
            // `skillgain <角色>, <技能>, <等级加值>, <经验>`
            const a = d.a || [];
            this.syncScope();
            const ci = a[0] ? (ev(a[0], S) | 0) : 0;
            const sk = a[1] ? (ev(a[1], S) | 0) : 0;
            const lv = a[2] ? (ev(a[2], S) | 0) : 0;
            const ex = a[3] ? (ev(a[3], S) | 0) : 0;
            this.pullScope();
            const c = (this.g && this.g.charas) ? this.g.charas[ci] : null;
            if (c && Elona.Stats && Elona.Stats.skillGain) {
              try { Elona.Stats.skillGain(c, ci, sk, lv, ex, this.g); } catch (e) { this.noteSkip('skillgain'); }
            }
            this.pc++;
            break;
          }
          case 'skillmod': {
            // `skillmod <技能>, <角色>, <经验>`
            const a = d.a || [];
            this.syncScope();
            const sk = a[0] ? (ev(a[0], S) | 0) : 0;
            const ci = a[1] ? (ev(a[1], S) | 0) : 0;
            const ex = a[2] ? (ev(a[2], S) | 0) : 0;
            this.pullScope();
            const c = (this.g && this.g.charas) ? this.g.charas[ci] : null;
            if (c && Elona.Stats && Elona.Stats.skillMod) {
              try { Elona.Stats.skillMod(c, sk, ci, ex, this.g); } catch (e) { this.noteSkip('skillmod'); }
            }
            this.pc++;
            break;
          }
          case 'vanquish': {
            this.syncScope();
            const idx = ev(d.e, S) | 0;
            this.pullScope();
            if (Elona.Chara && Elona.Chara.vanquish) { try { Elona.Chara.vanquish(this.g, idx); } catch (e) { /* noop */ } }
            this.pc++;
            break;
          }
          case 'invfind': {
            // `inv_find <id>, <mode>` —— 在背包里找指定物品，结果写 stat（找不到 -1）
            const a = d.a || [];
            this.syncScope();
            const id = a[0] ? (ev(a[0], S) | 0) : 0;
            this.pullScope();
            const inv = (this.player && this.player.inv) || [];
            let found = -1;
            for (let i = 0; i < inv.length; i++) {
              const it = inv[i];
              if (it && (it.f[3] | 0) === id && (it.f[0] | 0) > 0) { found = i; break; }
            }
            this._scope.stat = found;
            this.pc++;
            break;
          }
          case 'evadd': {
            // 源码 `evadd 25`（421573 女仆「见客人」）等事件入队指令。
            // 此前落在 default 只记账，导致女仆接客 / 谜之科学家等事件链不可达。
            const args = splitTopArgs(String(d.e || ''));
            const id = ev(args[0] || '0', S) | 0;
            const a = args.length > 1 ? (ev(args[1], S) | 0) : 0;
            const b = args.length > 2 ? (ev(args[2], S) | 0) : 0;
            if (id && this.g && this.g.events && typeof this.g.events.add === 'function') {
              this.g.events.add(id, a, b);
            }
            this.pc++;
            break;
          }
          case 'modgrowth':
          case 'cellfind':
          case 'cellchara':
          case 'cellmove':
          case 'msg_halt':
          case 'raw':
          default: {
            // 0-HY：地图头写入（`var_126(27) = 1000` / `var_126(25) += 20`）在指令表里
            //   是 raw。这些是「街长 74 政策 / 法律整备」的实际效果，金额与开关全靠它，
            //   所以就地按 var_126 = map.header 执行；其余 raw 仍如实记账。
            const mh = /^var_126\(\s*(\d+)\s*\)\s*(=|\+=|-=)\s*(.+)$/.exec(String(d.s || ''));
            const hdr = (this.g && this.g.map && this.g.map.header) || null;
            if (mh && hdr) {
              this.syncScope();
              const idx = mh[1] | 0;
              const v = ev(mh[3], S) | 0;
              this.pullScope();
              const old = hdr[idx] | 0;
              hdr[idx] = mh[2] === '=' ? v : (mh[2] === '+=' ? (old + v) : (old - v));
              this.pc++;
              break;
            }
            // 0-Z74：谜之科学家的「小妹妹兑换」奖励容器（378920-379008）。
            //   begintempinv / exittempinv / randomize 在指令表里都是 raw。
            if (d.o === 'raw') {
              const src = String(d.s || '').trim();
              if (src === 'begintempinv') {
                this.tempInv = [];
                this.var579Item = null;
                this.pc++;
                break;
              }
              if (src === 'exittempinv') {
                // 容器退出时只保留玩家选中的那一件（379005-379008 的 2824 mode 22）。
                const chosen = this.var579Item;
                if (chosen && (chosen.f[0] | 0) > 0 && this.player && Array.isArray(this.player.inv)) {
                  if (this.player.inv.indexOf(chosen) < 0) this.player.inv.push(chosen);
                }
                this.tempInv = null;
                this.var579Item = null;
                this.pc++;
                break;
              }
              const mr = /^randomize(?:\s+(.+))?$/.exec(src);
              if (mr) {
                const r = this.g && this.g.rng;
                if (r && typeof r.randomize === 'function') {
                  if (mr[1] !== undefined) {
                    this.syncScope();
                    const seed = ev(mr[1], S) | 0;
                    this.pullScope();
                    r.randomize(seed);
                  } else {
                    r.randomize(Date.now() >>> 0);   // randomize（无参）= 恢复时间种子
                  }
                }
                this.pc++;
                break;
              }
            }
            this.unsupported = this.unsupported || [];
            // ---- 0-Z34：背包遍历类 raw（交付道具的支线全靠它）----
            //   抽取器只把「var_99(n, cnt)」这种以 cnt 为下标的写法留在 raw 里，
            //   凯尔交独角兽角、伊克罗交怪物球、雷托交绘本都走这段循环。
            {
              const src = String(d.s || '').trim();
              // var_99(<n>, cnt)-- / ++
              let m2 = /^var_99\(\s*([^,]+)\s*,\s*cnt\s*\)\s*(--|\+\+)$/.exec(src);
              if (m2) {
                const it = this.itemAt(this._scope.cnt | 0);
                if (it) {
                  this.syncScope();
                  const f = ev(m2[1], S) | 0;
                  this.pullScope();
                  it.f[f] = (it.f[f] | 0) + (m2[2] === '--' ? -1 : 1);
                }
                this.pc++;
                break;
              }
              // var_99(<n>, cnt) = <expr>
              m2 = /^var_99\(\s*([^,]+)\s*,\s*cnt\s*\)\s*=\s*(.+)$/.exec(src);
              if (m2) {
                const it = this.itemAt(this._scope.cnt | 0);
                if (it) {
                  this.syncScope();
                  const f = ev(m2[1], S) | 0;
                  const v = ev(m2[2], S) | 0;
                  this.pullScope();
                  it.f[f] = v;
                }
                this.pc++;
                break;
              }
              // continue cnt —— 进入下一轮（源码的 `continue cnt` 是「跳到该 loop」）
              if (/^continue\s+cnt$/.test(src)) {
                const fr = this.loops[this.loops.length - 1];
                this.pc = fr ? this.findLoop(fr.body) : (this.pc + 1);
                break;
              }
              // var_400(var_99(<n>, cnt)) = <expr> —— 记「这一册/这种已经交付过」
              m2 = /^var_400\(\s*var_99\(\s*([^,]+)\s*,\s*cnt\s*\)\s*\)\s*=\s*(.+)$/.exec(src);
              if (m2) {
                const it = this.itemAt(this._scope.cnt | 0);
                if (it) {
                  this.syncScope();
                  const f = ev(m2[1], S) | 0;
                  const key = it.f[f] | 0;
                  const v = ev(m2[2], S) | 0;
                  this.pullScope();
                  this._VXA[400 * 1000 + key] = v;
                }
                this.pc++;
                break;
              }
            }
            if (this.unsupported.length < 8) {
              this.unsupported.push({ l: d.l, o: d.o, src: d.s || '' });
            }
            this.pc++;
            break;
          }
        }
      }
      this.blocked = 'step-limit';
      return { kind: 'blocked', why: 'step-limit' };
    }

    findLoop(from) {
      const ins = PROG.instrs;
      let depth = 0;
      for (let i = from; i < ins.length; i++) {
        if (ins[i].o === 'repeat') depth++;
        else if (ins[i].o === 'loop') {
          if (depth === 0) return i;
          depth--;
        }
      }
      return ins.length - 1;
    }

    doItemCreate(d) {
      const DB = Elona.ItemDB;
      if (!DB || !DB.createItem) return;
      this.syncScope();
      const a = (d.a || []).map((x) => ev(x, this.S) | 0);
      this.pullScope();
      // 29234 `#deffunc itemcreate int prm_558, int prm_559, int prm_560, int prm_561, int prm_562`
      //   var_428 = prm_558, prm_560, prm_561；var_60 = prm_559 ← **物品 id**；var_694 = prm_562。
      // 旧实现把 a[0]（prm_558）当物品 id 并 `if (id <= 0) return`，
      // 而 373 条 itemcreate 里 371 条首参是 -1、2 条是 0 —— 全部被静默跳过。
      // 最直接的后果就是 A403：光玉分支只写了 var_65(250+N)=1000，物品根本没给玩家。
      // 0-Z38：`prm_558` 是**落点**（inv_getfreeid 的参数）：-1 = 地面 (x,y)，
      //   0 = 玩家背包，>=200 = 角色背包。支线 31 完成奖励用的正是
      //   `itemcreate -1, 630/54/55, P(1), P(2), n`（368410-368415）；
      //   此前无条件 push 到玩家背包，于是对话播「有东西滚到脚边」、
      //   地上却一件奖励都没有，按 g 反而捡到地图预设的有主物品 →
      //   「那不是你的东西。」
      const dest = a.length > 0 ? (a[0] | 0) : 0;
      const id = a.length > 1 ? (a[1] | 0) : 0;
      if (id <= 0) return;
      // 0-Z34：第 5 参 prm_562（→ var_694）是**数量**（29245-29248）。
      //   此前固定 createItem(id, 1)，于是「5000GP」「白金币×3」这类奖励
      //   实际只进 1 枚 —— 支线奖励全被吞掉了数量。
      const count = a.length > 4 ? (a[4] | 0) : 0;
      const qty = count > 0 ? count : 1;
      // 0-L0 / A403：8 位神的光玉收口到 Faith.lightOrb（378792-386247）。
      // 脚本条件 `P(61)==神 && P(62)>=4000 && V(250+N)==0` 与 lightOrb 的判定同源，
      // 命中后由它投递到玩家脚边、写旗标与领取记录，不再走通用 itemcreate。
      const F = Elona.Faith;
      const orbGod = (F && F.godByOrb) ? F.godByOrb(id) : 0;
      if (orbGod) {
        const r = F.lightOrb(this.g, this.player, orbGod);
        if (r && r.ok) {
          if (r.message && this.g && this.g.log) this.g.log(r.message);
          this.pushLog('faith:light-orb:' + id);
        }
        return;
      }
      try {
        let it = null;
        // 谜之科学家的临时容器：itemcreate 前紧跟 flt，必须按 var_640/var_641
        // 生成（品质过滤 `var_99(4) >= 4` 全靠这里），不能走固定表 createItem。
        const inTemp = Array.isArray(this.tempInv) && this.vx(577) === 6;
        if (inTemp && DB.create && (this.vx(640) || this.vx(641))) {
          it = DB.create(this.g, {
            itemId: id,
            level: this.vx(640) || undefined,
            fix: this.vx(641) || undefined,
          });
        }
        if (!it) it = DB.createItem(id, qty, this.g && this.g.rng);
        if (!it) return;
        it.f[0] = qty;
        this._scope.stat = 1;   // 224xxx：itemcreate 成功把 stat 置 1（378992 据此过滤品质）
        if (Elona.ItemDB && Elona.ItemDB.identify) { /* 保持未鉴定，与原版一致 */ }
        if (inTemp) {
          this.tempInv.push(it);
          // 378992-378995 紧跟 itemcreate 用 var_579 检查新物品品质；
          // 这里让 `iset tgt:'sel'` 指向刚生成的临时物品（稍后选择窗会覆盖）。
          this.setVx(579, this.tempInv.length - 1);
          this.var579Item = it;
        } else if (dest === -1) {
          // 落地面（inv_getfreeid(-1)，224287-224352）：x/y 取 prm_560/561；
          // 坐标为 -1 时原版在地图内随机找一个可放置格，这里退化为玩家当前格。
          const gx = a.length > 2 ? (a[2] | 0) : -1;
          const gy = a.length > 3 ? (a[3] | 0) : -1;
          it.f[5] = gx >= 0 ? gx : (this.player ? (this.player.x | 0) : 0);
          it.f[6] = gy >= 0 ? gy : (this.player ? (this.player.y | 0) : 0);
          // 新生成物品无主：源码 item_delete 清零 var_99(21)，玩家可直接拾取。
          it.f[21] = 0;
          it.townOwned = false;
          if (this.g) {
            if (this.g.pushGroundItem) this.g.pushGroundItem(it);
            else if (Array.isArray(this.g.groundItems)) this.g.groundItems.push(it);
            if (this.g.refreshGroundCell) this.g.refreshGroundCell(it.f[5], it.f[6]);
          }
          // 紧跟的 `var_99(24, var_579) = 15`（368411）要改这件新物品
          this.var579Item = it;
          this._VX[579] = -1;
        } else if (dest >= 200 && this.g && this.g.charas) {
          // 角色背包：inv_getowner((dest-200)/20 + 1)（29255-29263）
          const owner = this.g.charas[Math.floor((dest - 200) / 20) + 1];
          if (owner && Array.isArray(owner.inv)) owner.inv.push(it);
        } else if (this.g && this.g.giveItem) this.g.giveItem(it);
        else if (this.player && Array.isArray(this.player.inv)) this.player.inv.push(it);
      } catch (e) { /* noop */ }
    }

    doEncadd(d) {
      const DB = Elona.ItemDB;
      if (!DB || !DB.encadd) return;
      this.syncScope();
      const a = (d.a || []).map((x) => ev(x, this.S) | 0);
      this.pullScope();
      // 源码 #deffunc encadd(27825)：prm_549=物品槽, 550=附魔id, 551=威力,
      // 552=p552(负威力概率), 553=prm553(25000 类放行), 554=保留, 555=noFilter。
      // 此前误传 (g, player, ...) → 把 game 当物品写，附魔永远落不到背包物品上。
      const inv = (this.player && this.player.inv) || [];
      const it = inv[a[0] | 0];
      if (!it || !it.f) return;
      const opt = {
        p552: a[3] | 0,
        prm553: a[4] | 0,
        noFilter: (a[6] | 0) !== 0,
      };
      try { DB.encadd(it, a[1], a[2], this.g, opt); } catch (e) { /* noop */ }
    }

    doItemFind(d) {
      // 源码 29313-29370 `#defcfunc item_find`：mode 3 = 按物品 id，mode 4 = 同 id 且 f26>=3；
      // prm_571 > 0 只搜背包（本表 40 处全是 range=1）。#defcfunc 的返回值写 stat。
      this.syncScope();
      const a = (d.a || []).map((x) => ev(x, this.S) | 0);
      this.pullScope();
      const id = a[0] | 0, mode = a[1] | 0;
      const inv = (this.player && this.player.inv) || [];
      let found = -1;
      for (let i = 0; i < inv.length; i++) {
        const it = inv[i];
        if (!it || !it.f || (it.f[0] | 0) <= 0 || (it.f[3] | 0) !== id) continue;
        if (mode === 4 && (it.f[26] | 0) < 3) continue;
        found = i;
        break;
      }
      this._scope.stat = found;
      this._VX[400] = found;           // 兼容把结果写在 var_400 的调用点
    }

    finish() {
      this.ended = true;
      // 检查对话脚本是否设置了 var_2208 = 1（*label_2459 剧情/支线切图）
      const v2208 = (this._VX[2208] | 0) || (this._scope && (this._scope.var2208 | 0)) || 0;
      if (v2208 === 1 && this.g && this.g.getV65) {
        this._VX[2208] = 0;
        if (this._scope) this._scope.var2208 = 0;
        this.mapTransition = {
          mode: (this._VX[1777] | 0) || (this._scope && (this._scope.var1777 | 0)) || 0,
          mapId: this.g.getV65(64) | 0,
          sub: this.g.getV65(65) | 0,
          x: (this._VX[1633] | 0) || (this._scope && (this._scope.var1633 | 0)) || 0,
          y: (this._VX[1634] | 0) || (this._scope && (this._scope.var1634 | 0)) || 0,
        };
      }
      return {
        kind: 'end',
        unsupported: this.unsupported || [],
        mapTransition: this.mapTransition,
      };
    }

    /** 选择 */
    answer(v) {
      // 列表窗（2683 / 2824）：把选择写回 stat / var_579，然后继续跑
      if (this.pending) {
        const p = this.pending;
        this.pending = null;
        if (p.kind === 'chara') {
          this.setStat(v | 0);       // `return var_400`
          this.setVx(243, 0);
          this.setVx(761, 0);
        } else {
          this.setVx(579, v | 0);    // 选中物品槽号
          this.var579Item = p.temp && Array.isArray(this.tempInv)
            ? (this.tempInv[v | 0] || null) : null;
          this._scope.var138 = 1;    // 非 Esc 键（372 处 `var_138 == var_150` 判定）
          this.setStat(1);
          // 297715-297730：*label_2824 mode 22 选中物品后的全局计数更新
          if ((p.mode | 0) === 22 && this.g && this.g.getV65 && this.g.setV65) {
            if ((p.sub | 0) === 1) {
              this.g.setV65(97, (this.g.getV65(97) | 0) - 1);
            } else if ((p.sub | 0) === 4) {
              this.g.setV65(812, (this.g.getV65(812) | 0) + 1);
            }
          }
        }
        this.pc++;
        return this;
      }
      this.var506 = v | 0;
      this.var134 = 0;
      this.var2612 = 0;
      this._scope.var506 = this.var506;
      this._scope.var134 = 0;
      this._scope.var2612 = 0;
      return this;
    }

    /** Esc */
    cancel() {
      if (this.pending) {
        const p = this.pending;
        this.pending = null;
        if (p.kind === 'chara') {
          this.setStat(-1);          // 284573：`return -1`
        } else {
          this.var579Item = null;
          this.setStat(0);
          this._scope.var138 = 0;
          this._scope.var150 = 0;    // 371658：var_138 == var_150 → 视为取消
        }
        this.pc++;
        return this;
      }
      this.var506 = -1;
      this.var134 = 1;
      this.var2612 = 1;
      this._scope.var506 = -1;
      this._scope.var134 = 1;
      this._scope.var2612 = 1;
      return this;
    }

    /** 当前台词（带占位符替换） */
    pickText() {
      this.syncScope();
      return pick(this.text, this.lang, this.S);
    }

    /** 当前说话者 */
    get speaker() { return this.var244 || this.npc; }
  }

  const Dialogue = {
    setTable, hasScript, branchOf, serviceBranchOf,
    STD_LABEL, UI_GOSUB, NATIVE_GOSUB,

    /** 是否该由脚本接管（原版：role/type 6 且 槽位 >= 16 或种族 1034） */
    canTalk(npc) {
      if (!npc) return false;
      return hasScript(npc.get ? (npc.get(27) | 0) : 0);
    },

    /**
     * 是否走服务对话链（`*label_3031` → `*label_3033`，条件是 `cbit 982`）。
     * 服务号在 `var_58(150)`，目前已编译 12 个（13 / 23 / 26 / 1025 / 2000-2008）。
     */
    canTalkService(npc) {
      if (!npc || !npc.get) return false;
      if (!(Elona.Status && Elona.Status.cbit && Elona.Status.cbit(npc, 982))) return false;
      return !!serviceBranchOf(npc.get(150) | 0);
    },

    start(g, npc, opts) {
      if (!PROG) return null;
      if (!npc) return null;
      return new Session(g, npc, opts);
    },

    /** 源码行 → 指令下标（找不到返回 -1） */
    pcOfLine(line) {
      if (!PROG) return -1;
      const ins = PROG.instrs || [];
      for (let i = 0; i < ins.length; i++) {
        if ((ins[i].l | 0) === (line | 0)) return i;
      }
      return -1;
    },

    /**
     * 从**指定源码行**起跑一段脚本（0-HY）。
     *
     * 用途：NPC 互动菜单里 `var_506 == N` 的分支（410743-425316，已由
     * tools/extract_talk_scripts.py 的 EXTRA_RANGES 编进指令表）没有独立标签，
     * 而是一长串顺序 `if ( var_506 == N )`。原版的进入方式是「选完菜单项 →
     * var_506 = N → 顺序落到对应 if」。这里直接定位那一行的 `jf` 指令、把
     * var_506 预置成 N，等价于原版进入方式，脚本内部的菜单/扣钱/旗标全按源码跑。
     *
     * @param {number} line 源码行号（例：422767 = `if ( var_506 == 98 )`）
     * @param {object} opts 同 start()，另加 { var506 }
     */
    startAtLine(g, npc, line, opts) {
      if (!PROG || !npc) return null;
      const pc = Dialogue.pcOfLine(line);
      if (pc < 0) return null;
      const o = Object.assign({}, opts);
      const s = new Session(g, npc, o);
      s.pc = pc;
      s.var506 = o.var506 | 0;
      s._scope.var506 = s.var506;
      return s;
    },

    get ready() { return !!PROG; },
    get branchCount() { return BRANCHES ? BRANCHES.length : 0; },
  };

  Elona.Dialogue = Dialogue;
})(typeof window !== 'undefined' ? window : globalThis);
