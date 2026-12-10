'use strict';
/**
 * 根目录 config.txt 读取与解析器 —— 对照原版 start.hsp *label_4331 / *label_4332（597715-600473）。
 *
 * 【行为约定】
 *   1. 游戏启动时尝试通过 /api/config 读取项目根目录下的 config.txt。
 *   2. 若根目录存在 config.txt：按原版规则解析并调整游戏配置（Options + Keys）。
 *      文件中未出现的键保留当前默认配置。
 *   3. 若根目录不存在 config.txt：不做任何覆盖，完全沿用修改前的默认配置。
 */
(function (global) {
  const Elona = global.Elona = global.Elona || {};

  /** 原版 config.txt 中的数值型配置键（int(...)） */
  const INT_KEYS = new Set([
    'language', 'msg_box', 'alert_wait', 'anime_wait', 'story', 'extraRace',
    'titleEffect', 'extraHelp', 'record', 'atk_select', 'dust_select',
    'cutin_select', 'travelExp_select', 'startRun', 'attackWait', 'walkWait',
    'autoTurnType', 'runWait', 'autoNumlock', 'net', 'netWish', 'netChat',
    'joypad', 'serverList', 'charamake_wiz', 'skipRandEvents', 'damage_show',
    'ignoreDislike', 'fullscreen', 'windowX', 'windowY', 'windowW', 'windowH',
    'windowAnime', 'scroll', 'scroll_run', 'alwaysCenter', 'envEffect',
    'attackAnime', 'exAnime', 'shadow', 'objectShadow', 'scr_sync',
    'msg_trans', 'msg_addTime', 'title_dialog', 'operate', 'sound', 'music',
    'heartbeat', 'hide_autoIdentify', 'hide_shopResult', 'fontVfix1',
    'fontSfix1', 'msg_log', 'wait1', 'infVerType', 'clockX', 'clockW',
    'clockH', 'dateFix', 'fontSize', 'msgLine', 'tileSize', 'key_sCancel', 'zkey', 'xkey',
  ]);

  /** 原版 config.txt 中的字符串型配置键 */
  const STR_KEYS = new Set(['font1', 'font2', 'defLoadFolder']);

  /** 原版方向键名 → 移动方向码（1..9） */
  const MOVE_KEY_MAP = {
    key_southwest: 1,
    key_south: 2,
    key_southeast: 3,
    key_west: 4,
    key_wait: 5,
    key_east: 6,
    key_northwest: 7,
    key_north: 8,
    key_northeast: 9,
  };

  /** 原版动作键名 → Elona.Keys 动作 id */
  const ACTION_KEY_MAP = {
    key_look: 'look',
    key_search: 'search',
    key_dig: 'dig',
    key_bash: 'bash',
    key_rest: 'rest',
    key_hijump: 'hijump',
    key_close: 'close',
    key_goUp: 'goUp',
    key_goDown: 'goDown',
    key_interact: 'interact',
    key_target: 'target',
    key_alter: 'alter',
    key_material: 'material',
    key_get: 'get',
    key_get2: 'get',
    key_drop: 'drop',
    key_inventory: 'inventory',
    key_quickinv: 'quickinv',
    key_eat: 'eat',
    key_read: 'read',
    key_drink: 'drink',
    key_zap: 'zap',
    key_use: 'use',
    key_open: 'open',
    key_dip: 'dip',
    key_offer: 'offer',
    key_throw: 'throw',
    key_wear: 'wear',
    key_wipe: 'wipe',
    key_itemstack: 'itemstack',
    key_give: 'give',
    key_pray: 'pray',
    key_fire: 'fire',
    key_cast: 'cast',
    key_skill: 'skill',
    key_apply: 'skill',
    key_ammo: 'ammo',
    key_charainfo: 'charainfo',
    key_journal: 'journal',
    key_trait: 'trait',
    key_msglog: 'msglog',
    key_help: 'help',
    key_pageup: 'pageup',
    key_pagedown: 'pagedown',
    key_save: 'save',
    key_cancel: 'cancel',
    key_esc: 'esc',
    key_enter: 'enter',
    key_quick: 'quickslot',
    key_mode: 'quickslot',
    // start.hsp 600455-600464：key_mode（z）= 情報切替、key_mode2（*）= 大事なもの指定。
    //   key_mode2 单独成动作（lockitem），与 key_target（地图手动索敌）互不影响。
    key_mode2: 'lockitem',
  };

  /**
   * 解析 config.txt 文本（对照 start.hsp *label_4331 / *label_4332）。
   * @param {string} text
   * @returns {{ raw: object, options: object, keys: object }}
   */
  function parse(text) {
    const raw = Object.create(null);
    const lines = String(text || '').split(/\r?\n/);

    for (const line of lines) {
      if (!line) continue;
      const trimmed = line.trim();
      if (!trimmed || trimmed[0] === '[' || trimmed[0] === '(') continue;

      // *label_4332 600344-600356：key_set. ,a,b,c,... 提取逗号后 1 字符
      if (line.indexOf('key_set.') !== -1) {
        const idx = line.indexOf('key_set.');
        const rest = line.slice(idx + 'key_set.'.length);
        const chars = [];
        let pos = 0;
        while (pos < rest.length) {
          const comma = rest.indexOf(',', pos);
          if (comma === -1 || comma + 1 >= rest.length) break;
          const ch = rest[comma + 1];
          if (ch && ch !== '\t' && ch !== ' ' && ch !== '\r' && ch !== '\n') {
            chars.push(ch);
          }
          pos = comma + 2;
        }
        if (chars.length) raw.key_set = chars;
        continue;
      }

      // 普通配置行：key.\t"val1"  或  fontSize .\t"14"
      const m = /^\s*([A-Za-z0-9_]+)\s*\.(.*)$/.exec(line);
      if (!m) continue;
      const key = m[1];
      const rest = m[2];
      const vals = [];
      let p = 0;
      while (p < rest.length) {
        const q1 = rest.indexOf('"', p);
        if (q1 === -1) break;
        // *label_4331：原版就是「找到一对引号、取中间内容」，没有转义。
        //   所以 `key_cancel.	"\"` 的值是单个 `\`（反斜杠键），不是引号键。
        const q2 = rest.indexOf('"', q1 + 1);
        if (q2 === -1) break;
        vals.push(rest.slice(q1 + 1, q2));
        p = q2 + 1;
      }
      if (vals.length) {
        raw[key] = vals;
      }
    }

    return normalize(raw);
  }

  /**
   * 将原始键值对归一化为 Options 覆写表与 Keys 覆写表，
   * 并执行 start.hsp 行 600359-600472 的联动与边界修补。
   */
  function normalize(raw) {
    const options = Object.create(null);
    const bindings = Object.create(null);
    let moveKeys = null;
    let menuKeys = null;
    let shiftAsEsc = null;

    const toInt = (s) => {
      const n = parseInt(String(s || '').trim(), 10);
      return Number.isFinite(n) ? n : 0;
    };

    // 1) 数值与字符串选项
    for (const key of Object.keys(raw)) {
      if (key === 'key_set') {
        menuKeys = raw.key_set.slice();
        continue;
      }
      const vals = raw[key];
      if (!vals || !vals.length) continue;
      if (INT_KEYS.has(key)) {
        options[key] = toInt(vals[0]);
      } else if (STR_KEYS.has(key)) {
        options[key] = String(vals[0]);
      }
    }

    // 2) start.hsp *label_4332 边界修补（600379-600393）
    if ('scr_sync' in options && options.scr_sync === 0) options.scr_sync = 3;
    if ('runWait' in options && options.runWait === 0) options.runWait = 5;
    if ('walkWait' in options && options.walkWait < 1) options.walkWait = 1;
    if ('attackWait' in options && options.attackWait < 1) options.attackWait = 1;
    if ('anime_wait' in options && options.anime_wait >= 20) options.anime_wait = 1000;
    if ('msgLine' in options && options.msgLine < 1) options.msgLine = 4;
    if ('windowW' in options && options.windowW < 400) options.windowW = 800;
    if ('windowH' in options && options.windowH < 300) options.windowH = 600;

    // language = -1（原版启动弹窗二选一）在 Web 端回退为默认中文 2
    if ('language' in options) {
      if (options.language < 0 || options.language > 2) {
        delete options.language;
      }
    }

    // anime_wait=0 在原版表示禁用所有动画；若未单独指定 windowAnime 则同步关闭
    if ('anime_wait' in options && !('windowAnime' in options)) {
      options.windowAnime = options.anime_wait === 0 ? 0 : 1;
    }

    // 3) 键盘特殊开关（key_sCancel）
    if ('key_sCancel' in options) {
      shiftAsEsc = !!options.key_sCancel;
    }

    // 4) 移动键（key_north..key_wait：原版如 "8 "，取 trim 后的字符）
    for (const k of Object.keys(MOVE_KEY_MAP)) {
      if (!raw[k] || !raw[k].length) continue;
      const ch = String(raw[k][0]).trim();
      if (!ch) continue;
      if (!moveKeys) moveKeys = Object.create(null);
      moveKeys[ch] = MOVE_KEY_MAP[k];
    }

    // 5) 动作键（key_*）：第一列为键盘键（第二列如 "6"/"11" 为原版手柄按钮编号，不占用键盘数字移动键）
    const addBind = (actionId, keyStr) => {
      if (!actionId || !keyStr) return;
      if (!bindings[actionId]) bindings[actionId] = [];
      if (bindings[actionId].indexOf(keyStr) < 0) bindings[actionId].push(keyStr);
    };

    for (const k of Object.keys(ACTION_KEY_MAP)) {
      if (!raw[k] || !raw[k].length) continue;
      const ch = String(raw[k][0]);
      if (!ch) continue;
      const actionId = ACTION_KEY_MAP[k];
      addBind(actionId, ch);
    }

    // key_esc / key_enter / key_cancel 在浏览器里保留常用物理键兜底，避免配置 "^" / "\" 后无法按键
    if (bindings.esc && bindings.esc.indexOf('Escape') < 0) bindings.esc.push('Escape');
    if (bindings.enter && bindings.enter.indexOf('Enter') < 0) bindings.enter.push('Enter');
    if (bindings.cancel && bindings.cancel.indexOf('0') < 0 && !raw.key_get2) bindings.cancel.push('0');

    // 6) start.hsp 600359-600378：zkey / xkey 联动覆盖
    if ('zkey' in options) {
      if (options.zkey === 0) {
        bindings.quickslot = ['z'];
        bindings.zap = ['Z'];
      } else if (options.zkey === 1) {
        bindings.quickslot = ['Z'];
        bindings.zap = ['z'];
      }
    }
    if ('xkey' in options) {
      if (options.xkey === 0) {
        bindings.quickinv = ['x'];
        bindings.inventory = ['X'];
      } else if (options.xkey === 1) {
        bindings.quickinv = ['X'];
        bindings.inventory = ['x'];
      }
    }

    // 7) start.hsp 600455-600469：缺省补齐
    if (Object.keys(raw).length > 0) {
      if (!raw.key_mode && !raw.key_quick && !('zkey' in options)) addBind('quickslot', 'z');
      if (!raw.key_ammo) addBind('ammo', 'A');
    }

    return {
      raw,
      options,
      keys: {
        shiftAsEsc,
        menuKeys,
        moveKeys,
        bindings,
      },
    };
  }

  /**
   * 将解析后的配置应用到 Elona.Options 与 Elona.Keys。
   * 仅当 config.txt 存在且有有效内容时覆盖对应字段；否则保持原有默认配置。
   */
  function applyParsed(parsed) {
    if (!parsed) return false;
    const hasOpts = parsed.options && Object.keys(parsed.options).length > 0;
    const k = parsed.keys || {};
    const hasKeys = (k.shiftAsEsc !== null)
      || !!k.menuKeys
      || !!k.moveKeys
      || (k.bindings && Object.keys(k.bindings).length > 0);
    if (!hasOpts && !hasKeys) return false;

    if (Elona.Options && hasOpts) {
      Object.assign(Elona.Options.values, parsed.options);
      if (typeof Elona.Options.apply === 'function') {
        Elona.Options.apply();
      }
    }

    if (Elona.Keys && hasKeys) {
      if (typeof Elona.Keys.applyConfig === 'function') {
        Elona.Keys.applyConfig(k);
      } else {
        if (k.shiftAsEsc !== null) Elona.Keys.shiftAsEsc = !!k.shiftAsEsc;
        if (k.menuKeys) Elona.Keys.menuKeys = k.menuKeys.slice();
        if (k.moveKeys) Elona.Keys.moveCharMap = Object.assign({}, k.moveKeys);
        if (k.bindings) {
          for (const id of Object.keys(k.bindings)) {
            if (k.bindings[id] && k.bindings[id].length) {
              Elona.Keys.bindings[id] = k.bindings[id].slice();
            }
          }
        }
      }
    }

    Config.loaded = true;
    Config.parsed = parsed;
    return true;
  }

  /**
   * 按常见编码顺序解码 config.txt 字节流（UTF-8 → Shift_JIS/cp932 → GBK → UTF-8 容错）。
   * @param {ArrayBuffer} buf
   * @returns {string}
   */
  function decodeConfigBytes(buf) {
    if (typeof TextDecoder !== 'function') {
      return '';
    }
    const bytes = new Uint8Array(buf);
    for (const enc of ['utf-8', 'shift_jis', 'gbk']) {
      try {
        return new TextDecoder(enc, { fatal: true }).decode(bytes);
      } catch (e) { /* 尝试下一种编码 */ }
    }
    return new TextDecoder('utf-8').decode(bytes);
  }

  /**
   * 尝试直接从静态路径读取 config.txt（兼容 `python -m http.server` 等纯静态服务器）。
   * @param {string} url
   * @returns {Promise<string|null>}
   */
  async function fetchTextFile(url) {
    try {
      const resp = await fetch(url, { cache: 'no-store' });
      if (!resp || !resp.ok) return null;
      const ct = (resp.headers && resp.headers.get && resp.headers.get('content-type')) || '';
      if (ct.toLowerCase().indexOf('text/html') !== -1) return null;
      const buf = await resp.arrayBuffer();
      const text = decodeConfigBytes(buf);
      if (!text || /^\s*</.test(text)) return null;
      return text;
    } catch (e) {
      return null;
    }
  }

  /**
   * 启动时从前端直接 HTTP 请求读取 config.txt（就像读取 web/data 目录下的静态资源文件一样，纯 Web 架构，不需要任何 py 或 java 后端）。
   * 依次尝试当前路径 `config.txt` 与上级相对路径 `../config.txt`。
   * 若文件存在则按 UTF-8/Shift_JIS/GBK 容错解码后解析应用；若文件不存在，则静默保留现有默认配置。
   */
  async function loadAndApply() {
    Config.loaded = false;
    Config.parsed = null;
    if (typeof fetch !== 'function') return false;

    // 1) 优先读取当前 web 目录下的 config.txt（如 http://localhost:8900/web/config.txt，同 web/data/ 目录静态文件读取原理）
    let content = await fetchTextFile('config.txt');

    // 2) 若位于子路径下，尝试读取上级根目录的 config.txt
    if (content === null && typeof location !== 'undefined' && /\/[^/]+\//.test(location.pathname || '')) {
      content = await fetchTextFile('../config.txt');
    }

    if (typeof content !== 'string' || !content) return false;
    const parsed = parse(content);
    return applyParsed(parsed);
  }

  const Config = {
    loaded: false,
    parsed: null,
    parse,
    normalize,
    applyParsed,
    loadAndApply,
  };

  Elona.Config = Config;
})(typeof window !== 'undefined' ? window : global);
