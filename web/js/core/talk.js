'use strict';
/**
 * NPC 自定义对话（core/talk.js）—— customtalk（192942-193157）
 *
 * 【源码依据】
 *   192946-192955  若 cbit(989, npc) 且 user/talk/<var_63(4,npc)> 存在 → 载入该文件
 *   192957-192961  否则若 var_58(27,npc) == 343 → 用 var_1030(var_58(157,npc)) 的内容
 *   192964-193116  talkType（100..151）→ 标签名 %txtXXX
 *   193117-193118  在文本里找 `%txtXXX,JP` / `%txtXXX,EN`，截到下一个 `%`
 *   193119-193150  段内多行时随机取一行；地图 35 + 类型 106 的顺序循环（var_58(428)）
 *   193141         非对话类（106/135/137-141）会 `txtef 9`（这里是「喊叫」标记）
 *
 * 【数据】tools/extract_talk.py 把 user/talk/*.txt（cp932）转成
 *   web/data/talk/<key>.json = { key, tags: { txtCalm: { jp:[...], en:[...] }, ... } }
 *
 * 【字段】
 *   cbit 989       该 NPC 有自定义台词文件
 *   var_63(4, npc) 台词文件名（不含 .txt）
 *   var_58(27)     种族 id（343 = 用了 var_1030 表的自定义种族）
 *   var_58(157)    自定义种族的台词索引
 *   var_58(428)    地图 35 上的顺序播放计数器
 */
(function (global) {
  const Elona = global.Elona = global.Elona || {};

  const CBIT_CUSTOM = 989;

  /** talkType → 标签名（192964-193116，共 52 项） */
  const TYPES = {
    100: 'txtCalm', 101: 'txtAggro', 102: 'txtDead', 103: 'txtKilled',
    104: 'txtWelcome', 106: 'txtDialog', 107: 'txtNight', 108: 'txtInsult',
    109: 'txtKiss', 110: 'txtChoco', 111: 'txtDiscipline', 112: 'txtDisciplineOff',
    113: 'txtDisciplineEat', 114: 'txtCharge', 115: 'txtKizuna', 116: 'txtChargeS',
    117: 'txtChargeA', 118: 'txtNade', 119: 'txtSpecial', 120: 'txtHug',
    121: 'txtMidNight', 122: 'txtDiscipline2', 123: 'txtInsult2', 124: 'txtRideOff',
    125: 'txtRideOffPC', 126: 'txtRideOn', 127: 'txtRideOnPC', 128: 'txtFawnOn',
    129: 'txtLimit', 130: 'txtBfast', 131: 'txtMaterial', 132: 'txtMultiple',
    133: 'txtDrain', 134: 'txtCreate', 135: 'txtEXAct', 136: 'txtEXReact',
    137: 'txtDialogB', 138: 'txtDialogE', 139: 'txtDialogF', 140: 'txtDialogH',
    141: 'txtMeal', 142: 'txtShift', 143: 'txtBtalk', 144: 'txtMizuAsobi',
    145: 'txtMizuAsobiEnd', 146: 'txtTag', 147: 'txtTagEvo', 148: 'txtLeading',
    149: 'txtClementia', 150: 'txtPleasure', 151: 'txtPleasureHard',
  };

  /** 会「喊出来」（txtef 9）的类型：除对话/EXAct 之外的都算（193141） */
  const QUIET_TYPES = [106, 135, 137, 138, 139, 140, 141];
  /** 找不到台词时直接返回 0 的类型（193155）。源码含 147(txtTagEvo)，此前漏了。 */
  const NO_FALLBACK = [106, 137, 138, 139, 140, 141, 146, 147];

  const cache = new Map();       // key → { tags }
  let fileList = [];             // data/talk/index.json 里的文件名（口調一覧用）
  // 种族固有台词（源码 *label_4269，creature-special 的 var_59==100..151 分支）
  let CREATURE_TALK = null;

  /** 懒加载 data/tables/creature_talk.json（{ 种族: { type: 台词 } }） */
  function creatureTalkTable() {
    if (CREATURE_TALK) return CREATURE_TALK;
    if (Elona.Data && Elona.Data.tableSync) {
      try { CREATURE_TALK = Elona.Data.tableSync('creature_talk'); } catch (e) { CREATURE_TALK = null; }
    }
    return CREATURE_TALK;
  }
  /** 清空缓存（测试 / 重载用） */
  function clearCreatureTalk() { CREATURE_TALK = null; }

  /** 台词里的 {Question} {Angry} {se0} 等是对话特效标记 */
  const MARK_RE = /\{[A-Za-z0-9_]+\}/g;

  const Talk = {
    TYPES, QUIET_TYPES, NO_FALLBACK, CBIT_CUSTOM,
    clearCreatureTalk,

    /** 去掉特效标记，只留可读文本 */
    stripMarks(text) {
      if (!text) return '';
      return String(text).replace(MARK_RE, '').trim();
    },

    /** 该台词是否带特效标记（原版 txtef 9 之类） */
    hasMarks(text) { return MARK_RE.test(String(text || '')); },

    /** 解析 cp932 转来的纯文本（浏览器端不直接用，留给测试与工具） */
    parse(text, lang) {
      const out = {};
      const body0 = (Elona.TextUtil && Elona.TextUtil.toLf)
        ? Elona.TextUtil.toLf(text)
        : String(text || '').replace(/\r\n?/g, '\n');
      const segs = body0.split(/(?=^%txt)/m);
      for (const seg of segs) {
        if (!seg.startsWith('%txt')) continue;
        const nl = seg.indexOf('\n');
        const head = (nl < 0 ? seg : seg.slice(0, nl)).trim();
        const body = nl < 0 ? '' : seg.slice(nl + 1);
        const m = /^%(txt[A-Za-z0-9_]+)\s*,\s*(JP|EN)/i.exec(head);
        if (!m) continue;
        const tag = m[1];
        const lg = m[2].toLowerCase();
        if (lang && lg !== lang) continue;
        const lines = [];
        for (const raw of body.split('\n')) {
          const s = raw.trim();
          if (s.startsWith('%')) break;               // 193118：截到下一个 %
          if (!s || s.startsWith('//')) continue;
          const clean = s.replace(/\s*\/\/.*$/, '').trim();
          if (clean) lines.push(clean);
        }
        if (!lines.length) continue;
        out[tag] = out[tag] || {};
        out[tag][lg] = lines;
      }
      return out;
    },

    /** 加载一份对话文件（user/talk/<key>.txt → data/talk/<key>.json） */
    async load(key) {
      const k = String(key || '').replace(/\.txt$/i, '');
      if (!k) return null;
      if (cache.has(k)) return cache.get(k);
      let data = null;
      // 0-Z29 / 192947-192955：原版每次都从 `user\talk\<名字>.txt` 现读，
      //   所以玩家改了 txt 就立刻生效。网页版先走 UserDir（授权目录 →
      //   webkitdirectory 快照 → 内置默认包），拿到原文就自己解析。
      if (Elona.UserDir && Elona.UserDir.readText) {
        try {
          const txt = await Elona.UserDir.readText('talk/' + k + '.txt');
          if (txt) {
            const tags = this.parse(txt, null);   // 同时收 JP / EN 两段
            if (Object.keys(tags).length) data = { key: k, tags, from: 'user' };
          }
        } catch (e) { /* 读不到就走下面的 JSON */ }
      }
      if (!data) {
        try {
          data = await Elona.Data.fetchJson('data/talk/' + k + '.json');
        } catch (e) {
          data = null;
        }
      }
      cache.set(k, data);
      return data;
    },

    /** 清空已加载的台词表（用户改了 txt 之后调用，对应原版每次 noteload） */
    invalidate() { cache.clear(); fileList = []; },

    /** 启动时把 index.json + user/talk/*.txt 里所有对话文件读进缓存 */
    async preloadAll() {
      const set = new Set();
      let idx = null;
      try {
        idx = await Elona.Data.fetchJson('data/talk/index.json');
      } catch (e) { idx = null; }
      for (const row of ((idx && idx.files) || [])) set.add(row.key);
      // 0-Z29 / 291110-291121：原版口調一覧是 `dirlist user\talk\*.txt` 现场列出来的，
      //   所以用户新丢一个 txt 进去就多一个口調。这里把用户目录里的也并进来。
      if (Elona.UserDir && Elona.UserDir.list) {
        try {
          const names = await Elona.UserDir.list('talk', '*.txt');
          for (const n of names) set.add(String(n).replace(/\.txt$/i, ''));
        } catch (e) { /* 没有用户目录就只用 index.json */ }
      }
      fileList = Array.from(set).sort((a, b) => a.localeCompare(b, 'en'));
      for (const k of fileList) await this.load(k);
      return { count: fileList.length, files: fileList.slice() };
    },

    /**
     * 已收录的台词文件名 —— 对应 `*label_2751`（291110-291121）的
     * `dirlist user/talk/*.txt`：口調一覧里的「デフォルト」之外的每一行。
     */
    fileNames() { return fileList.slice(); },

    /** 同步取（表已进缓存时） */
    cached(key) {
      return cache.get(String(key || '').replace(/\.txt$/i, '')) || null;
    },

    /** 文件键名（var_63(4, npc)，即文件名去掉 .txt） */
    fileKey(npc) {
      if (!npc) return '';
      return String(npc.talkFile || '').replace(/\.txt$/i, '');
    },

    /** 是否配了自定义台词（cbit 989 + 文件名） */
    hasCustom(npc) {
      if (!npc) return false;
      if (npc.talkFile) return true;
      if (Elona.Status && Elona.Status.cbit && Elona.Status.cbit(npc, CBIT_CUSTOM) === 1) {
        return !!(npc.talkFile || '');
      }
      return false;
    },

    /**
     * 给 NPC 绑定台词文件（等价于 cbitmod 989 + var_63(4) 赋值）。
     * @param {string} key 台词文件名（不含 .txt）
     * @param {object} [data] 台词表（{ tags: {...} }）；给了就挂在 NPC 上，
     *   不必依赖 data/talk/<key>.json 的网络加载，也能随存档带过去。
     */
    bind(npc, key, data) {
      if (!npc) return false;
      const k = String(key || '').replace(/\.txt$/i, '');
      npc.talkFile = k || null;
      npc.talkData = (k && data) ? data : null;
      // 源码 var_63(4) 同时承担「口吻文件名」(cbit989=1) 与「教说话文本」(cbit989=0)，
      //   两者互斥：绑定口吻即覆盖掉之前教的文本。
      npc.talkText = null;
      if (Elona.Status && Elona.Status.cbitmod) {
        Elona.Status.cbitmod(npc, CBIT_CUSTOM, k ? true : false);
      }
      return !!k;
    },

    /**
     * 取一句台词（对应 customtalk 本体）。
     * @param {object} g
     * @param {object} npc
     * @param {number} type talkType（100..151）
     * @param {object} [opts] { lang, data }
     * @returns {object|null} { text, tag, quiet, raw }
     */
    say(g, npc, type, opts) {
      const o = opts || {};
      const t = type | 0;
      const tag = TYPES[t];
      if (!tag) return null;

      // 192946-192961：拿到台词表
      let tags = null;
      const key = this.fileKey(npc);
      if (this.hasCustom(npc) && key) {
        const data = o.data || npc.talkData || this.cached(key);
        if (!data) return null;              // 文件没加载 → 交给调用方走默认
        tags = data.tags || data;
      } else if (npc && (npc.get(27) | 0) === 343) {
        // 192957-192961：自定义种族的内置台词
        const arr = npc.talkLines || (npc.get(157) ? null : null);
        if (!arr) return null;
        tags = arr;
      } else if (npc && (npc.get(23) | 0) !== 0) {
        // 193155-193162：无自定义口吻、非种族 343 时，走 *label_3105 → *label_4269
        //   的「种族固有台词」（creature-special 的 var_59==type 分支）。
        //   对话类（106/137-141/146/147）源码先 `return 0`，不说。
        if (NO_FALLBACK.indexOf(t) >= 0) return null;
        const tbl = creatureTalkTable();
        const rec = tbl && tbl[String(npc.get(27) | 0)];
        const line = rec && rec[String(t)];
        if (!line) return null;
        // 种族台词是原版日文/英文硬编码，清理提取残留的转义引号后返回；
        //   quiet 按 QUIET_TYPES 判定（100/101/102/103 会喊）。
        const clean = String(line).replace(/\\"/g, '"');
        return {
          text: this.stripMarks(clean),
          raw: clean,
          tag,
          quiet: QUIET_TYPES.indexOf(t) >= 0,
          effects: { sounds: [], emotes: [] },
        };
      } else {
        return null;
      }

      const seg = tags[tag];
      if (!seg) return null;

      // 0-Z2：默认走项目当前语言（'ch'）；seg 无 'ch' 段时回退 seg.jp——
      //   talk 数据（talktxt / data/talk/*.json）的 jp 段已整体汉化。
      const lang = o.lang || (Elona.Lang && Elona.Lang.current ? Elona.Lang.current() : 'ch');
      let lines = seg[lang];
      if (!lines || !lines.length) lines = seg.jp || seg.en;
      if (!lines || !lines.length) return null;

      let pick = null;
      // 193120-193134：地图 35 且是对话类型时顺序播放（var_58(428) 计数）
      if ((g && (g.getV65(20) | 0) === 35) && t === 106 && npc && (npc.index | 0) > 16
        && (npc.get(27) | 0) === 343 && lines.length > 1) {
        let seq = npc.get(428) | 0;
        if (seq > 100) seq = 0;
        pick = lines[Math.min(seq, lines.length - 1)];
        npc.set(428, (seq + 1) % lines.length);
      } else if (lines.length > 1) {
        const rnd = (g && g.rng && g.rng.rnd) ? g.rng.rnd.bind(g.rng) : (n) => Math.floor(Math.random() * n);
        pick = lines[rnd(lines.length)];
      } else {
        pick = lines[0];
      }
      if (!pick) return null;

      // 台词里的 {player} / {ある} / {Angry} / {seOk} 由 *label_0258 替换（16243-17992）。
      // 原来这里直接 stripMarks 把标记删掉，导致称呼与语气词丢失。
      // 0-Q0 / A150：*label_0258 把 `{seXxx}` 逐条映射到**确切的 `snd N`**
      //   （16431 `{seChangePage}`→snd 1 … 17365 `{se0}`→snd 188），
      //   把 `{Angry}` / `{Question}` 写成 `var_58(79,c)=18+100*3 / 21+100*3`
      //   （289359-289405 用 `\100` 取表情 id 换立绘）。此前 onSound 只按语义名
      //   近似播放、onEmote 未接；现按编号查 sndtable，并把帧号随结果交给视图层。
      let text = this.stripMarks(pick);
      const effects = { sounds: [], emotes: [] };
      if (Elona.TextVar && Elona.TextVar.loaded) {
        text = Elona.TextVar.expand(pick, {
          player: (g && g.player) || null,
          npc,
          lang,
          punct: 3,
          rnd: (n) => ((g && g.rng && g.rng.rnd) ? g.rng.rnd(n) : Math.floor(Math.random() * n)),
          onSound: (info) => {
            effects.sounds.push(info);
            let played = null;
            if (Elona.Audio && Elona.Audio.playIndex && (info.snd | 0) > 0) {
              try { played = Elona.Audio.playIndex(info.snd | 0); } catch (e) { played = null; }
            }
            // 编号无效（音频关闭 / se0 系列原版就没有 wav）时退回语义名近似
            if (!played && Elona.Audio && info.semantic) {
              try { Elona.Audio.play(info.semantic); } catch (e) { /* 忽略 */ }
            }
          },
          onEmote: (frame, ch) => {
            effects.emotes.push(frame | 0);
            if (ch && typeof ch.set === 'function') ch.set(79, frame | 0);
          },
        });
      }

      return {
        text,
        raw: pick,
        tag,
        quiet: QUIET_TYPES.indexOf(t) >= 0,
        effects,
      };
    },

    /**
     * customtalk 的**显示**入口（192942-193157 的完整语义）。
     *
     * 源码流程：
     *   193943  var_1028 = 0 ; var_65(191) = 100     ← 默认「没有自定义台词」
     *   193946  cbit(989) 且台词文件存在 → 载入，var_1028 = 1
     *   193957  否则 var_58(27)==343 → 用内置台词，var_1028 = 1
     *   ...     找到 %txtXXX 段 → 随机取一行写 var_122，**var_65(191) = 0**
     *   193150  var_65(191) = 0 ; return 1           ← 成功
     *   193155  var_1028 为 0（没台词表）→ 不写 191，往下走内置分支
     *
     * 调用方（如 2929 的接收方）随后只看 `var_65(191) == 100`：
     * 为 100 说明「没播自定义台词」，于是用自己的内置文本兜底。
     * 这个「191 作回执」的约定此前没实现，调用方全部走了兜底文本。
     *
     * @param {object} g
     * @param {object} npc
     * @param {number} type talkType
     * @param {object} [opts] { lang, silent }
     * @returns {{spoken:boolean, text:string, tag:string|null, quiet:boolean}}
     */
    speak(g, npc, type, opts) {
      const o = opts || {};
      const t = type | 0;
      const out = { spoken: false, text: '', tag: null, quiet: false };
      if (!TYPES[t]) return out;
      // 193944 / 193156：无论成败都先把回执置 100
      if (g && g.setV65) g.setV65(191, 100);
      const r = this.say(g, npc, t, { lang: o.lang, data: o.data });
      if (!r || !r.text) return out;                       // var_1028 == 0 的路径
      if (g && g.setV65) g.setV65(191, 0);                 // 193150
      out.spoken = true;
      out.text = r.text;
      out.tag = r.tag;
      out.quiet = r.quiet;
      // 193141：非对话类会 `txtef 9`（喊叫），源码 var_209=(155,205,205) 淡青。
      //   QUIET_TYPES 是对话/低语类，不加喊叫色；其余按源码上色。
      if (!o.silent && g && g.log) {
        const who = (npc && npc.name) ? npc.name : '';
        const body = /^[「"『]/.test(r.text) ? r.text : `「${r.text}」`;
        const line = who ? `${who}${body}` : body;
        if (!out.quiet && g.txtef) g.txtef(9);             // 193141
        g.log(line);
      }
      return out;
    },

    /** 列表：所有可用标签名（调试/测试用） */
    tagNames() { return Object.keys(TYPES).map((k) => TYPES[k]); },
  };

  Elona.Talk = Talk;
  if (typeof module !== 'undefined' && module.exports) module.exports = Talk;
})(typeof window !== 'undefined' ? window : global);
