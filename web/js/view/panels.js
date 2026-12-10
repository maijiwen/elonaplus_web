'use strict';
/**
 * 信息面板层 —— 对应原版 key_* 里的信息类快捷键。
 *
 * 面板全部由 JS 动态创建（不改动 index.html 的结构），统一挂在 #screen 的父容器
 * (.stage) 内，样式见 css/style.css 的 `.pui-*` 段。
 *
 * 面板与按键的对应（config.txt 键名 → 本模块方法）：
 *   key_charainfo (c) → openCharaInfo   原版 label_2784
 *   key_skill     (a) → openSkills      原版 label_2739
 *   key_wipe      (W) → openSkills(3)   原版 label_2743（技能第 3 页：广域能力）
 *   key_trait     (F) → openTraits      原版 label_2695
 *   key_journal   (j) → openJournal     原版 label_2700
 *   key_msglog    (/) → openMsgLog      原版 label_4325
 *   key_help      (?) → openHelp        原版 label_4319
 *   key_look      (l) → openLook        原版 label_2675
 *   Esc / key_esc      → openMenu       原版 label_4367
 *   key_save      (S) → openSaveSlots   原版 label_2845
 *
 * 说明：原版这些画面都是 HSP 直接绘制的窗口；本实现用等价的 HTML 面板，
 * 内容字段尽量与源码一致（字段来源见各处注释）。凡数据不足的项留空，不臆造。
 */
(function (global) {
  const Elona = global.Elona = global.Elona || {};
  const idiv = (a, b) => (b === 0 ? 0 : ((a / b) | 0));
  // 0-Z50：这些 kind 都是「从物品里选一件」的窗口，统一改用 X 背包的 Canvas 外观；
  // 各方法里的 rows/filter 逻辑不动，只在 open() 这一层换皮。
  const CANVAS_ITEM_KINDS = {
    'container-pick': 1,
  };

  // 0-Z0：ペットとの再会 / 隠れていたもの（事件 12 / 38）的选项台词表。
  //   读 data/text/pet_reunion.json（zh 优先，空则回退 jp），boot 即拉取；
  //   未就绪 / 加载失败时 openPetReunion 用内置兜底。用户翻译只需改该 json 的 zh。
  let PET_REUNION_TXT = null;
  try {
    fetch('data/text/pet_reunion.json').then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (j) PET_REUNION_TXT = j; }).catch(() => { });
  } catch (e) { /* file:// 等环境：静默走兜底 */ }


  const ATTR_NAMES = [
    [10, 'Strength 筋力'], [11, 'Constitution 耐久'], [12, 'Dexterity 器用'], [13, 'Perception 感覚'],
    [14, 'Learning 習得'], [15, 'Will 意志'], [16, 'Magic 魔力'], [17, 'Charisma 魅力'],
  ];

  const GOD_NAMES = null;   // 由 MapFeat.GOD_NAMES 提供

  /** 12 项属性耐性（var_82(50..61)）—— 人物信息窗的「耐性」页 */
  // 耐性索引 → 名称。名称取自源码 `var_81(50..61)`（3761-3893）：
  //   火炎 / 冷気 / 電撃 / 暗黒 / 幻惑 / 毒 / 地獄 / 音 / 神経 / 混沌 / 魔法 / 出血
  //   注意 58 是「神経」不是「神」——以前缩写成「神」，与 feat 160 的 +神经 对不上。
  const RESIST_ROWS = [
    [50, '火焰'], [51, '冷气'], [52, '电击'], [53, '暗黑'],
    [54, '幻惑'], [55, '毒'], [56, '地狱'], [57, '音'],
    [58, '神经'], [59, '混沌'], [60, '魔法'], [61, '出血'],
  ];

  /**
   * 耐性评价九档（9084 的 `var_333`，294042-294044 用
   * `var_333(limit(var_82(id)/100, 0, 8))` 取档）：
   *   0 致命的な弱点 / 1 弱点 / 2 耐性なし / 3 弱い耐性 / 4 普通の耐性
   *   5 強い耐性 / 6 素晴らしい耐性 / 7 凄まじい耐性 / 8 至上の耐性
   */
  const RESIST_RANKS = [
    '致命弱点', '弱点', '无耐性', '弱耐性', '普通耐性',
    '强耐性', '出色耐性', '惊人耐性', '至上耐性',
  ];

  /** 取面板根（open 之前返回 null） */
  function E_(g) {
    void g;
    return (P && P.root) ? P.root : null;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  /** 往消息窗推一行（面板里到处在用，统一收口） */
  function pmsg(t) {
    if (t && Elona.UI && Elona.UI.pushMessage) Elona.UI.pushMessage(t);
    return t;
  }

  // ------------------------------------------------------------------
  // 日记书本（*label_2701，286144-286230）
  // ------------------------------------------------------------------
  /** 行前缀颜色码 → CSS class（源码 286160-286195 的 @XX 分支） */
  const BOOK_CLS = {
    qm: 'qm',        // @QM 红（200,0,0）
    qd: 'qd',        // @QD 橙（200,100,0）
    qc: 'qc',        // @QC 绿（0,100,0）
    qs: 'qs',        // @QS 青（0,100,100）
    ql: 'ql',        // @QL 橄榄（100,100,0）
    head: 'qm',
    blue: 'bl',      // @BL 深蓝（0,0,100）
    red: 're',       // @RE 深红（100,0,0）
    done: 'qc',
    body: 'body',
    plain: 'body',
  };

  /** 按像素宽度折行：全角 12px / 半角 6px（与 12px 字号 + 306px 栏宽对应） */
  function wrapBook(text, maxPx) {
    const s = String(text == null ? '' : text);
    if (!s) return [''];
    const out = [];
    // 0-Z94：文本里可能内嵌 `\n`（子任务 stage 的「(标题)\n正文」、英文
    //   Income 段的 '\nDeadline:' 等）。必须在此处硬换行成两行：
    //   若把 `\n` 留在同一个 `.bk-line` 里，CSS 的 `white-space:pre` 会在
    //   16px 高的行内再画第二行并溢出到下一行，造成两行文字重影（日志截图蓝框）。
    for (const para of s.split('\n')) {
      if (para === '') { out.push(''); continue; }
      let cur = '', w = 0;
      for (const ch of para) {
        const cw = (ch.codePointAt(0) > 0x2000) ? 12 : 6;
        if (w + cw > maxPx && cur) { out.push(cur); cur = ''; w = 0; }
        cur += ch; w += cw;
      }
      if (cur) out.push(cur);
    }
    return out.length ? out : [''];
  }

  const P = {
    root: null,
    kind: null,
    sel: 0,
    charaPage: 0,
    charaCursor: 0,   // 人物信息窗列表页的光标行
    blessCursor: 0,   // 人物信息窗第 1 页「祝福与诅咒」的光标（var_2230）
    rows: [],          // 当前面板的可选行
    onPick: null,      // 物品选择器的回调
    keyCapture: null,  // 键位设置：正在等待输入的 action id

    // ---------- DOM ----------
    ensure() {
      if (this.root) return this.root;
      // 挂到 body：标题画面（#game 尚未激活）也能打开选项面板
      const stage = document.body;
      const el = document.createElement('div');
      el.id = 'pui';
      el.className = 'pui hidden';
      el.innerHTML = '<div class="pui-box"><div class="pui-head"><span id="pui-title"></span>'
        + '<span class="pui-hint" id="pui-hint">Esc 关闭</span></div>'
        + '<div class="pui-body" id="pui-body"></div></div>';
      stage.appendChild(el);
      el.addEventListener('click', (ev) => {
        // 0-U0：键盘确认（confirm）里合成的 click 不再回灌，否则会无限递归
        if (ev.__keyboard) return;
        const rows = this.rowEls();
        const row = ev.target.closest('.pui-row, .pui-opt');
        if (row) {
          const i = rows.indexOf(row);
          if (i >= 0) this.sel = i;
          this.renderSel();
          this.confirm();
        }
      });
      this.root = el;
      this.paperTile();
      return el;
    },

    /**
     * 0-DG：窗口底色与原版的 `window`（interface.bmp）保持一致。
     * 从 interface.bmp 的内部纹理里裁一块可无缝平铺的 144×96（x 周期 18 格×8px、
     * y 周期 12 格×8px，见 uikit.drawWindow），转成 data URI 交给 CSS 的 --pui-tile。
     */
    paperTile() {
      if (this._paperDone) return;
      this._paperDone = true;
      const img = new Image();
      img.onload = () => {
        try {
          const cv = document.createElement('canvas');
          cv.width = 144; cv.height = 96;
          cv.getContext('2d').drawImage(img, 64, 96, 144, 96, 0, 0, 144, 96);
          document.documentElement.style.setProperty('--pui-tile', `url(${cv.toDataURL('image/png')})`);
        } catch (e) { /* 取不到纹理就退回 CSS 里的米色 */ }
      };
      img.onerror = () => { };
      img.src = 'assets/graphic/interface.bmp';
    },

    isOpen() { return !!(this.root && !this.root.classList.contains('hidden')); },

    close() {
      if (this.root) this.root.classList.add('hidden');
      this.kind = null;
      this.rows = [];
      this.onPick = null;
      this.onActivate = null;
      this.keyCapture = null;
      const cb = this.onClose;
      this.onClose = null;
      if (cb) cb();
    },

    /** 打开一个通用面板 */
    open(kind, title, html, opts) {
      // 0-DG：同一时间只允许一个窗口 —— 关掉物品窗口（Canvas）与 NPC/商店/委托板
      if (Elona.UI) {
        if (Elona.UI.invOpen && !(opts && opts.keepInv)) Elona.UI.closeInventory();
        for (const id of ['npc', 'shop', 'quest']) {
          // 0-Z21：训练师的技能列表是 NPC 对话的**子窗口**，原版叠在对话上，
          //   关掉后要回到原对话，所以保留 npc 容器不隐藏。
          if (opts && opts.keepNPC && id === 'npc') continue;
          const el = Elona.UI.el(id);
          if (el) el.classList.add('hidden');
        }
      }
      // 0-Z50：容器类「选一件物品」的窗口也走 X 背包同款 Canvas 外观。
      // 这里只换皮：rows 仍由各方法按原逻辑构造，onPick 收到原来的 {idx,item} 行。
      if (Elona.UI && Elona.UI.openItemPicker && CANVAS_ITEM_KINDS[kind]
        && opts && typeof opts.onPick === 'function' && Array.isArray(this.rows)
        && this.rows.every((r) => r && ((r.item && r.item.f) || r.f))) {
        Elona.UI.openItemPicker(Elona.game, {
          title,
          rows: this.rows,
          cmdBar: !!(opts && opts.cmdBar),
          cmdId: (opts && opts.cmdId) | 0,
          decorate: (it) => {
            const Kit = Elona.UiKit;
            const w = (it.f[7] | 0) * (it.f[0] | 0);
            return Kit ? Kit.cnvweight(w) : String(w);
          },
          onPick: (idx, item) => opts.onPick({ idx, item }),
          onCancel: opts.onCancel || null,
        });
        return true;
      }
      const el = this.ensure();
      this.kind = kind;
      // 注意：rows 由各面板在调用 open() 之前设置；这里只接受显式覆盖
      if (opts && opts.rows) this.rows = opts.rows;
      this.sel = 0;
      this.onPick = (opts && opts.onPick) || null;
      this.onActivate = null;                 // 面板自己的「回车确定」实现（见 confirm）
      el.querySelector('#pui-title').textContent = title;
      el.querySelector('#pui-hint').textContent = (opts && opts.hint) || 'Esc 关闭';
      const body = el.querySelector('#pui-body');
      this.onKeyFn = null;                    // 面板切换时清掉上一个面板的专属按键
      body.onclick = null;                    // 清掉上一个面板专属的点击处理（存档槽用）
      body.innerHTML = html;
      el.classList.remove('hidden');
      // opts.cls：祭坛画面（altar-box）等需要整块自定义底图的窗口
      el.querySelector('.pui-box').className = 'pui-box'
        + (opts && opts.wide ? ' wide' : '')
        + (opts && opts.cls ? ' ' + opts.cls : '');
      // 0-U0：opts.bare —— 不画顶栏（材料窗口自己画「◆ 所持材料 / ◆ 说明」列头）
      el.querySelector('.pui-head').style.display = (opts && opts.bare) ? 'none' : '';
      this.renderSel();
    },

    /** 当前面板的可选行（DOM 顺序；`.pui-opt` 给表格行用，不带 flex 布局） */
    rowEls() {
      if (!this.root) return [];
      return Array.prototype.slice.call(
        this.root.querySelectorAll('.pui-row, .pui-opt'));
    },

    rowCount() { return this.rowEls().length; },

    renderSel() {
      if (!this.root) return;
      const rows = this.rowEls();
      rows.forEach((r, i) => r.classList.toggle('sel', i === this.sel));
      const cur = rows[this.sel];
      if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest' });
    },

    /**
     * 简单的「选一行」窗口（原版 *label_2683 的通用列表，用在本项目的
     * 搭档编成等场合）。↑/↓ 移动，Enter 确定，Esc 取消。
     */
    chooseRow(title, labels, cb) {
      const rows = (labels || []).map((t, i) => ({ i, t }));
      if (!rows.length) { if (cb) cb(-1); return; }
      const html = rows.map((r) => `<div class="pui-row" data-i="${r.i}">`
        + `<span class="pui-key">${'abcdefghijklmnopqrs'[r.i] || ''}</span>`
        + `<span class="pui-name">${esc(r.t)}</span></div>`).join('');
      this.open('choose', title, html, {
        hint: '↑/↓ 选择　Enter 确定　Esc 取消',
        rows,
        onPick: (row) => {
          this.close();
          if (cb) cb(row.i | 0);
        },
      });
    },

    /** 改名（原版「名前をつける」，289724 → var_63(0)） */
    openRename(g, who, onDone) {
      this.rows = [];
      const cur = (who && typeof who.name === 'string') ? who.name : '';
      const html = '<div class="pui-note">输入新的名字。</div>'
        + '<div style="padding:10px 4px"><input id="rename-in" type="text" maxlength="24" '
        + `value="${esc(cur)}" style="width:100%;box-sizing:border-box;font-size:15px;padding:6px 8px" /></div>`
        + '<div class="pui-dim">Enter 确定 · Esc 取消</div>';
      this.open('rename', '名前 / Name', html, { hint: 'Enter 确定 · Esc 取消' });
      const inp = document.getElementById('rename-in');
      if (!inp) return;
      setTimeout(() => { inp.focus(); inp.select(); }, 0);
      const submit = () => {
        const name = String(inp.value || '').trim();
        this.close();
        if (!name) { if (onDone) onDone({ ok: false, message: '名字不能为空。' }); return; }
        const old = who.name;
        who.name = name;
        if (who.cname === old) who.cname = name;   // 显示名沿用旧值时同步
        const msg = `名字改成了「${name}」。`;
        if (g && g.log) g.log(msg);
        if (onDone) onDone({ ok: true, message: msg, name });
      };
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); submit(); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.close(); }
      });
    },

    /** 别名（…の変容 454 → *label_2725 的输入窗，320265-320271） */
    openAlias(g, who, onDone) {
      this.rows = [];
      const cur = (who && typeof who.alias === 'string') ? who.alias : '';
      const html = '<div class="pui-note">输入新的别名（会显示在名字后面的「」里）。</div>'
        + '<div style="padding:10px 4px"><input id="alias-in" type="text" maxlength="24" '
        + `value="${esc(cur)}" style="width:100%;box-sizing:border-box;font-size:15px;padding:6px 8px" /></div>`
        + '<div class="pui-dim">Enter 确定 · Esc 取消</div>';
      this.open('alias', '別名 / Alias', html, { hint: 'Enter 确定 · Esc 取消' });
      const inp = document.getElementById('alias-in');
      if (!inp) return;
      setTimeout(() => { inp.focus(); inp.select(); }, 0);
      const submit = () => {
        const alias = String(inp.value || '').trim();
        this.close();
        if (!alias) { if (onDone) onDone({ ok: false }); return; }
        who.alias = alias;
        who.cname = `${who.name || ''}「${alias}」`;   // 原版 var_63(0)+「var_63(1)」
        const msg = `别名改成了「${alias}」。`;
        if (g && g.log) g.log(msg);
        if (onDone) onDone({ ok: true, message: msg, alias });
      };
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); submit(); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.close(); }
      });
    },

    // ======================================================================
    // 0-EP：「誰が使用する？」效果本体（core/itemfx_use.js）用到的通用窗口
    // ======================================================================
    /**
     * 文本输入窗（原版 `*label_2892`，304911 附近；`var_478` 保存结果）。
     *   哲学家面具 59「新しい種族は？」、空白名片 60「新しい職業は？」用它。
     * @param {string} title 标题
     * @param {string} cur   初始值
     * @param {function(string|null)} onDone 确定 → 文本；取消 → null
     * @param {object} [opts] { note }
     */
    openTextInput(title, cur, onDone, opts) {
      const o = opts || {};
      this.rows = [];
      const id = 'pui-textin';
      const html = `<div class="pui-note">${esc(o.note || '请输入文字。')}</div>`
        + '<div style="padding:10px 4px"><input id="' + id + '" type="text" maxlength="24" '
        + `value="${esc(cur || '')}" style="width:100%;box-sizing:border-box;font-size:15px;padding:6px 8px" /></div>`
        + '<div class="pui-dim">Enter 确定 · Esc 取消</div>';
      this.open('textinput', title, html, { hint: 'Enter 确定 · Esc 取消' });
      const inp = document.getElementById(id);
      if (!inp) return;
      setTimeout(() => { inp.focus(); inp.select(); }, 0);
      let done = false;
      const finish = (v) => { if (done) return; done = true; if (onDone) onDone(v); };
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault(); e.stopPropagation();
          const v = String(inp.value || '');
          this.onClose = null;
          this.close();
          finish(v);
        } else if (e.key === 'Escape') {
          e.preventDefault(); e.stopPropagation();
          this.onClose = null;
          this.close();
          finish(null);
        }
      });
      this.onClose = () => finish(null);
    },

    /**
     * y/n 确认窗（原版 `*label_2896` 的 `var_487(0,0)=y` / `(0,1)=n` 两行菜单）。
     *   星光笔 62「発動には魔法のインクを N 個消費する。効果を発動する？」用它。
     *   注意原版 `var_444 == 0` 才是「y」，1 是「n」。
     */
    openConfirm(title, onDone, opts) {
      const o = opts || {};
      const yes = o.yes || '是';
      const no = o.no || '否';
      this.rows = [{ v: true, t: yes }, { v: false, t: no }];
      const html = `<div class="pui-note">${esc(title)}</div>`
        + `<div class="pui-row" data-i="0"><span class="pui-key">y</span><span class="pui-name">${esc(yes)}</span></div>`
        + `<div class="pui-row" data-i="1"><span class="pui-key">n</span><span class="pui-name">${esc(no)}</span></div>`;
      let done = false;
      const finish = (v) => { if (done) return; done = true; if (onDone) onDone(!!v); };
      // 0-Z98：外观对齐原版 `*label_2896` 的两项菜单 —— 小羊皮纸窗、无标题栏，
      //   每行左端是键帽（y / n），选中行文字套浅色框并在右端显示 ◆。
      this.open('confirm', o.title || '确认', html, {
        cls: 'confirm',
        bare: true,
        keepInv: !!o.keepInv,
        hint: '',
        onPick: (row) => {
          this.onClose = null;
          this.close();
          finish(!!row.v);
        },
      });
      this.onKeyFn = (e) => {
        if (e.key === 'y' || e.key === 'Y') {
          this.onClose = null; this.close(); finish(true); return true;
        }
        if (e.key === 'n' || e.key === 'N') {
          this.onClose = null; this.close(); finish(false); return true;
        }
        if (e.key === '5') {
          this.confirm(); return true;
        }
        if (e.key === 'ArrowUp' || e.key === '8' || e.key === 'ArrowDown' || e.key === '2'
          || e.key === 'Enter' || e.key === ' ') {
          return false;
        }
        return !!o.keepInv;
      };
      this.onClose = () => finish(false);
    },

    /**
     * 数字计数器弹窗（原版 `*label_2892` 的 `var_428(4) != 0` 分支，304919-304986）。
     *   ←/4 减 1（小于 min 回绕到 max），→/6 加 1（大于 max 回绕到 min），
     *   ↓/2 设为 min，↑/8 设为 max，Enter/空格/5 确定，Esc 取消。
     * @param {string} title
     * @param {number} min
     * @param {number} max
     * @param {number} init
     * @param {function(number|null)} onDone 确定 → 整数；取消 → null
     * @param {object} [opts] { keepInv?: boolean }
     */
    openNumberInput(title, min, max, init, onDone, opts) {
      const o = opts || {};
      const lo = Math.max(1, min | 0);
      const hi = Math.max(lo, max | 0);
      let val = Math.max(lo, Math.min(hi, (init !== undefined ? init : hi) | 0));
      this.rows = [];
      const html = `<div class="pui-note">${esc(title || '数量？')}</div>`
        + '<div class="pui-num-row">'
        + '<button type="button" class="pui-num-btn" data-d="-1" title="减少 (←)">◀</button>'
        + `<span class="pui-num-val" id="pui-num-val">${val}(${hi})</span>`
        + '<button type="button" class="pui-num-btn" data-d="1" title="增加 (→)">▶</button>'
        + '</div>'
        + '<div class="pui-dim pui-num-hint">←/→ 调整 · ↑最大 / ↓最小 · Enter 确定</div>';
      let done = false;
      const finish = (v) => { if (done) return; done = true; if (onDone) onDone(v); };
      this.open('numinput', '数量', html, {
        cls: 'numinput',
        bare: true,
        keepInv: !!o.keepInv,
        hint: '',
      });
      const valEl = document.getElementById('pui-num-val');
      const sync = () => {
        if (valEl) valEl.textContent = `${val}(${hi})`;
      };
      const step = (d) => {
        val += d;
        if (val < lo) val = hi;
        if (val > hi) val = lo;
        sync();
      };
      const body = this.root && this.root.querySelector('#pui-body');
      if (body) {
        body.onclick = (ev) => {
          const btn = ev.target && ev.target.closest ? ev.target.closest('.pui-num-btn') : null;
          if (!btn) return;
          ev.stopPropagation();
          step(parseInt(btn.getAttribute('data-d'), 10) || 0);
        };
      }
      this.onKeyFn = (e) => {
        if (e.key === 'ArrowLeft' || e.key === '4') { step(-1); return true; }
        if (e.key === 'ArrowRight' || e.key === '6') { step(1); return true; }
        if (e.key === 'ArrowDown' || e.key === '2') { val = lo; sync(); return true; }
        if (e.key === 'ArrowUp' || e.key === '8') { val = hi; sync(); return true; }
        if (e.key === 'Enter' || e.key === ' ' || e.key === '5') {
          this.onClose = null;
          this.close();
          finish(val);
          return true;
        }
        return true;
      };
      this.onClose = () => finish(null);
    },

    /**
     * 多选项菜单（原版 `var_485` 多行 `txtselect`）。
     *   选项值由调用方给出，onDone 收到 `options[i].value`；取消时收到 -1。
     * @param {string} title
     * @param {Array<{text:string,value:any}>} options
     * @param {function(any)} onDone
     * @param {{title?:string,note?:string}} [opts]
     */
    openChoiceList(title, options, onDone, opts) {
      const list = (options || []).filter(Boolean);
      if (!list.length) { if (onDone) onDone(-1); return; }
      this.rows = list.map((x, i) => ({ v: i, t: x.text }));
      const note = title ? `<div class="pui-note">${esc(title)}</div>` : '';
      const html = note + list.map((x, i) =>
        `<div class="pui-row" data-i="${i}"><span class="pui-key">${i + 1}</span>`
        + `<span class="pui-name">${esc(x.text)}</span></div>`).join('');
      let done = false;
      const finish = (v) => { if (done) return; done = true; if (onDone) onDone(v); };
      // Z90：允许调用方指定标题（源码 label_3068 的菜单由 NPC 名作标题）
      this.open('options', (opts && opts.title) || '选择', html, {
        hint: `1-${list.length} = 选择　Esc = 取消`,
        onPick: (row) => {
          this.onClose = null;
          this.close();
          finish(list[row.v | 0] ? list[row.v | 0].value : -1);
        },
      });
      this.onKeyFn = (e) => {
        const n = parseInt(e.key, 10);
        if (n >= 1 && n <= list.length) {
          this.onClose = null; this.close(); finish(list[n - 1].value); return true;
        }
        return false;
      };
      this.onClose = () => finish(-1);
    },

    /**
     * 搭档（タッグ）二选一 —— 原版 `txtselecttc 2`（11296-11310）+ `*label_2896`。
     *   var_121(0) =「タッグ左側」、var_121(1) =「タッグ右側」；
     *   选 1 时 `var_244 = var_58(167, var_244)`（换成搭档）。
     *   本项目改成「列出两名成员的名字，选谁就以谁为对象」（差异 A411）。
     * @param {object} g
     * @param {Array<{label:string,chara:object}>} options
     * @param {function(object)} onPick 收到选中的角色；取消时不会调用
     */
    openTagPick(g, options, onPick, opts) {
      const o = opts || {};
      const opts2 = (options || []).filter(Boolean);
      if (!opts2.length) {
        if (o.onCancel) o.onCancel();
        else if (Elona.ItemFxUse) Elona.ItemFxUse.abort();
        return;
      }
      this.rows = opts2.map((x, i) => ({ i, label: x.label }));
      let html = `<div class="pui-note">${esc(o.note || '这个对象处于搭档编成中。要把谁作为对象？')}</div>`;
      opts2.forEach((x, i) => {
        // 0-Z1：成员选择窗复用此函数，调用方可用 leftHint/rightHint 标注左右侧
        const hint = i === 0 ? (o.leftHint || '当前选中的一边') : (o.rightHint || '另一边');
        html += `<div class="pui-row" data-i="${i}">`
          + `<span class="pui-key">${'abcdefghijklmnopqrs'[i] || ''}</span>`
          + `<span class="pui-name">${esc(x.label)}</span>`
          + `<span class="pui-dim">${esc(hint)}</span></div>`;
      });
      this.open('tagpick', o.title || '搭档选择', html, {
        hint: '↑↓ 选择　Enter 确定　Esc 取消',
        onPick: (row) => {
          this.onClose = null;
          this.close();
          if (onPick) onPick(opts2[row.i].chara, row.i);
        },
      });
      // Esc → 原版 `stat == 0` → goto *label_4363（不消耗回合），这里把会话清掉
      this.onClose = () => {
        if (o.onCancel) o.onCancel();
        else if (Elona.ItemFxUse) Elona.ItemFxUse.abort();
      };
    },

    /**
     * A395：口調（立ち絵）変更 —— 互动菜单动作 27 → `gosub *label_2797`（294664-294780）。
     *
     * 原版界面（294677-294760）：
     *   294677  「左右キーで選択、Enterキーで決定、キャンセルキーでキャンセル」
     *   294681  `var_2245 = var_58(431)` —— 记下进来时的编号，Esc 时还原
     *   294726  画 `\user\graphic2\face<431>_<表情>.bmp`（300×500），旁边写
     *           `face<编号> now.`（`var_52` 日文 / `var_205` 英文）
     *   294734  Enter（`getkey var_400, 13`）→ `snd 97`，保留新编号
     *   294741  Esc → `var_58(431) = var_2245`（还原）
     *   294750  →/←  → 编号 +1 / -1，范围 0..40（`< 40` 才加、`> 0` 才减）
     * 表情后缀与互动立绘同一套规则（见 core/interact.js faceFile）。
     *
     * @param {object} g
     * @param {object} [who] 目标角色（不传 = 玩家自己）
     */
    openTatie(g, who) {
      const W = who || (g && g.player);
      if (!W) return;
      const MAX = 40;                                  // 294752 `var_58(431) < 40`
      const orig = W.get(431) | 0;
      let cur = orig;
      let confirmed = false;
      this.rows = [];
      const html = '<div class="pui-note">左右键选择立绘编号，Enter 决定，Esc 取消。</div>'
        + '<div class="tatie-wrap">'
        + '<div class="tatie-shot" id="tatie-shot"></div>'
        + '<div class="tatie-side"><div class="tatie-now" id="tatie-now"></div>'
        + '<div class="pui-dim">素材：user/graphic2/face&lt;编号&gt;_&lt;表情&gt;.bmp（300×500）</div>'
        + '<div class="pui-dim">编号 0 = 不显示立绘。</div></div></div>';
      this.open('tatie', '口調 / 立绘（立ち絵）', html, {
        wide: true, hint: '←/→ 切换　Enter 确定　Esc 取消',
      });
      const draw = () => {
        if (!this.root) return;
        W.set(431, cur);                              // 294750：切换时直接写入
        const now = this.root.querySelector('#tatie-now');
        if (now) now.textContent = `face${cur} now.`;
        const box = this.root.querySelector('#tatie-shot');
        if (!box) return;
        box.innerHTML = '';
        if (cur <= 0) {
          box.innerHTML = '<div class="tatie-none">（无立绘）</div>';
          return;
        }
        const file = (Elona.Interact && Elona.Interact.faceFile)
          ? Elona.Interact.faceFile(W) : null;
        if (!file) { box.innerHTML = '<div class="tatie-none">（无立绘）</div>'; return; }
        // 原版 `picload var_2220, 1`：黑透明。预览同样先抠黑再画，
        //   否则框里会是一整块黑（素材本身是黑底 BMP）。
        const rec = (Elona.renderer && Elona.renderer.faceImage)
          ? Elona.renderer.faceImage(file) : null;
        const cv = document.createElement('canvas');
        cv.width = 300; cv.height = 500;
        cv.className = 'tatie-canvas';
        box.appendChild(cv);
        const g2 = cv.getContext('2d');
        const wait = (n) => {
          if (rec && rec.canvas) { g2.drawImage(rec.canvas, 0, 0, 300, 500); return; }
          if (!rec || rec.bad) {
            // 原版 294699 `exist ... if (strsize == -1) var_58(431) = var_2246`：
            //   素材不存在时不显示（这里给出提示，编号仍保留，方便玩家去放素材）
            box.innerHTML = `<div class="tatie-none">没有素材 ${esc(file)}</div>`;
            return;
          }
          if (n < 80) setTimeout(() => wait(n + 1), 60);
        };
        wait(0);
      };
      draw();
      this.onKeyFn = (e) => {
        if (e.key === 'ArrowLeft' || e.key === '4') {
          if (cur > 0) cur--;
          draw();
          return true;
        }
        if (e.key === 'ArrowRight' || e.key === '6') {
          if (cur < MAX) cur++;
          draw();
          return true;
        }
        if (e.key === 'Enter' || e.key === ' ') {
          confirmed = true;
          this.close();
          return true;
        }
        return false;
      };
      // Esc（handleKey 直接 close）→ 294741 还原成进来时的编号
      this.onClose = () => { if (!confirmed) W.set(431, orig); };
    },

    /**
     * 0-EP：精神分析窗 —— `gosub *label_2688`（284578）。
     * 能力 626「精神分析」选中邻格目标后打开；内容由 `core/analyze.js` 的 `panel(g, c)` 组装。
     * @param {object} g
     * @param {object} c 目标角色
     */
    openAnalyze(g, c) {
      const A = Elona.Analyze;
      if (!A || !A.panel || !c) {
        if (Elona.UI) Elona.UI.pushMessage('现在无法分析。');
        return;
      }
      let p = null;
      try { p = A.panel(g, c); } catch (e) { p = null; }
      if (!p) { if (Elona.UI) Elona.UI.pushMessage('现在无法分析。'); return; }
      this.rows = [];
      const html = '<div class="pui-note" style="white-space:pre-wrap;line-height:1.7">'
        + esc(p.text || '') + '</div>';
      this.open('analyze', p.title || '精神分析', html, { wide: true, hint: 'Esc 关闭' });
    },

    /**
     * 四次元ポケット（463，340393-340428）。
     * 原版借临时商店文件（shoptmp.s2）当容器；本项目直接用 game.pocket 这个数组，
     * 面板里点一下就「放入 / 取出」。
     */
    openPocket(g) {
      if (!g) return;
      if (!g.pocket) g.pocket = { items: [] };
      const P = g.pocket;
      const p = g.player;
      const cap = P.cap || 10;
      const wLimit = (P.weight || 0) * 10;
      const weightOf = (arr) => arr.reduce((s, it) => s + Math.max(0, (it.f[7] | 0)) * (it.f[0] | 0), 0);
      const rows = [];
      let html = `<div class="pui-note">四次元口袋　收纳 ${P.items.length}/${cap} 种　`
        + `重量 ${weightOf(P.items)}/${wLimit || '—'}</div>`;

      html += '<div class="pui-sep">口袋里的东西（点击取出）</div>';
      if (!P.items.length) html += '<div class="pui-dim">空。</div>';
      P.items.forEach((it, i) => {
        const nm = Elona.ItemDB ? Elona.ItemDB.name(it, 'jp') : ('item ' + it.id);
        html += `<div class="pui-row" data-i="${rows.length}"><span class="pui-key">${'abcdefghijklmnopqrs'[rows.length] || ''}</span>`
          + `<span class="pui-name">${esc(nm)} ×${it.f[0] | 0}</span></div>`;
        rows.push({ take: i });
      });
      html += '<div class="pui-sep">背包（点击放入）</div>';
      const inv = (p && p.inv) || [];
      let shown = 0;
      for (let k = 0; k < inv.length && shown < 24; k++) {
        const it = inv[k];
        if (!it || (it.f[0] | 0) <= 0) continue;
        if (it.eqSlot >= 0) continue;                     // 装备中的不能放
        const nm = Elona.ItemDB ? Elona.ItemDB.name(it, 'jp') : ('item ' + it.id);
        html += `<div class="pui-row" data-i="${rows.length}"><span class="pui-key">${'abcdefghijklmnopqrs'[rows.length] || ''}</span>`
          + `<span class="pui-name">${esc(nm)} ×${it.f[0] | 0}</span></div>`;
        rows.push({ put: k });
        shown++;
      }
      if (!shown) html += '<div class="pui-dim">背包里没有可以放进去的东西。</div>';

      this.open('pocket', '四次元ポケット', html, {
        hint: '↑/↓ 选择　Enter 确定　Esc 关闭',
        rows,
        onPick: (row) => {
          if (!row) return;
          if (row.take !== undefined) {
            const it = P.items[row.take];
            P.items.splice(row.take, 1);
            if (p) p.inv.push(it);
            this.openPocket(g);                            // 重绘
            return;
          }
          if (row.put !== undefined) {
            const it = p.inv[row.put];
            if (!it) { this.openPocket(g); return; }
            if (P.items.length >= cap && P.items.indexOf(it) < 0) {
              if (g.log) g.log('口袋已经装不下更多种类了。');
              this.openPocket(g);
              return;
            }
            const w = weightOf(P.items) + Math.max(0, (it.f[7] | 0)) * (it.f[0] | 0);
            if (wLimit && w > wLimit) {
              if (g.log) g.log('太重了，口袋装不下。');
              this.openPocket(g);
              return;
            }
            p.inv[row.put] = null;
            P.items.push(it);
            this.openPocket(g);
          }
        },
      });
    },

    /** 键盘处理；返回 true 表示已消费 */
    handleKey(e) {
      if (!this.isOpen()) return false;
      // 输入框（许愿等）内不拦截按键，只放行 Esc
      const ae = (typeof document !== 'undefined') ? document.activeElement : null;
      if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA')) {
        if (e.key === 'Escape') { e.preventDefault(); this.close(); return true; }
        return false;
      }
      // 键位设置：捕获下一次按键
      if (this.keyCapture) {
        const k = Elona.Keys.keyName(e);
        if (k === 'Escape') { this.keyCapture = null; this.openOptions(); return true; }
        const r = Elona.Keys.bind(this.keyCapture, k);
        const act = Elona.Keys.actionById(this.keyCapture);
        this.keyCapture = null;
        this.openOptions(r.ok
          ? `已把「${act ? act.label : ''}」绑定到 ${k === ' ' ? 'Space' : k}。`
          : '该键被其它动作占用且无法移出。');
        return true;
      }
      if (e.key === 'Escape') { e.preventDefault(); this.close(); return true; }
      if (this.onKeyFn && this.onKeyFn(e)) { e.preventDefault(); return true; }
      if (!this.rowCount()) return false;
      if (e.key === 'ArrowUp' || e.key === '8') { e.preventDefault(); this.move(-1); return true; }
      if (e.key === 'ArrowDown' || e.key === '2') { e.preventDefault(); this.move(1); return true; }
      if (e.key === 'PageUp' || e.key === '+') { e.preventDefault(); this.move(-10); return true; }
      if (e.key === 'PageDown' || e.key === '-') { e.preventDefault(); this.move(10); return true; }
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.confirm(); return true; }
      return false;
    },

    /** 上下移动光标：一律首尾循环（0-U0，所有面板统一） */
    move(d) {
      const n = this.rowCount();
      if (!n) return;
      this.sel = (((this.sel | 0) + (d | 0)) % n + n) % n;
      this.renderSel();
    },

    /**
     * 回车确定 —— 0-U0 统一入口，三种面板各走一条：
     *   ① onActivate(i)：面板自己实现「对第 i 行执行」（字母键菜单都走这条）
     *   ② onPick(row)：老式回调，row 取自 this.rows
     *   ③ 都没有：把回车当成「点一下选中行」，交给面板挂的 click 处理
     */
    confirm() {
      const n = this.rowCount();
      if (!n) return;
      const i = Math.max(0, Math.min(n - 1, this.sel | 0));
      if (this.onActivate) { this.onActivate(i); return; }
      if (this.onPick) {
        const rows = this.rows || [];
        const row = rows[i];
        if (row !== undefined) { this.onPick(row); return; }
      }
      const el = this.rowEls()[i];
      if (!el) return;
      const ev = new MouseEvent('click', { bubbles: true, cancelable: true });
      ev.__keyboard = true;
      el.dispatchEvent(ev);
    },

    // ======================================================================
    // 角色信息（c → label_2784）—— 0-CK 按原版重做为「多页 + 方向键翻页」
    // ======================================================================
    /**
     * 【0-CK】原版人物窗（*label_2784 + 绘制段 293630-293800）是**分页**的：
     *   · 第 1 页：基本信息（名前/異名/種族/性別/職業 + 年齢/身長/体重/INIT/AP +
     *     レベル/経験/必要値/信仰/所属）、◆能力（元の値）- 潜在能力、◆その他、
     *     ◆Essentialモード、◆プロフィール、◆祝福と呪い、◆各種修正
     *   · 第 2 页起：◆スキルと特殊能力 列表（能力の名称 / Lv(潜在) / 効果），每页 16 行
     *   · 右下角显示 Page.x/y，方向键左右翻页
     *
     * 字段来源（293700-293800）：
     *   名前 var_63(0)、異名 var_63(1)、性別 var_58(8)、身長 var_58(19)cm、体重 var_58(20)kg、
     *   INIT var_58(160)+var_58(198)/var_58(199)、AP var_58(173)(var_58(159))、
     *   レベル var_58(38)、経験 var_58(36)、信仰 var_58(61)、能力 var_82(10+n)/潜力 var_82(610+n)/1e6、
     *   生命力 var_58(2)、マナ var_58(3)、狂気度 var_58(86)、速度 var_58(11)、
     *   名声 var_58(34)、カルマ var_58(49)、技能点 var_58(41)
     */
    async openCharaInfo(g, target) {
      // 0-EP：`*label_2784` 由调用方把 `var_243` 设成目标再 gosub（洞察透镜 72），
      //   所以这里允许传入任意角色；不传就是玩家自己。
      this.charaTarget = target || null;
      const p = this.charaTarget || g.player;
      this.rows = [];
      if (!p) return;
      this.charaPage = 0;
      await this.renderCharaInfo(g);
    },

    /** 技能描述表（actions.json 的 desc）缓存 */
    async skillDescTable() {
      if (this._skillDesc) return this._skillDesc;
      try {
        this._skillDesc = (await Elona.Data.table('actions')) || {};
      } catch (e) { this._skillDesc = {}; }
      return this._skillDesc;
    },

    /**
     * 潜力 → 评价（原版 293783-293830 的七档）
     * 入参是**成长率**（`var_82(id+600)` 打包值的低三位），不是经验值。
     */
    attrRank(pot) {
      if (Elona.CharCreate && Elona.CharCreate.rankOf) return Elona.CharCreate.rankOf(pot);
      const v = pot | 0;
      if (v >= 400) return 'Supreme';
      if (v >= 300) return 'Amazing';
      if (v >= 200) return 'Superb';
      if (v >= 150) return 'Great';
      if (v >= 100) return 'Good';
      if (v >= 50) return 'Bad';
      return 'Hopeless';
    },

    /** 打包潜力值的低三位 = 成长率 sgrowth（HSP 的 `\` 是取余，见 skillRows） */
    growthOf(p, id) {
      return ((p.potential && p.potential[id]) | 0) % 1000;
    },

    /**
     * 技能关联的原始属性 id `var_83(0, id)`（数据来自 skills.json 的
     * skillMeta[id][0][1] 第一项，10=筋力 … 17=魅力）。
     * 源码排序键是 `var_83(0,id) + 组偏移`（293347/293371/293393），
     * 因此整张表实际上按关联属性升序排列（label_2821 的冒泡排序）。
     */
    skillAttrRaw(id) {
      const meta = (this._skillMeta || (this._skillMeta = {}));
      const e = meta[String(id)];
      if (!e || !e[0] || !e[0][1]) return 0;
      const v = parseInt(String(e[0][1]).split(',')[0], 10);
      return Number.isFinite(v) ? v : 0;
    },

    /**
     * 技能 → 属性图标下标（源码 `var_83(0, id) - 10`）。
     * 源码在 293981-293987 用 `(var_83(0, id) - 10)` 当图标列下标，
     * 从 item.bmp 第 14 行（y=672）取 48×48 的属性图标。
     */
    skillAttrIndex(id) {
      const v = this.skillAttrRaw(id);
      return (v >= 10 && v <= 19) ? v - 10 : -1;
    },

    /** 技能列表：150..399（技能与特殊能力）与 100..149（武器专精）分开返回 */
    async skillRows(p) {
      const table = (await Elona.Data.table('skills')) || {};
      const names = table.skillNames || {};
      this._skillMeta = table.skillMeta || {};
      const descs = await this.skillDescTable();
      const out = [];
      const pot = p.potential || {};
      for (let id = 100; id < 400; id++) {
        const raw = pot[id] | 0;
        if (!raw) continue;
        const nm = names[String(id)] || {};
        const act = descs[String(id)] || {};
        const lvNow = p.skill ? (p.skill(id) | 0) : idiv(raw, 1000000);
        // 源码 293. 之后的显示串：`sorg + "." + sexp(3位) + "(" + sgrowth + "%)"`，
        //   再在 sorg != var_82(id)（装备/附魔加成）时追加 "+差值"。
        let sub = `${lvNow}.${String(idiv(raw % 1000000, 1000)).padStart(3, '0')}(${raw % 1000}%)`;
        const diff = idiv(raw, 1000000) - lvNow;
        if (diff !== 0) sub += (diff > 0 ? '+' : '') + diff;
        out.push({
          id,
          group: id < 150 ? 'weapon' : 'skill',
          attr: this.skillAttrIndex(id),
          lv: idiv(raw, 1000000),
          gain: lvNow,
          exp: idiv(raw % 1000000, 1000),
          potv: raw % 1000,               // 成长率 = 原版「潜在 %」
          sub,
          // 汉化：技能名读同层级的 ch（skills.json 的 skillNames 为 {jp, en, ch}）
          name: nm.ch || nm.jp || (act.name && (act.name.ch || act.name.jp)) || ('技能 ' + id),
          en: nm.en || (act.name && act.name.en) || '',
          desc: (act.desc && (act.desc.ch || act.desc.jp)) || '',
        });
      }
      return out;
    },

    /**
     * 0-Z20：列表页条目 —— 完全照源码 293326-293397 的 var_484/var_485 压入顺序：
     *   ◆ 技能和特殊能力(150..399) → ◆ 武器専精(100..149)
     *   → ◆ 耐性と抵抗力(50..99) → ◆ スペル(400..491)。
     *   四组共用**同一个数组**，按 var_893 = 16 行/页 连续翻页
     *   （翻页 294150-294317），所以耐性・抗性紧跟在武器组下面，不再单独成页。
     *   分组标题在源码里 var_484(0,…) = -1：不画快捷键但仍占一个 cnt，
     *   因此每个分组的第一项技能从 b 键开始（与截图一一致）。
     */
    async buildCharaSheetItems(p, skills) {
      const table = (await Elona.Data.table('skills')) || {};
      const names = table.skillNames || {};
      const descs = await this.skillDescTable();
      const items = [];
      // 293347/293371/293393：排序键 `var_83(0,id)+组偏移`，label_2821 按它冒泡；
      //   偏移在同一组里是常量，所以组内顺序就是关联属性升序，同属性按 id 升序。
      const bySkillAttr = (a, b) => (a.attrRaw - b.attrRaw) || (a.id - b.id);
      const mkSkillRow = (r) => ({
        watchKind: 'skill', id: r.id, sid: r.id, label: r.name,
        sub: r.sub, desc: r.desc || '', attr: r.attr,
        attrRaw: this.skillAttrRaw(r.id),
      });
      items.push({ header: true, label: '◆ 技能和特殊能力' });
      items.push(...skills.filter((r) => r.group === 'skill').map(mkSkillRow).sort(bySkillAttr));
      items.push({ header: true, label: '◆ 武器专精' });
      items.push(...skills.filter((r) => r.group === 'weapon').map(mkSkillRow).sort(bySkillAttr));
      // 耐性・抗性（var_82(50..61)）跟在武器组之后
      items.push({ header: true, label: '◆ 耐性与抵抗力' });
      for (const [id, base] of RESIST_ROWS) {
        const v = p.skill ? (p.skill(id) | 0) : 0;
        // 293380-293384：`if ( var_82(cnt) != 0 )` —— 只列有耐性值的项，
        //   没有耐性的属性不出现在列表里（新角色通常一行都没有）。
        if (!v) continue;
        const act = descs[String(id)] || {};
        // 294042-294044：`var_333(limit(var_82(id) / (50*2), 0, 8))` —— 九档评价词。
        const rankIdx = idiv(v, 100);
        const rank = RESIST_RANKS[Math.max(0, Math.min(8, rankIdx))];
        items.push({
          watchKind: 'resist', id,
          // 293948-293983：id < 100 的条目图标固定取属性图标的第 10 列
          attr: 10,
          // 294033-294035：名称 = `cnven(var_81(id)) + "耐性"`（中文即「地狱耐性」）
          label: base + '耐性',
          sub: rank,
          desc: (act.desc && (act.desc.ch || act.desc.jp))
            || (act.name && (act.name.ch || act.name.jp)) || '属性耐性',
        });
      }
      // 0-EU：魔法组始终存在（没学会时只剩分组标题），否则新角色
      //   翻不到这一块，会以为「法术完全没有显示」。
      items.push({ header: true, label: '◆ 法术' });
      const st = p.spellStock || [];
      const pot = p.potential || {};
      const spellItems = [];
      for (let i = 0; i < 200; i++) {
        const sid = 400 + i;
        const n = st[i] | 0;
        const lvNow = p.skill ? (p.skill(sid) | 0) : idiv(pot[sid] | 0, 1000000);
        // 293391-293394：`if ( var_82(cnt) > 0 )` —— 按**等级**列出已学会的法术；
        //   库存为 0（用光）时仍应显示。旧实现只看库存，会把用光的法术藏掉。
        if (lvNow <= 0 && n <= 0) continue;
        const nm = names[String(sid)] || {};
        const act = descs[String(sid)] || {};
        // 294060-294075：中列 = `等级.经验(成长率%)`，与技能页完全相同的打包串；
        //   源码在 `sorg != var_82(id)`（装备加成）时追加 +差值。
        const raw = pot[sid] | 0;
        let sub = `${lvNow}.${String(idiv(raw % 1000000, 1000)).padStart(3, '0')}(${raw % 1000}%)`;
        const diff = idiv(raw, 1000000) - lvNow;
        if (diff !== 0) sub += (diff > 0 ? '+' : '') + diff;
        spellItems.push({
          watchKind: 'spell', id: i, sid,
          // 293983：法术图标取 `var_83(0, sid) - 10`，与技能同一套属性图标
          attr: this.skillAttrIndex(sid),
          attrRaw: this.skillAttrRaw(sid),
          label: nm.ch || nm.jp || nm.en || (act.name && (act.name.ch || act.name.jp)) || ('魔法 ' + sid),
          sub,
          desc: (act.desc && (act.desc.ch || act.desc.jp)) || '',
        });
      }
      // 293393：魔法组排序键也是 var_83(0,sid)+51000
      items.push(...spellItems.sort(bySkillAttr));
      return items;
    },

    /** 渲染人物信息（按 this.charaPage 分页；0-DF 增加耐性 / 魔法页与「,」锁定） */
    async renderCharaInfo(g) {
      // 0-EP：洞察透镜 72 要显示**别人**的信息窗（原版 `var_243 = var_244`）
      const p = this.charaTarget || g.player;
      if (!p) return;
      const skills = await this.skillRows(p);
      const items = await this.buildCharaSheetItems(p, skills);
      const lists = [{ kind: 'sheet', title: '技能列表', items }];

      const per = 16;
      const pages = [{ info: true }];
      for (let li = 0; li < lists.length; li++) {
        const n = Math.max(1, Math.ceil(lists[li].items.length / per));
        for (let pg = 0; pg < n; pg++) pages.push({ li, pg });
      }
      const total = pages.length;
      const cur = Math.max(0, Math.min(total - 1, this.charaPage | 0));
      this.charaPage = cur;
      const page = pages[cur];

      // 第 1 页：基本信息
      if (page.info) {
        this.rows = [];
        this.open('charainfo', `角色信息　Page.${cur + 1}/${total}`,
          this.charaInfoPage1(g, p),
          { wide: true, cls: 'ci-sheet', hint: '↑ ↓ 选择祝福　← → 翻页　Esc 关闭' });
        // 294161-294174：第 1 页里上下键移动「祝福与诅咒」的光标（var_2230），
        //   光标指向的项在左下角 Hint 里显示名称 / 回合 / 威力 / 说明。
        this.onKeyFn = (e) => {
          if (this.charaNav(e, g, cur, total)) return true;
          if (e.key === 'ArrowUp' || e.key === '8') { this.moveBlessCursor(-1, p); return true; }
          if (e.key === 'ArrowDown' || e.key === '2') { this.moveBlessCursor(1, p); return true; }
          return false;
        };
        return;
      }

      const list = lists[page.li];
      const from = page.pg * per;
      const slice = list.items.slice(from, from + per);
      this.charaSlice = slice;
      // 光标不落在分组标题行上（源码标题行不可选）
      if (slice[this.charaCursor] && slice[this.charaCursor].header) this.charaCursor += 1;
      this.charaCursor = Math.max(0, Math.min(slice.length - 1, this.charaCursor | 0));
      this.rows = [];
      this.open('charainfo',
        `角色信息　Page.${cur + 1}/${total}　${list.title}`,
        this.charaListPage(list, slice, from, list.items.length, p, g),
        { wide: true, hint: '↑↓ 选择　Enter 分配点数　, 锁定/解除　← → 翻页　Esc 关闭' });
      this.highlightCharaRows();
      this.onKeyFn = (e) => {
        if (this.charaNav(e, g, cur, total)) return true;
        if (e.key === 'ArrowUp' || e.key === '8') { this.moveCharaCursor(-1); return true; }
        if (e.key === 'ArrowDown' || e.key === '2') { this.moveCharaCursor(1); return true; }
        // 0-Z19：源码在列表页用「行对应的键」直接消耗 1 点奖励（294229-294275）。
        //   按用户要求改用确认键（回车/空格）分配技能点 / 魔法点。
        if (e.key === 'Enter' || e.key === ' ') {
          this.spendBonus(g, slice[this.charaCursor], p);
          return true;
        }
        if (e.key === ',' || e.key === '，') { this.toggleWatchRow(slice[this.charaCursor], g); return true; }
        const k = 'abcdefghijklmnop'.indexOf(e.key);
        // 293961-293964：耐性行不显示快捷键（`if (var_484 < 100) continue;`），
        //   因此也不能用字母选中它们。
        if (k >= 0 && k < slice.length && !slice[k].header && slice[k].watchKind !== 'resist') {
          this.charaCursor = k;
          this.highlightCharaRows();
          return true;
        }
        return false;
      };
    },

    /**
     * 消耗 1 点奖励换技能/魔法成长（294229-294276 / 294280-294305）。
     *   技能行：源码 294234-294246 的分支是 `if (var_400 < 400)`，且
     *   `if (var_58(41,0) < 1 | var_400 < 0 | var_400 < 100) goto` ——
     *   即**只有 100 <= id < 400 的技能 / 武器専精 / 特殊能力**能用技能点，
     *   耐性・抗性(50..99) 既不加经验也不扣点。
     *   魔法行（id >= 400）：扣 var_65(250+410)=槽位 660，同上；441 号魔法不允许。
     *   前提：该技能 sorg 必须 > 0（没学会不能分配）。
     */
    spendBonus(g, row, p) {
      if (!row || row.header) return false;
      const isSpell = row.watchKind === 'spell';
      const id = isSpell ? (row.sid | 0) : (row.id | 0);
      // 耐性・抗性：源码在 294235 的 `var_400 < 100` 条件里直接 return，
      //   不会消耗点数。这里给一句提示，避免玩家以为按键没反应。
      if (!isSpell && !(id >= 100 && id < 400)) {
        this.pushMessage('耐性和抗性不能用技能点提升。');
        return false;
      }
      if (isSpell && id === 441) {
        this.pushMessage('その魔法には使えない。（这个魔法不能用点数分配）');
        return false;
      }
      const learned = p.skill ? (p.skill(id) | 0) : 0;
      if (learned <= 0) {
        this.pushMessage('还没学会这个技能，无法分配点数。');
        return false;
      }
      if (isSpell) {
        const pts = g.getV65(660) | 0;
        if (pts < 1) { this.pushMessage('没有剩余的魔法点。'); return false; }
        g.setV65(660, pts - 1);
      } else {
        const pts = p.get(41) | 0;
        if (pts < 1) { this.pushMessage('没有剩余的技能点。'); return false; }
        p.set(41, pts - 1);
      }
      // 294261-294263：skillexp id, cc, 400, 2, 1000 → modgrowth cc, id, 20
      if (Elona.Stats) {
        if (Elona.Stats.skillExp) Elona.Stats.skillExp(p, id, 0, 400, 2, 1000, g);
        if (Elona.Stats.modGrowth) Elona.Stats.modGrowth(p, id, 0, 20, g);
      }
      const keep = this.charaCursor | 0;
      this.renderCharaInfo(g);
      this.charaCursor = keep;
      this.highlightCharaRows();
      this.pushMessage(`${row.label} 得到了锻炼（消耗 1 点）。`);
      return true;
    },

    /** 列表页翻页（← →） */
    charaNav(e, g, cur, total) {
      if (e.key === 'ArrowLeft' && cur > 0) {
        this.charaPage = cur - 1; this.charaCursor = 0;
        this.renderCharaInfo(g);
        return true;
      }
      if (e.key === 'ArrowRight' && cur < total - 1) {
        this.charaPage = cur + 1; this.charaCursor = 0;
        this.renderCharaInfo(g);
        return true;
      }
      return false;
    },

    /**
     * 光标在列表页内上下移动（只改高亮，不重建 DOM）。
     * `charaCursor` 是 slice 的下标；分组标题行（header）不可停，自动跳过。
     */
    moveCharaCursor(d) {
      const sl = this.charaSlice || [];
      if (!sl.length) return;
      let i = this.charaCursor | 0;
      const step = d < 0 ? -1 : 1;
      for (let guard = 0; guard < sl.length; guard++) {
        i = (i + step + sl.length) % sl.length;
        if (!sl[i].header) break;
      }
      this.charaCursor = i;
      this.highlightCharaRows();
    },

    highlightCharaRows() {
      if (!this.root) return;
      const rows = this.root.querySelectorAll('tr.ci-item');
      rows.forEach((r) => {
        const i = parseInt(r.dataset.i, 10);
        r.classList.toggle('ci-sel', i === (this.charaCursor | 0));
      });
    },

    /**
     * 锁定/解除一项（原版：人物信息窗内把项目加入「常时表示」列表）。
     * 锁定后立即重绘本页，★ 与高亮随之更新。
     */
    toggleWatchRow(row, g) {
      if (!row || row.header || !row.watchKind || !Elona.Hud) return;
      const on = Elona.Hud.toggleWatch(row.watchKind, row.id, row.label);
      const keep = this.charaCursor | 0;
      this.renderCharaInfo(g);
      this.charaCursor = keep;
      this.highlightCharaRows();
      if (Elona.UI && Elona.UI.pushMessage) {
        Elona.UI.pushMessage(on ? `锁定监视：${row.label}` : `解除监视：${row.label}`);
      }
    },

    /**
     * 第 1 页「祝福与诅咒」的槽位表（var_58(280 + i*3) / +1 强度 / +2 剩余回合）。
     *   只返回仍在生效的项，顺序 = 槽位顺序 = 原版 var_2237 的计数顺序。
     */
    blessSlots(p) {
      const out = [];
      if (!p) return out;
      for (let i = 0; i < 15; i++) {
        const id = p.get(280 + i * 3) | 0;
        const power = p.get(280 + i * 3 + 1) | 0;
        const turns = p.get(280 + i * 3 + 2) | 0;
        if (!id || turns <= 0) continue;
        out.push({ slot: i, id, power, turns });
      }
      return out;
    },

    /**
     * 293913-293915 的 Hint 文本：
     *   `var_76(id) + ": " + 剩余回合 + "(" + var_79 + ")ターンの間、" + var_78`
     *   var_76 = 名称表，var_79 / var_78 由 `calcbuff -2, id, power` 求出。
     */
    blessDescText(b) {
      if (!b) return '这个角色现在没有受到任何祝福或诅咒。';
      const nm = (Elona.Hud && Elona.Hud.buffName) ? Elona.Hud.buffName(b.id) : ('#' + b.id);
      const d = (Elona.BuffEffects && Elona.BuffEffects.descOf)
        ? Elona.BuffEffects.descOf(b.id, b.power) : null;
      const pw = d ? (d.power | 0) : 0;
      const txt = (d && d.text) ? d.text : '';
      return txt
        ? `${nm}：剩余 ${b.turns | 0} 回合（${pw}）、${txt}`
        : `${nm}：剩余 ${b.turns | 0} 回合（${pw}）`;
    },

    /**
     * 294161-294174：上下键在已取得的祝福/诅咒之间循环移动光标，
     *   只改高亮与左下角 Hint，不重建整页 DOM。
     */
    moveBlessCursor(d, p) {
      const list = this.blessSlots(p);
      if (!list.length || !this.root) return;
      let i = (this.blessCursor | 0) + (d < 0 ? -1 : 1);
      if (i < 0) i = list.length - 1;
      if (i >= list.length) i = 0;
      this.blessCursor = i;
      this.root.querySelectorAll('.cc-bless-slot.active').forEach((n, k) => {
        n.classList.toggle('sel', k === i);
      });
      const el = this.root.querySelector('#ci-bless-desc');
      if (el) el.innerHTML = `<span class="k">Hint:</span> ${esc(this.blessDescText(list[i]))}`;
    },

    /** 0-FH：var_58(161..165) → 中文经历 5 行（profiletext.js） */
    profileLines(p, g) {
      if (Elona.ProfileText) {
        const t = g && g.profileTable ? g.profileTable : (this._profileTable || null);
        return Elona.ProfileText.of(p, t);
      }
      return p.profile ? [p.profile] : [];
    },
    profileHtml(p, g) {
      const ls = this.profileLines(p, g);
      return ls.length ? ls.map(esc).join('<br>') : '（还没有记录）';
    },

    /**
     * 第 1 页：与角色创建总览同款的羊皮纸三栏布局（0-FH）。
     *   顶部三组基本信息 + 右上角立绘；
     *   左「能力 / 其它信息」、中「Essential / 经历」、右「祝福与诅咒 / 各种修正」；
     *   底部的扩展段（天气 / 以太病 / 耐性 / 觉醒 / 破防）保留原有数据，只是横向压缩。
     */
    /**
     * 0-FI：第 1 页直接调用 view/charcreate.js 的共享 summaryHtml()，
     *   与创建人物最后的总览窗口使用同一段 HTML / 同一套 cc-sum-* 样式。
     *   用户要求去掉天气 / 以太病 / 耐性 / 破防 / AP / 觉醒等扩展字段，
     *   这些数据仍在各自的列表页（技能 / 耐性 / 魔法）里可查。
     */
    charaInfoPage1(g, p) {
      const need = (Elona.Stats && Elona.Stats.expNeeded) ? Elona.Stats.expNeeded(p) : (p.get(36) | 0);
      const gods = (Elona.MapFeat && Elona.MapFeat.GOD_NAMES) || null;
      const godName = gods ? (gods[p.get(61) | 0] || '—') : '—';
      const mode = Elona.GameMode ? Elona.GameMode.get(g) : { zh: '本质' };
      const face = (Elona.CharCreate && Elona.CharCreate.faceTileOf)
        ? Elona.CharCreate.faceTileOf((p.get(8) | 0), (p.get(13) | 0))
        : { img: 'face1.bmp', x: 0, y: 0 };
      const ATTR = (Elona.CharCreate && Elona.CharCreate.ATTRS) || [
        { ch: '力量', icon: '◆', color: '#1b3f8f' }, { ch: '耐久', icon: '◆', color: '#1b3f8f' },
        { ch: '灵巧', icon: '◆', color: '#4a7a2a' }, { ch: '感知', icon: '◆', color: '#4a7a2a' },
        { ch: '学习', icon: '◆', color: '#2b5fa8' }, { ch: '意志', icon: '◆', color: '#8e8a1e' },
        { ch: '魔力', icon: '◆', color: '#128ca0' }, { ch: '魅力', icon: '◆', color: '#bb2020' },
      ];
      // 293776-293783：左「当前值 var_82(10+n)」、右「(基础值 var_82(10+n+600)/1e6)」，
      //   末尾的 `*` = 该属性上有装备附魔（encfind(c, 60000 + 属性id)）。
      const attrs = ATTR.map((a, i) => {
        const id = 10 + i;
        const v = p.skill ? (p.skill(id) | 0) : 0;
        const base = (Elona.Stats && Elona.Stats.sorg) ? (Elona.Stats.sorg(p, id) | 0) : v;
        const star = (Elona.ItemDB && Elona.ItemDB.encfind
          && Elona.ItemDB.encfind(p, 60000 + id) !== -1) ? '*' : '';
        return {
          icon: a.icon, color: a.color, ch: a.ch,
          value: v, base, star,
          rank: this.attrRank(this.growthOf(p, id)),
        };
      });
      const timeText = `${g.getV65(11) | 0}/${g.getV65(12) | 0} ${(g.getV65(13) | 0)}:00`;
      // 293898-293905：荷车重量 var_65(80) / 荷车界限 var_65(82) / 装备重量 var_58(64)
      //   原来「上限」读的是 var_58(53)（= 最大 SP），装备重量与荷车重量读的是同一个值。
      const wt = (v) => `${(Math.round(((v | 0) / 1000) * 10) / 10).toFixed(1)}s`;
      const cargo = (Elona.Feat && Elona.Feat.invWeight)
        ? Elona.Feat.invWeight(p, g) : (p.get(64) | 0);
      const cargoCap = (g.getV65(82) | 0) || (p.get(43) | 0);
      const misc = [
        `荷车重量 ${wt(cargo)} / 上限 ${wt(cargoCap)}`,
        // 0-Z3 / 203872-203877：负重四档状态（var_292(var_58(45,0))，8838-8841）
        `负重状态：${(Elona.Travel && Elona.Travel.tierName(p)) || '无'}`,
        `装备重量 ${wt(p.get(64) | 0)}`,
        `回合 ${g.turn | 0} / 总时间 ${timeText}`,
        '证明：无持续效果',
      ];
      if ((g.getV65(850) | 0) === 47) {
        const cond = p.get(197) | 0;
        const names = (Elona.Vehicle && Elona.Vehicle.SHIP_CONDITION) || null;
        misc.push(`船只状态：${names ? (names[cond] || '') : ''}（${cond}）`);
      }
      // 293787 calcage(var_243)：当前年 var_65(10) - 出生年 var_58(21)；cbit(1026) 直接用 var_58(21)；种族 207 为「不明」
      //   旧档若出生年(21)/身高(19)/体重(20)仍为 0，在面板显示前兜底补齐。
      const curYear = g.getV65 ? (g.getV65(10) | 0) : (g.year | 0);
      let birthYear = p.get(21) | 0;
      if (birthYear === 0 && (p.index | 0) === 0 && curYear > 0) {
        birthYear = curYear - 17;
        p.set(21, birthYear);
      }
      if ((p.get(19) | 0) === 0 && (p.index | 0) === 0) p.set(19, 165);
      if ((p.get(20) | 0) === 0 && (p.index | 0) === 0) p.set(20, 55);
      if (Elona.AP && Elona.AP.snapshot
        && ((p.get(160) | 0) === 0 || (p.get(198) | 0) === 0 || (p.get(199) | 0) === 0)) {
        Elona.AP.snapshot(p);
      }
      const ageText = (() => {
        if ((p.get(27) | 0) === 207 || curYear - birthYear < 0) return '不明';
        const ageless = !!(Elona.Status && Elona.Status.cbit && Elona.Status.cbit(p, 1026));
        return `${ageless ? birthYear : (curYear - birthYear)} 岁`;
      })();
      // 293888-293926：祝福与诅咒 15 格实时状态（var_58(280 + cnt * 3)）
      const blessList = [];
      for (let i = 0; i < 15; i++) {
        const bid = p.get(280 + i * 3) | 0;
        const bp = p.get(280 + i * 3 + 1) | 0;
        const bturns = p.get(280 + i * 3 + 2) | 0;
        if (!bid || bturns <= 0) { blessList.push(null); continue; }
        const bname = (Elona.Hud && Elona.Hud.buffName) ? Elona.Hud.buffName(bid) : ('#' + bid);
        const isDeb = !!(Elona.BuffEffects && Elona.BuffEffects.isDebuff && Elona.BuffEffects.isDebuff(bid));
        const bTable = Elona.BuffEffects && Elona.BuffEffects.table;
        const bRec = bTable && bTable[String(bid)];
        const bDesc = (bRec && bRec.desc && (bRec.desc.ch || bRec.desc.jp || bRec.desc.en)) || '';
        blessList.push({ id: bid, power: bp, turns: bturns, name: bname, debuff: isDeb, desc: bDesc });
      }
      const activeBless = blessList.filter(Boolean);
      // 294161-294174：var_2230 在「已取得的祝福」之间循环（0..var_2237-1），
      //   数量变化（buff 到期）后要夹紧，避免光标指向不存在的项。
      this.blessCursor = activeBless.length
        ? Math.max(0, Math.min(activeBless.length - 1, this.blessCursor | 0))
        : 0;
      const blessHint = activeBless.length
        ? activeBless.map((b) => `${b.name}(${b.turns}回合)`).join('、')
        : '没有受到任何祝福或诅咒效果。';
      const html = Elona.CharCreate.summaryHtml({
        face, name: p.name || '—', nameInput: false,
        head: [
          ['cc-sum-c1', [['姓名', ''], ['别名', esc(p.title || p.alias || '无')],
            ['种族', esc(Elona.RaceName ? Elona.RaceName.zh(p.raceName) : (p.raceName || '—'))],
            ['性别', (p.get(8) | 0) === 1 ? '女性' : '男性'],
            ['职业', esc(Elona.RaceName ? Elona.RaceName.classZh(p.className) : (p.className || '—'))]]],
          ['cc-sum-c2', [['年龄', ageText], ['身高', `${p.get(19) | 0} cm`],
            ['体重', `${p.get(20) | 0} kg`],
            ['INIT', `${(p.get(160) | 0) + (p.get(198) | 0)}/${p.get(199) | 0}`],
            ['AP', `${p.get(173) | 0}(${p.get(159) | 0})`]]],
          ['cc-sum-c3', [['等级', String(p.level | 0)], ['经验', String(p.get(36) | 0)],
            ['所需经验', String(need)], ['信仰', esc(godName)], ['所属', esc(p.guild || '无')]]],
        ],
        attrs, misc,
        modeName: mode.zh,
        essential: [
          // 293845-293850：var_121(0..) 依次是
          //   var_58(50)/var_58(55)（当前 HP / 当前 MP，**不是**上限）
          //   var_82(2)(sorg(2))   生命力：当前值（基础值）
          //   var_82(3)(sorg(3))   魔力
          //   var_58(86)           疯狂度
          //   var_58(11)(sorg(18)) 速度
          //   var_2235             名声（负值按 0 显示）
          //   var_58(49, 0)        业力（只读玩家槽 0）
          `HP/MP　${p.hp | 0}/${p.mp | 0}`,
          `生命力　${p.skill(2) | 0}(${(Elona.Stats ? Elona.Stats.sorg(p, 2) : 0) | 0})`,
          `魔力　${p.skill(3) | 0}(${(Elona.Stats ? Elona.Stats.sorg(p, 3) : 0) | 0})`,
          `疯狂度　${p.get(86) | 0}%`,
          `速度　${p.get(11) | 0}(${(Elona.Stats ? Elona.Stats.sorg(p, 18) : 0) | 0})`,
          `名声　${Math.max(0, p.get(34) | 0)}　业力　${(g.player ? (g.player.get(49) | 0) : (p.get(49) | 0))}`,
          `战力评价　${this.combatRating(p) | 0} 阶相当`,
        ],
        profile: this.profileLines(p, g).length ? this.profileLines(p, g) : ['（还没有记录）'],
        bless: 15,
        blessList,
        blessHint,
        blessSel: this.blessCursor | 0,
        blessDesc: this.blessDescText(activeBless[this.blessCursor | 0] || null),
        // 293853-293900 + *label_2811/2813：全部由 battle.js 的正式公式算出
        fix: this.correctionFix(g, p),
      });
      // 0-HZ：整窗按 75% 缩放（外框 .ci-zoom 保持布局尺寸，内层用 transform 缩）
      return `<div class="ci-zoom"><div class="ci-sheet-wrap">${html}</div></div>`;
    },

    /**
     * 「各种修正」两列（源码 293853-293900 + *label_2811/2812/2813/2840）：
     *   左列 武器1/武器2/…/射撃/格闘 的 骰+倍率，末行 軽減
     *   右列 首行 魔法威力，其后每行对应各武器的 命中，末行 回避
     * 0-Z33：按源码 295363-295410 逐件列出近战武器（此前写死只显示一行格斗）。
     * 数据全部来自 Elona.Battle.infoCorrection —— 换装备、加 buff、升技能后立刻反映。
     */
    correctionFix(g, p) {
      const empty = [['格斗　—'], ['魔法威力　—', '命中　—', '回避　—']];
      if (!Elona.Battle || !Elona.Battle.infoCorrection) return empty;
      let r;
      try { r = Elona.Battle.infoCorrection(g, p); } catch (e) { return empty; }
      if (!r || !r.ok) return empty;
      // cnvfix(var_1386)：正数带 +，0 省略；倍率 strmid(var_1387,0,3)
      const diceText = (row) => `${row.n}d${row.s}${row.b > 0 ? '+' + row.b : (row.b < 0 ? row.b : '')}`
        + ` x${this.hsp3(row.x)}`;
      const rows = (r.rows && r.rows.length) ? r.rows
        : [{ label: '格斗', n: r.meleeN, s: r.meleeS, b: r.meleeB, x: r.meleeX, hit: r.hit }];
      const left = [], right = [];
      // 源码：魔法威力画在武器行上方一行（var_221+263 vs +281），故右列首行单独放它
      left.push('');
      right.push(`魔法威力　${r.spell}%`);
      for (const row of rows) {
        left.push(`${row.label}　${diceText(row)}`);
        right.push(`命中　${row.hit}%`);
      }
      // 末行：軽減 / 回避（293856-293889）
      left.push(`减轻　${r.protPct}% + ${r.protN}d${r.protS}`);
      right.push(`回避　${r.evade}%`);
      return [left, right];
    },

    /**
     * HSP 的 `"" + 実数` 至少带一位小数，再经 `strmid(s, 0, 3)` 截 3 字符：
     *   1.14 → "1.1"、1 → "1.0"、0.85 → "0.8"。
     */
    hsp3(v) {
      let s = String(Math.round((v || 0) * 100) / 100);
      if (s.indexOf('.') < 0) s += '.0';
      return s.slice(0, 3);
    },

    /** 瞄准确认后要继续发动的能力 id（openAbilities → openAim → 确认） */
    pendingAbility: 0,
    /** 瞄准确认后要继续咏唱的地面法术 id（类别 7000，315731 的 *label_2670） */
    pendingSpell: 0,
    pendingSpellRange: 1,
    /**
     * 瞄准确认后要继续挥动的魔杖（类别 7000 的造墙 / 火墙 / 酸海 / 造门 / 蛛网）。
     * `{ idx, item, onGround }`；null = 没有待挥的魔杖。
     */
    pendingWand: null,
    pendingWandRange: 1,
    /**
     * 0-EP：投掷 —— 选中物品后记下背包下标，进入 `*` 键式的自由光标，
     * 回车锁定后由 `main.js` 的 `handleAimKey` 调 `game.throwAt(x, y)`。
     * -1 = 没有待投掷的物品（原版这里是「选目标 → 抛物线」）。
     */
    pendingThrow: -1,

    /**
     * 列表页（技能 / 耐性 / 魔法合并的 16 行表格）。
     * 0-Z20：按源码 293936-294103 的坐标重排行内顺序，从左往右：
     *   ① 绿色 EXP UP 标记（x=18，当日冒险日和，294024-294030）；
     *   ② 属性图标（x=38，`var_83(0,id)-10` 列，293985-293987）；
     *   ③ 快捷键（x=58，display_key，293964）；
     *   ④ 技能名（x=84；耐性 x=54）。
     *   图标按 `gmode 2, var_452, var_452`（48×0.48≈23px）绘制，故与 14px 文字等高。
     * 0-Z21：opts.costFn 存在时插入「◆ 消費」列（训练师窗口 294104-294113 的
     *   `calctraincost/calclearncost + "p"`），与人物的技能列表共用同一套排版。
     */
    charaListPage(list, slice, from, totalItems, p, g, opts) {
      const letters = 'abcdefghijklmnop';
      const hud = Elona.Hud;
      const costFn = (opts && opts.costFn) || null;
      const ncol = costFn ? 7 : 6;
      // 图标表 item.png 是 1584×2208 原尺寸（48px 格），按 40px（与咏唱窗一致）显示：
      //   background-size 1320px → 48px 格变 40px；属性图标行 y = 672×(40/48) = 560
      const ICON = 40;
      const iconStyle = (attr) => {
        if (!(attr >= 0)) return '';
        return ` style="background-position:-${attr * ICON}px -${(672 / 48) * ICON}px"`;
      };
      let html = `<div class="ci-sec">◆ ${esc(list.title)}（${totalItems}）</div>`;
      // 表头沿用源码 display_topic（293926-293933）：能力の名称 / Lv(潜在) / 効果，
      //   位置同样是「图标区 → 名称 → 数值 → 效果」。
      html += '<table class="ci-table ci-skills">'
        + '<colgroup><col class="c-mark"><col class="c-ico"><col class="c-key">'
        + '<col class="c-name"><col class="c-num">'
        + (costFn ? '<col class="c-cost">' : '')
        + '<col class="c-desc"></colgroup>'
        + '<tr class="ci-hd">'
        + '<th class="ci-th-name" colspan="4">◆ 能力名称</th>'
        + '<th class="ci-th-num">◆ Lv(潜在)</th>'
        + (costFn ? '<th class="ci-th-cost"></th>' : '')
        + '<th class="ci-th-desc">◆ 效果</th></tr>';
      for (let i = 0; i < slice.length; i++) {
        const r = slice[i];
        // 分组标题行：源码 var_484(0,idx) = -1，占键位但不画字母、不可选中
        if (r.header) {
          html += `<tr class="ci-head"><td colspan="${ncol}" class="ci-head-label">`
            + `${esc(r.label)}</td></tr>`;
          continue;
        }
        const locked = hud && hud.isWatched ? hud.isWatched(r.watchKind, r.id) : false;
        const sid = r.sid === undefined ? r.id : r.sid;
        // 293988-294035：当日组命中 → 绿色 EXP UP
        let expUp = false;
        if (Elona.Daily && Elona.Daily.inCurrentGroup) {
          if (sid >= 400) expUp = (p.get(428) | 0) === 1;
          else if (sid >= 100) expUp = Elona.Daily.inCurrentGroup(g, sid);
        }
        html += `<tr class="ci-item${locked ? ' ci-on' : ''}" data-i="${i}">`
          + `<td class="ci-mark"><span class="ci-expup${expUp ? ' on' : ''}"></span></td>`
          + `<td class="ci-ico">`
          + (r.attr >= 0
            ? `<span class="ci-sico"${iconStyle(r.attr)}></span>`
            : '<span class="ci-sico ci-sico-none"></span>')
          + '</td>'
          + `<td class="ci-key">${r.watchKind === 'resist' ? '' : (letters[i] || '')}</td>`
          + `<td class="ci-skill-name">${locked ? '★' : ''}${esc(r.label)}</td>`
          + `<td class="ci-nums">${esc(r.sub || '')}</td>`
          + (costFn ? `<td class="ci-cost">${esc(costFn(r))}</td>` : '')
          + `<td class="ci-skill-desc">${esc(r.desc || '')}</td></tr>`;
      }
      if (!slice.length) {
        html += `<tr><td colspan="${ncol}" class="ci-dim">没有条目。</td></tr>`;
      }
      html += '</table>';
      const foot = (opts && opts.foot) || '↑↓ 移动　Enter 消耗 1 点分配（仅技能）　, 锁定/解除';
      html += `<div class="ci-foot">${foot}`
        + `（第 ${from + 1}–${from + slice.length} 项）</div>`;
      // 293851-293860：`残り var_58(41) のボーナスをスキルに、残り var_65(250+410) のボーナスをスペルに分配できる`
      if (g && p && !costFn) {
        const sk = p.get(41) | 0;
        const sp = g.getV65(660) | 0;
        html += `<div class="ci-foot ci-bonus">剩余 ${sk} 点技能点和 ${sp} 点魔法点可以分配</div>`;
      }
      return html;
    },

    /**
     * 0-Z21：训练师的「能力訓練」/「能力の習得」窗口（源码 var_1502 = 2 / 3）。
     *   416880-416881（菜单 17）与 417286-417287（菜单 30）都跳到 *label_3065
     *   → *label_2784，用与人物信息窗**同一个角色表**：293449 的提示、
     *   293926-294103 的列表、294104-294113 的 `calctraincost/calclearncost + "p"`。
     *   所以这里复用 buildCharaSheetItems + charaListPage，只按模式过滤条目、
     *   追加成本列；选一行回车即调用 NPC.perform，窗口叠在对话上（keepNPC）。
     */
    async openSkillTraining(g, mode, npc) {
      if (!g || !g.player) return;
      const p = g.player;
      const isLearn = (mode | 0) === 3;
      const items = [];
      if (isLearn) {
        // 源码 *label_2784 的 var_1502 == 3 分支（293332-293333）：
        //   ◆ 技能和特殊能力 ← *label_2777（150..190、300/301，按场景 var_65(20)/(22) 过滤）
        //   ◆ 武器専精       ← 293356-293374（100..149，未习得且在技能库）
        //   两者都只列「未习得」项。此前这里仍用 buildCharaSheetItems（只含玩家**已习得**
        //   的技能）再按「未习得」过滤，结果永远是空列表 —— 这是学新技能窗口空白的根因。
        //   现在直接使用 NPC.learnableSkills 的结果，它已按源码做过场景与技能库过滤。
        const descs = await this.skillDescTable();
        const pot = p.potential || {};
        const learnable = (Elona.NPC && Elona.NPC.learnableSkills)
          ? (Elona.NPC.learnableSkills(g, p) || []) : [];
        const mk = (e) => {
          const id = e.id | 0;
          const raw = pot[id] | 0;
          // 294061-294075：中列 = `sorg.sexp(3位)(sgrowth%)`；未习得时源码显示 0.000(0%)
          const sub = raw
            ? `${idiv(raw, 1000000)}.${String(idiv(raw % 1000000, 1000)).padStart(3, '0')}(${raw % 1000}%)`
            : '0.000(0%)';
          const act = descs[String(id)] || {};
          return {
            watchKind: 'skill', id, sid: id,
            label: e.name || ('技能 ' + id),
            sub,
            desc: (act.desc && (act.desc.ch || act.desc.jp)) || '',
            attr: this.skillAttrIndex(id),
            attrRaw: this.skillAttrRaw(id),
          };
        };
        // *label_2821 按 `var_83(0,id)+组偏移` 排序：技能组 21000+、武器组 31000+，
        //   所以技能组（含 300/301）整体排在武器专精之前，组内按关联属性升序。
        const special = learnable.filter((e) => (e.id | 0) >= 150).map(mk);
        const weapon = learnable.filter((e) => (e.id | 0) < 150).map(mk);
        if (special.length) {
          items.push({ header: true, label: '◆ 技能和特殊能力' });
          for (const r of special) items.push(r);
        }
        if (weapon.length) {
          items.push({ header: true, label: '◆ 武器专精' });
          for (const r of weapon) items.push(r);
        }
      } else {
        // mode 2：293338-293344 只列 sorg>0 的已习得技能
        const skills = await this.skillRows(p);
        const all = await this.buildCharaSheetItems(p, skills);
        let curHead = null, headPushed = false;
        for (const it of all) {
          if (it.header) { curHead = it; headPushed = false; continue; }
          if (it.watchKind !== 'skill') continue; // 293376/293387：耐性与魔法不列
          const learned = (p.skill ? (p.skill(it.id) | 0) : 0) > 0;
          if (!learned) continue;
          if (!headPushed && curHead) { items.push(curHead); headPushed = true; }
          items.push(it);
        }
      }
      const costFn = (r) => (isLearn ? '5p' : `${Elona.NPC.trainCost(p, r.id | 0)}p`);
      const per = 16;
      const pages = Math.max(1, Math.ceil(items.length / per));
      const cur = Math.max(0, Math.min(pages - 1, this.trainPage | 0));
      this.trainPage = cur;
      const slice = items.slice(cur * per, cur * per + per);
      this.charaSlice = slice;
      if (slice[this.charaCursor] && slice[this.charaCursor].header) this.charaCursor += 1;
      this.charaCursor = Math.max(0, Math.min(slice.length - 1, this.charaCursor | 0));
      this.rows = [];
      const title = isLearn ? '能力の習得' : '能力訓練';
      const header = isLearn ? '学哪个技能？' : '训练哪个技能？';
      this.open('skilltrain', `${title}　Page.${cur + 1}/${pages}`,
        this.charaListPage({ kind: 'training', title: header }, slice, cur * per, items.length, p, g,
          { costFn, foot: '↑↓ 选择　Enter 决定　, 锁定/解除' }),
        { wide: true, keepNPC: true, hint: '↑↓ 选择　Enter 决定　Esc 返回对话' });
      this.highlightCharaRows();
      this.onKeyFn = (e) => {
        if (e.key === 'ArrowUp' || e.key === '8') { this.moveCharaCursor(-1); return true; }
        if (e.key === 'ArrowDown' || e.key === '2') { this.moveCharaCursor(1); return true; }
        if (e.key === 'ArrowLeft' && cur > 0) {
          this.trainPage = cur - 1; this.charaCursor = 0; this.openSkillTraining(g, mode, npc);
          return true;
        }
        if (e.key === 'ArrowRight' && cur < pages - 1) {
          this.trainPage = cur + 1; this.charaCursor = 0; this.openSkillTraining(g, mode, npc);
          return true;
        }
        if (e.key === 'Enter' || e.key === ' ') {
          const row = slice[this.charaCursor];
          if (!row || row.header) return true;
          const r = Elona.NPC.perform(g, npc, isLearn ? 'learn' : 'train', row.id | 0);
          const msg = (r && r.message) || '';
          if (Elona.UI) {
            this.pushMessage(msg);
            Elona.UI.npcText = msg;
          }
          this.close();
          return true;
        }
        if (e.key === ',' || e.key === '，') { this.toggleWatchRow(slice[this.charaCursor], g); return true; }
        const k = 'abcdefghijklmnop'.indexOf(e.key);
        if (k >= 0 && k < slice.length && !slice[k].header) {
          this.charaCursor = k;
          this.highlightCharaRows();
          return true;
        }
        return false;
      };
    },

    // ======================================================================
    // 0-CL：能力の発動窗口（a 键 / key_apply，原版 *label_2739 的 ability 段）
    //   列表来自 Elona.Ability.list（技能 300/301 + 已觉醒的 600..879 能力），
    //   每项显示 能力の名称 / コスト(Sp) / 能力の効果（actions.json desc），
    //   a–p 快捷键选择发动（g.useAbility），←→ 翻页，16 行/页。
    // ======================================================================
    /**
     * 0-CQ：「力の覚醒」—— AP 天赋菜单（410400-411925）
     *
     * 原版由特定 NPC（老师）提供，菜单三层：
     *   自分の力 / 仲間の力 → 能力を伸ばす・フィート取得・魔法や技能の会得・
     *   戦闘スタイル変更・品質上昇・スキルボーナス
     * 本实现拍平成一页表格（a~p 快捷键选条目，Tab 切换对象，←→ 翻页）。
     */
    async openAwaken(g, charaIndex) {
      if (!Elona.AP) return;
      const idx = (charaIndex === undefined || charaIndex === null)
        ? (this.awakenTarget | 0) : (charaIndex | 0);
      const c = g.charas[idx] || g.player;
      this.awakenTarget = c.index | 0;
      const data = Elona.AP.menu(g, c);
      const flat = [];
      for (const grp of data.groups) for (const it of grp.items) flat.push({ grp: grp.title, it });

      const per = 16;
      const total = Math.max(1, Math.ceil(flat.length / per));
      const cur = Math.max(0, Math.min(total - 1, this.awakenPage | 0));
      this.awakenPage = cur;
      const slice = flat.slice(cur * per, cur * per + per);
      const letters = 'abcdefghijklmnop';

      let html = `<div class="ci-dim">対象：${esc(c.name || 'あなた')}　`
        + `AP：<b>${data.ap}</b> / ${Elona.AP.AP_MAX}　`
        + `品質：${c.get(25) | 0}　適正距離：${c.get(208) | 0}　移動確率：${c.get(207) | 0}%`
        + `　（Tab 切换对象）</div>`;
      html += '<table class="ci-table ci-skills"><tr><th></th><th>分類</th><th>名称</th>'
        + '<th>効果</th><th>消費</th><th>状態</th></tr>';
      for (let i = 0; i < slice.length; i++) {
        const { grp, it } = slice[i];
        const st = it.owned ? '習得済み' : (it.disabled ? (it.reason || '不可') : '可');
        const cls = it.owned ? 'ci-on' : (it.disabled ? 'ci-dim' : '');
        html += `<tr class="pui-opt ${cls}" data-i="${i}"><td class="ci-key">${letters[i] || ''}</td>`
          + `<td class="ci-dim">${esc(grp)}</td>`
          + `<td class="ci-skill-name">${esc(it.label)}</td>`
          + `<td class="ci-skill-desc">${esc(it.note || '')}</td>`
          + `<td class="ci-nums">${it.cost} AP</td>`
          + `<td class="ci-dim">${esc(st)}</td></tr>`;
      }
      if (!slice.length) html += '<tr><td></td><td colspan="5" class="ci-dim">没有可选项。</td></tr>';
      html += '</table>';

      this.open('awaken', `力の覚醒　Page.${cur + 1}/${total}`, html,
        { wide: true, hint: 'a~p 选择　Tab 切换对象　← → 翻页　Esc 关闭' });

      const roster = [g.player].concat(
        (g.charas || []).slice(1, 16).filter((m) => m && (m.get(0) | 0) === 1));

      // 0-U0：字母键与回车共用 act()，回车也能取得光标所在的那一项
      const act = (k) => {
        if (k < 0 || k >= slice.length) return false;
        const { it } = slice[k];
        const r = Elona.AP.spend(g, c, it);
        this.pushMessage(r.message);
        this.openAwaken(g, this.awakenTarget);
        return true;
      };
      this.onActivate = act;
      this.onKeyFn = (e) => {
        // 0-U0：翻页首尾循环
        if (e.key === 'ArrowLeft') { this.awakenPage = (cur - 1 + total) % total; this.openAwaken(g, this.awakenTarget); return true; }
        if (e.key === 'ArrowRight') { this.awakenPage = (cur + 1) % total; this.openAwaken(g, this.awakenTarget); return true; }
        if (e.key === 'Tab') {
          const pos = roster.findIndex((m) => (m.index | 0) === this.awakenTarget);
          const nxt = roster[(pos + 1) % Math.max(1, roster.length)];
          if (nxt) { this.awakenPage = 0; this.openAwaken(g, nxt.index | 0); }
          return true;
        }
        const k = 'abcdefghijklmnopqrstuvwxyz'.indexOf(e.key);
        if (k < 0) return false;
        return act(k);
      };
    },

    async openAbilities(g) {
      if (!Elona.Ability) return;
      if (Elona.Feat && Elona.Feat.unlockAbilities) Elona.Feat.unlockAbilities(g.player, g);
      const list = Elona.Ability.list(g, g.player).filter((a) => a.id >= 300);
      this.abilPage = Math.max(0, Math.min(this.abilPage | 0, Math.max(0, Math.ceil(list.length / 16) - 1)));
      const per = 16;
      const total = Math.max(1, Math.ceil(list.length / per));
      const cur = Math.max(0, Math.min(total - 1, this.abilPage | 0));
      this.abilPage = cur;
      const slice = list.slice(cur * per, cur * per + per);
      const letters = 'abcdefghijklmnop';
      const descs = await this.skillDescTable();

      let html = '<table class="ci-table ci-skills"><tr><th></th><th>能力の名称</th>'
        + '<th>コスト</th><th>能力の効果</th></tr>';
      for (let i = 0; i < slice.length; i++) {
        const a = slice[i];
        const d = (descs[String(a.id)] || {}).desc || {};
        // 288845-288851：当前能力若已登记到 var_65(40+n)，名字后附加 `{n}`
        const mark = (Elona.QuickSlot && Elona.QuickSlot.bindingLabel)
          ? Elona.QuickSlot.bindingLabel(g, a.id) : '';
        html += `<tr class="pui-opt" data-i="${i}"><td class="ci-key">${letters[i] || ''}</td>`
          + `<td class="ci-skill-name">${esc(a.name + mark)}</td>`
          + `<td class="ci-nums">${a.cost} Sp</td>`
          + `<td class="ci-skill-desc">${esc(d.ch || d.jp || '')}</td></tr>`;
      }
      if (!slice.length) {
        html += '<tr><td></td><td colspan="3" class="ci-dim">没有已觉醒的特殊能力。</td></tr>';
      }
      html += '</table>';

      // 翻页与快捷键（open 之后设置）
      this.open('abilities', `能力の発動　Page.${cur + 1}/${total}`, html,
        { wide: true, hint: '↑↓ 选择　Enter 发动　a~p 发动　数字键 绑定快捷槽　← → 翻页　Esc 关闭' });
      // 0-U0：字母键与回车共用 act()，回车也能发动光标所在的能力
      const act = (k) => {
        if (k >= 0 && k < slice.length) {
          const target = slice[k];
          // 0-CW：ネクロフォース(743) 需要二次菜单（txtsetnecro 6，332789-332795）
          if (target.id === 743) { this.openNecroMenu(g); return true; }
          // 0-X0：乗馬(301) 走 useAbility → 已骑乘直接解散；未骑乘则开 8 方向箭头
          //   选邻格同伴（319598-319760），再弹 txtsetride 3 项菜单（319749）。
          //   旧的 this.openRidePick(g) 是全队列表，不画箭头，已不再由 a 键调用。
          if (target.id === 301) {
            const r = g.useAbility(301);
            if (r && r.reason === 'need-ride-direction' && Elona.Riding && Elona.Riding.startDirection) {
              this.close();
              const s = Elona.Riding.startDirection(g);
              this.pushMessage(s.prompt || '骑乘哪个方向？（方向键，Esc 取消）');
              return true;
            }
            if (r && r.message) this.pushMessage(r.message);
            for (const m of ((r && r.messages) || [])) this.pushMessage(m);
            // 0-Z0：已骑乘 → useAbility(301) 直接解散（319614 解散后回主循环），
            //   能力窗也要关掉 —— 此前只发消息不关窗，窗口留在屏幕上。
            this.close();
            return true;
          }
          const r = g.useAbility(target.id);
          // `request` 是「还要再选一次」的约定，之前完全没处理 ——
          // 684（呼び寄せ/待機）就是这样「按下去什么都不发生」的。
          if (r && r.request === 'ally-select') {
            const list = Elona.Companion.allies(g).filter((c) => (c.index | 0) !== 0 && (c.get(0) | 0) !== 6);
            this.openAllySelect(g, '对谁使用？', list, (ally) => {
              const r2 = g.useAbility(target.id, { target: ally });
              if (r2 && r2.message) this.pushMessage(r2.message);
              for (const m of ((r2 && r2.messages) || [])) this.pushMessage(m);
            }, 'a~p 选择　Esc 关闭');
            return true;
          }
          // 需要目标但视野内没有 / 没有锁定 → 打开瞄准（*label_2670）
          if (r && r.reason === 'need-target' && r.aimChara) {
            this.pendingAbility = target.id;
            this.close();
            this.openAim(g);
            return true;
          }
          // 近距离能力（类别 8000）没有锁定目标 → 315670「どの方向？」
          //   方向键 / 小键盘 1..9 选邻格，由 core/dirsel.js 结算后接着发动
          //   0-EP：626 精神分析（类别 10000）也走这一档，但它允许「对自己」（回车）
          if (r && r.reason === 'need-direction' && Elona.DirSel) {
            this.close();
            Elona.DirSel.start(g, target.id, { allowSelf: !!r.allowSelf });
            this.pushMessage(r.allowSelf
              ? '对谁使用？（方向键 / 小键盘 1-9 选人，回车 = 自己，Esc 取消）'
              : '哪个方向？（方向键 / 小键盘 1-9，Esc 取消）');
            return true;
          }
          // 0-Z4：窃盗(300) —— 319566 *label_3026 → *label_2893 的 8 方向箭头
          //   回车 = 当前格，方向键 = 邻格；选定后先扣 SP，再打开 var_486=27 的
          //   物品窗口（第 1 页地面有主物品 / 第 2 页目标角色的背包）。
          if (r && r.reason === 'need-steal-direction' && Elona.DirSel) {
            this.close();
            Elona.DirSel.startCmd(g, '窃盗', (gg, dx, dy) => {
              const p = gg.player;
              const x = (p.x | 0) + (dx | 0), y = (p.y | 0) + (dy | 0);
              const r2 = gg.useAbility(300, { tile: { x, y }, resume: true });
              if (r2 && r2.message) this.pushMessage(r2.message);
              if (!r2 || !r2.ok) return r2 || { ok: false };
              if (r2.action === 'steal-select') {
                this.openStealSelectAt(gg, x, y, r2.npc || null);
                return { ok: true, action: 'steal-select' };
              }
              return r2;
            }, { allowSelf: true });
            this.pushMessage('偷哪个方向？（方向键 / 小键盘 1-9 选格子，回车 = 脚下，Esc 取消）');
            return true;
          }
          // 0-EP：626 精神分析 —— 目标处于タッグ编成中 → 318832 的 txtselecttc 2 二选一
          if (r && r.reason === 'tag-pick') {
            this.close();
            this.openTagPick(g, r.options, (chara) => {
              const r2 = g.useAbility(target.id, { target: chara, resume: true, tagPicked: true });
              if (r2 && r2.request === 'analyze') this.openAnalyze(g, r2.target);
              else {
                if (r2 && r2.message) this.pushMessage(r2.message);
                for (const m of ((r2 && r2.messages) || [])) this.pushMessage(m);
              }
            }, { note: r.note, title: r.title, leftHint: r.leftHint, rightHint: r.rightHint });
            return true;
          }
          // 0-EP：626 精神分析 → 分析窗（`gosub *label_2688`，284578）
          if (r && r.request === 'analyze' && r.target) {
            this.close();
            this.openAnalyze(g, r.target);
            return true;
          }
          if (r && r.message) this.pushMessage(r.message);
          for (const m of ((r && r.messages) || [])) this.pushMessage(m);
          this.close();
          return true;
        }
        return false;
      };
      this.onActivate = act;
      this.onKeyFn = (e) => {
        // 0-ZAa / 288881-288900：能力列表里按数字键把光标所在能力登记到快捷槽，
        // 再按同一个数字键解除（原版 var_65(40+var_186)）。
        const QS = Elona.QuickSlot;
        if (QS && QS.slotFromKey) {
          const slot = QS.slotFromKey(e);
          if (slot >= 0 && slice.length) {
            const row = slice[Math.max(0, Math.min(slice.length - 1, this.sel | 0))];
            const r = QS.toggle(g, slot, row.id);
            this.pushMessage(r.action === 'unbind'
              ? `已解除快捷槽 {${slot}}。`
              : `已将能力「${QS.labelOf(row.id)}」登记到快捷槽 ${slot}。`);
            this.openAbilities(g);
            return true;
          }
        }
        // 0-U0：翻页也首尾循环
        if (e.key === 'ArrowLeft') { this.abilPage = (cur - 1 + total) % total; this.openAbilities(g); return true; }
        if (e.key === 'ArrowRight') { this.abilPage = (cur + 1) % total; this.openAbilities(g); return true; }
        const k = 'abcdefghijklmnopqrstuvwxyz'.indexOf(e.key);
        if (k < 0) return false;
        return act(k);
      };
    },

    /**
     * 收容所面板（233005-233023 的状态显示 + 233293 的「檻から出して収容」）。
     */
    openCamp(g) {
      const C = Elona.Camp;
      const st = C ? C.status(g) : null;
      if (!st) {
        this.open('camp', '収容所', '<div class="pui-note">ここには収容所がない。</div>', {});
        return;
      }
      // 囚犯名单（cbit 1041）
      const inmates = [];
      const list = (g.charas || []);
      for (let i = 1; i < list.length; i++) {
        const c = list[i];
        if (c && Elona.Status && Elona.Status.cbit(c, 1041)) inmates.push(c);
      }
      if (g.propertySites) {
        for (const k of Object.keys(g.propertySites)) {
          const site = g.propertySites[k];
          if (site && site.inmates) for (const c of site.inmates) inmates.push(c);
        }
      }
      const lvlName = (C.TOIL_LEVELS[st.toilLv] || C.TOIL_LEVELS[0]).jp;
      let html = `<div class="pui-note">現在の収容者は <b>${st.count}</b> 体 / ${st.max} 体、`
        + `労働強度は ${st.toilLv}（${esc(lvlName)}）、`
        + `溜まっている労働エナジーは ${st.toilEnergy} / ${st.energyMax} だ。`
        + `<br>（收容 ${st.count}/${st.max} 人，劳动强度 ${st.toilLv}（${esc(lvlName)}），`
        + `蓄积能量 ${st.toilEnergy}/${st.energyMax}）</div>`;
      // 囚犯名单
      html += '<div class="pui-sub">収容者（Inmates）</div>';
      html += '<table class="pui-table"><tr><th>No.</th><th>囚人</th><th>状態</th></tr>';
      inmates.forEach((c, i) => {
        const key = 'abcdefghijklmnop'[i] || String(i + 1);
        html += `<tr class="pui-row" data-act="release" data-i="${i}">`
          + `<td>${key}</td>`
          + `<td>${esc(c.name || '囚人')}</td>`
          + `<td>${esc(c.get(0) === 1 ? '生存' : '死亡')}</td></tr>`;
      });
      html += '</table>';
      html += '<div class="pui-sub">操作（Operations）</div>';
      html += '<table class="pui-table">'
        + '<tr class="pui-row" data-act="toil"><td>x</td>'
        + `<td>労働強度の変更（Change Toil-Lv）<br>`
        + `<span class="ci-dim">Current: Lv${st.toilLv} ${esc(lvlName)}</span></td></tr>`
        + '<tr class="pui-row" data-act="exchange"><td>z</td>'
        + `<td>労働エナジー交換（Exchange Toil-Energy）<br>`
        + `<span class="ci-dim">Toil-Energy: ${st.toilEnergy} / ${st.energyMax}</span></td></tr>`
        + '</table>';
      this.open('camp', '収容所', html, {
        hint: '↑↓ 选择　Enter 确定　a~p 放出　x 強度変更　z エネルギー交換　Esc 閉じる',
      });
      // 0-U0：字母键与回车走同一个 act()，回车也能放出 / 改变强度
      const act = (i) => {
        if (i >= 0 && i < inmates.length) {
          const r = C.release(g, inmates[i]);
          if (r && r.message) this.pushMessage(r.message);
          this.openCamp(g);
          return true;
        }
        if (i === inmates.length) { this.openCampToil(g); return true; }
        if (i === inmates.length + 1) { this.openCampExchange(g); return true; }
        return false;
      };
      this.onActivate = act;
      this.onKeyFn = (e) => {
        const k = 'abcdefghijklmnop'.indexOf(e.key);
        if (k >= 0 && k < inmates.length) return act(k);
        if (e.key === 'x') { this.openCampToil(g); return true; }
        if (e.key === 'z') { this.openCampExchange(g); return true; }
        return false;
      };
    },

    /**
     * 骑乘对象选择（能力 301「乗馬」，319690-319760）。
     * 0-X0：a 键链路改走「8 方向箭头」（Riding.startDirection），本面板保留给
     * 其它入口作为全队列表兜底；选定后同样进入 3 项菜单。
     */
    openRidePick(g) {
      const R = Elona.Riding;
      if (!R) return;
      const list = R.candidates(g);
      if (!list.length) {
        this.open('ride-pick', '骑乘', '<div class="pui-note">这里没有可以骑乘的同伴。</div>', {});
        return;
      }
      const letters = 'abcdefghijklmnop';
      let html = '<table class="pui-table"><tr><th>No.</th><th>名字</th><th>速度</th></tr>';
      list.forEach((c, i) => {
        html += `<tr class="pui-row" data-i="${i}"><td>${letters[i] || ''}</td>`
          + `<td>${esc(c.name || '')}</td><td>${c.get(11) | 0}</td></tr>`;
      });
      html += '</table>';
      this.open('ride-pick', '骑乘', html, { hint: '↑↓ 选择　Enter 确定　a~p 选择　Esc 关闭' });
      const act = (k) => {
        if (k < 0 || k >= list.length) return false;
        this.openRide(g, list[k]);
        return true;
      };
      this.onActivate = act;
      this.onKeyFn = (e) => {
        const k = letters.indexOf(e.key);
        if (k < 0) return false;
        return act(k);
      };
    },

    /**
     * 骑乘面板（319749-319767 + txtsetride 11104-11121）。
     * 3 项：取消 / 骑上它（你骑它）/ 载上它（它骑你）。
     */
    openRide(g, npc) {
      const R = Elona.Riding;
      if (!R || !npc) return;
      const chk = R.canRide(g, npc);
      if (!chk.ok) {
        this.open('ride', '骑乘', `<div class="pui-note">${esc(chk.message || '')}</div>`, {});
        return;
      }
      const items = R.menu();
      let html = `<div class="pui-note">${esc(npc.name || '')}</div>`;
      html += '<table class="pui-table"><tr><th>No.</th><th>选项</th></tr>';
      items.forEach((it, i) => {
        html += `<tr class="pui-row" data-i="${it.mode}"><td>${'abc'[i]}</td><td>${esc(it.label)}</td></tr>`;
      });
      html += '</table>';
      this.open('ride', '骑乘', html, { hint: '↑↓ 选择　Enter 确定　a~c 选择　Esc 关闭' });
      const act = (k) => {
        if (k < 0 || k >= items.length) return false;
        const mode = items[k].mode;
        if (mode < 0) { this.close(); return true; }
        const r = R.begin(g, npc, mode);
        if (r && r.message) this.pushMessage(r.message);
        if (r && r.extra) for (const m of r.extra) this.pushMessage(m);
        this.close();
        return true;
      };
      this.onActivate = act;
      this.onKeyFn = (e) => {
        const k = 'abc'.indexOf(e.key);
        if (k < 0) return false;
        return act(k);
      };
    },

    /**
     * 劳动强度变更面板（234164-234195，txtsetwlevel 5）。
     */
    openCampToil(g) {
      const C = Elona.Camp;
      const st = C ? C.status(g) : null;
      if (!st) {
        this.open('camp-toil', '労働強度の変更', '<div class="pui-note">ここには収容所がない。</div>', {});
        return;
      }
      let html = `<div class="pui-note">現在の労働強度：<b>${st.toilLv}</b></div>`;
      html += '<table class="pui-table"><tr><th>No.</th><th>強度</th><th>説明</th></tr>';
      C.TOIL_LEVELS.forEach((t, i) => {
        const key = 'abcd'[i];
        const cur = t.lv === st.toilLv ? '（現在）' : '';
        html += `<tr class="pui-row" data-i="${t.lv}">`
          + `<td>${key}</td><td>${t.lv}</td>`
          + `<td>${esc(t.jp)}${cur}<br><span class="ci-dim">${esc(t.en)}</span></td></tr>`;
      });
      html += '</table>';
      this.open('camp-toil', '労働強度の変更', html, { hint: '↑↓ 选择　Enter 确定　a~d 変更　Esc 閉じる' });
      const act = (k) => {
        if (k < 0 || k >= C.TOIL_LEVELS.length) return false;
        const r = C.setToilLevel(g, C.TOIL_LEVELS[k].lv);
        if (r && r.message) this.pushMessage(r.message);
        this.openCamp(g);
        return true;
      };
      this.onActivate = act;
      this.onKeyFn = (e) => {
        const k = 'abcd'.indexOf(e.key);
        if (k < 0) return false;
        return act(k);
      };
    },

    /**
     * 劳动能量兑换面板（234197-234433，txtsetwpoint 11）。
     */
    openCampExchange(g) {
      const C = Elona.Camp;
      const st = C ? C.status(g) : null;
      if (!st) {
        this.open('camp-exchange', '労働エナジー交換', '<div class="pui-note">ここには収容所がない。</div>', {});
        return;
      }
      let html = `<div class="pui-note">労働エナジー：<b>${st.toilEnergy}</b> / ${st.energyMax}</div>`;
      html += '<table class="pui-table"><tr><th>No.</th><th>商品</th><th>必要エネルギー</th></tr>';
      C.EXCHANGE_ITEMS.forEach((e, i) => {
        const key = 'abcdefghij'[i];
        html += `<tr class="pui-row" data-i="${e.idx}"><td>${key}</td>`
          + `<td>${esc(e.jp)}<br><span class="ci-dim">${esc(e.en)}</span></td>`
          + `<td>${e.cost}</td></tr>`;
      });
      html += '</table>';
      this.open('camp-exchange', '労働エナジー交換', html,
        { hint: '↑↓ 选择　Enter 确定　a~j 交換　Esc 閉じる' });
      const act = (k) => {
        if (k < 0 || k >= C.EXCHANGE_ITEMS.length) return false;
        const r = C.exchangeEnergy(g, C.EXCHANGE_ITEMS[k].idx);
        if (r && r.message) this.pushMessage(r.message);
        this.openCampExchange(g);
        return true;
      };
      this.onActivate = act;
      this.onKeyFn = (e) => {
        const k = 'abcdefghij'.indexOf(e.key);
        if (k < 0) return false;
        return act(k);
      };
    },

    /**
     * 深淵魔術菜单 —— `txtsetabyss 10` + `*label_2896`（314050-314060）。
     * 10 项：閉じる + 9 个法术（未达深淵魔力门槛的显示为「<深淵魔力N以上で解放>」）。
     */
    openAbyssMenu(g) {
      const items = (Elona.Abyss && Elona.Abyss.menu(g)) || [];
      const pw = Elona.Abyss ? Elona.Abyss.power(g) : 0;
      let html = `<div class="pui-note">深淵魔術書 —— 深淵魔力: <b>${pw}</b></div>`;
      html += '<table class="pui-table"><tr><th>No.</th><th>術</th></tr>';
      items.forEach((it, i) => {
        const key = 'abcdefghij'[i] || String(i + 1);
        const cls = it.unlocked ? '' : ' ci-dim';
        html += `<tr class="pui-row${cls}" data-i="${i}"><td>${key}</td>`
          + `<td>${esc(it.label)}</td></tr>`;
      });
      html += '</table>';
      this.open('abyss', '深淵魔術', html,
        { hint: '↑↓ 选择　Enter 确定　a~j 選択　Esc 閉じる' });
      const act = (k) => {
        if (k < 0 || k >= items.length) return false;
        const it = items[k];
        if (!it.unlocked) {
          this.pushMessage(`<深淵魔力${it.need}以上で解放>`);
          return true;
        }
        const r = Elona.Abyss.cast(g, it.id);
        if (r && r.message) this.pushMessage(r.message);
        this.close();
        return true;
      };
      this.onActivate = act;
      this.onKeyFn = (e) => {
        const k = 'abcdefghij'.indexOf(e.key);
        if (k < 0) return false;
        return act(k);
      };
    },

    /**
     * 死灵术命令菜单 —— `txtsetnecro 6` + `*label_2896`（332789-332795）。
     * 6 项：キャンセル / 全回収 / MP強化 / HP回復 / 自爆命令 / 招集。
     */
    openNecroMenu(g) {
      const items = (Elona.Necro && Elona.Necro.FORCE_MENU) || [];
      let html = '<div class="pui-note">ネクロフォース —— 使役アンデッド制御</div>';
      html += '<table class="pui-table"><tr><th>No.</th><th>命令</th></tr>';
      items.forEach((it, i) => {
        const key = 'abcdef'[i] || String(i + 1);
        html += `<tr class="pui-row" data-i="${i}"><td>${key}</td>`
          + `<td>${esc(it.jp)}<span class="ci-dim"> / ${esc(it.en)}</span></td></tr>`;
      });
      html += '</table>';
      this.open('necro', 'ネクロフォース', html,
        { hint: '↑↓ 选择　Enter 确定　a~f 選択　Esc 閉じる' });
      const act = (k) => {
        if (k < 0 || k >= items.length) return false;
        const r = g.useAbility(743, { choice: items[k].id });
        for (const m of ((r && r.messages) || [])) this.pushMessage(m);
        if (r && r.message) this.pushMessage(r.message);
        this.close();
        return true;
      };
      this.onActivate = act;
      this.onKeyFn = (e) => {
        const k = 'abcdef'.indexOf(e.key);
        if (k < 0) return false;
        return act(k);
      };
    },

    /** 战力评估（原版「戦力評価」的展示值：等级×10 + 四项基础能力均值） */
    combatRating(p) {
      const lv = p.level | 0;
      const sum = p.skill ? ((p.skill(10) + p.skill(11) + p.skill(12) + p.skill(13)) | 0) : 0;
      return lv * 10 + idiv(sum, 4);
    },
    // 0-HZ：以下四个旧实现是「按 sorg 换算的近似值」，与源码公式无关，
    //   曾让「各种修正」看起来是写死的。现在统一由 Elona.Battle.infoCorrection
    //   （infoCorrection / magicPowerOf，293853-293900）提供，这里只保留薄封装，
    //   避免外部调用点（若有）拿到两套口径。
    meleeText(g, p) {
      const r = (Elona.Battle && Elona.Battle.infoCorrection && g)
        ? Elona.Battle.infoCorrection(g, p) : null;
      if (!r || !r.ok) return '—';
      const b = r.meleeB | 0;
      return `${r.meleeN}d${r.meleeS}${b > 0 ? '+' + b : (b < 0 ? b : '')}`;
    },
    /** 魔法威力（293863-293869）：var_58(98) 附魔 + 魔力，含重量/变异壳修正 */
    magicPowerText(g, p) {
      if (Elona.Battle && Elona.Battle.magicPowerOf) {
        return `${Elona.Battle.magicPowerOf(g || Elona.__game, p)}%`;
      }
      return '—';
    },
    hitText(g, p) {
      const r = (Elona.Battle && Elona.Battle.infoCorrection && g)
        ? Elona.Battle.infoCorrection(g, p) : null;
      return r && r.ok ? `${r.hit}%` : '—';
    },
    evadeText(g, p) {
      const r = (Elona.Battle && Elona.Battle.infoCorrection && g)
        ? Elona.Battle.infoCorrection(g, p) : null;
      return r && r.ok ? `${r.evade}%` : '—';
    },

    /**
     * 角色已习得技能列表（【0-BU】对应原版 *label_2784 的「◆ スキルと特殊能力」段：
     *   repeat 400-150,150 → 技能 id 150..399，条件 var_82(cnt, 角色) != 0）。
     * 技能名取自 data/tables/skills.json 的 skillNames（与技能一览面板同源）。
     * 汉化：名称读同层级的 ch，英文名另存 en 供次要行显示。
     * @returns {Promise<Array<{id,name,en,level,potential}>>}
     */
    async skillListOf(p) {
      const out = [];
      if (!p) return out;
      let names = {};
      try {
        const t = await Elona.Data.table('skills');
        names = (t && t.skillNames) || {};
      } catch (e) { names = {}; }
      const pot = p.potential || {};
      for (let id = 150; id < 400; id++) {
        const raw = pot[id] | 0;
        if (!raw) continue;                       // var_82(cnt, 角色) != 0
        const nm = names[String(id)];
        out.push({
          id,
          name: nm ? (nm.ch || nm.jp || nm.en || ('skill ' + id)) : ('skill ' + id),
          en: nm ? (nm.en || '') : '',
          level: idiv(raw, 1000000),              // 潜力 = 等级
          potential: idiv(raw % 1000000, 1000),   // 剩余可成长空间（%）
        });
      }
      return out;
    },

    // ======================================================================
    // 技能 / 能力（a → label_2739；W → label_2743 第 3 页）
    // ======================================================================
    /** page: 0 = 技能，1 = 法术库存，2 = 广域能力（第 3 页） */
    async openSkills(g, page) {
      const p = g.player;
      if (!p) return;
      const pg = page | 0;
      if (pg === 1) return this.openSpellPage(g);
      if (pg === 2) return this.openWideSkills(g);

      const table = await Elona.Data.table('skills');
      const names = (table && table.skillNames) || {};
      const rows = [];
      // 玩家已习得技能：potential 的键（潜力×1e6 + 经验×1000 + 成长率）
      const pot = p.potential || {};
      for (const k in pot) {
        const id = parseInt(k, 10);
        if (!(id >= 0) || id < 10 || id > 600) continue;
        const raw = pot[k] | 0;
        const lv = idiv(raw, 1000000);
        if (lv <= 0) continue;
        const nm = names[String(id)];
        // 汉化：主名读 ch，英文名放次要行
        rows.push({ id, name: nm ? (nm.ch || nm.jp || nm.en || ('skill ' + id)) : ('skill ' + id),
          en: nm ? (nm.en || '') : '', level: lv,
          potential: idiv(raw % 1000000, 1000) });
      }
      rows.sort((a, b) => b.level - a.level || a.id - b.id);
      this.rows = rows.map((r) => r.id);
      const html = '<div class="pui-note">潜力 = 剩余可成长空间（原版 var_82 的低位）。</div>'
        + rows.map((r) => `<div class="pui-row" data-i="${this.rows.indexOf(r.id)}">`
          + `<span class="pui-name">${esc(r.name)}</span>`
          + `<span class="pui-dim">${esc(r.en)}</span>`
          + `<span class="pui-num">Lv ${r.level}</span>`
          + `<span class="pui-num">潜力 ${r.potential}%</span></div>`).join('');
      this.open('skills', `技能一览（${rows.length}）`, html || '<div class="pui-dim">还没有任何技能。</div>',
        { wide: true, hint: '↑↓ 选择　Esc 关闭' });
    },

    /** 法术库存（var_495，玩家 400..599 各一格） */
    async openSpellPage(g) {
      const p = g.player;
      const st = p.spellStock || [];
      const table = await Elona.Data.table('skills');
      const names = (table && table.skillNames) || {};
      const rows = [];
      for (let i = 0; i < 200; i++) {
        const n = st[i] | 0;
        if (n <= 0) continue;
        const id = 400 + i;
        const nm = names[String(id)];
        // 汉化：主名读 ch，英文名放次要行
        rows.push({ id, name: nm ? (nm.ch || nm.jp || nm.en || id) : id,
          en: nm ? (nm.en || '') : '', count: n });
      }
      this.rows = rows.map((r) => r.id);
      const html = rows.length
        ? rows.map((r, i) => `<div class="pui-row" data-i="${i}"><span class="pui-name">${esc(r.name)}</span>`
          + `<span class="pui-dim">${esc(r.en)}</span><span class="pui-num">${r.count} 次</span></div>`).join('')
        : '<div class="pui-dim">还没有记忆任何魔法。</div>';
      this.open('spells', `魔法库存（${rows.length}）`, html, { wide: true });
    },

    /**
     * 第 3 页 —— 原版 key_wipe(W) 的分派目标 label_2743。
     * 该画面列出「广域能力」（var_83(3,id)/1000*1000 == 3000 + 746/667/693/740）。
     * 0-HL：数据源从 abilities.json（只有 114 条觉醒条件）改为 Ability.wideList，
     * 避免 656/671/680 等广域能力在 W 页缺失。
     */
    async openWideSkills(g) {
      const p = g.player;
      const rows = Elona.Ability ? Elona.Ability.wideList(g, p) : [];
      rows.sort((x, y) => (x.passive === y.passive ? x.id - y.id : (x.passive ? 1 : -1)));
      this.rows = rows;
      const html = rows.length
        ? rows.map((r, i) => {
          // 289078-289084：广域能力列表同样在名字后显示 `{n}`
          const mark = (Elona.QuickSlot && Elona.QuickSlot.bindingLabel)
            ? Elona.QuickSlot.bindingLabel(g, r.id) : '';
          return `<div class="pui-row" data-i="${i}"><span class="pui-name">${esc(r.name + mark)}</span>`
            + `<span class="pui-num">${r.cost} SP</span>`
            + `<span class="pui-dim">${r.passive ? '效果未移植' : '可发动'}</span></div>`;
        }).join('')
        : '<div class="pui-dim">还没有觉醒任何广域能力。</div>';
      // 288745 label_2738：能力发动窗口（Enter 发动）
      this.open('wide', `能力发动（${rows.filter((r) => !r.passive).length} / ${rows.length}）`, html, {
        wide: true, hint: '↑↓ 选择　Enter 发动　数字键 绑定快捷槽　Esc 关闭',
        onPick: (row) => {
          if (!row || !row.unlocked) { Elona.UI.pushMessage('这个能力还没有觉醒。'); return; }
          if (row.passive) { Elona.UI.pushMessage('这个广域能力的效果还没有移植。'); return; }
          const r = g.useAbility(row.id);
          if (r && r.request && Elona.consumeSpellRequest) Elona.consumeSpellRequest(r);
          // 有 request 时不要关窗：request 可能刚打开了另一个窗口（选药水 / 选同伴）
          if (r && r.ok && !r.request) this.close();
        },
      });
      // 289114-289133：W 页也接受 "sc"，把当前行写入 var_65(40+槽号)
      this.onKeyFn = (e) => {
        const QS = Elona.QuickSlot;
        if (!QS || !QS.slotFromKey || !rows.length) return false;
        const slot = QS.slotFromKey(e);
        if (slot < 0) return false;
        const row = rows[Math.max(0, Math.min(rows.length - 1, this.sel | 0))];
        const r = QS.toggle(g, slot, row.id);
        this.pushMessage(r.action === 'unbind'
          ? `已解除快捷槽 {${slot}}。`
          : `已将能力「${QS.labelOf(row.id)}」登记到快捷槽 ${slot}。`);
        this.openWideSkills(g);
        return true;
      };
    },

    // ======================================================================
    // 特性（F → label_2695）
    // ======================================================================
    /**
     * 特徴と体質（F → *label_2697，285132-285676）
     *
     * 原版把条目按「取得できるフィート / 特徴と体質」两段排出，之后是逐条的
     * `[bit]` / `[その他]` / `[性格]` 等判定行。左侧显示等级名（var_94），
     * 右侧是 `[标签] 说明`（var_93(2+等级) 或 traits.json 的文本）。
     *
     * 差异：首饰编码说明（285609-285640）与「条件不足」标记未接，见 core/traits.js 头部。
     */
    async openTraits(g) {
      try { await Elona.Traits.load(); } catch (e) { /* 无数据 */ }
      if (Elona.UiKit && Elona.UiKit.ensureFeatAssets) {
        try { await Elona.UiKit.ensureFeatAssets(); } catch (e) { /* ignore */ }
      }
      if (!Elona.Traits.ready()) {
        this.open('traits', '天赋与体质', '<div class="pui-dim">数据（traits.json）缺失。</div>', { wide: true });
        return;
      }
      this._profFeat = null;
      this.traitPage = 0;
      this.traitTargetIdx = 0;
      this.renderTraits(g);
    },

    /**
     * 特征与体质的绘制 —— `*label_2697`（285132-285676）建表，
     * `*label_2698`（285677-285925）按 15 行/页绘制窗口、四角装饰、类别图标、
     * a~o 键帽、颜色区分（蓝=正面 / 红=负面 / 绿=可取得/觉醒）、+/- 翻页与 z/x 切换同伴。
     */
    renderTraits(g) {
      const party = (Elona.Party && Elona.Party.members) ? Elona.Party.members(g) : [];
      const targets = [g.player].concat(party.filter((c) => c && (c.get ? (c.get(0) | 0) === 1 : true)));
      const tLen = Math.max(1, targets.length);
      this.traitTargetIdx = ((this.traitTargetIdx | 0) % tLen + tLen) % tLen;
      const target = targets[this.traitTargetIdx] || g.player;
      const isPlayer = (target === g.player);

      const data = Elona.Traits.build(g, target);
      const pts = (g.getV65(93) | 0);

      // 扁平化为源码顺序的行数组（每页 15 行，285114 var_893 = 15）
      const flat = [];
      const availIds = [];
      for (const grp of data.groups) {
        if (grp.title) {
          flat.push({ kind: 'sep', title: grp.title });
        }
        for (const it of grp.items) {
          if (grp.key === 'available') {
            const availIdx = availIds.length;
            availIds.push(it.id);
            flat.push({ kind: 'avail', it, availIdx });
          } else {
            flat.push({ kind: 'trait', it });
          }
        }
      }

      const PER = 15;
      const pages = Math.max(1, Math.ceil(flat.length / PER));
      const reqPg = this.traitPage | 0;
      const pg = ((reqPg % pages) + pages) % pages;
      this.traitPage = pg;
      const slice = flat.slice(pg * PER, pg * PER + PER);

      const LETTERS = 'abcdefghijklmno';
      const pageAvailKeyMap = Object.create(null); // letter -> pageAvailIds 下标
      const pageAvailIds = [];
      let html = '<div class="feat-deco feat-deco-tl"></div>'
        + '<div class="feat-deco feat-deco-tr"></div>'
        + '<div class="feat-deco feat-deco-bl"></div>'
        + '<div class="feat-deco feat-deco-sword"></div>'
        + '<div class="feat-head">'
        + '<span class="feat-badge"></span>'
        + '<span class="feat-title">天赋与体质</span>'
        + '<span class="feat-head-hint">Enter [取得天赋]　+,- [翻页]　z,x [同伴]</span>'
        + '</div>'
        + '<div class="feat-topics">'
        + '<span class="feat-topic">天赋名称</span>'
        + '<span class="feat-topic feat-topic-desc">天赋效果</span>'
        + '</div>';

      if (!flat.length) {
        html += '<div class="feat-empty">（没有什么特别的特征）</div>';
      } else {
        html += '<div class="feat-list">';
        for (let cnt = 0; cnt < slice.length; cnt++) {
          const row = slice[cnt];
          const evenCls = (cnt % 2 === 0) ? ' even' : '';
          if (row.kind === 'sep') {
            html += `<div class="feat-row feat-sep">${esc(row.title)}</div>`;
            continue;
          }
          const it = row.it;
          const cat = (it.cat === undefined) ? 0 : Math.max(0, Math.min(5, it.cat | 0));
          const icoStyle = `style="background-image:var(--feat-ico-${cat})"`;
          if (row.kind === 'avail') {
            const pIdx = pageAvailIds.length;
            pageAvailIds.push(it.id);
            const keyChar = LETTERS[cnt] || '';
            if (keyChar) pageAvailKeyMap[keyChar] = pIdx;
            const lvTag = (it.maxLevel > 1)
              ? ` <span class="feat-lv${it.maxed ? ' max' : ''}">Lv.${it.level | 0}/${it.maxLevel | 0}${it.maxed ? ' MAX' : ''}</span>`
              : (it.maxed ? ' <span class="feat-lv max">MAX</span>' : '');
            html += `<div class="pui-row feat-row feat-avail${evenCls}" data-i="${pIdx}">`
              + `<span class="feat-ico" ${icoStyle}></span>`
              + `<span class="feat-key">${keyChar}</span>`
              + `<span class="feat-name-box"><span class="feat-name color-avail">${esc(it.left || '')}${lvTag}</span><i class="feat-cur"></i></span>`
              + `<span class="feat-desc color-avail"><span class="feat-tag">${esc(it.tag)}</span>${esc(it.text)}</span>`
              + '</div>';
            continue;
          }
          const cKind = it.colorKind || 'normal';
          html += `<div class="feat-row feat-owned${evenCls}">`
            + `<span class="feat-ico" ${icoStyle}></span>`
            + `<span class="feat-tleft color-${cKind}">${esc(it.left || '')}</span>`
            + `<span class="feat-desc color-${cKind}"><span class="feat-tag">${esc(it.tag)}</span>${esc(it.text)}</span>`
            + '</div>';
        }
        html += '</div>';
      }

      const note = isPlayer
        ? (pts > 0 ? `还可获得 ${pts} 个天赋` : '当前没有可用的天赋点')
        : `${esc(target.name || '同伴')}的特性`;
      html += '<div class="feat-foot">'
        + `<span class="feat-note">${note}</span>`
        + `<span class="feat-page">Page. ${pg + 1}/${pages}</span>`
        + '</div>';

      this.rows = pageAvailIds;
      this.open('traits', '天赋与体质', html, {
        wide: true,
        cls: 'feat-sheet',
        bare: true,
        onPick: (id) => this.takeFeat(g, id),
      });
      this.onKeyFn = (e) => {
        const k = e.key;
        if (k === 'Shift') { this.close(); return true; }
        if (k === '+' || k === '=' || k === 'PageDown' || k === 'ArrowRight') {
          if (pages > 1) { this.traitPage = pg + 1; this.renderTraits(g); }
          return true;
        }
        if (k === '-' || k === '_' || k === 'PageUp' || k === 'ArrowLeft') {
          if (pages > 1) { this.traitPage = pg - 1; this.renderTraits(g); }
          return true;
        }
        if (k === 'z' || k === 'Z') {
          if (tLen > 1) { this.traitTargetIdx = (this.traitTargetIdx - 1 + tLen) % tLen; this.traitPage = 0; this.renderTraits(g); }
          return true;
        }
        if (k === 'x' || k === 'X') {
          if (tLen > 1) { this.traitTargetIdx = (this.traitTargetIdx + 1) % tLen; this.traitPage = 0; this.renderTraits(g); }
          return true;
        }
        if (!pageAvailIds.length) return false;
        const low = (k || '').toLowerCase();
        if (Object.prototype.hasOwnProperty.call(pageAvailKeyMap, low)) {
          const id = pageAvailIds[pageAvailKeyMap[low]];
          if (id !== undefined) { this.takeFeat(g, id); return true; }
        }
        if (/^[0-9]$/.test(k)) {
          const id = pageAvailIds[parseInt(k, 10)];
          if (id !== undefined) { this.takeFeat(g, id); return true; }
        }
        return false;
      };
    },

    /** 285802-285837：取得 / 升级一个 feat */
    takeFeat(g, id) {
      if (id === undefined || id === null) return;
      const r = Elona.Feat.take(g, id | 0);
      const nm = Elona.Feat.name(id | 0) || ('feat ' + id);
      if (r.ok) {
        // 285820-285822：var_761 = -10000 + var_95（光标记号）+ snd 61
        this._profFeat = -10000 + (id | 0);
        g.log(`取得了特性「${nm}」（Lv ${r.level}／剩余 ${r.points} 点）。`);
        if (Elona.Sound && Elona.Sound.play) { try { Elona.Sound.play(61); } catch (e) { /* 无声卡 */ } }
        this.renderTraits(g);
        return;
      }
      if (r.reason === 'max') {
        g.log(`「${nm}」已经到顶了，无法继续取得。`);       // 285814
      } else if (r.reason === 'no-points') {
        g.log('没有可用的天赋点。');
      } else if (r.reason === 'requirement') {
        g.log(`「${nm}」的取得条件尚未满足。`);
      } else {
        g.log(`无法取得「${nm}」。`);
      }
    },

    // ======================================================================
    // 冒险日记（j → *label_2700 / 285929-286136）
    // ======================================================================
    /**
     * 原版把整本日记拼进 note 缓冲（News / Quest / Quest Item / Title & Ranking /
     * Income & Expense / Records / Completed Quests），再用 `graphic\book.bmp`
     * 以**书本双页**显示（*label_2701，286144-286230）：
     *   · 每屏 40 行 = 左页 20 行 + 右页 20 行；
     *   · 行坐标 x = 80 + (i/20)*306、y = 45 + (i%20)*16，行高 16、字号 12；
     *   · `@XX` 前缀决定颜色（QM 红 / QD 橙 / QC 绿 / QS 青 / QL 橄榄 / RE 深红 / BL 深蓝）；
     *   · 每页底部 `- N -` 页码，还有下一页时右页右下 `(more)`。
     * 正文取 **中文**（journal.json 的 ch 分支）—— 汉化版的日记正文；
     * 缺 ch 时 Journal.loc 会回退到日文原文。
     */
    async openJournal(g) {
      this.rows = [];
      this.onPick = null;
      this.bookTitle = '冒険日誌';
      try { await Elona.Journal.load(); } catch (e) { /* 无数据 */ }
      const secs = Elona.Journal.ready() ? Elona.Journal.sections(g, { lang: 'ch' }) : [];

      // ① 拼行（源码 noteadd 的顺序）：每段前加「 - <段名> - 」+ 空行，
      //    段尾补齐到半页（20 行）—— 源码用 `repeat 20 - 行数%20: noteadd ""` 对齐。
      const lines = [];
      const push = (cls, text) => lines.push({ cls, text: text == null ? '' : String(text) });
      if (!secs.length) push('body', '（日誌データがありません）');
      for (const s of secs) {
        push('plain', ` - ${s.title} - `);
        push('blank', '');
        for (const ln of s.lines) {
          if (ln.cls === 'blank') { push('blank', ''); continue; }
          const cls = BOOK_CLS[ln.cls] || 'body';
          for (const w of wrapBook(ln.text, 272)) push(cls, w);
        }
        // 进行中的委托：原版在 Quest 段用 *label_0273 渲染（var_428 = 2 分支）
        if (s.title === 'Quest' && Elona.Quest && Elona.Quest.activeQuests) {
          const actives = Elona.Quest.activeQuests(g) || [];
          for (const a of actives) {
            for (const ln of Elona.Journal.questDetail(g, a)) {
              if (ln.cls === 'blank') { push('blank', ''); continue; }
              const cls = BOOK_CLS[ln.cls] || 'body';
              for (const w of wrapBook(ln.text, 272)) push(cls, w);
            }
          }
        }
        while (lines.length % 20 !== 0) push('blank', '');
      }

      // ② 分屏：40 行一屏（左页 0..19 / 右页 20..39）
      this.bookLines = lines;
      this.bookSpread = 0;
      this.bookSpreads = Math.max(1, Math.ceil(lines.length / 40));
      return this.renderBookPage(g);
    },

    /**
     * 普通书物（id 24 等）—— *label_2759（291367-291457）。
     * 正文取 `web/data/text/book.json` 中 `f[25]` 对应编号的 zh（未译则回退日文原文），
     * 显示沿用日记的双页书本：每屏 40 行、左右各 20 行、←→ 翻页。
     */
    async openItemBook(g, it) {
      if (!it) return false;
      try { await Elona.BookText.load(); } catch (e) { /* 无数据 */ }
      const id = it.f[25] | 0;
      const sec = Elona.BookText ? Elona.BookText.section(id, 'ch') : null;
      if (!sec) {
        Elona.UI.pushMessage('这本书里没有可阅读的内容。');
        return false;
      }
      this.rows = [];
      this.onPick = null;
      this.bookTitle = (Elona.ItemDB && Elona.ItemDB.instanceName)
        ? Elona.ItemDB.instanceName(it) : '书';
      this.bookLines = sec.lines.map((s, n) => ({
        cls: n === 0 ? 'plain' : 'body',
        text: String(s).replace(/\t/g, '　'),
      }));
      this.bookSpread = 0;
      this.bookSpreads = Math.max(1, Math.ceil(this.bookLines.length / 40));
      if (!sec.translated) {
        Elona.UI.pushMessage('（这本书的正文尚未翻译，显示日文原文。）');
      }
      return this.renderBookPage(g);
    },

    /** 画当前这一屏（翻页时复用） */
    renderBookPage(g) {
      const lines = this.bookLines || [];
      const spreads = this.bookSpreads || 1;
      const spread = Math.max(0, Math.min(this.bookSpread | 0, spreads - 1));
      this.bookSpread = spread;
      const base = spread * 40;
      let inner = '';
      for (let i = 0; i < 40; i++) {
        const ln = lines[base + i];
        if (!ln) continue;
        const col = (i / 20) | 0, row = i % 20;
        const x = 80 + col * 306, y = 45 + row * 16;
        inner += `<div class="bk-line bk-${ln.cls}" style="left:${x}px;top:${y}px">`
          + `${esc(ln.text) || '　'}</div>`;
      }
      const pageL = spread * 2 + 1, pageR = spread * 2 + 2;
      const more = spread < spreads - 1 ? '<div class="bk-more">(more)</div>' : '';
      const html = '<div class="bk-sheet">'
        + '<div class="bk-hit" style="left:0;width:368px" data-act="prev"></div>'
        + '<div class="bk-hit" style="left:368px;width:368px" data-act="next"></div>'
        + inner
        + `<div class="bk-num" style="left:170px">- ${pageL} -</div>`
        + `<div class="bk-num" style="left:476px">- ${pageR} -</div>`
        + more
        + '</div>';
      this.open('journal', this.bookTitle || '冒険日誌', html, { cls: 'book-sheet', hint: '←→ 翻页　Esc 关闭' });
      const body = this.root && this.root.querySelector('#pui-body');
      if (body) {
        body.onclick = (ev) => {
          const hit = ev.target && ev.target.closest ? ev.target.closest('.bk-hit') : null;
          if (!hit) return;
          this.turnBookPage(g, hit.dataset.act === 'next' ? 1 : -1);
        };
      }
      this.onKeyFn = (e) => {
        if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === '6'
          || e.key === 'd' || e.key === 'D') { this.turnBookPage(g, 1); return true; }
        if (e.key === 'ArrowLeft' || e.key === 'PageUp' || e.key === '4'
          || e.key === 'a' || e.key === 'A') { this.turnBookPage(g, -1); return true; }
        return false;
      };
      return true;
    },

    /** 书本翻页（源码 *label_2701 的 var_894++/-- + snd 71） */
    turnBookPage(g, d) {
      const spreads = this.bookSpreads || 1;
      const next = Math.max(0, Math.min((this.bookSpread | 0) + (d | 0), spreads - 1));
      if (next === this.bookSpread) return false;
      this.bookSpread = next;
      this.renderBookPage(g);
      return true;
    },

    // ======================================================================
    // 消息记录（/ → label_4325）
    // ======================================================================
    openMsgLog(g) {
      this.rows = [];
      const msgs = (Elona.UI.messages || []).slice().reverse();
      const html = msgs.length
        ? msgs.map((m) => `<div class="pui-line">${esc(m)}</div>`).join('')
        : '<div class="pui-dim">还没有任何消息。</div>';
      this.open('msglog', '消息记录', html, { wide: true, hint: '↑↓ 滚动　Esc 关闭' });
    },

    // ======================================================================
    // 帮助（? → label_4319）
    // ======================================================================
    /**
     * 许愿输入框（*label_2729 的 txt_select → 文本输入）。
     * 玩家输入愿望文本后交给 Elona.Wish.run 结算。
     */
    openWish(g, onDone) {
      this.rows = [];
      this.onPick = null;
      const html = ''
        + '<div class="pui-note">愿望女神：「想许什么愿？」</div>'
        + '<div class="pui-dim">常用关键字：金币 / 白金币 / 小奖章 / 年轻 / 赎罪 / 变性 / 死 / 送还 / '
        + '技能+技能名 / 道具+物品名 / 卡片+角色名 / 标本+角色名 / 神名（艾赫卡托尔 等）/ '
        + '新年快乐 / 圣诞快乐 / 巧克力 / Q</div>'
        + '<div style="padding:10px 4px"><input id="wish-in" type="text" maxlength="40" '
        + 'style="width:100%;box-sizing:border-box;font-size:15px;padding:6px 8px;'
        + 'background:#e6dcc0;color:inherit;border:1px solid #6b5a3a;" /></div>'
        + '<div class="pui-dim">Enter 确定 · Esc 取消</div>';
      this.open('wish', '许愿 / Wish', html, { hint: 'Enter 确定 · Esc 取消' });
      const inp = document.getElementById('wish-in');
      if (!inp) return;
      setTimeout(() => inp.focus(), 0);
      const submit = () => {
        const text = inp.value || '';
        this.close();
        const r = Elona.Wish
          ? Elona.Wish.run(g, text, {})
          : { ok: false, messages: ['许愿模块未加载。'] };
        for (const m of (r.messages || [])) { if (g.log) g.log(m); }
        if (onDone) onDone(r);
      };
      inp.addEventListener('keydown', (e) => {
        // 输入框内的按键全部就地处理：不阻断冒泡的话，全局 keydown 会在
        // modalOpen() 时 preventDefault，导致 Backspace 删不掉字符。
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); submit(); }
        else if (e.key === 'Escape') { e.preventDefault(); this.close(); }
      });
    },

    /**
     * 生日设定（情报屋菜单 82，420776-420878）。
     * 原版用两个数字输入框选「月 / 日」，设定后不可更改。
     */
    openBirthday(g, onDone) {
      this.rows = [];
      this.onPick = null;
      const b = Elona.NPC.birthday(g);
      if (b.month && b.day) {
        const html = `<div class="pui-note">「你的生日是 ${b.month} 月 ${b.day} 日，我已经记下了。」</div>`;
        this.open('birthday', '誕生日 / Birthday', html, { hint: 'Esc 关闭' });
        return;
      }
      const html = ''
        + '<div class="pui-note">「请告诉我你的生日。之后就不能更改了。」</div>'
        + '<div style="padding:8px 4px;display:flex;gap:8px;align-items:center">'
        + '<input id="bd-m" type="number" min="1" max="12" value="1" style="width:70px;font-size:15px;padding:4px 6px">'
        + '<span>月</span>'
        + '<input id="bd-d" type="number" min="1" max="31" value="1" style="width:70px;font-size:15px;padding:4px 6px">'
        + '<span>日</span>'
        + '<button id="bd-ok" style="margin-left:8px">确定</button>'
        + '</div><div class="pui-dim">Enter 确定 · Esc 取消</div>';
      this.open('birthday', '誕生日 / Birthday', html, { hint: 'Enter 确定 · Esc 取消' });
      const m = document.getElementById('bd-m');
      const d = document.getElementById('bd-d');
      const ok = document.getElementById('bd-ok');
      if (!m || !d || !ok) return;
      setTimeout(() => m.focus(), 0);
      const submit = () => {
        const r = Elona.NPC.setBirthday(g, parseInt(m.value, 10), parseInt(d.value, 10));
        this.close();
        if (g.log) g.log(r.message);
        if (onDone) onDone(r);
      };
      ok.onclick = submit;
      const onKey = (e) => {
        if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); submit(); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.close(); }
      };
      m.addEventListener('keydown', onKey);
      d.addEventListener('keydown', onKey);
    },

    openHelp() {
      this.rows = [];
      const K = Elona.Keys;
      const groups = [
        ['移动', ['move']],
        ['探索', ['look', 'search', 'dig', 'bash', 'rest', 'hijump', 'close', 'goUp', 'goDown', 'interact', 'target']],
        ['物品', ['get', 'drop', 'inventory', 'quickinv', 'eat', 'read', 'drink', 'zap', 'use', 'open', 'dip', 'offer', 'throw', 'wear', 'itemstack', 'give', 'pray', 'wipe']],
        ['战斗', ['fire', 'cast', 'skill', 'ammo']],
        ['信息', ['charainfo', 'journal', 'trait', 'msglog', 'help', 'pageup', 'pagedown']],
        ['系统', ['save', 'esc']],
      ];
      let html = '<div class="pui-note">键位取自 original/config.txt，可在「选项 → 键位设置」中修改。</div>';
      for (const [title, ids] of groups) {
        html += `<div class="pui-sep">${esc(title)}</div><div class="pui-cols">`;
        for (const id of ids) {
          const a = K.actionById(id);
          if (!a) continue;
          const keys = K.bindings[id] || a.keys || [];
          html += `<div class="pui-kv"><span class="pui-key">${esc(keys.map((k) => (k === ' ' ? 'Space' : k)).join(' / '))}</span>`
            + `<span>${esc(a.label)}</span></div>`;
        }
        html += '</div>';
      }
      html += '<div class="pui-sep">提示</div><div class="pui-dim">'
        + '鼠标可点击物品窗口与地图格；方向键/小键盘 1-9 移动；5 原地等待。'
        + '</div>';
      this.open('help', '帮助', html, { wide: true });
    },

    // ======================================================================
    // 查看（l → label_2675）—— 目标一览
    // ======================================================================
    /** `l` 键（*label_2675，283812-283952）：视野内目标一览，按行快捷键锁定 */
    openLook(g) {
      // 283818：先算候选表（*label_2841）；空表直接提示，不进列表窗
      const tab = Elona.Aim.listFor(g);
      if (!tab.list.length) {
        g.log('视野内没有可以锁定的目标。');   // 283824
        this.close();
        return;
      }
      this.lookData = tab;
      this.lookPage = Math.max(0, Math.min(this.lookPage | 0, tab.pages - 1));
      this.renderLook(g);
    },

    renderLook(g) {
      const tab = this.lookData;
      if (!tab) { this.close(); return; }
      const letters = 'abcdefghijklmnop';       // var_446 = 每行的快捷键
      const page = Math.max(0, Math.min(this.lookPage | 0, tab.pages - 1));
      this.lookPage = page;
      const slice = tab.list.slice(page * tab.per, page * tab.per + tab.per);
      this.rows = slice;
      const html = slice.map((t, i) => {
        const icon = t.hostile ? '⚔' : '☺';
        const lockSlot = tab.me ? (tab.me.get(29) | 0) : 0;
        const on = (lockSlot | 0) === (t.chara.index | 0);
        return `<div class="pui-row${on ? ' sel' : ''}" data-i="${i}">`
          + `<span class="pui-key">${letters[i] || ''}</span>`
          + `<span class="pui-num">${t.dist}</span>`
          + `<span class="pui-name">${icon} ${esc(t.name)}</span>`
          + `<span class="pui-dim">Lv ${t.level}　HP ${t.hp}/${t.hpMax}　(${t.x},${t.y})${on ? '　★锁定中' : ''}</span>`
          + '</div>';
      }).join('');
      this.open('look', `目标一览　Page.${page + 1}/${tab.pages}`, html, {
        wide: true, hint: 'a~p 锁定　← → 翻页　Esc 关闭',
        onPick: (t) => {
          if (!t) return;
          Elona.Aim.apply(g, { kind: 'chara', target: t.chara, tile: { x: t.x, y: t.y } });
          g.log(`锁定了目标：${t.name}。`);       // 283929
          this.close();
        },
      });
      this.onKeyFn = (e) => {
        if (e.key === 'ArrowLeft' && page > 0) { this.lookPage = page - 1; this.renderLook(g); return true; }
        if (e.key === 'ArrowRight' && page < tab.pages - 1) { this.lookPage = page + 1; this.renderLook(g); return true; }
        const k = 'abcdefghijklmnopqrstuvwxyz'.indexOf(e.key);
        if (k >= 0 && k < slice.length) {                  // 283913-283932
          this.onPick(slice[k]);
          return true;
        }
        return false;
      };
    },

    // ======================================================================
    // 瞄准覆盖层（`*` 键，*label_2670 / *label_2672）
    // ======================================================================
    /**
     * 原版是阻塞式循环：每帧 `key_check` + `cursor_check`，方向键移动
     * `var_1311/1312`，回车 `var_138 == var_144` 确认，Esc `var_150` 取消，
     * PageUp/Down（`var_341/342`）在自由模式下跳到上一个/下一个角色。
     *
     * 本项目改成「状态在 Elona.Aim、渲染在 Renderer、按键在 main.js」：
     * 这里只负责在按键后刷新提示文字。
     */
    /**
     * `*` 键（`var_167` = key_target → 605915 → `*label_2670`）。
     * 大地图（`var_126(6) == 1`）上原版是「环顾四周」，进的是自由锁定（283789 之前
     * 的 `var_1784` 分支）；普通地图进角色锁定。
     *
     * 0-GW：原版在光标模式下**不弹窗** —— `txttargetnpc`（283056）把目标信息直接
     *   画在画面左下角（x=100，从 `var_217-45` 往上每行 20px），路径用 `get_route`
     *   逐格 `gfini 50,50,100` 铺成半透明白。本项目此前开了个 HTML 信息窗，
     *   现在改为：这里只建立 Aim 会话并关掉残留窗口，绘制全部交给
     *   `renderer.drawTargetOverlay()`。
     */
    openAim(g) {
      const world = (g.map && g.map.header && (g.map.header[6] | 0) === 1);
      // 原版 `*label_2670`：方向键直接移动光标格（283685-283693），
      //   `+`/`-`（var_2188）才在目标表里往上/下一个角色跳。
      //   0-Z94：源码 283509-283534 在进光标模式前会先跑 `*label_2836` 默认索敌
      //   （挑附近一个非同伴 NPC 写进 var_58(29)），并把光标直接放到该目标上。
      //   世界地图（var_126(6)=1）是「环顾四周」，不做战斗索敌，故 autoLock=!world。
      const s = Elona.Aim.start(g, { free: true, autoLock: !world });
      if (this.kind) this.close();          // 能力窗等旧窗口不能挡住地图
      if (world) g.log('环顾四周 —— 方向键移动光标，回车确认。');
      else g.log('方向键移动光标，回车锁定，Esc 取消。');
      return s;
    },

    /**
     * 0-GW：信息窗已改由画布左下角绘制，这里保留接口（鼠标移动时 main.js 会调），
     * 只做「光标已由 Aim.moveTo 更新」的空同步。
     */
    aimRefresh(g) { void g; },
    /**
     * 0-EO：强制「自由光标」—— 地面指定法术（类别 7000）用它。
     * 原版 315731 `gosub *label_2670` 是全屏光标，可以在射程内任意移动，
     * 不是「八方向一格」（那是 `*label_2893`）。
     */
    openAimFree(g) {
      Elona.Aim.start(g, { free: true });
      g.log('指定位置 —— 方向键移动光标，回车确认，Esc 取消。');
      this.aimRefresh(g);
    },
    openRidePickTarget(g, r) {
      const html = `<div class="pui-line">${esc(r.message)}</div>`
        + `<div class="pui-row" data-i="0"><span class="pui-key">y</span>`
        + `<span class="pui-name">骑乘者 ${esc(r.rider ? r.rider.name : '')}</span></div>`
        + `<div class="pui-row" data-i="1"><span class="pui-key">n</span>`
        + `<span class="pui-name">坐骑 ${esc(r.target ? r.target.name : '')}</span></div>`;
      this.open('aim-ride', '锁定哪一个？', html, {
        wide: false, hint: 'y 骑乘者　n 坐骑　Esc 取消',
        onPick: (row) => {
          const i = this.rows.indexOf(row);
          const res = Elona.Aim.confirmPick(g, i === 0);
          this.close();
          if (res.message) Elona.UI.pushMessage(res.message);
          // 0-EP：投掷时锁定之后要接着投出去（否则流程会停在「已锁定」）
          const pt = this.pendingThrow | 0;
          if (res.ok && pt >= 0 && res.tile) {
            this.pendingThrow = -1;
            const res3 = g.throwAt(res.tile.x, res.tile.y);
            if (res3 && res3.message) Elona.UI.pushMessage(res3.message);
          }
        },
      });
      this.rows = [{ i: 0 }, { i: 1 }];
    },

    // ======================================================================
    // 通用物品选择器
    // ======================================================================
    /**
     * @param {object} g
     * @param {object} opt { title, filter(item,idx), hint, onPick(idx,item) }
     */
    openItemPicker(g, opt) {
      // 0-Z50：外观统一走 X 键背包列表的 Canvas 窗口；filter/decorate/onPick 原样透传。
      // 0-GU：cmdBar / cmdId 必须一起透传，否则这些窗口（放下 / 挥动 / 调和 …）
      //   会丢掉右上角命令页签条，Tab 也切不过去。
      if (Elona.UI && Elona.UI.openItemPicker) {
        return Elona.UI.openItemPicker(g, {
          title: opt.title || '选择物品',
          rows: opt.rows,
          filter: opt.filter,
          decorate: opt.decorate,
          onPick: opt.onPick,
          onCancel: opt.onCancel,
          contDrop: opt.contDrop,        // 0-Z94：允许按 `*` 连续放置（丢弃列表）
          cmdBar: opt.cmdBar,            // 0-GU：var_993 == 1 的顶栏页签
          cmdId: opt.cmdId,              // var_486：当前命令号（决定高亮项）
        });
      }
      const p = g.player;
      const rows = [];
      for (let i = 0; i < p.inv.length; i++) {
        const it = p.inv[i];
        if (!it || (it.f[0] | 0) <= 0) continue;
        if (opt.filter && !opt.filter(it, i)) continue;
        rows.push({ idx: i, item: it });
      }
      this.rows = rows;
      const html = rows.length
        ? rows.map((r, i) => {
          // opt.decorate(item) 可以往「装备中」那一列塞额外信息（魔杖用来看充能/效果）
          const extra = opt.decorate ? String(opt.decorate(r.item) || '') : '';
          const dim = [r.item.eqSlot >= 0 ? '装备中' : '', extra].filter(Boolean).join('　');
          return `<div class="pui-row" data-i="${i}">`
            + `<span class="pui-name">${esc(Elona.ItemDB.name(r.item.id, 'jp'))}</span>`
            + `<span class="pui-dim">${esc(dim)}</span>`
            + `<span class="pui-num">×${r.item.f[0] | 0}</span></div>`;
        }).join('')
        : '<div class="pui-dim">没有符合条件的物品。</div>';
      this.open('picker', opt.title || '选择物品', html, {
        wide: true, hint: opt.hint || '↑↓ 选择　Esc 取消',
        onPick: (row) => {
          this.onClose = null;
          this.close();
          if (opt.onPick) opt.onPick(row.idx, row.item);
        },
      });
      // 0-EP：Esc 关闭也要通知调用方（拟态镜 150 需要「やっぱりやめた。」）
      if (opt.onCancel) this.onClose = () => { if (opt.onCancel) opt.onCancel(); };
    },

    // ======================================================================
    // 炼成雨 / 液体操纵弹的「选药水」窗口（var_486 = 23, 11）
    // ======================================================================
    /**
     * 296498（模式 23 子模式 11）= 药水类且排除禁用表：
     *   奶 574 / 雪 587 / 果汁 1005 / 空瓶 601 / 火焰瓶 577 / 潜力药水 287 /
     *   速度潜力药水 847 / 下降药水 706 / 蓝色胶囊 771 / 韦尔尼斯经典原味糖 799 /
     *   赫尔墨斯之血 626
     * 选中后直接调用 `Potion.rain` / `Potion.spray`。
     */
    openPotionPick(g, kind) {
      const P = Elona.Potion;
      if (!P || !P.canRain) { Elona.UI.pushMessage('药剂模块未加载。'); return; }
      const spray = kind === 'spray';
      this.openItemPicker(g, {
        title: spray ? '液体操纵弹：用哪瓶药水？' : '炼成雨：用哪瓶药水？',
        hint: '↑↓ 选择　Esc 取消（不可用于炼成雨的药水已隐藏）',
        cmdBar: true,                  // 0-GU：var_486 = 17（调合）族的药水选择也有页签
        cmdId: 17, includeGround: false,   // 实为 var_486=23,11 → 296202 跳过地面
        filter: (it) => P.canRain(it),
        onPick: (idx, it) => {
          const r = spray ? P.spray(g, g.player, it) : P.rain(g, g.player, it);
          for (const m of (r.messages || [])) g.log(m);
          if (r.message) g.log(r.message);
          if (!r.ok) {
            if (r.reason === 'no-potion') g.log('没有可以使用的药水。');
            return;
          }
          if (g.endTurn) g.endTurn();
        },
      });
    },

    // ======================================================================
    // X框架（effect 138）—— 二次改造：选发射器 → 选机能
    // ======================================================================
    /**
     * 357364-357430：
     *   1) `var_486 = 23, 29` —— 只列**已改造过**（f[27] != 0）的瓶塞发射器
     *   2) `*label_2896` 的 6 项机能菜单（与已有改造相同的项会回「機能が被っている」）
     *   3) 写入 f[31] 并消耗 1 个 X框架
     */
    openXFrame(g, item, r) {
      const FX = Elona.ItemFx;
      if (!FX) { Elona.UI.pushMessage('物品效果模块未加载。'); return; }
      const isPoti = (it) => [1203, 1202, 1201, 1200].indexOf(it.f[3] | 0) >= 0;
      const step = (r && r.step) || 'potioman';
      if (step === 'potioman') {
        this.openItemPicker(g, {
          title: '要对哪台瓶塞发射器进行二次改造？',
          hint: '↑↓ 选择　Esc 取消（只列已经改造过的）',
          cmdBar: true,                // 0-GU：改造选择同样保留命令页签条（var_486 = 17 族）
          cmdId: 17, includeGround: false,   // 实为 var_486=23,29 → 296202 跳过地面
          filter: (it) => isPoti(it) && (it.f[27] | 0) !== 0,
          onPick: (idx, poti) => {
            this.openXFrame(g, item, {
              step: 'mode', potioman: poti, current: Math.trunc((poti.f[27] | 0) / 100),
            });
          },
        });
        return;
      }
      const poti = r.potioman;
      const cur = r.current | 0;
      const MODES = [
        { id: 1, label: '旋转之脚（混乱 + 濒死斩杀）' },
        { id: 2, label: '威猛膀臂（伤害 ×1.1）' },
        { id: 3, label: '双核（伤害 ×1.8，消耗瓶塞 +1）' },
        { id: 4, label: '高速服务器（装填后立即射击）' },
        { id: 5, label: '头部狙击（伤害必定最大）' },
        { id: 6, label: '迷乱飞驰（混乱 + 削减 SP）' },
      ].filter((m) => m.id !== cur);
      this.rows = MODES;
      const html = MODES.map((m, i) => `<div class="pui-row" data-i="${i}">`
        + `<span class="pui-name">${esc(m.label)}</span></div>`).join('');
      this.open('xframe', '追加哪种机能？（X形态变换）', html, {
        wide: true, hint: '↑↓ 选择　Enter 确定　Esc 取消',
        onPick: (row) => {
          const rr = FX.dispatch(g, item, { potioman: poti, mode: row.id });
          if (rr && rr.message) g.log(rr.message);
          if (rr && rr.ok && g.endTurn) g.endTurn();
          this.close();
        },
      });
    },

    // ======================================================================
    // 丢弃（选择式，对应 var_486=2）
    // ======================================================================
    openDrop(g) {
      this.openItemPicker(g, {
        title: '放下：选择道具',
        cmdBar: true,
        cmdId: 2,
        filter: (it) => it.eqSlot < 0,
        contDrop: true,                       // 299352-299381：可按 `*` 开启连续丢弃
        onPick: (idx, it) => {
          const p = g.player;
          // 297469-297477：放置本身**不消耗回合**（没有 endTurn），只是 `gosub *label_2979`
          if (g.dropItem(p, idx, p.x, p.y)) {
            g.log(`你放下了 ${Elona.ItemDB.name(it.id)}。`);
          } else g.log('无法放下这件物品。');
          // 297472-297476：连续丢弃模式下重新列出剩余物品（var_2263++ → goto *label_2824），
          //   而不是关掉窗口只丢一个。
          if (Elona.UI && Elona.UI.dropContinue) {
            const left = (p.inv || []).some((x) => x && (x.f[0] | 0) > 0 && x.eqSlot < 0);
            if (left) { this.openDrop(g); return; }
            Elona.UI.dropContinue = false;
          }
        },
      });
    },

    // ======================================================================
    // 魔杖（Z，var_486=9 → *label_2986）
    // ======================================================================
    /**
     * 选一根魔杖往哪个方向挥（315822：「Which direction do you want to zap the wand?」）。
     * 效果 id 与充能来自 `*label_1934` 的 `var_59 == 14` 分支（见 core/wand.js）。
     * 选中后交给 `game.useItem` → `Wand.use`，它会自己判断自身系/需要目标。
     */
    openZap(g, opts) {
      const W = Elona.Wand;
      if (!W) { Elona.UI.pushMessage('魔杖模块未加载。'); return; }
      const isWand = (it) => W.isWand(it);
      // 296199-296221（*label_2824 的 repeat 2）：先扫脚下地面物品，再扫背包。
      // 命令 9（挥杖）**不在** 296202 的跳过列表里，所以站在魔杖上按 z 也必须列出来。
      const ground = (Elona.UI && Elona.UI.groundItemsAtPlayer)
        ? Elona.UI.groundItemsAtPlayer(g) : [];
      const hasGround = ground.some((it) => it && (it.f[0] | 0) > 0 && isWand(it));
      const any = hasGround
        || g.player.inv.some((it) => it && (it.f[0] | 0) > 0 && isWand(it));
      if (!any && !(opts && opts.allowEmpty)) { g.log('你没有可使用的魔杖。'); return; }

      this.openItemPicker(g, {
        title: '挥动：选择道具',
        cmdBar: true,
        cmdId: 9,
        filter: (it) => it && (it.f[0] | 0) > 0 && isWand(it),
        decorate: (it) => {
          const charges = W.chargesOf(it);
          const eid = W.effectOf(it);
          const nm = eid && Elona.Spell ? Elona.Spell.actionName(eid) : null;
          const label = nm ? ((nm.ch || nm.en || nm.jp) || ('#' + eid)) : '未知效果';
          return `${charges} 发 / ${label}`;
        },
        onPick: (idx, it) => {
          // 0-EO：先按方向键选方向（315822「どの方向に振る？」），由 DirSel 的 item 档接手
          // 0-Ag：296202 的 9（挥杖）不在跳过地面表里 —— 站在魔杖上也要能挥。
          const onGround = !!(it && it._onGround);
          const r = onGround
            ? g.useGroundItem(it, { askDirection: true })
            : g.useItem(idx, 0, { askDirection: true });
          // 315731（*label_2670）：7000 类（造墙 / 火墙 / 酸海 / 造门 / 蛛网）
          //   原版是**全屏光标**指定格子，不是八方向一格。
          if (r && r.reason === 'need-tile' && Elona.Panels) {
            Elona.Panels.pendingWand = { idx, item: it, onGround };
            const f3 = Elona.Spell ? (Elona.Spell.field(r.effectId | 0, 3) | 0) : 0;
            Elona.Panels.pendingWandRange = (f3 % 1000) + 1;
            Elona.Panels.openAimFree(g);
            Elona.UI.pushMessage('要指定哪一格？（方向键移动光标，回车确认，Esc 取消）');
            return;
          }
          // 315779-315785（*label_2838）：攻击类魔杖（2000/6000/9000）自动锁定目标后，
          //   若对方非敌对（var_58(9) >= 0）→ 弹 y/n 确认，不画八方向箭头。
          if (r && r.reason === 'confirm-attack' && r.target) {
            if (Elona.attackConfirm) {
              Elona.attackConfirm(g, r.target, (yes) => {
                if (!yes) return;
                const r2 = onGround
                  ? g.useGroundItem(it, { target: r.target, confirmed: true })
                  : g.useItem(idx, 0, { target: r.target, confirmed: true });
                // 台词已由 Wand.use 内部 log，这里只消费 UI 请求，避免同一句出现两次
                if (r2 && r2.request && Elona.consumeSpellRequest) Elona.consumeSpellRequest(r2);
              });
            }
            return;
          }
          if (r && r.reason === 'need-direction' && Elona.DirSel) {
            // 0-Z50 / 315822 + *label_2893：玩家周围八个箭头，方向键选相邻格；
            // passEmpty 让「选中空格」以 target=null 交给效果本体（409 → 何もおきない…）。
            Elona.DirSel.startItem(g, idx, 1, onGround ? it : null, { allowEmpty: true, passEmpty: true });
            Elona.UI.pushMessage('朝哪个方向挥杖？（↖↑↗/←→/↙↓↘，Esc 取消）');
            return;
          }
          // 315458-315466：效果本体要求一次 UI（鉴定之杖 411 → 待鉴定道具窗口 等）
          if (r && r.request && Elona.consumeSpellRequest) { Elona.consumeSpellRequest(r); return; }
          if (r && r.ok) return;                       // 成功：Wand.use 已写日志并结束回合
          if (r && (r.reason === 'no-charge' || r.reason === 'no-target')) return;   // 已写日志
          if (r && r.reason) Elona.UI.pushMessage(`魔杖没有起作用（${r.reason}）。`);
        },
      });
    },

    // ======================================================================
    // 打开容器（o，var_486=15）
    // ======================================================================
    /**
     * 容器存取（o → var_486=15 → label_2998，298813-298818 / 344751-344905）。
     *
     * 两步：先选要打开哪件容器，再进入存取窗口。
     * 存取窗口里 Enter 取出、p 放入；内容物随物品一起进存档（见 core/container.js）。
     */
    openContainer(g, opts) {
      const C = Elona.Container;
      if (!C) { Elona.UI.pushMessage('容器模块未加载。'); return; }
      const blocked = C.blockedOnWorldMap(g);
      if (blocked && !(opts && opts.allowEmpty)) { Elona.UI.pushMessage('在世界地图上不能整理容器。'); return; }

      const list = blocked ? [] : C.listContainers(g);
      if (!list.length && !(opts && opts.allowEmpty)) { g.log('背包和脚下都没有可以打开的容器。'); return; }
      // 源码 296368-296375 → 298813-298818：按 o 一律先进入容器选择列表
      //   （var_486 == 15 的过滤结果）。即使背包里只有一个小宝箱（734），
      //   也必须先选容器再开锁，不能因为「只有一件」就跳过选择直接开锁。
      // 0-GU：容器选择也走 X 键背包列表的 Canvas 外观，带 var_486 == 15 的命令页签条。
      this.rows = list;
      this.openItemPicker(g, {
        title: '打开：选择道具',
        rows: list.map((r) => r.item),
        cmdBar: true,
        cmdId: 15,
        decorate: (it) => {
          const sm = C.summary(it);
          return `${sm.kinds} 种 / ${sm.count} 件`;
        },
        onPick: (idx, it) => {
          if (!it) return;
          this.openContainerByItem(g, it);
        },
      });
    },

    /**
     * 0-Z95：按容器类型分派（`o` 选中容器 / 使用容器道具都走这里）。
     *   宝箱类 → 直接开锁生成内容；其余 → 「取出 / 存入」双标签道具列表窗。
     */
    openContainerByItem(g, it) {
      const C = Elona.Container;
      if (!C || !it) return;
      // 344752-344753 / 297569：商人的提包扣善恶、形見のカバン检查继承权
      if (C.beforeOpen) {
        const b = C.beforeOpen(g, it);
        if (b && b.ok === false) return;
      }
      // 344910-344940：宝箱类（小宝くじ箱 734、金庫 241、宝箱 240…）不打开道具列表，
      //   选中后直接开锁并生成内容。旧存档里若已把东西存进宝箱 inv（旧实现允许），
      //   仍按列表窗显示，避免那些物品打不开。
      if (C.isChest && C.isChest(it) && C.contents(it).length === 0) {
        this.openChestDirect(g, it);
        return;
      }
      if (Elona.UI && Elona.UI.openContainerWindow) Elona.UI.openContainerWindow(g, it);
    },

    /**
     * 宝箱类的直接开启（344910-344940 → *label_3000）。
     *   先按 f[26] 开锁，成功后按 f[25] 生成内容并落在脚下；不弹道具列表。
     */
    openChestDirect(g, it) {
      const name = Elona.ItemDB.name(it.id);
      if (Elona.DungeonFx && Elona.DungeonFx.openChest) {
        const r = Elona.DungeonFx.openChest(g, g.player, it);
        if (r && r.locked) {
          const u = r.unlock || {};
          let msg = '锁打不开。';
          if (u.reason === 'no-lockpick') msg = '你没有开锁工具。';
          else if (u.reason === 'beyond') msg = '这个锁的构造超出了你的技术。';
          else if (u.reason === 'fail') msg = '开锁失败了。';
          Elona.UI.pushMessage(msg);
          return;                                     // 开锁失败不消耗回合
        }
        if (r && r.result && r.result.spawned > 0) {
          Elona.UI.pushMessage(`从${name}里散落出 ${r.result.spawned} 件东西。`);
        } else {
          Elona.UI.pushMessage(`${name}里面是空的。`);   // 344948-344952
        }
      }
      if (g && typeof g.endTurn === 'function') g.endTurn();
    },

    // ======================================================================
    // 浸泡（B，var_486=17）—— 两步选择
    // ======================================================================
    /**
     * 浸泡（B，`var_486 = 17`）：先选「浸入的液体」，再选目标物品。
     * 效果本体在 `core/dip.js`（`dipcursed` 348266 + `*label_3015` 348331-348747，0-DN）。
     */
    openDip(g) {
      const D = Elona.Dip;
      // 0-GY：348397-348400 —— 混合窗口的来源过滤是
      //   refitem(id,5) == 52000（液体） || id == 617（鱼饵）
      // 之前漏了鱼饵，导致 B 键窗口里看不到 617。
      const isMixable = (it) => (D && D.isLiquid ? D.isLiquid(it) : (Elona.ItemDB.ref(it.id, 5) === 52000))
        || (it.id | 0) === 617;
      this.openItemPicker(g, {
        title: '调和：选择道具',
        cmdBar: true,
        cmdId: 17,
        filter: isMixable,
        onPick: (srcIdx, src) => {
          const isBait = (src.id | 0) === 617;
          this.openItemPicker(g, {
            title: `把 ${Elona.ItemDB.name(src.id)} 涂到哪件物品上？`,
            cmdBar: true,              // 0-GU：调和第二步（混合对象）同样带页签条
            cmdId: 17,
            // 0-GY：348402-348410 —— 鱼饵只能装到钓竿（342）上；其它液体不能选自己或 516。
            filter: isBait
              ? (it) => (it.id | 0) === 342
              : (it, i) => i !== srcIdx && (it.id | 0) !== 516 && (it.f[0] | 0) > 0,
            onPick: (dstIdx, dst) => {
              const r = D ? D.dip(g, src, dst) : null;
              if (r && r.message) Elona.UI.pushMessage(r.message);
              g.endTurn();
            },
          });
        },
      });
    },

    // ======================================================================
    // 给予（G，label_2748）
    // ======================================================================
    openGive(g, dirKey) {
      const p = g.player;
      let npc = null;
      if (dirKey) {
        // 0-EO：原版「どの方向に？」（*label_2748 → *label_2893）—— 只认那一格
        const d = { 1: [-1, 1], 2: [0, 1], 3: [1, 1], 4: [-1, 0],
          6: [1, 0], 7: [-1, -1], 8: [0, -1], 9: [1, -1] }[dirKey | 0];
        if (d) {
          const x = p.x + d[0], y = p.y + d[1];
          const cell = g.map && g.map.cell ? g.map.cell(x, y) : null;
          if (cell && cell[1]) {
            const c = g.charas[cell[1] - 1];
            if (c && c !== p && (c.get(0) | 0) === 1) npc = c;
          }
        }
      } else {
        for (const c of g.charas) {
          if (!c || c === p || (c.get(0) | 0) !== 1) continue;
          if (Math.abs(c.x - p.x) <= 1 && Math.abs(c.y - p.y) <= 1) { npc = c; break; }
        }
      }
      if (!npc) { g.log('那个方向没有可以把东西交给的人。'); return; }
      this.openItemPicker(g, {
        title: `把什么交给 ${npc.name}？`,
        cmdBar: true,                  // 0-GU：var_486 = 10（交给）→ var_553(2) 的「交给/收取」组
        cmdId: 10,
        filter: (it) => it.eqSlot < 0,
        onPick: (idx) => {
          const r = Elona.NPC.perform(g, npc, 'give', idx);
          if (r && r.message) g.log(r.message);
        },
      });
    },

    // ======================================================================
    // 祭坛（p → *label_2976 → *label_2609 / *label_2613）
    // ======================================================================
    /**
     * 站在祭坛上按 p。原版 *label_2976（341861-341870）只做一次分叉：
     *   item_find 60002                        ← 祭坛是物品（refitem 9 == 60002）
     *   找到 && 祭坛神 != 玩家信仰 → *label_2609 祭坛画面（改宗 / 信仰 / 舍弃）
     *   否则                        → *label_2613 祈祷确认
     * 注意「没有祭坛」也走 2613 —— 原版允许在任何地方向自己的神祈祷。
     */
    openAltar(g) {
      const F = Elona.Faith;
      const p = g && g.player;
      if (!F || !p) { Elona.UI.pushMessage('信仰模块未加载。'); return; }
      const altar = F.altarAt ? F.altarAt(g, p.x, p.y) : null;
      const faith = p.get(F.F_GOD) | 0;
      if (!altar || (altar.f[25] | 0) === faith) { this.openPray(g, faith); return; }
      this.openAltarScene(g, altar);
    },

    /**
     * *label_2609（272344-272611）—— 祭坛画面。
     * 背景 bg_altar.bmp、中央 650×270 窗口、《神名》按神上色、神的一句话、
     * 神说明（272291-272343 的 var_122）与右上立绘 godN.bmp 都由 AltarView 生成。
     */
    openAltarScene(g, altar) {
      const F = Elona.Faith;
      const AV = Elona.AltarView;
      const p = g.player;
      const god = altar.f[25] | 0;
      const faith = p.get(F.F_GOD) | 0;
      const name = F.name(god);
      // 272353-272382：有信仰时是「改宗到 X」（祭坛无主则「舍弃信仰」），否则「信仰 X」
      const rows = faith !== 0
        ? [{ i: 0, act: 'convert', label: god === 0 ? '舍弃信仰' : `改宗到 ${name}` }]
        : [{ i: 0, act: 'convert', label: `信仰 ${name}` }];
      rows.push({ i: 1, act: 'cancel', label: '算了' });
      if (!AV) { Elona.UI.pushMessage('祭坛画面模块未加载。'); return; }
      this.open('altar', '', AV.buildHtml(god, name, rows), {
        cls: 'altar-box', rows, hint: '',
        onPick: (row) => {
          this.close();
          if (!row || row.act !== 'convert') return;
          // 272582-272586：先放九神之印（convert 内部），并把祭坛的供奉计数清零
          const r = F.convert(g, p, god);
          if (altar && altar.f) altar.f[17] = 0;
          for (const m of (r.messages || [])) Elona.UI.pushMessage(m);
          g.endTurn();
        },
      });
    },

    /**
     * *label_2613（272654-272724）—— 向自己的神祈祷的确认。
     * 没有信仰时原版直接「你并不信仰任何神，只是试着祈祷了一下。」（272655-272660）。
     */
    openPray(g, faith) {
      const F = Elona.Faith;
      const p = g.player;
      const god = (typeof faith === 'number') ? faith : (p.get(F.F_GOD) | 0);
      if (god === 0) {
        Elona.UI.pushMessage('你并不信仰任何神，只是试着祈祷了一下。');
        return;
      }
      const piety = p.get(F.F_PIETY) | 0;
      const charge = p.get(F.F_CHARGE) | 0;
      this.chooseRow(`要向 ${F.name(god)} 祈祷吗？（恩惠 ${piety}/${F.capOf(p)}　充能 ${Math.min(100, Math.floor(charge / 10))}%）`,
        ['祈祷', '算了'], (i) => {
          if (i !== 0) return;
          const r = F.pray(g, p);
          for (const m of (r.messages || [])) Elona.UI.pushMessage(m);
          if (!r.ok) {
            if (r.message) Elona.UI.pushMessage(r.message);
            return;
          }
          g.endTurn();
        });
    },

    // ======================================================================
    // 献祭（O，var_486=19）
    // ======================================================================
    openOfferAtAltar(g) {
      const F = Elona.Faith;
      const M = Elona.MapFeat;
      const altar = (F && F.altarAt) ? F.altarAt(g, g.player.x, g.player.y)
        : (M && M.altarAt(g, g.player.x, g.player.y));
      if (!altar) { g.log('这里没有祭坛。'); return; }
      if ((g.player.get(61) | 0) === 0) { g.log('你没有信仰任何神，先祈祷吧。'); return; }
      this.openItemPicker(g, {
        title: '献上哪件物品？',
        cmdBar: true,                  // 0-GU：var_486 = 19（供奉）时同样带命令页签条
        cmdId: 19,
        filter: (it) => !F || !F.canOffer || F.canOffer(g, g.player, it),
        onPick: (idx, it) => {
          // 19 同样要能献祭脚下那一格的物品：Faith.offer(g,c,idx,item) 支持直接传实例
          const r = (F && F.offer) ? F.offer(g, g.player, idx, it) : M.offer(g, g.player, idx, it);
          if (r && r.ok) {
            for (const m of (r.messages || [])) this.pushMsg(m);
            if (!r.messages || !r.messages.length) {
              if (r.contested) this.pushMsg(`${r.name} 守护住了祭坛。`);
              else if (r.takenOver) this.pushMsg(`你夺取了祭坛，${r.name} 的虔诚提升了。`);
              else this.pushMsg(`你把 ${Elona.ItemDB.name(it.id)} 献给了 ${r.name}。`);
            }
            g.endTurn();
          } else {
            this.pushMsg((r && r.message) || '献祭失败。');
          }
        },
      });
    },

    pushMsg(t) { Elona.UI.pushMessage(t); },

    /**
     * 0-Z0：`pushMsg` 的别名。abilities / ride / steal / direction 等一批面板的
     * act 回调里写的是 `this.pushMessage(...)`，而方法名一直是 `pushMsg` ——
     * 调用时抛 TypeError，写在它后面的 `this.close()` 就执行不到：
     * 骑乘面板「骑上它」成功后弹窗残留、能力窗解散骑乘后不关闭，都是这个根因。
     */
    pushMessage(t) { this.pushMsg(t); },

    // ======================================================================
    // 素材 / 材料（m → label_2582）
    // ======================================================================
    /**
     * 调合 / 炼金面板 —— 数据来自 *label_2645 的配方表（recipes.json）。
     *
     * 【说明】原版 `m` 键是「素材」画面（label_2582，语义未确认），调合实际由
     * 「使用调合道具」进入（var_486 分支）。本项目两处都缺，故把调合挂在 `m` 上，
     * 已在 docs/02-diff-report.md 登记。
     */
    /** 材料窗口每页行数（`var_893 = 15`，270706） */
    MAT_PER_PAGE: 15,

    /**
     * 素材窗口 —— 原版 `m`（key_material）对应的 *label_2582（270703-270900）。
     *
     * 版式照源码逐个坐标搬：
     *   列头 `display_topic`（37293-37302）—— 「◆ 所持材料」x+38、「◆ 说明」x+296，
     *     菱形图标 + 文字 + 下面一条下划线；
     *   每行（270750-270833）：48px 图标贴到 x+47 → `display_key` 键帽 x+68 →
     *     `cs_list`「名称 × 数量」x+96 → 说明文字 x+308；
     *   `cnt \ 2 == 0` 的行有浅色底纹（270760-270764 `gfini 490,18 / gfdec2 12,14,16`）；
     *   光标行由 `cs_list` 的 `var_761 == cnt` 分支画浅底 + 右端小光标（31599-31614）。
     *
     * 交互（270882-270900 + `cursor_check` 36955-36980）：
     *   ↑↓ 移动光标（首尾循环）；＋ / －（也能用 PageUp/PageDown、←→）翻页，
     *   越界回卷（label_2583 的 270733-270741）；Shift / Esc 关闭。
     *
     * 名称与说明只取 `materials.json` 的 jp 字段（已按原版 lang() 的日文侧汉化），
     * 不再显示英文；分类名与「两套库存」的说明原版窗口里没有，一并去掉。
     */
    async openMaterials(g, page) {
      const Mat = Elona.Material;
      if (!Mat) { Elona.UI.pushMessage('材料模块未加载。'); return null; }
      await Mat.load();

      const held = Mat.list(g);
      const per = this.MAT_PER_PAGE;
      const pages = Math.max(1, Math.ceil(held.length / per));
      const req = (page === undefined || page === null) ? (this.matPage | 0) : (page | 0);
      const pg = ((req % pages) + pages) % pages;          // 270734-270741：越界回卷
      this.matPage = pg;

      const slice = held.slice(pg * per, pg * per + per);
      this.rows = slice;
      // 换页时把光标留在同一行号（越界落到末行，等价 cursor_check 末尾的钳制）
      const keep = Math.max(0, Math.min(slice.length - 1, this.matRow == null ? 0 : (this.matRow | 0)));

      let body = '<div class="mat-topics">'
        + '<span class="mat-topic">所持材料</span>'
        + '<span class="mat-topic mat-topic-desc">说明</span></div>';
      if (!slice.length) {
        body += '<div class="mat-empty">（还没有任何材料）</div>';
      } else {
        body += '<div class="mat-list">';
        for (let i = 0; i < slice.length; i++) {
          const r = slice[i];
          const d = Mat.def(r.id);
          // 图标 id = var_999(2, 材料 id)，与 item.bmp 的 33 列 × 48px 网格同一套
          const icon = (d && d.icon) | 0;
          body += `<div class="pui-row mat-row${i % 2 ? '' : ' odd'}" data-i="${i}">`
            + `<canvas class="mat-icon" width="36" height="36" data-icon="${icon}"></canvas>`
            + `<span class="mat-key">${'abcdefghijklmno'[i] || ''}</span>`
            + '<span class="mat-item">'
            + `<span class="mat-name">${esc(Mat.name(r.id, 'jp'))} × ${r.count | 0}</span>`
            + '<i class="mat-cur"></i></span>'
            + `<span class="mat-desc">${esc(Mat.desc(r.id, 'jp'))}</span></div>`;
        }
        body += '</div>';
      }
      body += '<div class="mat-foot"><span>＋, － [页面切换]　Shift, Esc [关闭]</span>'
        + `<span>Page. ${pg + 1}/${pages}</span></div>`;

      // bare：不画顶栏，列头由 body 里的 mat-topics 承担（原版窗口就是这样）
      this.open('materials', '所持材料', body, { wide: true, cls: 'mat-sheet', bare: true });
      this.sel = keep;
      this.matRow = keep;
      this.renderSel();
      await this.paintRowIcons();

      this.onKeyFn = (e) => {
        const k = e.key;
        // 270896：var_150（Esc）与 Shift 都关闭窗口
        if (k === 'Shift') { this.close(); return true; }
        // 270882-270894：var_341 / var_342 是 ＋ / －；箭头左右也被 cursor_check 映射成翻页
        if (k === '+' || k === 'PageDown' || k === 'ArrowRight' || k === '6') {
          this.matRow = this.sel | 0;
          this.openMaterials(g, this.matPage + 1);
          return true;
        }
        if (k === '-' || k === 'PageUp' || k === 'ArrowLeft' || k === '4') {
          this.matRow = this.sel | 0;
          this.openMaterials(g, this.matPage - 1);
          return true;
        }
        // 键帽字母：把光标移到该行（display_key 的字母顺序）
        const idx = 'abcdefghijklmno'.indexOf((k || '').toLowerCase());
        if (idx >= 0 && idx < slice.length) {
          this.sel = idx; this.matRow = idx; this.renderSel();
          return true;
        }
        return false;
      };
      // 纯查看窗口：回车不做任何事（但也不要落进「点击第一行」的兜底）
      this.onActivate = () => { };
      return held;
    },

    // ======================================================================
    // A60：item.bmp 图标（材料行、立绘以外的所有「图标列表」共用）
    // ======================================================================
    /**
     * 面板里画 item.bmp 切片用的图。renderer 已经把纯黑像素抠成透明
     * （loadItemSheet → item.png / item.bmp 兜底），这里只取现成的画布。
     */
    async itemSheetReady() {
      const rd = Elona.renderer;
      if (!rd) return null;
      if (rd.itemSheet) return rd.itemSheet;
      try { return await rd.loadItemSheet(); } catch (e) { return null; }
    },

    /** 在 canvas 上画一张 48px 图标（33 列网格，与 ItemDB.iconPos 同一套算法） */
    paintIcon(cv, iconId, size) {
      const sheet = this._iconSheet;
      if (!sheet || !cv) return;
      const id = iconId | 0;
      const sx = (id % 33) * 48, sy = Math.floor(id / 33) * 48;
      if (sx + 48 > sheet.width || sy + 48 > sheet.height) return;
      try {
        const c2 = cv.getContext('2d');
        // 48px 图元缩到 20~24px：必须平滑，最近邻会把 1px 细线整行丢掉
        c2.imageSmoothingEnabled = true;
        c2.imageSmoothingQuality = 'high';
        c2.drawImage(sheet, sx, sy, 48, 48, 0, 0, size, size);
      } catch (e) { /* 图未就绪时留空 */ }
    },

    /** 把当前面板里所有 `canvas[data-icon]` 填上图标 */
    async paintRowIcons() {
      if (!this.root) return;
      const cvs = this.root.querySelectorAll('canvas[data-icon]');
      if (!cvs.length) return;
      this._iconSheet = await this.itemSheetReady();
      for (const cv of cvs) {
        this.paintIcon(cv, parseInt(cv.dataset.icon, 10) | 0, cv.width | 0);
      }
    },

    /** 调合 / 炼金面板（数据来自 *label_2645 的配方表） */
    async openCraft(g, keepSel) {
      if (!Elona.Craft) { Elona.UI.pushMessage('调合模块未加载。'); return null; }
      await Elona.Craft.load();
      const rows = Elona.Craft.list(g);
      this.rows = rows;
      const html = '<div class="pui-note">调合成功率取决于对应技能等级与配方需求等级；'
        + '失败时有 1/3 概率损失材料。</div>'
        + rows.map((r, i) => {
          const miss = r.ok ? `${r.mats.length} 种材料` : '缺：' + r.missing.slice(0, 2).map((m) => Elona.Craft.matName(m)).join('、');
          // 未习得需求技能时，成功率恒为 0（rpdiff 的 -125 分支），单独提示
          const rateTxt = r.skillOk ? `${r.rate}% ${r.rateText}` : `未习得技能 ${r.lackSkills.join('/')}`;
          // 0-CM：必要時間（window_recipe2，279822-279834）
          const timeTxt = r.time ? `${r.time.text}` : '';
          return `<div class="pui-row" data-i="${i}">`
            + `<span class="pui-name">${esc(r.name)}</span>`
            + `<span class="pui-dim">${esc(miss)}</span>`
            + `<span class="pui-num">${esc(rateTxt)}　${esc(timeTxt)}</span></div>`;
        }).join('');
      const sel = keepSel === undefined ? 0 : keepSel;
      this.open('craft', `调合 / 炼金（${rows.length} 个配方）`, html, {
        wide: true, hint: '↑↓ 选择　Enter 调合　Esc 关闭',
        onPick: async (row) => {
          // A28：原版选中配方后进入逐槽选料窗（279880-279960），逐个材料槽挑具体物品。
          await this.openCraftMaterials(g, row.id);
        },
      });
      this.sel = Math.min(sel, Math.max(0, rows.length - 1));
      this.renderSel();
      return rows;
    },

    /**
     * A28 逐槽选料：源码 279880-279960 的调合菜单 —— 每个材料槽从背包/地面挑具体实例。
     *   逐槽用 openChoiceList 列出该槽候选（显示库存数），全部选定后开始调合。
     * @param {object} g
     * @param {number} recipeId
     */
    async openCraftMaterials(g, recipeId) {
      const C = Elona.Craft;
      const recipe = C.data && C.data.recipes && C.data.recipes[String(recipeId)];
      if (!recipe) { Elona.UI.pushMessage('没有这个配方。'); return; }
      // 有效材料槽索引（跳过空槽与 208 占位），但保留原 slot 以对齐 candidatesFor
      const rawMats = (recipe.mats || []).slice(0, C.MAX_MATS);
      const slots = [];
      for (let i = 0; i < rawMats.length; i++) {
        const m = rawMats[i] | 0;
        if (m && m !== 208) slots.push(i);
      }
      const picks = [];
      const chosen = [];
      const used = new Set();
      // 逐槽收集（串行，每槽一个选择窗）
      const pickSlot = (slot) => new Promise((resolve) => {
        const mid = rawMats[slot] | 0;
        const cands = C.candidatesFor(g, recipe, slot, used);
        const name = C.matName(mid);
        if (!cands.length) {
          Elona.UI.pushMessage(`材料不足：缺少 ${name}。`);
          resolve(null); return;
        }
        const opts = cands.map((c, i) => ({
          text: `${Elona.ItemDB ? Elona.ItemDB.name(c.item.id) : 'item ' + c.item.id}${c.where === 'ground' ? '（地面）' : ''} ×${c.item.f[0] | 0}`,
          value: i,
        }));
        this.openChoiceList(`为「${esc(name)}」选择材料（源码逐槽选料）`, opts, (sel) => {
          if (sel < 0) { resolve(null); return; }
          const cand = cands[sel];
          used.add(cand.item);
          picks.push({ where: cand.where, idx: cand.idx });
          chosen.push(cand.item);
          resolve({ where: cand.where, idx: cand.idx });
        }, { title: `调合材料 ${picks.length + 1}/${slots.length}` });
      });
      for (const slot of slots) {
        const got = await pickSlot(slot);
        if (!got) return;   // 取消 / 材料不足 → 中止
      }
      // 280571-280596：全部材料选定后问「幾つ作る？」——
      //   上限 = 材料最小堆叠（催化剂配方跳过第 0 槽），最多 10，默认 1。
      const startBlend = async (count) => {
        // 0-FY：*label_2659 —— 选中全部材料后才开始调合，等 rowact 12 结算
        const res = await C.begin(g, recipeId, { picks, count });
        if (res && res.started) {
          Elona.UI.pushMessage(res.count > 1
            ? `开始调合 ×${res.count}（约 ${res.turns} 回合，移动会中断）。`
            : `开始调合（约 ${res.turns} 回合，移动会中断）。`);
          this.close();
        } else {
          Elona.UI.pushMessage(res ? res.message : '无法调合。');
        }
      };
      const maxN = C.maxCount(g, recipe, chosen.map((it) => ({ item: it })));
      if (maxN <= 1) { await startBlend(1); return; }
      const rate = C.successRate(g, recipe, chosen.map((it) => ({ item: it })));
      const opts = [];
      for (let n = 1; n <= maxN; n++) {
        opts.push({ text: `${n} 个　（${C.timeOf(recipe).text} × ${n}）`, value: n });
      }
      this.openChoiceList(`幾つ作る？（成功率 ${rate}%　${C.rateText(rate)}）`, opts,
        (sel) => { startBlend(sel < 0 ? 1 : sel); },
        { title: C.recipeName(recipeId) });
    },

    // ======================================================================
    // 釣り（使用钓竿 → 320007-320014「钓几小时」）
    // ======================================================================
    /**
     * 钓鱼时长输入窗（320007-320014）。
     * 【A79】原版提示「何時間釣ろうか？」后 `gosub *label_2892` 开数字输入框
     *   （var_478 默认 "1"，`int(var_478)` 可为任意整数，没有档位也没有 1..24 钳制）。
     *   这里复用同一个通用输入窗，而不是项目早先自拟的 1/2/3/6/12 五档列表。
     * 收竿条件：时间到、鱼饵用完、背包满（见 core/fishing.js）。
     */
    openFishHours(g, rodIdx, spPaid) {
      const F = Elona.Fishing;
      if (!F) { Elona.UI.pushMessage('钓鱼模块未加载。'); return; }
      const rod = g.player.inv[rodIdx];
      const bait = rod ? (rod.f[9] | 0) : 0;
      const rodName = rod ? Elona.ItemDB.name(rod) : '钓竿';
      const note = `《${rodName}》　剩余鱼饵 ${bait}　釣り技能 ${g.player.skill(F.SKILL) | 0}`
        + '　输入要钓的小时数（整数，默认 1）';
      this.openTextInput('釣り — 何時間釣ろうか？', '1', (v) => {
        if (v === null) return;                         // Esc 取消，不开始钓鱼
        const r = F.start(g, rodIdx, v, { spPaid: !!spPaid });
        if (r && r.ok) {
          Elona.UI.pushMessage(r.immediate ? '用机械假饵立刻有鱼上钩。' : `你开始钓鱼（${r.hours} 小时）。`);
        } else if (r && r.message) {
          Elona.UI.pushMessage(r.message);
        }
      }, { note });
    },

    // ======================================================================
    // 坐具（使用椅子/沙发/王座 → *label_3016 effect 44，349999-350071）
    // ======================================================================
    /**
     * 坐下菜单。原版 350015-350028 按 `f[25]` 动态生成：
     *   くつろぐ（总是有）/ マイチェアにする（f25≠1）/ お客用のチェアにする（f25≠2）
     *   / 誰でも座っていい（f25≠0）
     */
    openSitMenu(g, it) {
      const F = Elona.ItemFx;
      if (!F) { Elona.UI.pushMessage('物品效果模块未加载。'); return; }
      const opts = F.sitOptions(it);
      const rows = opts.map((o) => ({ opt: o }));
      this.rows = rows;
      const name = esc(Elona.ItemDB ? Elona.ItemDB.name(it) : '椅子');
      const own = it.f[25] | 0;
      const ownText = own === 1 ? '我的座位' : (own === 2 ? '客人的座位' : '谁都可以坐');
      const head = `<div class="pui-note">《${name}》　当前：${ownText}</div>`;
      const body = rows.map((r, i) => `<div class="pui-row" data-i="${i}">`
        + `<span class="pui-name">${esc(r.opt.label)}</span></div>`).join('');
      this.open('sit', '坐下', head + body, {
        hint: '↑↓ 选择　Enter 确定　Esc 取消',
        onPick: (row) => {
          const r = F.sitApply(g, it, row.opt.value);
          if (r && r.ok) Elona.UI.pushMessage(r.message);
          this.close();
        },
      });
      this.sel = 0;
      this.renderSel();
    },

    // ======================================================================
    // 梳妆台（itemfx 19 → *label_2809，295248-295352）
    // ======================================================================
    /**
     * 「隐藏身体部位」面板：5 个开关（胸 / 腿 / 腰带 / 手套 / 披风）。
     * 开关量写 `var_508(20..24)`：0 = 显示、1 = 隐藏（23863/24008/24032/24054/24075/24121）。
     */
    openDressPanel(g, c) {
      const P = Elona.PCC;
      if (!P || !P.HIDE_PARTS) { Elona.UI.pushMessage('外观模块未加载。'); return; }
      const who = (c && c.name) || '你';
      const build = () => {
        const st = P.hideState(c);
        return P.HIDE_PARTS.map((p) => ({ part: p, hidden: !!st[p.key] }));
      };
      const bodyOf = (rows) => rows.map((r, i) => `<div class="pui-row" data-i="${i}">`
        + `<span class="pui-name">${esc(r.part.jp)}　${esc(r.part.en)}</span>`
        + `<span class="pui-name">${r.hidden ? '隐藏' : '显示'}</span></div>`).join('');
      const paint = (keep) => {
        const rows = build();
        this.rows = rows;
        this.open('dress', `整理装扮　${who}`,
          `<div class="pui-note">关掉某一项后，该部位不再绘制（原版「Parts to hide」）</div>` + bodyOf(rows), {
            hint: '↑↓ 选择　Enter 切换　Esc 关闭',
            onPick: (row) => {
              const idx = this.rows.indexOf(row);
              const r = Elona.ItemFx.dressToggle(g, c, row.part.key);
              if (r && r.ok) Elona.UI.pushMessage(r.message);
              paint(idx);
            },
          });
        this.sel = Math.max(0, Math.min(keep | 0, this.rows.length - 1));
        this.renderSel();
      };
      paint(0);
    },

    // ======================================================================
    // 写作台（itemfx 114，350072-350458）
    // ======================================================================
    /** 350092-350099：取消 / 稿件生产 / 自费出版 / 法术书转换 */
    openDeskMenu(g, it) {
      const W = Elona.Writing;
      if (!W) { Elona.UI.pushMessage('写作模块未加载。'); return; }
      const opts = W.deskOptions(g);
      const rows = opts.map((o) => ({ opt: o }));
      this.rows = rows;
      const head = `<div class="pui-note">灵感：${W.inspiration(g)}　所持金：${g.player.get(30) | 0} gold`
        + `　稿件：${W._internals.countInInv(g.player, W.MANUSCRIPT)} 份</div>`;
      const body = rows.map((r, i) => `<div class="pui-row" data-i="${i}">`
        + `<span class="pui-name">${esc(r.opt.label)}</span></div>`).join('');
      this.open('desk', '写作台', head + body, {
        hint: '↑↓ 选择　Enter 确定　Esc 取消',
        onPick: (row) => {
          const v = row.opt.value | 0;
          if (v === 0) { this.close(); return; }
          if (v === 1) {
            const r = W.startWrite(g);
            if (!r.ok) Elona.UI.pushMessage(r.message);
            this.close();
            return;
          }
          if (v === 2) {
            const r = W.publish(g);
            Elona.UI.pushMessage(r.message);
            this.close();
            return;
          }
          if (v === 3) { this.openSpellbookPick(g); return; }
          this.close();
        },
      });
      this.sel = 0;
      this.renderSel();
    },

    /** 350195-350200：选一个有库存的法术转成魔法书 */
    openSpellbookPick(g) {
      const W = Elona.Writing;
      const opts = W.spellbookOptions(g);
      if (opts.length <= 1) {
        Elona.UI.pushMessage('没有可以转化的法术。');
        this.close();
        return;
      }
      const rows = opts.map((o) => ({ opt: o }));
      this.rows = rows;
      const body = rows.map((r, i) => `<div class="pui-row" data-i="${i}">`
        + `<span class="pui-name">${esc(r.opt.label)}</span></div>`).join('');
      this.open('spellbook', '法术书转换', body, {
        hint: '↑↓ 选择　Enter 确定　Esc 返回',
        onPick: (row) => {
          const v = row.opt.value | 0;
          if (!v) { this.openDeskMenu(g, null); return; }
          const r = W.toSpellbook(g, v);
          Elona.UI.pushMessage(r.message);
          this.close();
        },
      });
      this.sel = 0;
      this.renderSel();
    },

    // ======================================================================
    // 留言板 / 家产清单（itemfx 8 → *label_2435，232969）
    // ======================================================================
    openBoard(g, lines) {
      const arr = Array.isArray(lines) ? lines : [];
      this.rows = [];
      const body = arr.map((s) => `<div class="pui-row"><span class="pui-name">${esc(s)}</span></div>`).join('');
      this.open('board', '留言板', body || '<div class="pui-note">（空空如也）</div>', {});
      this.sel = -1;
      this.renderSel();
    },

    // ======================================================================
    // 0-Z76：宝物地图（621，效果 1136）—— 318499-318648
    // ======================================================================
    /**
     * 源码在 txt_select「何かの場所を記した地図のようだ…」之后直接画窗口：
     *   400×300 的 paper.bmp 左半页作底（`gcopy 4, 0, 0, 400, 300`），
     *   再以 (f[25], f[26]) 为中心画 7 列 × 5 行的世界地图局部（格 48px，
     *   起点 46,26，`var_704` 取图块），中心用红色 40px 的「○」标记，
     *   最后把右半页（`gcopy 4, 400, 0`）半透明叠上来做纸张质感，press 关闭。
     */
    openTreasureMap(g, res) {
      const cx = (res && res.x) | 0;
      const cy = (res && res.y) | 0;
      this.rows = [];
      const html = '<div style="display:flex;justify-content:center">'
        + '<canvas id="pui-tmap" width="400" height="300" '
        + 'style="image-rendering:pixelated;border:1px solid #6b5a3a"></canvas></div>'
        + `<div class="pui-note">地图上标记的地点在 (${cx}, ${cy})。`
        + '走到那里按 D 挖掘。</div>';
      this.open('treasure-map', '宝の地図 / 宝物地图', html, { hint: 'Esc 关闭' });
      this.drawTreasureMap(g, cx, cy);
    },

    /** 画纸面 + 7×5 局部世界地图（图片异步就绪后会自动重画） */
    drawTreasureMap(g, cx, cy) {
      const cv = this.root ? this.root.querySelector('#pui-tmap') : null;
      if (!cv) return;
      const c2 = cv.getContext('2d');
      if (!c2) return;
      // 纸：paper.bmp 是 800×300 的双页图（0..399 左页 / 400..799 右页）
      if (this._paper === undefined) {
        this._paper = null;
        const im = new Image();
        im.onload = () => { this._paper = im; this.drawTreasureMap(g, cx, cy); };
        im.onerror = () => { this._paper = null; };
        im.src = 'assets/graphic/paper.bmp';
      }
      const WM = Elona.WorldMap;
      const T = 48, X0 = 46, Y0 = 26, COLS = 7, ROWS = 5;
      c2.setTransform(1, 0, 0, 1, 0, 0);
      c2.globalAlpha = 1;
      c2.fillStyle = '#1a1408';
      c2.fillRect(0, 0, 400, 300);
      const paper = this._paper;
      if (paper) c2.drawImage(paper, 0, 0, 400, 300, 0, 0, 400, 300);
      else { c2.fillStyle = '#ceba8c'; c2.fillRect(0, 0, 400, 300); }

      const R = Elona.renderer;
      const ts = ((WM && WM.tileset) | 0) || 0;
      let sheet = (R && R.sheets) ? R.sheets[ts] : null;
      if (sheet) this._tmTry = 0;
      else if (R && R.loadSheet && (this._tmTry | 0) < 2) {
        this._tmTry = (this._tmTry | 0) + 1;
        try {
          Promise.resolve(R.loadSheet(ts)).then(() => this.drawTreasureMap(g, cx, cy)).catch(() => { });
        } catch (_) { /* 图未就绪时先只画纸与标记 */ }
      }
      if (sheet) c2.imageSmoothingEnabled = false;
      for (let row = 0; row < ROWS; row++) {
        for (let col = 0; col < COLS; col++) {
          const wx = cx + col - 3;
          const wy = cy + row - 2;
          const dx = X0 + col * T;
          const dy = Y0 + row * T;
          let tile = 264;                       // 越界按海洋画（var_704 的默认值同源）
          if (WM && WM.cells && wx >= 0 && wy >= 0 && wx < WM.width && wy < WM.height) {
            tile = WM.cells[wy][wx][0] | 0;
          }
          if (sheet) {
            const sx = (tile % 33) * 48;
            const sy = Math.floor(tile / 33) * 48;
            try { c2.drawImage(sheet, sx, sy, 48, 48, dx, dy, T, T); } catch (_) { /* noop */ }
          } else {
            c2.fillStyle = '#3a5a3a';
            c2.fillRect(dx, dy, T, T);
          }
        }
      }
      // 318630-318640：中心的红色「○」（font 40 - var_205*2 ≈ 40px）
      c2.font = 'bold 40px "MS Gothic", monospace';
      c2.textAlign = 'center';
      c2.textBaseline = 'middle';
      c2.fillStyle = '#ff1414';
      c2.fillText('○', X0 + 3 * T + T / 2, Y0 + 2 * T + T / 2);
      // 318643-318646：`gmode 2` 把右半页半透明叠回去，模拟"印在纸上"的质感
      if (paper) {
        c2.globalAlpha = 0.26;
        try { c2.drawImage(paper, 400, 0, 400, 300, 0, 0, 400, 300); } catch (_) { /* noop */ }
        c2.globalAlpha = 1;
      }
    },


    /**
     * 菜单本体（233269-233300）。每行对应源码的一个 var_1302：
     *   0 家の模様替え / 2 家の情報 / 3 滞在者の移動 / 4 仲間の滞在 /
     *   6 使用人を募集する / 7 生成される扉変更 / 16 タイルグループ変更 /
     *   9 外装変更 / 23 お片付け機能
     */
    openHomeBoard(g, res) {
      const H = Elona.Home;
      if (!H) return;
      this.onClose = null;                 // 清掉上一个窗口（如雇人面板）的取消回调
      const menu = (res && res.menu) || H.menu(g);
      const head = (res && res.head) || H.inventoryHead(g);
      this.rows = menu.map((m, i) => ({ i, key: m.key, label: m.label }));
      const html = `<div class="pui-note">${esc(head)}</div>`
        + this.rows.map((r) => `<div class="pui-row" data-i="${r.i}">`
          + `<span class="pui-key">${'abcdefghij'[r.i] || ''}</span>`
          + `<span class="pui-name">${esc(r.label)}</span></div>`).join('');
      this.open('homeboard', '房屋告示板', html, {
        hint: '↑/↓ 选择　Enter 确定　Esc 关闭',
        onPick: (row) => this.homeBoardAct(g, row.key),
      });
      this.onKeyFn = (e) => {
        if (e.key && e.key.length === 1) {
          const i = 'abcdefghij'.indexOf(e.key.toLowerCase());
          if (i >= 0 && i < this.rows.length) {
            this.sel = i;
            this.renderSel();
            this.homeBoardAct(g, this.rows[i].key);
            return true;
          }
        }
        return false;
      };
    },

    /** 告示板菜单项结算 */
    homeBoardAct(g, key) {
      const H = Elona.Home;
      if (!H) return;
      if (key === 'design') {
        this.close();
        H.design.start(g);
        if (g.designSel === undefined) g.designSel = true;
        // 233370 原文：マウスの左クリックでタイルの敷設、右クリックでタイルの取得、
        //   移動キーでスクリーン移動、決定キーでタイル一覧、キャンセルキーで終了。
        Elona.UI.pushMessage('单击左键铺设地砖（或墙），单击右键选取地砖（或墙），按方向键移动屏幕，');
        Elona.UI.pushMessage('按回车键观看可用地砖（或墙），按Esc键退出。');
        return;
      }
      if (key === 'info') { this.openHomeInfo(g); return; }
      if (key === 'stay') { this.openHomeStay(g); return; }
      if (key === 'move') { this.openHomeMove(g); return; }
      if (key === 'hire') { this.openHomeHire(g); return; }
      if (key === 'door') {
        const r = H.cycleDoor(g);
        Elona.UI.pushMessage(r.message);
        this.openHomeBoard(g);
        return;
      }
      if (key === 'tileset') {
        const r = H.cycleTileset(g);
        Elona.UI.pushMessage(r.message);
        if (Elona.reloadTilesetSheet) Elona.reloadTilesetSheet(g.map.tileset);
        this.openHomeBoard(g);
        return;
      }
      if (key === 'exterior') {
        this.openTextInput('外装変更', '', (v) => {
          if (v === null) { this.openHomeBoard(g); return; }
          const n = parseInt(String(v).trim(), 10);
          const r = H.setExterior(g, Number.isFinite(n) ? n : 0);
          Elona.UI.pushMessage(r.message);
          this.openHomeBoard(g);
        }, { note: '请输入 1〜33（0 = 恢复默认外观）。' });
        return;
      }
      if (key === 'collect') {
        const r = H.collectAll(g);
        Elona.UI.pushMessage(r.message);
        if (r.count) g.endTurn();
        this.openHomeBoard(g);
        return;
      }
    },

    /** 家の情報（233520-233560）：価値 / 家宝ランク / 滞在者 */
    openHomeInfo(g) {
      const H = Elona.Home;
      if (!H) return;
      const v = H.homeInfo(g);
      const star = (n) => '★'.repeat(Math.max(1, n | 0));
      const rows = [
        ['家的等级', `${v.rank}（${v.rankName}）`],
        ['地图', v.file],
        ['现在的位置', `第 ${v.floor} 层 / 最多 ${v.maxFloor} 层`],
        ['道具上限', `${v.cap} 个`],
        ['基本', `${v.base}　${star(v.stars.base)}`],
        ['家具', `${v.furn}　${star(v.stars.furn)}`],
        ['家宝', `${v.heir}　${star(v.stars.heir)}`],
        ['综合', `${Math.trunc((v.base + v.furn + v.heir) / 3)}　${star(v.stars.total)}`],
        ['滞在者', `${v.stayers} 人 / 上限 ${v.maxStayers} 人`],
        ['持有建筑', `${v.estates} 处`],
      ];
      const html = rows.map((r) => `<div class="pui-row"><span class="pui-name">${esc(r[0])}</span>`
        + `<span class="pui-num" style="margin-left:auto">${esc(r[1])}</span></div>`).join('');
      this.rows = [];
      this.open('homeinfo', '家の情報 / 家的信息', html, { hint: 'Esc 返回' });
      this.sel = -1;
      this.renderSel();
    },

    /** 仲間の滞在（233731-233800）：让同伴留在家里 / 取消 */
    openHomeStay(g) {
      const H = Elona.Home;
      const P = Elona.Party;
      if (!H || !P) return;
      const members = P.members(g) || [];
      if (!members.length) {
        Elona.UI.pushMessage('现在没有可以留下来的同伴。');
        this.openHomeBoard(g);
        return;
      }
      this.rows = members.map((c, i) => ({ i, c }));
      const html = `<div class="pui-note">选一名同伴，让他留在这个家里（再选一次则取消）。</div>`
        + members.map((c) => {
          const staying = H.isStaying(c, 7);
          return `<div class="pui-row" data-i="${c.index | 0}">`
            + `<span class="pui-key">${staying ? '◆' : ''}</span>`
            + `<span class="pui-name">${esc(c.name || '')}</span>`
            + `<span class="pui-num" style="margin-left:auto">Lv ${c.level | 0}${staying ? '・滞在中' : ''}</span></div>`;
        }).join('');
      this.open('homestay', '仲間の滞在', html, {
        hint: '↑/↓ 选择　Enter 确定　Esc 返回',
        onPick: (row) => {
          const c = row.c;
          const r = H.isStaying(c, 7) ? H.unstayAlly(g, c) : H.stayAlly(g, c);
          Elona.UI.pushMessage(r.message || '');
          this.openHomeStay(g);
        },
      });
    },

    /** 道场（地图 67）师范菜单 —— 387244-387738 */
    openSchool(g) {
      const S = Elona.School;
      if (!S) return;
      const c = S.counters(g);
      const head = `道场　门生 ${c.pupils}/${S.MAX_PUPILS}　寄放神仆 ${c.servants}　修行 ${c.train}`;
      this.rows = S.menu(g).map((m, i) => ({ i, key: m.key, label: m.label }));
      const html = `<div class="pui-note">${esc(head)}</div>`
        + this.rows.map((r) => `<div class="pui-row" data-i="${r.i}">`
          + `<span class="pui-key">${'abcdefghij'[r.i] || ''}</span>`
          + `<span class="pui-name">${esc(r.label)}</span></div>`).join('');
      this.open('school', '道场', html, {
        hint: '↑/↓ 选择　Enter 确定　Esc 关闭',
        onPick: (row) => this.schoolAct(g, row.key),
      });
    },

    /** 师范菜单结算 */
    schoolAct(g, key) {
      const S = Elona.School;
      if (!S) return;
      if (key === 'none') { this.close(); return; }
      if (key === 'train') {
        const r = S.specialTrain(g);
        Elona.UI.pushMessage(r.message);
        this.openSchool(g);
        return;
      }
      if (key === 'enroll') { this.openSchoolEnroll(g); return; }
      if (key === 'cast' || key === 'melee') { this.openSchoolStyle(g, key); return; }
    },

    /** 入門：从队伍里选一名同伴（387306-387392） */
    openSchoolEnroll(g) {
      const S = Elona.School;
      const P = Elona.Party;
      if (!S || !P) return;
      const members = (P.members(g) || []).filter((c) => c !== g.player);
      if (!members.length) {
        Elona.UI.pushMessage('现在没有可以入门的同伴。');
        this.openSchool(g);
        return;
      }
      this.rows = members.map((c, i) => ({ i, c }));
      const html = `<div class="pui-note">让哪名同伴入门？入门费 10000gp。</div>`
        + this.rows.map((r) => `<div class="pui-row" data-i="${r.i}">`
          + `<span class="pui-name">${esc(r.c.name || '')}</span>`
          + `<span class="pui-num" style="margin-left:auto">Lv ${r.c.level | 0}</span></div>`).join('');
      this.open('schoolenroll', '入門', html, {
        hint: '↑/↓ 选择　Enter 确定　Esc 返回',
        onPick: (row) => {
          const r = S.enroll(g, row.c);
          Elona.UI.pushMessage(r.message);
          this.openSchool(g);
        },
      });
    },

    /** 风格变更（387471-387509 魔法 / 387597-387598 格斗），各 200gp */
    openSchoolStyle(g, kind) {
      const S = Elona.School;
      if (!S) return;
      const list = kind === 'cast' ? S.CAST_STYLES : S.MELEE_STYLES;
      this.rows = list.map((label, i) => ({ i, label }));
      const html = `<div class="pui-note">选择新的${kind === 'cast' ? '魔法' : '格斗'}风格（200gp，只影响表现）。</div>`
        + this.rows.map((r) => `<div class="pui-row" data-i="${r.i}">`
          + `<span class="pui-name">${esc(r.label)}</span></div>`).join('');
      this.open('schoolstyle', '风格变更', html, {
        hint: '↑/↓ 选择　Enter 确定　Esc 返回',
        onPick: (row) => {
          const r = S.changeStyle(g, g.player, kind, row.i);
          Elona.UI.pushMessage(r.message);
          this.openSchool(g);
        },
      });
    },

    /** 寄放者（cbit 960）—— 收回队伍（589966-589990） */
    openStayer(g, npc) {
      const S = Elona.School;
      if (!S) return;
      const where = S.isSchool(g) ? '道场' : '牧场';
      const html = `<div class="pui-note">${esc(npc.name || '')} 寄放在这座${where}。</div>`;
      this.rows = [
        { i: 0, key: 'take', label: '收回队伍' },
        { i: 1, key: 'leave', label: '什么都不做' },
      ];
      this.open('stayer', where, html
        + this.rows.map((r) => `<div class="pui-row" data-i="${r.i}">`
          + `<span class="pui-name">${esc(r.label)}</span></div>`).join(''), {
        hint: '↑/↓ 选择　Enter 确定　Esc 关闭',
        onPick: (row) => {
          if (row.key !== 'take') { this.close(); return; }
          const r = S.recruit(g, npc);
          Elona.UI.pushMessage(r.message);
          this.close();
        },
      });
    },

    pendingHomeMove: null,

    /** 滞在者の移動（233651-233745）：选择滞在者后进入自由光标模式（*label_2670）可以在全图任意位置确认移动 */
    openHomeMove(g) {
      const H = Elona.Home;
      if (!H) return;
      const list = [];
      for (let i = 57; i < 245; i++) {
        const c = g.charas[i];
        if (c && (c.get(0) | 0) === 1) list.push(c);
      }
      const party = (Elona.Party && Elona.Party.members) ? Elona.Party.members(g) : [];
      for (const c of party) if (list.indexOf(c) < 0 && H.isStaying(c, 7)) list.push(c);
      if (!list.length) {
        Elona.UI.pushMessage('这层没有可以移动的人。');
        this.openHomeBoard(g);
        return;
      }
      this.rows = list.map((c, i) => ({ i, c }));
      const html = `<div class="pui-note">移动谁？</div>`
        + list.map((c) => `<div class="pui-row" data-i="${c.index | 0}">`
          + `<span class="pui-name">${esc(c.name || '')}</span>`
          + `<span class="pui-num" style="margin-left:auto">(${c.x | 0}, ${c.y | 0})</span></div>`).join('');
      this.open('homemove', '滞在者の移動', html, {
        hint: '↑/↓ 选择　Enter 确定　Esc 返回',
        onPick: (row) => {
          const c = row.c;
          // 233668：敌对判定（var_58(9) <= -3）
          if ((c.get(9) | 0) <= -3) {
            Elona.UI.pushMessage(`${c.name}「别碰我！」`);
            this.openHomeBoard(g);
            return;
          }
          // 关闭面板，进入自由光标模式（*label_2670，var_1784 = 1）
          this.close();
          this.pendingHomeMove = c;
          if (Elona.Aim && Elona.Aim.start) {
            Elona.Aim.start(g, {
              free: true,
              skipLos: true,
              noLock: true,
              startX: c.x | 0,
              startY: c.y | 0,
            });
          }
          Elona.UI.pushMessage(`要把 ${c.name} 移动到哪里？`);
        },
      });
    },

    /** 使用人を募集する（*label_2707，235039-235145 / 286511-286893） */
    async openHomeHire(g) {
      const H = Elona.Home;
      if (!H) return;
      const r = H.recruit(g);
      if (!r.ok) {
        Elona.UI.pushMessage(r.message);
        this.openHomeBoard(g);
        return;
      }

      const keys = 'abcdefghijklmnop';
      this.rows = r.candidates.map((c, i) => ({ i, cand: c }));

      const curYear = (g && g.getV65) ? (g.getV65(10) | 0) : ((g && g.year) | 0);
      const rowsHtml = r.candidates.map((c, i) => {
        const keyChar = keys[i] || '';
        const chara = c.chara;
        const lv = (chara.level | chara.get ? chara.get(38) : 1) | 0;
        const sexVal = (chara.get ? (chara.get(8) | 0) : 0);
        const sexText = sexVal === 1 ? '女性' : (sexVal === 0 ? '男性' : '不明');
        const birthYear = (chara.get ? (chara.get(21) | 0) : 0);
        const age = (curYear > 0 && birthYear > 0 && curYear >= birthYear) ? (curYear - birthYear) : 18;
        const wage = Math.trunc(c.cost / 20);

        return `<div class="pui-row${i % 2 === 0 ? ' pui-alt' : ''}" data-i="${i}" style="display:flex;align-items:center;padding:3px 6px;">`
          + `<span class="pui-key" style="width:24px;text-align:center;">${keyChar}</span>`
          + `<canvas width="24" height="24" data-chara-idx="${chara.index | 0}" style="width:24px;height:24px;margin-right:6px;"></canvas>`
          + `<span class="pui-name" style="width:280px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(chara.name || '')}</span>`
          + `<span class="pui-dim" style="width:140px;text-align:left;">Lv.${lv} ${sexText}(${age})</span>`
          + `<span class="pui-num" style="margin-left:auto;text-align:right;">${c.cost | 0}(${wage}) gold</span></div>`;
      }).join('');

      const html = `<div class="pui-note">谁要来应聘？（家里的上限：${H.rank(g) + 2} 人）</div>`
        + '<div class="pui-topics" style="display:flex;padding:4px 6px;border-bottom:1px solid #a09070;font-weight:bold;color:#4a3820;margin-bottom:4px;">'
        + '<span style="width:310px;">◆ NPC的名字</span>'
        + '<span style="width:140px;">◆ 信息</span>'
        + '<span style="margin-left:auto;text-align:right;">◆ 雇用费(日薪)</span></div>'
        + `<div class="pui-list">${rowsHtml}</div>`;

      this.open('homehire', '使用人を募集する', html, {
        wide: true,
        hint: '↑/↓ 选择　a-d 快捷　Enter 雇用　Esc 取消',
        onPick: (row) => {
          const hr = H.hire(g, row.cand);
          Elona.UI.pushMessage(hr.message || '');
          this.openHomeBoard(g);
        },
      });

      // 异步尝试为每行绘制 NPC 贴图图标
      if (Elona.renderer && Elona.renderer.sheets && Elona.renderer.sheets.character) {
        const cvs = this.root ? this.root.querySelectorAll('canvas[data-chara-idx]') : [];
        const chSheet = Elona.renderer.sheets.character;
        for (const cv of cvs) {
          const cidx = parseInt(cv.dataset.charaIdx, 10);
          const chara = g.charas ? g.charas[cidx] : null;
          if (chara && Elona.renderer.drawCharaSprite && Elona.renderer.charaSpriteIndex) {
            const spriteIdx = Elona.renderer.charaSpriteIndex(chara);
            if (spriteIdx >= 0) {
              const ctx = cv.getContext('2d');
              if (ctx) Elona.renderer.drawCharaSprite(ctx, chSheet, spriteIdx, 0, 0, 24, 24);
            }
          }
        }
      }

      this.onKeyFn = (e) => {
        if (e.key && e.key.length === 1) {
          const idx = keys.indexOf(e.key.toLowerCase());
          if (idx >= 0 && idx < r.candidates.length) {
            this.sel = idx;
            this.renderSel();
            const hr = H.hire(g, r.candidates[idx]);
            Elona.UI.pushMessage(hr.message || '');
            this.openHomeBoard(g);
            return true;
          }
        }
        return false;
      };

      this.onClose = () => {
        // 取消 → 候选全部撤掉（源码末尾 chara_vanquish state 10）
        for (const c of g.charas) {
          if (c && (c.get(0) | 0) === 10) c.set(0, 0);
        }
      };
    },

    // ======================================================================
    // 0-FS：装修用的地砖一览（*label_2670 的「決定キーでタイル一覧」，234300）
    // ======================================================================
    /**
     * 33 个一页的地砖面板。缩略图直接从 map<tileset>.bmp 裁 48×48 画进 canvas，
     * 与地图渲染用的是同一张图，所以选到的图块号可以直接写进 cell[0]。
     */
    openTilePalette(g, page) {
      const H = Elona.Home;
      if (!H) return;
      const PER = 33;
      const total = 825;                         // 33 列 × 25 行
      let pg = (page | 0);
      pg = Math.max(0, Math.min(Math.floor((total - 1) / PER), pg));
      const start = pg * PER;
      const sheet = (Elona.renderer && Elona.renderer.sheets) ? Elona.renderer.sheets[g.map.tileset | 0] : null;
      const cells = [];
      for (let i = 0; i < PER; i++) {
        const id = start + i;
        if (id >= total) break;
        cells.push(`<div class="pui-tile" data-i="${id}" title="图块 ${id}">`
          + `<canvas width="24" height="24" data-tile="${id}"></canvas>`
          + `<span>${id}</span></div>`);
      }
      const html = `<div class="pui-note">选择要铺的地砖（第 ${pg + 1} / ${Math.ceil(total / PER)} 页）。`
        + ` 当前：${H.design.tile | 0}　←/→ 翻页</div>`
        + `<div class="pui-tiles">${cells.join('')}</div>`;
      this.rows = [];
      this.open('tiles', '地砖一览', html, { hint: '点击选择　←/→ 翻页　Esc 返回' });
      // 画缩略图
      const cvs = this.root ? this.root.querySelectorAll('canvas[data-tile]') : [];
      for (const cv of cvs) {
        const id = parseInt(cv.dataset.tile, 10) | 0;
        const sx = (id % 33) * 48, sy = Math.floor(id / 33) * 48;
        try {
          const c2 = cv.getContext('2d');
          // 地砖缩略图也是 48→24，同样要平滑
          c2.imageSmoothingEnabled = true;
          c2.imageSmoothingQuality = 'high';
          if (sheet) c2.drawImage(sheet, sx, sy, 48, 48, 0, 0, 24, 24);
        } catch (e) { /* 图未就绪时留空 */ }
      }
      const body = this.root ? this.root.querySelector('#pui-body') : null;
      if (body) {
        body.onclick = (ev) => {
          const t = ev.target.closest('.pui-tile');
          if (!t) return;
          H.design.setTile(parseInt(t.dataset.i, 10) | 0);
          this.close();
          Elona.UI.pushMessage(`地砖换成了 ${H.design.tile}。`);
        };
      }
      this.onKeyFn = (e) => {
        if (e.key === 'ArrowLeft' || e.key === '4' || e.key === 'PageUp') {
          this.openTilePalette(g, pg - 1); return true;
        }
        if (e.key === 'ArrowRight' || e.key === '6' || e.key === 'PageDown') {
          this.openTilePalette(g, pg + 1); return true;
        }
        return false;
      };
    },

    // ======================================================================
    // 0-DO：三个「对目标使用 / 兑换」窗口（itemfx 108 / 116 / 91）
    // ======================================================================
    /** 108 ヤカテクト积分卡（359211-359469）：8 项兑换 */
    openYaca(g) {
      const F = Elona.ItemFx;
      if (!F) return;
      const opts = F.yacaOptions();
      const rows = opts.map((o) => ({ opt: o }));
      this.rows = rows;
      const pts = g.getV65 ? (g.getV65(661) | 0) : 0;
      const head = `<div class="pui-note">持有 ヤカポイント：${pts}</div>`;
      const body = rows.map((r, i) => `<div class="pui-row" data-i="${i}">`
        + `<span class="pui-name">${esc(r.opt.label)}</span></div>`).join('');
      this.open('yaca', 'ヤカテクト', head + body, {
        hint: '↑↓ 选择　Enter 确定　Esc 取消',
        onPick: (row) => {
          const v = row.opt.value | 0;
          if (!v) { this.close(); return; }
          const r = F.yacaRedeem(g, v);
          Elona.UI.pushMessage(r.message);
          if (r.ok) this.close();
        },
      });
      this.sel = 0;
      this.renderSel();
    },

    /** 116 如意耳かき（359470-359831）：取消 / 给他掏 / 让他给你掏 */
    openMimikaki(g, it, target, options) {
      const F = Elona.ItemFx;
      if (!F) return;
      const rows = (options || []).map((o) => ({ opt: o }));
      this.rows = rows;
      const who = (target && target.name) || '你';
      const head = `<div class="pui-note">对象：${esc(who)}</div>`;
      const body = rows.map((r, i) => `<div class="pui-row" data-i="${i}">`
        + `<span class="pui-name">${esc(r.opt.label)}</span></div>`).join('');
      this.open('mimikaki', '如意耳かき', head + body, {
        hint: '↑↓ 选择　Enter 确定　Esc 取消',
        onPick: (row) => {
          const v = row.opt.value | 0;
          const r = F.mimikakiApply(g, it, target, v);
          if (r && r.message) Elona.UI.pushMessage(r.message);
          if (!r || !r.cancelled) this.close();
        },
      });
      this.sel = 0;
      this.renderSel();
    },

    /** 91 邪成鎌ネクロマンティス：4 个融合配方（txtsetnecrom 5） */
    openNecroFuse(g) {
      const N = Elona.Necro;
      if (!N || !N.fuseMenu) { Elona.UI.pushMessage('死灵术模块未加载。'); return; }
      const opts = N.fuseMenu();
      const rows = opts.map((o) => ({ opt: o }));
      this.rows = rows;
      const head = '<div class="pui-note">消耗 25% 斗志，两个素材都会变回暗之棺。</div>';
      const body = rows.map((r, i) => `<div class="pui-row" data-i="${i}">`
        + `<span class="pui-name">${esc(r.opt.label)}</span></div>`).join('');
      this.open('necro-fuse', '死者融合', head + body, {
        hint: '↑↓ 选择　Enter 确定　Esc 取消',
        onPick: (row) => {
          const v = row.opt.value | 0;
          if (v === 4) { this.close(); return; }
          const r = Elona.ItemFx.necromantisApply(g, v);
          Elona.UI.pushMessage(r.message || '融合失败了。');
          if (r.ok) this.close();
        },
      });
      this.sel = 0;
      this.renderSel();
    },

    // ======================================================================
    // 银行（使用 ヤカテクトの預金箱 1097 → 358530-358661）
    // ======================================================================
    /**
     * 银行窗口。原版菜单固定 6 项（11077-11103）：
     *   取消 / 金貨を取り出す / 10万入れる / 100万入れる / 1000万入れる / 1億入れる
     */
    openBank(g, boxIdx) {
      const E = Elona.Economy;
      if (!E) { Elona.UI.pushMessage('经济模块未加载。'); return; }
      const box = g.player.inv[boxIdx];
      if (!box) { Elona.UI.pushMessage('找不到存钱箱。'); return; }
      const balance = E.balance(box);
      const gold = g.player.get(30) | 0;
      const head = `<div class="pui-note">[ 現在の預金額：${balance} gold ]`
        + `　所持金 ${gold} gold</div>`;
      const rows = [
        { act: 1, label: `金貨を取り出す（${balance} gold）` },
        { act: 2, label: '10万 gold 入れる' },
        { act: 3, label: '100万 gold 入れる' },
        { act: 4, label: '1000万 gold 入れる' },
        { act: 5, label: '1億 gold 入れる' },
        { act: 0, label: 'キャンセル' },
      ];
      this.rows = rows;
      const html = rows.map((r, i) =>
        `<div class="pui-row" data-i="${i}"><span class="pui-name">${esc(r.label)}</span></div>`).join('');
      this.open('bank', 'ヤカテクト銀行', head + html, {
        hint: '↑↓ 选择　Enter 确定　Esc 关闭',
        onPick: (row) => {
          const res = E.bankTrade(g, box, row.act);
          if (res.ok) {
            if (res.taken) Elona.UI.pushMessage(`引き出した：${res.taken} gold`);
            else if (res.stored) Elona.UI.pushMessage(`預けた：${res.stored} gold（残高 ${res.balance}）`);
            g.endTurn();
          } else if (res.message) {
            Elona.UI.pushMessage(res.message);
          }
          this.openBank(g, boxIdx);
        },
      });
    },

    // ======================================================================
    // 纳付窗口（徵税士の納税箱 616 → `var_486 = 24, 2`）
    // ======================================================================
    /**
     * 源码 298946-299045：纳付模式只列 615 請求書 / 1084 120万納税書 /
     * 1085 1200万納税書；没有欠税时 615 会被「まだ払う必要はない」拒绝。
     * 缴纳后凭证消耗，615 另把 `var_65(179)`（滞纳月数）减 1。
     */
    openTaxBox(g) {
      const E = Elona.Economy;
      if (!E) { Elona.UI.pushMessage('经济模块未加载。'); return; }
      const gold = g.player.get(30) | 0;
      const arrears = g.getV65(179) | 0;
      const docs = E.payableDocuments(g);
      const head = `<div class="pui-note">所持金 ${gold} gold　滞纳 ${arrears} 个月</div>`;
      const nameOf = (it) => {
        const id = it.id | 0;
        if (id === E.BILL_ITEM) return `税单（${it.f[23] | 0} gold）`;
        if (id === 1084) return '120万纳税书（1,200,000 gold）';
        return '1200万纳税书（12,000,000 gold）';
      };
      const rows = docs.map((it) => ({ it, label: nameOf(it) }));
      const html = rows.length
        ? rows.map((r, i) => `<div class="pui-row" data-i="${i}">`
          + `<span class="pui-name">${esc(r.label)}</span></div>`).join('')
        : '<div class="pui-dim">没有可以缴纳的凭证。</div>';
      this.rows = rows;
      this.open('taxbox', '帕尔米亚大使馆', head + html, {
        hint: '↑↓ 选择　Enter 缴纳　Esc 关闭',
        onPick: (row) => {
          const it = row.it;
          const id = it.id | 0;
          const res = id === E.BILL_ITEM ? E.payBill(g, it) : E.payTaxDocument(g, it);
          if (res.ok) {
            Elona.UI.pushMessage(`缴纳了 ${res.paid} gold。`);
            g.endTurn();
          } else if (res.reason === 'no-money') {
            Elona.UI.pushMessage(`钱不够…（需要 ${res.need}，持有 ${res.gold}）`);
          } else if (res.reason === 'not-due') {
            Elona.UI.pushMessage('还没有需要缴纳的税金。');
          } else {
            Elona.UI.pushMessage('现在无法缴纳。');
          }
          this.openTaxBox(g);
        },
      });
    },


    // ======================================================================
    // 料理（烹饪器具 → *label_2303，225016-225136；itemfx effect 15）
    // ======================================================================
    /**
     * 319873-319892：先选食材（`var_486 = 16`：类别 57000 且 `f[26] == 0`），
     * 再扣 SP（`rnd(8) + 8`，SP < 50 时有失败判定），最后走 `*label_2303`。
     */
    openCook(g, tool) {
      const CK = Elona.Cook;
      if (!CK) { Elona.UI.pushMessage('料理系统未加载。'); return; }
      const p = g.player;
      const skill = p.skill ? (p.skill(CK.SKILL) | 0) : 0;
      const tier = CK.toolTier(tool);
      const cap = CK.TIER_CAP[tier] === undefined ? 9 : CK.TIER_CAP[tier];
      this.openItemPicker(g, {
        title: `用${Elona.ItemDB.name(tool.id)}料理（料理 ${skill}　上限品质 ${cap}）`,
        cmdBar: true,                  // 0-GU：var_486 = 16（烹饪）也带命令页签条
        cmdId: 16,
        filter: (it) => CK.isIngredient(g, it),
        hint: '↑↓ 选择　Enter 料理　Esc 取消',
        decorate: (it) => {
          const cat = Math.floor((it.f[25] | 0) / 1000);
          return cat ? `类别 ${cat}` : '';
        },
        onPick: (idx) => {
          const r = CK.cook(g, tool, idx);
          if (r.ok) {
            Elona.UI.pushMessage(r.message);
            Elona.UI.pushMessage(`品质 ${r.quality}。` + (r.purified ? '（胸像的火焰净化了它）' : ''));
            g.endTurn();
          } else if (r.message) {
            Elona.UI.pushMessage(r.message);
            if (r.reason === 'exhausted') g.endTurn();
          }
        },
      });
    },

    // ======================================================================
    // 生産（使用工具 → *label_2578）
    // ======================================================================
    /**
     * 生产窗口 —— 对应 *label_2578（270386-270700）。
     *
     * 原版：使用「工具 / 錬金術の道具 / 宝石加工ツール / 裁縫セット」（var_99(19)=1..4）
     * 后进入，列出该技能能做的所有产物（技能+3 < 需求 的不显示）。
     * 每行显示：产物名、需求技能等级、所需材料（有/需），Enter 开始制作。
     */
    async openProduce(g, kitType, keepSel) {
      const Pr = Elona.Produce;
      const Mat = Elona.Material;
      if (!Pr) { Elona.UI.pushMessage('生产模块未加载。'); return null; }
      await Pr.load();
      await Mat.load();

      const rows = Pr.list(g, kitType);
      this.rows = rows;
      const skill = Pr.kitSkill(kitType);
      const lv = g.player.skill(skill) | 0;
      // 工具名（没有对应工具时用通用名，例如从控制台直接打开）
      const kit = Pr.kits(g).find((k) => k.type === kitType);
      const kitName = kit ? Elona.ItemDB.name(kit.item.id) : '工具';

      const head = `<div class="pui-note">${esc(Pr.SKILL_NAME[skill] || '')} 技能 ${lv}`
        + '　材料来自采集（矿脉 / 泉 / 残骸 / 植物）与调合。</div>';
      const body = rows.length
        ? rows.map((r, i) => {
          const mats = r.mats.map((m) => {
            const have = Mat.get(g, m[0]) | 0;
            const mark = have >= m[1] ? '' : '!';
            return `${mark}${Mat.name(m[0])} ${have}/${m[1]}`;
          }).join('，');
          return `<div class="pui-row" data-i="${i}">`
            + `<span class="pui-name">${esc(r.name)}</span>`
            + `<span class="pui-dim">Lv${r.req}　${esc(mats)}</span>`
            + `<span class="pui-num">${r.ok ? '可制作' : '材料不足'}</span></div>`;
        }).join('')
        : '<div class="pui-note">这件工具暂时没有可制作的东西（技能等级太低）。</div>';

      this.open('produce', `生産 — ${esc(kitName)}（${rows.length} 种）`, head + body, {
        wide: true, hint: '↑↓ 选择　Enter 制作　Esc 关闭',
        onPick: (row) => {
          if (!row.ok) {
            Elona.UI.pushMessage('生产的条件没有满足。');
            return;
          }
          const res = Pr.produce(g, row.id);
          Elona.UI.pushMessage(res.message);
          if (res.ok) {
            // 生产是一次行动（原版回到窗口并 page_save）
            g.endTurn();
            Elona.UI.pushMessage(`品质 ${['', '', '普通', '良品', '逸品'][res.fix] || res.fix}、等级 ${res.level}`);
          }
          this.openProduce(g, kitType, this.sel);
        },
      });
      this.sel = Math.min(keepSel === undefined ? 0 : keepSel, Math.max(0, rows.length - 1));
      this.renderSel();
      return rows;
    },

    // ======================================================================
    // 快捷栏（z → label_2735）
    // ======================================================================
    /**
     * 20 个快捷槽 —— var_65(40+n)。
     * Enter 使用；s 绑定法术/技能；x 绑定物品；d 清除。
     * 原版的绑定入口在技能/物品菜单内，本实现改为在快捷栏内发起（功能等价，已登记差异）。
     */
    async openQuickSlots(g, keepSel) {
      if (!Elona.QuickSlot) { Elona.UI.pushMessage('快捷栏模块未加载。'); return; }
      await Elona.QuickSlot.loadNames();
      const rows = Elona.QuickSlot.all(g);
      this.rows = rows;
      const html = '<div class="pui-note">主键盘数字 0-9 直接施放对应槽，Shift+数字 = 槽 10-19；'
        + 'Enter 使用　s 绑定技能/法术　x 绑定物品　d 清除该槽</div>'
        + rows.map((r, i) => `<div class="pui-row" data-i="${i}">`
          + `<span class="pui-key">{${i}}</span>`
          + `<span class="pui-name">${esc(r.label)}</span>`
          + `<span class="pui-dim">${r.kind === 'empty' ? '' : r.kind}</span></div>`).join('');
      this.open('quick', '快捷栏', html, {
        wide: true, hint: 'Enter 使用　s 绑定　x 绑定物品　d 清除　Esc 关闭',
        onPick: (row) => this.useQuick(g, row.index),
      });
      this.sel = Math.min(keepSel === undefined ? 0 : keepSel, rows.length - 1);
      this.renderSel();
      this.onKeyFn = (e) => {
        if (e.key === 's') { this.bindQuickSpell(g); return true; }
        if (e.key === 'x') { this.bindQuickItem(g); return true; }
        if (e.key === 'd') {
          Elona.QuickSlot.clear(g, this.sel);
          Elona.UI.pushMessage(`已清除 {${this.sel}}。`);
          this.openQuickSlots(g, this.sel);
          return true;
        }
        return false;
      };
    },

    /** 使用某个快捷槽（label_2735） */
    useQuick(g, index) {
      const r = Elona.QuickSlot.use(g, index);
      if (r.message) Elona.UI.pushMessage(r.message);
      if (r.action === 'item-mode') {
        this.close();
        Elona.UI.openUse(g, r.mode);        // 288629-288632：打开对应模式的物品选择
      } else if (r.ok && r.kind === 'spell' && !r.handled) {
        // 【A115】方向系法术：源码同样先「どの方向？」再咏唱（315670）。
        // 0-ZAa：need-direction 已由 Elona.resolveQuickResult 接手时不要重复开方向层。
        this.close();
        const res = r.result || {};
        if (res.reason === 'need-direction' && Elona.DirSel && res.spell) {
          const range = Elona.DirSel.rangeOf(res.spell);
          Elona.DirSel.startSpellTarget(g, res.spell, range);
          Elona.UI.pushMessage('朝哪个方向咏唱？（方向键 / 小键盘 1-9，Esc 取消）');
        }
      } else if (r.handled && (r.kind === 'ability' || r.kind === 'skill')) {
        // 方向/瞄准/菜单层要拿到地图输入，快捷栏面板不能挡在前面
        this.close();
      }
      return r;
    },

    /** 把法术库存里的一个法术绑定到当前槽 */
    bindQuickSpell(g) {
      const target = this.sel;
      const st = g.player.spellStock || [];
      const list = [];
      for (let i = 0; i < 200; i++) {
        if ((st[i] | 0) > 0) list.push({ id: 400 + i, n: st[i] | 0 });
      }
      if (!list.length) { Elona.UI.pushMessage('你还没有记忆任何魔法。'); return; }
      this.rows = list;
      const html = list.map((s, i) => `<div class="pui-row" data-i="${i}">`
        + `<span class="pui-name">${esc(Elona.QuickSlot.labelOf(s.id))}</span>`
        + `<span class="pui-num">${s.n} 次</span></div>`).join('');
      this.open('quickbind', `绑定法术到 {${target + 1}}`, html, {
        wide: true, hint: 'Enter 绑定　Esc 取消',
        onPick: (row) => {
          Elona.QuickSlot.bindSpell(g, target, row.id);
          Elona.UI.pushMessage(`已把 ${Elona.QuickSlot.labelOf(row.id)} 绑定到 {${target + 1}}。`);
          this.openQuickSlots(g, target);
        },
      });
    },

    /** 把背包里的一件物品绑定到当前槽（模式 14 = 使用） */
    bindQuickItem(g) {
      const target = this.sel;
      this.openItemPicker(g, {
        title: `把哪件物品绑定到 {${target + 1}}？`,
        filter: (it) => it.eqSlot < 0,
        onPick: (idx, it) => {
          Elona.QuickSlot.bindItem(g, target, it.id, 14);
          Elona.UI.pushMessage(`已把 ${Elona.ItemDB.name(it.id)} 绑定到 {${target + 1}}。`);
          this.openQuickSlots(g, target);
        },
      });
    },

    // ======================================================================
    // 剧本回放（原版 602119-602135：可选已播放过的区块重看）
    // ======================================================================
    /**
     * 列出剧本区块。原版只列 var_65(36) 之前的区块（602125 的 cnt <= var_65(36)），
     * 这里保持一致；未播放过的区块标灰且不可选。
     */
    async openScenes() {
      if (!Elona.Scene) { Elona.UI.pushMessage('剧情模块未加载。'); return null; }
      await Elona.Scene.load();
      await Elona.Scene.loadTrans();
      const ids = Elona.Scene.blockIds();
      const played = Elona.Scene.playedTo(Elona.game);
      const rows = ids.map((id) => {
        const seq = Elona.Scene.sequence(id);
        const first = seq.find((c) => c.t === 'page' && c.lines && c.lines.length);
        const preview = first ? Elona.Scene.text(first.keys[0] || '', first.lines[0]).slice(0, 24) : '（无文本）';
        return { id, label: `场景 ${id}`, preview, ok: id <= played, pages: seq.filter((c) => c.t === 'page').length };
      });
      this.rows = rows;
      // 诊断：当前地图 id / 子地图 / 主任务状态 / 待触发规则
      // （对应源码 var_65(20) / var_65(22) / var_65(250+2) 与触发链 246741-248481）
      let diag = '';
      if (Elona.Story) {
        const g = Elona.game;
        const mapId = g.getV65(20) | 0;
        const subId = g.getV65(Elona.Story.V_SUBMAP) | 0;
        const st = Elona.Story.state(g);
        const d = Elona.Story.diagnose(g);
        const pending = d.yes.map((r) => r.block);
        diag = '<div class="pui-note">当前：地图 ' + esc(g.map ? g.map.name : '?')
          + '（id ' + mapId + ' / 子地图 ' + subId + '）　主任务状态 ' + st
          + '　待触发规则 ' + (pending.length ? pending.join(', ') : '无')
          + '　未知条件 ' + d.unknown.length + ' 条</div>';
      }
      const html = diag
        + '<div class="pui-note">只列出已播放过的场景（var_65(36) = '
        + played + '）。Enter 播放，播放中按 Esc 跳过。</div>'
        + rows.map((r, i) => `<div class="pui-row${r.ok ? '' : ' dim'}" data-i="${i}">`
          + `<span class="pui-key">${r.id.toString().padStart(3, ' ')}</span>`
          + `<span class="pui-name">${esc(r.preview)}</span>`
          + `<span class="pui-dim">${r.ok ? r.pages + ' 页' : '未解锁'}</span></div>`).join('');
      this.open('scenes', `剧本回放（${rows.length} 个区块）`, html, {
        wide: true, hint: '↑↓ 选择　Enter 播放　Esc 关闭',
        onPick: async (row) => {
          if (!row.ok) { Elona.UI.pushMessage('这个场景还没播放过。'); return; }
          this.close();
          await Elona.SceneView.play(Elona.game, row.id, {
            auto: !!(Elona.Options && Elona.Options.values.sceneAuto),
          });
        },
      });
      return rows;
    },

    // ======================================================================
    // 游戏内菜单（Esc / key_esc → label_4367；原版还有「Game Setting」）
    // ======================================================================
    openMenu() {
      const items = [
        { id: 'resume', label: '返回游戏' },
        { id: 'save', label: '保存 / 读取（存档槽）' },
        { id: 'options', label: '选项 / 键位设置' },
        { id: 'userdir', label: '用户自定义目录（user）' },
        { id: 'scene', label: '剧本回放' },
        { id: 'help', label: '帮助' },
        { id: 'title', label: '返回标题画面' },
      ];
      this.rows = items;
      const html = items.map((it, i) => `<div class="pui-row" data-i="${i}"><span class="pui-name">${esc(it.label)}</span></div>`).join('');
      this.open('menu', '游戏菜单', html, {
        hint: '↑↓ 选择　Esc 返回游戏',
        onPick: (it) => {
          if (it.id === 'resume') this.close();
          else if (it.id === 'save') this.openSaveSlots();
          else if (it.id === 'options') { this.onClose = null; this.openOptions(); }
          else if (it.id === 'userdir') { this.onClose = null; this.openUserDir(); }
          else if (it.id === 'scene') this.openScenes();
          else if (it.id === 'help') this.openHelp();
          else if (it.id === 'title') { this.close(); if (Elona.toTitle) Elona.toTitle(); }
        },
      });
    },

    // ======================================================================
    // 用户自定义目录（原版 `user\`）—— 0-Z29
    //
    // 浏览器没有文件系统，所以提供三条取数路径（优先级见 core/userdir.js）：
    //   ① File System Access API 授权真目录（可读可写，改完 txt 重进即生效）
    //   ② `<input webkitdirectory>` 一次性快照（Firefox / Safari 用）
    //   ③ 内置默认包（data/user/*.json + assets/user/）
    // ======================================================================
    async openUserDir() {
      const U = Elona.UserDir;
      if (!U) {
        this.open('userdir', '用户自定义目录', '<div class="pui-note">当前版本不支持用户目录。</div>');
        return;
      }
      // 先占位，统计异步补
      const items = [
        { id: 'pick', label: U.supported ? '选择 user 目录（可读写）' : '（此浏览器不支持选择目录）', disabled: !U.supported },
        { id: 'snap', label: '导入 user 目录快照（只读）' },
        { id: 'reload', label: '重新读取自定义内容' },
        { id: 'detach', label: '断开并回到内置默认', disabled: !U.ready },
        { id: 'close', label: '关闭' },
      ];
      this.rows = items;
      const stateText = () => {
        if (U.state === 'dir') return `已连接目录：${U.dirName || 'user'}（可读写）`;
        if (U.state === 'snapshot') return `已导入快照：${U.dirName || 'user'}（只读）`;
        return '未连接 —— 正在使用内置默认内容';
      };
      const html = () => '<div class="pui-kv"><span>状态</span><b>' + esc(stateText()) + '</b></div>'
        + '<div class="pui-note" id="ud-stats" style="line-height:1.55;margin:2px 0 6px">正在统计…</div>'
        + '<div class="pui-sep">可自定义的内容</div>'
        + '<div class="pui-dim" id="ud-list">'
        + 'talk/*.txt 同伴口調 ／ item/plan1-33.txt 物品名·描述·flavor ／ item/plan*.bmp 物品图<br>'
        + 'graphic/chara_N.bmp｜item_N.bmp｜Pic_N.bmp 图块覆盖 ／ graphic/faceN.bmp 自定义脸<br>'
        + 'graphic2/faceN_X.bmp 高清立绘 ／ graphic2/cutinN.bmp 过场图<br>'
        + 'music/musiclist.txt 曲目表 ／ sound/seN.wav 自定义音效 ／ lastwords.txt 遗言<br>'
        + '*.npc 自定义 NPC'
        + '</div>'
        + items.map((it, i) => `<div class="pui-row" data-i="${i}">`
          + `<span class="pui-name">${esc(it.label)}</span></div>`).join('');
      this.open('userdir', '用户自定义目录', html(), {
        hint: '↑↓ 选择　Enter 执行　Esc 关闭',
        wide: true,
        onPick: (it) => {
          if (it.disabled) return;
          if (it.id === 'close') { this.close(); return; }
          if (it.id === 'pick') { void this._userDirPick(); return; }
          if (it.id === 'snap') { this._userDirSnapshot(); return; }
          if (it.id === 'reload') { void this._userDirReload(); return; }
          if (it.id === 'detach') { void U.detach(); this.openUserDir(); return; }
        },
      });
      // 统计各子目录文件数
      const count = async (dir, pat) => {
        try { return (await U.list(dir, pat)).length; } catch (e) { return 0; }
      };
      const parts = [];
      const talk = await count('talk', '*.txt');
      const plan = await count('item', 'plan*.txt');
      const planBmp = await count('item', 'plan*.bmp');
      const gChara = await count('graphic', 'chara_*.bmp');
      const gItem = await count('graphic', 'item_*.bmp');
      const gPic = await count('graphic', 'Pic_*.bmp');
      const gFace = await count('graphic', 'face*.bmp');
      const g2Face = await count('graphic2', 'face*_?.bmp');
      const g2Cut = await count('graphic2', 'cutin*.bmp');
      const snd = await count('sound', '*.wav');
      const npc = await count('', '*.npc');
      parts.push(`口調 ${talk} 份`, `物品文本 ${plan} 份`, `物品图 ${planBmp} 张`);
      parts.push(`图块覆盖 ${gChara + gItem + gPic} 个`, `自定义脸 ${gFace} 张`);
      parts.push(`高清立绘 ${g2Face} 张`, `过场图 ${g2Cut} 张`);
      parts.push(`音效 ${snd} 个`, `自定义 NPC ${npc} 个`);
      const st = this.root && this.root.querySelector('#ud-stats');
      if (st && this.kind === 'userdir') st.textContent = parts.join('　·　');
    },

    /** 打开系统的目录选择器（必须在用户点击的调用栈里，所以由 click 处理器直接调） */
    async _userDirPick() {
      const U = Elona.UserDir;
      const ok = await U.attach().catch(() => false);
      if (!ok) {
        if (Elona.UI && Elona.UI.pushMessage) {
          Elona.UI.pushMessage(U.supported
            ? '已取消选择（或没有授权）。'
            : '当前浏览器不支持目录选择，请用「导入快照」或改用 Edge / Chrome。');
        }
        return;
      }
      Elona.UI && Elona.UI.pushMessage && Elona.UI.pushMessage(`已连接 user 目录：${U.dirName}（自定义内容已重新读取）`);
      this.openUserDir();
    },

    /** webkitdirectory 兜底：一次性快照 */
    _userDirSnapshot() {
      const U = Elona.UserDir;
      const input = document.createElement('input');
      input.type = 'file';
      input.webkitdirectory = true;
      input.multiple = true;
      input.style.display = 'none';
      document.body.appendChild(input);
      input.addEventListener('change', () => {
        const files = input.files;
        const ok = U.attachFromInput(files);
        try { document.body.removeChild(input); } catch (e) { /* 忽略 */ }
        if (ok) {
          Elona.UI && Elona.UI.pushMessage && Elona.UI.pushMessage(
            `已导入 user 目录快照（${files.length} 个文件，只读）。`);
          this.openUserDir();
        } else if (Elona.UI && Elona.UI.pushMessage) {
          Elona.UI.pushMessage('没有选择文件。');
        }
      });
      input.click();
    },

    /** 重读所有自定义内容 */
    async _userDirReload() {
      Elona.UserDir.invalidate();
      if (Elona.Talk) { Elona.Talk.invalidate(); await Elona.Talk.preloadAll(); }
      if (Elona.ItemPlan) { Elona.ItemPlan.invalidate(); await Elona.ItemPlan.preloadAll(); }
      if (Elona.LastWords) { Elona.LastWords.invalidate(); await Elona.LastWords.preload(); }
      if (Elona.CustomNpc) Elona.CustomNpc.invalidate();
      if (Elona.GraphicOverride) {
        Elona.GraphicOverride.invalidate();
        if (Elona.renderer) {
          Elona.renderer._userGfxDone = false;
          if (Elona.renderer.itemSheet) Elona.renderer.itemSheet = null;
          if (Elona.renderer._itemPromise) Elona.renderer._itemPromise = null;
          if (Elona.renderer.sheets) Elona.renderer.sheets.character = null;
        }
      }
      if (Elona.Audio && Elona.Audio.refreshUserAssets) await Elona.Audio.refreshUserAssets();
      Elona.UI && Elona.UI.pushMessage && Elona.UI.pushMessage('已重新读取用户自定义内容。');
      this.openUserDir();
    },

    // ======================================================================
    // 存档槽（原版 label_2845 的「保存并退出」；本实现提供多槽位）
    // ======================================================================
    async openSaveSlots(note) {
      const g = Elona.game;
      const list = await Elona.Save.list().catch(() => []);
      const known = {};
      for (const s of list) known[s.slot] = s;
      // 0-HD：时间统一格式化为本地时间（IndexedDB/磁盘给毫秒时间戳，旧存档取 savedAt）
      const fmtTime = (t) => {
        const n = Number(t) || 0;
        if (!n) return '有存档';
        try { return new Date(n).toLocaleString(); } catch (e) { return '有存档'; }
      };
      // 0-HE：摘要「主角名 Lv.N · 地图 · 时间 · 缓存/磁盘」
      const fmtMeta = (s) => {
        if (!s) return '（空）';
        const m = s.meta || null;
        const parts = [];
        if (m && m.name) parts.push(`${m.name} Lv.${m.level | 0}`);
        if (m && (m.mapLabel || m.map)) parts.push(m.mapLabel || m.map);
        const where = s.source === 'both' ? '缓存+磁盘'
          : (s.source === 'disk' ? '磁盘'
            : (s.source === 'local' ? '本地' : '缓存'));
        parts.push(where);
        if (s.inLocal && s.source !== 'local') parts.push('本地也有');
        parts.push(fmtTime(s.time));
        return parts.join(' · ');
      };
      const slots = [];
      for (let i = 1; i <= 6; i++) {
        const id = 'slot' + i;
        slots.push({ id, label: `${id}`, info: fmtMeta(known[id]) });
      }
      this.rows = slots;
      // 0-HD：F1 快速存档写在 quick 槽，读取列表里也列出来
      const quickInfo = fmtMeta(known.quick);
      // 0-HE：磁盘存档目录授权状态（不参与方向键选择）
      const folder = Elona.Save.folderName
        ? (/本地/.test(Elona.Save.folderName)
          ? '本地默认：saves/（只读，点击授权后可写）'
          : `已连接：${Elona.Save.folderName}（点击切换，注意要选择和web文件夹同一目录下的saves文件夹作为本地存档目录，否则游戏无法读取到本地存档）`)
        : '未连接（点击选择 saves/ 目录，换浏览器也能读到存档，注意要选择和web文件夹同一目录下的saves文件夹作为本地存档目录，否则游戏无法读取到本地存档）';
      const html = (note ? `<div class="pui-note">${esc(note)}</div>` : '')
        + `<div class="pui-note" data-connect="1" style="cursor:pointer">存档文件夹：${esc(folder)}</div>`
        + '<div class="pui-sep">保存</div>'
        + slots.map((s, i) => `<div class="pui-row" data-i="${i}"><span class="pui-name">${esc(s.label)}</span>`
          + `<span class="pui-dim">${esc(s.info)}</span>`
          + `<span class="pui-num">点击 = 保存</span></div>`).join('')
        + `<div class="pui-row" data-i="0" data-quicksave="1"><span class="pui-name">保存 quick（F1 快速存档）</span>`
        + `<span class="pui-dim">${esc(quickInfo)}</span><span class="pui-num">点击 = 保存</span></div>`
        + '<div class="pui-sep">读取</div>'
        + `<div class="pui-row" data-i="0" data-quick="1"><span class="pui-name">读取 quick（F1 快速存档）</span>`
        + `<span class="pui-dim">${esc(quickInfo)}</span></div>`
        + slots.map((s, i) => `<div class="pui-row" data-i="${slots.length + i}" data-load="1">`
          + `<span class="pui-name">读取 ${esc(s.label)}</span>`
          + `<span class="pui-dim">${esc(s.info)}</span></div>`).join('');
      // 读取行不参与箭头选择，只用点击
      this.open('slots', '存档槽', html, {
        wide: true, hint: '点击槽位保存；下段为读取　Esc 关闭',
        onPick: () => { /* 由点击分支处理 */ },
      });
      // 覆盖点击行为：区分保存 / 读取 / 连接目录
      const body = this.root.querySelector('#pui-body');
      body.onclick = async (ev) => {
        const link = ev.target.closest('[data-connect]');
        if (link) {
          try {
            const name = await Elona.Save.connectFolder();
            Elona.UI.pushMessage(`已连接存档文件夹 ${name}。`);
            this.openSaveSlots(`已连接存档文件夹 ${name}。`);
          } catch (err) {
            if (err && err.name === 'AbortError') return;   // 用户取消选择
            Elona.UI.pushMessage('连接存档文件夹失败：' + err.message);
          }
          return;
        }
        const row = ev.target.closest('.pui-row');
        if (!row) return;
        const i = parseInt(row.dataset.i, 10) | 0;
        const slot = (row.dataset.quick || row.dataset.quicksave)
          ? { id: 'quick' } : slots[i % slots.length];
        if (!slot) return;
        if (row.dataset.load || row.dataset.quick) {
          try {
            this.close();
            // 0-HD：Elona.loadGame 的入参是「槽位名」，不是存档数据本身
            const ok = await Elona.loadGame(slot.id);
            if (ok) Elona.UI.pushMessage(`已读取存档 ${slot.id}。`);
          } catch (err) { Elona.UI.pushMessage('读取失败：' + err.message); }
        } else {
          try {
            await Elona.Save.save(slot.id, g.serialize());
            // 0-HE：纯 Web 版落点 —— 磁盘未授权时只写浏览器缓存
            const where = Elona.Save.mode === 'both'
              ? `浏览器缓存 + 磁盘 saves/${slot.id}/`
              : '浏览器缓存（未连接 saves/ 文件夹）';
            Elona.UI.pushMessage(`已保存到 ${slot.id}（${where}）。`);
            this.openSaveSlots(`已保存到 ${slot.id}（${where}）。`);
          } catch (err) { Elona.UI.pushMessage('保存失败：' + err.message); }
        }
      };
    },

    // ======================================================================
    // 选项（原版 config.txt 的 (Screen)/(Sound)/(General) 段）
    // ======================================================================
    async openOptions(note, onClose) {
      if (onClose !== undefined) this.onClose = onClose || null;
      const Opt = Elona.Options;
      const o = Opt ? Opt.values : {};
      const K = Elona.Keys;
      const row = (i, label, val) => `<div class="pui-row" data-i="${i}"><span class="pui-name">${esc(label)}</span>`
        + `<span class="pui-num">${esc(val)}</span></div>`;
      const items = [];
      let html = note ? `<div class="pui-note">${esc(note)}</div>` : '';
      html += '<div class="pui-sep">画面</div>';
      items.push({ id: 'fullscreen', label: '全屏（fullscreen）' });
      html += row(items.length - 1, '全屏（fullscreen）', o.fullscreen ? '开' : '关');
      // 注意：Options.values 的键名与 config.txt 一致（windowAnime / msg_addTime），
      // 不能用面板行的 id（anime / msgTime）直接取值，否则显示与实际状态不符。
      items.push({ id: 'anime', label: '动画（anime_wait）' });
      html += row(items.length - 1, '动画（anime_wait）', o.windowAnime ? '开' : '关');
      items.push({ id: 'msgTime', label: '消息时间前缀（msg_addTime）' });
      html += row(items.length - 1, '消息时间前缀（msg_addTime）', o.msg_addTime ? '开' : '关');

      items.push({ id: 'sceneAuto', label: '剧情自动播放（sceneAuto）' });
      html += row(items.length - 1, '剧情自动播放（sceneAuto）', o.sceneAuto ? '开' : '关');

      html += '<div class="pui-sep">声音</div>';
      items.push({ id: 'sound', label: '音效（sound）' });
      html += row(items.length - 1, '音效（sound）', o.sound ? '开' : '关');
      items.push({ id: 'music', label: '音乐（music）' });
      html += row(items.length - 1, '音乐（music）', o.music ? '开' : '关');
      items.push({ id: 'heartbeat', label: '心跳音（heartbeat）' });
      html += row(items.length - 1, '心跳音（heartbeat）', o.heartbeat ? '开' : '关');
      items.push({ id: 'volume', label: '音量（0-100）' });
      html += row(items.length - 1, '音量（0-100）', String(o.volume | 0));

      html += '<div class="pui-sep">操作</div>';
      items.push({ id: 'language', label: '语言（language）' });
      html += row(items.length - 1, '语言（language）',
        Elona.Lang ? Elona.Lang.label() : '中文');
      items.push({ id: 'windowSize', label: '窗口大小（windowW/H）' });
      {
        const presets = (Opt && Opt.WINDOW_PRESETS) || [];
        const pi = Opt && Opt.windowPresetIndex ? Opt.windowPresetIndex() : 0;
        const cur = presets[pi] ? presets[pi].label : '';
        html += row(items.length - 1, '窗口大小（windowW/H）', cur);
      }
      items.push({ id: 'shiftEsc', label: 'Shift 当 Esc（key_sCancel）' });
      html += row(items.length - 1, 'Shift 当 Esc（key_sCancel）', K.shiftAsEsc ? '开' : '关');
      items.push({ id: 'keybind', label: '键位设置…' });
      html += row(items.length - 1, '键位设置…', '');
      items.push({ id: 'keyreset', label: '键位恢复默认' });
      html += row(items.length - 1, '键位恢复默认', '');

      this.rows = items;
      this.open('options', '选项', html, {
        wide: true, hint: 'Enter 切换　Esc 返回菜单',
        onPick: (it) => {
          if (it.id === 'keybind') { this.openKeybinds(); return; }
          if (it.id === 'language') {
            const cur = Elona.Lang ? Elona.Lang.cycle() : 'ch';
            this.openOptions(`语言切换为 ${Elona.Lang ? Elona.Lang.label() : cur}（只影响数据表里的名称）。`);
            return;
          }
          if (it.id === 'windowSize') {
            const next = Opt && Opt.cycleWindowSize ? Opt.cycleWindowSize() : null;
            this.openOptions(next ? `窗口大小改为 ${next.label}。` : '');
            return;
          }
          if (it.id === 'keyreset') { K.reset(); this.openOptions('键位已恢复为 original/config.txt 的默认值。'); return; }
          if (it.id === 'shiftEsc') { K.shiftAsEsc = !K.shiftAsEsc; this.openOptions(); return; }
          if (it.id === 'volume') {
            const v = ((o.volume | 0) + 10) % 110;
            Opt.set('volume', v);
            if (Elona.Audio) Elona.Audio.setVolume(v / 100);
            this.openOptions();
            return;
          }
          if (Opt) { Opt.toggle(it.id); this.openOptions(); }
        },
      });
    },

    /**
     * 0-DG：ペットとの再会 / 隠れていたもの（事件 12 / 38，608095-608200）。
     *   kind = 'pet'：犬(165) 猫(164) クマ(108) 少女(166)
     *   kind = 'family'：妹(436) お嬢様(485) 姉(493) 少女(494) 少年(963) 弟(921) 執事(965) 兄(922)
     *   加入时等级 = limit(玩家等级 × 2/3 + 1, 1, 50)（608153 / 608195）。
     *
     * 0-Z9y：事件窗外观按源码 `*label_2619`（278856-279020）重做 ——
     *   · 278899 `picload var_47+"\\graphic\\"+var_489+".bmp"`：事件 12/38 都是 `bg_re13`
     *   · 278905 `var_220 = var_803 + 36`：窗宽 = 图片宽(360) + 36
     *   · 278925-278930 `bmes "《 "+var_121+" 》", 245,235,225`：标题带书名号、底色 245/235/225
     *   · 278931-278936 `mes var_122`：说明文字在图片下方
     *   · 278938-278956 `display_key` + `cs_list`：左端键帽 a..，选中项右侧画 ◆
     *   之前只是普通的米色列表窗，与截图差距较大。
     */
    openPetReunion(g, kind) {
      const P = Elona.Party;
      const p = g.player;
      const lv = Math.max(1, Math.min(50, Math.floor((p.level | 0) * 2 / 3) + 1));
      // 0-Z0：台词读 data/text/pet_reunion.json（zh 优先）；未就绪时用内置兜底，
      //   选项与源码 608095-608200 一致（犬165/猫164/熊108/少女166；妹436/お嬢様485/…）。
      const sec = PET_REUNION_TXT ? (PET_REUNION_TXT[kind] || null) : null;
      const PETS = [
        { id: 165, jp: '犬だ！', zh: '是狗！' }, { id: 164, jp: '猫だ！', zh: '是猫！' },
        { id: 108, jp: 'クマだ！', zh: '是熊！' }, { id: 166, jp: '少女だ！', zh: '是少女！' },
      ];
      const FAMILY = [
        { id: 436, jp: '妹だ！', zh: '是妹妹！' }, { id: 485, jp: 'お嬢様だ！', zh: '是大小姐！' },
        { id: 493, jp: '姉だ！', zh: '是姐姐！' }, { id: 494, jp: '少女だ！', zh: '是少女！' },
        { id: 963, jp: '少年だ！', zh: '是少年！' }, { id: 921, jp: '弟だ！', zh: '是弟弟！' },
        { id: 965, jp: '執事だ！', zh: '是管家！' }, { id: 922, jp: '兄だ！', zh: '是哥哥！' },
      ];
      const src = (sec && sec.options && sec.options.length) ? sec.options
        : (kind === 'family') ? FAMILY : PETS;
      const list = src.map((it) => ({ id: it.id, label: it.zh || it.jp }));
      const title = (sec && sec.title && (sec.title.zh || sec.title.jp))
        || ((kind === 'family') ? '躲藏者' : '与宠物的重逢');
      const intro = (sec && sec.intro && (sec.intro.zh || sec.intro.jp))
        || ((kind === 'family')
          ? '你察觉到背后的气息，停下了脚步。回头看到的是……'
          : '你听见熟悉的叫声，停下脚步。船难时失散的宠物正高兴地跑过来！你的宠物是……');
      // 278899：var_489 = "bg_re13"（事件 12 / 38 共用这张过场图）
      const pic = 'assets/graphic/bg_re13.bmp';
      const html = '<div class="ru-head">《' + esc(title) + '》</div>'
        + `<div class="ru-pic"><img src="${pic}" alt="" style="100%"></div>`
        + '<div class="ru-text">' + esc(intro) + '</div>'
        + '<div class="ru-opts">'
        + list.map((it, i) => `<div class="pui-row" data-i="${i}">`
          + `<span class="pui-key">${'abcdefgh'[i]}</span>`
          + `<span class="pui-name">${esc(it.label)}</span></div>`).join('')
        + '</div>';
      this.rows = list;
      // bare：不画通用顶栏（标题按原版画在窗内左上角）；cls 给 CSS 换上相册样式
      this.open('reunion', title, html, { bare: true, cls: 'reunion', hint: '' });
      const pick = (i) => {
        const it = list[i];
        if (!it) return;
        this.close();
        if (!P) return;
        const r = P.addPet(g, it.id, lv);
        if (Elona.UI && Elona.UI.pushMessage) Elona.UI.pushMessage(r.message);
        if (g.endTurn) g.endTurn();
      };
      this.onPick = (row) => pick(list.indexOf(row));
      this.onKeyFn = (e) => {
        const i = 'abcdefgh'.indexOf(e.key);
        if (i >= 0) { pick(i); return true; }
        return false;
      };
    },

    // ======================================================================
    // 0-DG：同伴 —— 战术指示 / 同伴选择
    // ======================================================================

    /**
     * 0-Z9n / 877 姿态选择（328661-328785）。
     *   源码 `txtsetstance 17` 的 17 项写进 `var_444`，选中后 `var_58(200) = var_444`，
     *   并按取值播报一行（328681-328780）。取值语义：
     *     0        解除姿态
     *     1..8     由自己主动（筋力/耐久/器用/感覚/習得/意志/魔力/魅力）
     *     9..16    由对方主动（筋力/耐久/器用/感覚/習得/意志/魔力/魅力）
     *   效果在 core/intimacy.js：`var_58(200)` 决定演出文本与判定属性（310018-310090）。
     */
    openStance(g) {
      const p = g && g.player;
      if (!p) return;
      const STANCE = [
        { v: 0, label: '随心所欲（解除姿态）', msg: '你决定随心所欲地做舒服的事。' },
        { v: 1, label: '粗暴地进攻（自身筋力）', msg: '你决定在做舒服的事时，粗暴地进攻。' },
        { v: 2, label: '慢慢挑逗地进攻（自身耐久）', msg: '你决定在做舒服的事时，慢慢挑逗着进攻。' },
        { v: 3, label: '技巧性地进攻（自身灵巧）', msg: '你决定在做舒服的事时，技巧性地进攻。' },
        { v: 4, label: '低声细语地进攻（自身感知）', msg: '你决定在做舒服的事时，低声细语地进攻。' },
        { v: 5, label: '偏门地进攻（自身习得）', msg: '你决定在做舒服的事时，用偏门的方式进攻。' },
        { v: 6, label: '缠绵地进攻（自身意志）', msg: '你决定在做舒服的事时，缠绵不已地进攻。' },
        { v: 7, label: '借助魔力进攻（自身魔力）', msg: '你决定在做舒服的事时，借助魔力进攻。' },
        { v: 8, label: '撒娇般地进攻（自身魅力）', msg: '你决定在做舒服的事时，撒娇般地进攻。' },
        { v: 9, label: '被粗暴地对待（对方筋力）', msg: '你决定在做舒服的事时，被粗暴地对待。' },
        { v: 10, label: '被慢慢挑逗（对方耐久）', msg: '你决定在做舒服的事时，被慢慢挑逗着对待。' },
        { v: 11, label: '被技巧性地对待（对方灵巧）', msg: '你决定在做舒服的事时，被技巧性地对待。' },
        { v: 12, label: '被低声细语地对待（对方感知）', msg: '你决定在做舒服的事时，被低声细语地对待。' },
        { v: 13, label: '被偏门地对待（对方习得）', msg: '你决定在做舒服的事时，被用偏门的方式对待。' },
        { v: 14, label: '被缠绵地对待（对方意志）', msg: '你决定在做舒服的事时，被缠绵不已地对待。' },
        { v: 15, label: '被魔力对待（对方魔力）', msg: '你决定在做舒服的事时，借助对方的魔力被对待。' },
        { v: 16, label: '被撒娇般地对待（对方魅力）', msg: '你决定在做舒服的事时，被撒娇般地对待。' },
      ];
      const rows = STANCE.map((s) => ({ id: s.v, label: s.label, msg: s.msg }));
      const KEYS = 'abcdefghijklmnopq';
      const render = () => {
        const now = p.get(200) | 0;
        const html = '<div class="ci-sec">◆ 姿态</div>'
          + `<div class="pui-kv"><span>当前</span><b>${esc(STANCE[now] ? STANCE[now].label : '—')}</b></div>`
          + rows.map((r, i) => `<div class="pui-row" data-i="${i}">`
            + `<span class="pui-key">${KEYS[i] || ''}</span>`
            + `<span class="pui-name">${esc(r.label)}${now === r.id ? '　← 现在' : ''}</span></div>`).join('')
          + '<div class="pui-note">姿态只影响同伴/亲密行为的演出与判定属性，'
          + '选中「随心所欲」即解除。</div>';
        this.rows = rows;
        this.open('stance', '姿态选择', html, { hint: 'a~q 选择　Esc 关闭' });
        this.onPick = (row) => {
          const it = rows[rows.indexOf(row)];
          if (!it) return;
          p.set(200, it.id | 0);                        // 328678
          if (Elona.Audio) Elona.Audio.play('cursor');  // snd 113
          this.pushMessage(it.msg);                     // 328681-328780 的逐项播报
          render();
        };
        this.onKeyFn = (e) => {
          const i = KEYS.indexOf(e.key);
          if (i >= 0 && i < rows.length) { this.onPick(rows[i]); return true; }
          return false;
        };
      };
      render();
    },

    /**
     * 0-Z9n / 791 超认知（318870 → `gosub *label_2692`）：「状態分析」窗。
     *   源码把 `var_58(61) != 0` 时的「受けている影響」与
     *   `var_58(280 + 3n)` 的祝福/诅咒列表拼成 note 文本（285005-285045），
     *   这里用 Hud.activeBuffs（同一批槽位）复现后半段。
     */
    openStatusAnalysis(g, c) {
      const target = c || (g && g.player);
      if (!target) return;
      const H = Elona.Hud;
      const buffs = (H && H.activeBuffs) ? H.activeBuffs(target) : [];
      const nmOf = (id) => (H && H.buffName) ? H.buffName(id) : ('#' + id);
      const lines = [];
      lines.push(`◆ ${target.name || '某人'} 的状态`);
      lines.push('');
      lines.push('◆ 其中，祝福与诅咒带来的影响');
      if (!buffs.length) lines.push('  （现在没有生效中的效果）');
      for (const b of buffs) {
        lines.push(`  ${nmOf(b.id)}: ${b.power}（${b.turns} 回合）`);
      }
      const html = '<div class="pui-note" style="white-space:pre-wrap;line-height:1.7">'
        + esc(lines.join('\n')) + '</div>';
      this.rows = [];
      this.open('status-analysis', '状態分析', html, { wide: true, hint: 'Esc 关闭' });
    },

    /**
     * 战术指示（战斗模式）—— 源码 11818-11860 的 txtsettactical + 340627-340674。
     *   @param {object} [target] 指定单个同伴；省略则对视野内全体同伴生效
     */
    openTactical(g, target) {
      const C = Elona.Companion;
      if (!C) return;
      const cur = target ? C.modeOf(target) : null;
      const rows = C.MODE_NAMES.map((m, i) => ({ ...m, i, kind: 'mode' }));
      // 340676-340764：装备了矢弾时追加 6 种弹种（通常弾 / バースト / 魔弾 / 貫通 / 炸裂 / 連射）
      const amFrom = target || g.player;
      const am = (C.equippedAmmo && C.equippedAmmo(amFrom)) || null;
      if (am) {
        for (const a of C.AMMO_MODES) {
          rows.push({ id: a.id, jp: `弹种：${a.jp}`, en: a.en || a.note || '', kind: 'ammo' });
        }
      }
      const KEYS = 'abcdefghij';
      const html = '<div class="ci-sec">◆ 戦術指示'
        + (target ? `（${esc(target.name)}）` : '（全体同伴）') + '</div>'
        + rows.map((m, i) => `<div class="pui-row" data-i="${i}">`
          + `<span class="pui-key">${KEYS[i] || ''}</span>`
          + `<span class="pui-name">${esc(m.jp)}${cur === m.id ? '　← 现在' : ''}</span>`
          + `<span class="pui-dim">${esc(m.en)}</span></div>`).join('')
        + '<div class="pui-note">突撃＝主动追击／防御＝伤害 1/3、不主动进攻／'
        + '迎撃＝留在玩家附近／交渉＝不攻击，改用交涉能力削减 SP。'
        + (am ? '<br>弹种只在装备了矢弹时出现（原版 txtsettactical 的 5..10）。' : '') + '</div>';
      this.rows = rows;
      this.open('tactical', '戦術指示', html, { hint: 'a~j 选择　Esc 关闭' });
      const apply = (i) => {
        const row = rows[i];
        if (!row) return;
        const m = row.id;
        let r;
        if (row.kind === 'ammo') {
          r = C.switchAmmo(g, amFrom, m);
        } else {
          r = target ? C.setMode(g, target, m) : C.setModeAll(g, m, { x: g.player.x, y: g.player.y, r: 6 });
        }
        if (Elona.UI && Elona.UI.pushMessage) Elona.UI.pushMessage(r.message || '');
        this.close();
      };
      this.onPick = (row) => apply(row.i);
      this.onKeyFn = (e) => {
        const i = KEYS.indexOf(e.key);
        if (i >= 0 && i < rows.length) { apply(i); return true; }
        return false;
      };
    },

    /**
     * 0-DH：evochat —— 与同伴的互动窗口（415000-415035 菜单 / 418417-418631 结算）。
     *
     * 三个子页对应源码的 var_1294：
     *   'main'      var_1294 == 1  優しくする / 困らせる / 10万gold / 心の開錠 / 暴走する
     *   'pet'       var_1294 == 2  抱きつく / なでなで / キス / 色々する / 我に返る
     *   'intimate'  var_1294 == 3  優しく / 激しく / 小休憩（只做体力消耗，描写从略）
     *   'unlock'    var_1294 == -1 心の開錠の路線（119..130）
     *
     * 顶部按原版用红心显示「行動力」与「幸福度」（426611-426637）。
     */
    openEvochat(g, ally, sub, opt) {
      const C = Elona.Companion;
      if (!C || !ally) return;
      // 0-Z28：`var_2697` / `var_2226` —— 组合evochat(109) 之后进入「三人」菜单，
      //   此后选完一项重开时沿用同一个搭档；从对话窗正常进入则清空。
      if (opt && opt.tag !== undefined) this._evoTag = opt.tag | 0;
      else if (!sub) { this._evoTag = 0; this._evoWatch = 0; }
      const tagIdx = this._evoTag | 0;
      const tag = (tagIdx && g.charas && g.charas[tagIdx]) || null;
      const mode = sub || 'main';
      const hearts = (n, max) => '♥'.repeat(Math.max(0, n | 0))
        + '♡'.repeat(Math.max(0, (max | 0) - (n | 0)));
      const ap = C.actionPoints(g);
      const hap = C.happiness(ally);
      let items, title, hint, note;

      if (mode === 'pet') {
        items = C.petOptions().map((o, i) => ({ ...o, key: 'abcdefgh'[i] }));
        title = `亲昵 — ${ally.name}`;
        hint = 'a~e 选择　Esc 关闭';
        note = '抱住 / 摸头 / 亲吻 / 做各种事 只改表情、不消耗行动力；'
          + '「回过神来」消耗 4 点行动力，换取 8 点幸福度。';
      } else if (mode === 'intimate') {
        items = [
          { id: 'gentle', act: 102, key: 'a', label: '温柔地（体力 3-7）' },
          { id: 'hard', act: 103, key: 'b', label: '激烈地（体力 5-14）' },
          { id: 'rest', act: 104, key: 'c', label: '小憩' },
          { id: 'back', act: 131, key: 'd', label: '返回' },
        ];
        title = `两人的时间 — ${ally.name}`;
        hint = 'a~d 选择　Esc 关闭';
        note = '两人各扣一次体力（SP，随机 3-7 / 5-14）；气氛计量 0-30，休息可回复。描写从略。';
      } else if (mode === 'unlock') {
        const rates = C.unlockRates(g, ally);
        const cb = (n) => (Elona.Status && Elona.Status.cbit) ? Elona.Status.cbit(ally, n) : 0;
        const list = C.ROUTES.filter((r) => {
          if (r.act === 129) return !cb(1038);
          if (r.act === 130) return !cb(1039);
          return true;
        });
        items = list.map((r, i) => ({
          act: r.act, key: 'abcdefghijkl'[i],
          label: `[开锁成功率${rates[r.rate] | 0}%] ${r.line}`,
          rel: r.rel, jp: r.jp,
        }));
        items.push({ id: 'back', act: 131, key: 'abcdefghijkl'[items.length], label: '返回' });
        title = `开启心锁 — ${ally.name}`;
        hint = 'a~m 选择　Esc 关闭';
        note = `成功率由两人的「开锁」（你 ${C.lockPicking(g.player)} / ${ally.name} ${C.lockPicking(ally)}）`
          + `与好感 ${ally.get(17) | 0}、主从 ${ally.get(169) | 0} 决定。失败也会消耗 1 点行动力。`;
      } else {
        items = C.chatOptions(g, ally, { tag: tagIdx }).map((o, i) => ({ ...o, key: 'abcdefgh'[i] }));
        title = tag ? `互动 — ${ally.name}＆${tag.name}` : `互动 — ${ally.name}`;
        hint = 'a~h 选择　Esc 关闭';
        if (C.canChat(g, ally)) {
          note = '每一次搭话消耗 1 点行动力（睡一觉回满 10 点）。对方幸福度满 10 时无法继续。'
            + (tag ? '组合模式下，对方与搭档会一起受影响。' : '');
        } else {
          note = '现在没法互动：行动力为 0，或对方已经很满足了（睡一觉可恢复行动力）。';
        }
      }

      const head = '<div class="ci-sec">◆ ' + esc(ally.name) + (tag ? '＆' + esc(tag.name) : '') + '</div>'
        + '<div class="pui-kv"><span>行動力</span><b class="dh-hearts">' + hearts(ap, C.AP_MAX) + ` ${ap}/${C.AP_MAX}</b></div>`
        + '<div class="pui-kv"><span>幸福度</span><b class="dh-hearts">' + hearts(hap, C.HAPPY_MAX) + ` ${hap}/${C.HAPPY_MAX}</b></div>`
        + (ally.get(C.ROUTE) | 0
          ? `<div class="pui-kv"><span>関係</span><b>${esc(C.ROUTES.find((r) => r.rel === (ally.get(C.ROUTE) | 0)) ? C.ROUTES.find((r) => r.rel === (ally.get(C.ROUTE) | 0)).jp : '—')}</b></div>`
          : '');

      const html = head
        + items.map((o, i) => `<div class="pui-row" data-i="${i}">`
          + `<span class="pui-key">${esc(o.key || '')}</span>`
          + `<span class="pui-name">${esc(o.label)}</span>`
          + (o.jp ? `<span class="pui-dim">${esc(o.jp)}</span>` : '') + '</div>').join('')
        + `<div class="pui-note">${esc(note)}</div>`;

      this.rows = items;
      this.open('evochat', title, html, { hint });
      const pick = (i) => {
        const it = items[i];
        if (!it) return;
        if (it.id === 'end') { this.close(); return; }
        const r = C.chat(g, ally, it.act, { tag: tagIdx });
        if (r.message && Elona.UI && Elona.UI.pushMessage) Elona.UI.pushMessage(r.message);
        if (r.close) { this.close(); return; }
        if (r.sub) { this.openEvochat(g, ally, r.sub, { tag: tagIdx }); return; }
        this.openEvochat(g, ally, 'main', { tag: tagIdx });
        if (Elona.UI && Elona.UI.refresh) Elona.UI.refresh();
      };
      this.onPick = (row) => pick(items.indexOf(row));
      this.onKeyFn = (e) => {
        const ch = (e.key || '').toLowerCase();
        const i = items.findIndex((x) => x.key === ch);
        if (i >= 0) { pick(i); return true; }
        return false;
      };
    },

    /**
     * 0-Z28：110「听听组合间的对话」（`var_2696 == 110`，414330-414460）。
     *   两拍台词（搭档 → 本人）后回到 evochat 主菜单；`var_2695` 每选一次 +1，
     *   两套通用台词按奇偶轮换。源码第 3 拍直接 `goto *label_3059`。
     */
    playWatch(g, ally) {
      const C = Elona.Companion;
      if (!C || !ally) return;
      this._evoWatch = (this._evoWatch | 0) + 1;
      const tagIdx = ally.get(C.TAG_PARTNER_SLOT) | 0;
      const lines = C.tagChatLines(g, ally, this._evoWatch);
      if (!lines.length) { this.pushMessage('对方没有搭档。'); return; }
      for (const l of lines) this.pushMessage(`${l.name}：${l.text}`);
      this.openEvochat(g, ally, 'main', { tag: tagIdx });
    },

    /**
     * 0-DH：窃盗の対象選び（源码 `var_486 = 27`，319566-319596 → *label_2824）。
     *
     * 原版窗口有两页（`var_486 = 27, 0/1`，298866 允许 7 / 9 / Tab 切换）：
     *   第 1 页 = 目标格上 **有主**（f[21]==1）的地面物品（296259-296264 / 296772-296777）；
     *   第 2 页 = 目标角色的背包（296206-296220，装备中的也列出）。
     * 目标为同伴时直接拒绝（296845-296855「仲間からは盗みたくない」）。
     * 打开/取消窗口本身不消耗回合、不发出声音（只有开始行窃后才会 make_sound）。
     *
     * @param {object} g
     * @param {number} x 目标格
     * @param {number} y
     * @param {object|null} npc 目标格上的角色（可为 null）
     */
    openStealSelectAt(g, x, y, npc) {
      const p = g.player;
      const px = x | 0, py = y | 0;
      const npcOk = !!(npc && (npc.get(0) | 0) === 1 && (npc.index | 0) !== 0);
      if (npcOk && (npc.get(9) | 0) === 10) {
        this.pushMessage('你不想从同伴那里偷东西。');
        return;
      }
      const ground = g.stealTargets(p, px, py);
      const invItems = npcOk ? g.stealInvTargets(npc) : [];
      // 两页都空 → 源码 296814-296830 的提示
      if (!ground.length && !invItems.length) {
        this.pushMessage(npcOk ? `${npc.name}没有可以偷的东西。` : '那里没有可以偷的东西。');
        return;
      }
      const tabs = [{ key: 'ground', label: '地面', rows: ground, npc: null }];
      if (npcOk) tabs.push({ key: 'npc', label: `持有物（${npc.name}）`, rows: invItems, npc });

      const render = (ti, pi) => {
        const tabIdx = Math.max(0, Math.min(tabs.length - 1, ti | 0));
        const tab = tabs[tabIdx];
        // 296191：`var_893 = 16` —— 一页 16 行，超出用 PgUp/PgDn 翻页
        const pages = Math.max(1, Math.ceil(tab.rows.length / 16));
        const page = Math.max(0, Math.min(pages - 1, (pi === undefined ? 0 : pi) | 0));
        const list = tab.rows.slice(page * 16, page * 16 + 16);
        const rows = list.map((it, i) => {
          const pw = g.stealPower ? (g.stealPower(p, it) | 0) : 0;
          const n = (it.f[0] | 0);
          return {
            it, npc: tab.npc, key: 'abcdefghijklmnop'[i],
            label: Elona.ItemDB.name(it) + (n > 1 ? ` ×${n}` : ''),
            sub: `重量 ${it.f[7] | 0}　窃盗力 ${pw}`,
          };
        });
        const tabLine = tabs.map((t, i) =>
          `<span class="pui-tab${i === tabIdx ? ' on' : ''}">${esc(t.label)}</span>`).join(' ');
        const pageLine = pages > 1 ? `　Page.${page + 1}/${pages}` : '';
        const body = rows.length
          ? rows.map((r, i) => `<div class="pui-row" data-i="${i}">`
            + `<span class="pui-key">${r.key}</span>`
            + `<span class="pui-name">${esc(r.label)}</span>`
            + `<span class="pui-dim">${esc(r.sub)}</span></div>`).join('')
          : '<div class="pui-note">这一页没有可以偷的东西。</div>';
        const html = `<div class="ci-sec">◆ 要偷什么？　${tabLine}${pageLine}</div>${body}`
          + '<div class="pui-note">被人看见会掉 karma；夜间与高「窃盗」技能更容易得手。'
          + '（切换页：Tab / 7 / 9，翻页：PgUp / PgDn）</div>';
        this.rows = rows;
        this.open('steal-select', '窃盗', html,
          { hint: 'a~p 选择　Tab/7/9 切页　PgUp/PgDn 翻页　Esc 关闭' });
        this.onPick = (row) => {
          const i = rows.indexOf(row);
          if (i >= 0) pick(rows[i]);
        };
        this.onKeyFn = (e) => {
          const key = e.key || '';
          if (key === 'Tab' || key === '9') { render((tabIdx + 1) % tabs.length, 0); return true; }
          if (key === '7') { render((tabIdx - 1 + tabs.length) % tabs.length, 0); return true; }
          if (key === 'PageDown' || key === '+') { render(tabIdx, page + 1); return true; }
          if (key === 'PageUp' || key === '-') { render(tabIdx, page - 1); return true; }
          const i = 'abcdefghijklmnop'.indexOf(key.toLowerCase());
          if (i >= 0 && i < rows.length) { pick(rows[i]); return true; }
          return false;
        };
      };
      const pick = (r) => {
        if (!r) return;
        this.close();
        const res = g.startSteal(p, r.it, px, py, r.npc || null);
        if (res && res.message) this.pushMessage(res.message);
        if (res && res.ok && g.endTurn) g.endTurn();
      };
      // 默认停在第 1 页；地面页为空而角色有物品时直接显示第 2 页
      render(ground.length ? 0 : (tabs.length > 1 ? 1 : 0));
    },

    /** 兼容旧入口：只列脚下的有主地面物品 */
    openStealSelect(g) {
      const p = g.player;
      this.openStealSelectAt(g, p.x | 0, p.y | 0, null);
    },

    /**
     * 0-DH / 0-DO：調教鞭（746，effect 52）—— 源码 `txtsettamer`（10900-10960）的 18 项菜单。
     *   355538-355946 是完整的处理体，本面板按 var_444 的取值逐项对应：
     *     0 拾い食いの禁止/解除（cbit 1033）
     *     1 アイテム拾いの禁止/解除（cbit 1032）
     *     2 喋り方を変える（`var_58(18)` 计数、`var_58(188)` 在 1/2 之间切换，355746-355768）
     *     3 特に理由はないが鞭で打つ（気質 -1，355822-355828）
     *     4 逆に鞭で打ってもらう（気質 +1，地上有鞭子 864 时再 +1，上限 10）
     *     5..16 別行動時の行動指定（`var_58(202) = var_444 - 4`，355640；需調教技能 169 ≥ 150）
     *     17 キャンセル
     *   ※ 5..16 只写字段：本项目还没有「同伴离家时的行为」AI，已登记在差异表。
     */
    openTamerWhip(g, ally) {
      const C = Elona.Companion;
      if (!C || !ally) return;
      const CB = (n) => (Elona.Status && Elona.Status.cbit ? Elona.Status.cbit(ally, n) : 0);
      const ORDER = 202;                       // var_58(202)：別行動時の行動
      const ORDERS = [
        { v: 1, label: '远距离散步' }, { v: 2, label: '近距离散步' },
        { v: 3, label: '直立不动待机' }, { v: 4, label: '照样随行' },
        { v: 5, label: '优先本职' }, { v: 6, label: '兴起时路上演奏' },
        { v: 7, label: '偶尔布教' }, { v: 8, label: '有时跳舞' },
        { v: 9, label: '有空就除蜗牛' }, { v: 10, label: '挑客卖春' },
        { v: 11, label: '禁止在街上训练' }, { v: 12, label: '在那一带乞讨' },
      ];
      const tone = () => ((ally.get(188) | 0) === 2 ? '粗暴' : '普通');
      const build = () => {
        const cur = ally.get(ORDER) | 0;
        const list = [
          { id: 'eat', label: `拾い食い：${CB(1033) ? '禁止中' : '允许'}（切换）` },
          { id: 'pick', label: `アイテム拾い：${CB(1032) ? '禁止中' : '允许'}（切换）` },
          { id: 'tone', label: `说话方式：${tone()}（切换）` },
          { id: 'whip', label: '用鞭子抽一下（気質 -1）' },
          { id: 'handover', label: '把鞭子交给对方（気質 +1）' },
        ];
        for (const o of ORDERS) {
          list.push({ id: 'order' + o.v, v: o.v,
            label: `别行动时：${o.label}${cur === o.v ? '（当前）' : ''}` });
        }
        list.push({ id: 'end', label: '结束' });
        return list;
      };
      const render = () => {
        const items = build();
        const temper = ally.get(C.TEMPER) | 0;
        const html = '<div class="ci-sec">◆ ' + esc(ally.name) + ' 的管教</div>'
          + `<div class="pui-kv"><span>気質</span><b>${temper}</b></div>`
          + `<div class="pui-kv"><span>幸福度</span><b>${C.happiness(ally)} / ${C.HAPPY_MAX}</b></div>`
          + items.map((o, i) => `<div class="pui-row" data-i="${i}">`
            + `<span class="pui-name">${esc(o.label)}</span></div>`).join('')
          + '<div class="pui-note">禁止拾い食い后，同伴不会吃掉地上的食物；'
          + '禁止アイテム拾い后，同伴不再捡起地上的无主物品。</div>';
        this.rows = items;
        this.open('tamer', `${ally.name} — 調教鞭`, html,
          { hint: '↑↓ 选择　Enter 确定　Esc 关闭' });
        const doIt = (i) => {
          const it = items[i];
          if (!it) return;
          if (it.id === 'end') { this.close(); return; }
          if (it.id === 'eat') {
            Elona.Status.cbitmod(ally, 1033, CB(1033) ? 0 : 1);
            this.pushMessage(`拾い食いを${CB(1033) ? '禁止' : '許可'}した。`);
            render();
            return;
          }
          if (it.id === 'pick') {
            Elona.Status.cbitmod(ally, 1032, CB(1032) ? 0 : 1);
            this.pushMessage(`アイテム拾いを${CB(1032) ? '禁止' : '許可'}した。`);
            render();
            return;
          }
          if (it.id === 'tone') {                       // 355746-355768
            let n = (ally.get(18) | 0) + 1;
            if (n >= 7) {
              n = 0;
              ally.set(188, (ally.get(188) | 0) === 1 ? 2 : 1);
            }
            ally.set(18, n);
            this.pushMessage(`说话方式变成了「${tone()}」。`);
            render();
            return;
          }
          if (it.id === 'whip') {
            // 355822-355828：気質 -1（0 时变 -1，下限 -10）
            let t = (ally.get(C.TEMPER) | 0) - 1;
            if (t === 0) t = -1;
            if (t < -10) t = -10;
            ally.set(C.TEMPER, t);
            this.pushMessage('你挥下了鞭子。');
            render();
            return;
          }
          if (it.id === 'handover') {                   // 355649-355690
            let t = (ally.get(C.TEMPER) | 0) + 1;
            const hasWhip = (g.groundItems || []).some((x) => x && (x.id | 0) === 864
              && (x.f[0] | 0) > 0 && (x.f[5] | 0) === (ally.x | 0) && (x.f[6] | 0) === (ally.y | 0));
            if (hasWhip) t += 1;
            if (t > 10) t = 10;
            ally.set(C.TEMPER, t);
            this.pushMessage('你把鞭子交给了对方。');
            render();
            return;
          }
          if (it.id.indexOf('order') === 0) {           // 355631-355648
            if ((ally.skill(169) | 0) < 150) {
              this.pushMessage('需要更高的調教等级……');
              return;
            }
            ally.set(ORDER, it.v | 0);
            this.pushMessage(`指示：${ORDERS.find((o) => o.v === it.v).label}。`);
            render();
          }
        };
        this.onPick = (row) => doIt(items.indexOf(row));
      };
      render();
    },

    /**
     * 0-DH：一緒に食事の食材選び（源码 `var_486 = 23, 17` 的食物选择窗）。
     *   只列背包里的食物（`refitem(id,5) == 57000`），选中后两人分食一份。
     */
    openMealSelect(g, ally) {
      const inv = (g.player.inv || []).filter((it) => it && (it.f[0] | 0) > 0
        && Elona.ItemDB && Elona.ItemDB.ref(it.id, 5) === 57000);
      if (!inv.length) {
        if (Elona.UI && Elona.UI.pushMessage) Elona.UI.pushMessage('背包里没有食物。');
        return;
      }
      const rows = inv.slice(0, 16);
      const html = '<div class="ci-sec">◆ 和 ' + esc(ally.name) + ' 一起吃什么？</div>'
        + rows.map((it, i) => `<div class="pui-row" data-i="${i}">`
          + `<span class="pui-key">${'abcdefghijklmnop'[i]}</span>`
          + `<span class="pui-name">${esc(Elona.ItemDB.name(it.id))}</span>`
          + `<span class="pui-dim">x${it.f[0] | 0}</span></div>`).join('')
        + '<div class="pui-note">两人分食一份：满腹度增加量减半，食物技能经验合计 200%。</div>';
      this.rows = rows;
      this.open('meal-select', '一緒に食事', html, { hint: 'a~p 选择　Esc 关闭' });
      const pick = (i) => {
        const it = rows[i];
        if (!it) return;
        this.close();
        const r = g.startShareMeal(g, ally, it);
        if (!r.ok && Elona.UI && Elona.UI.pushMessage) {
          Elona.UI.pushMessage(r.message || '吃不下。');
        }
      };
      this.onPick = (row) => pick(rows.indexOf(row));
      this.onKeyFn = (e) => {
        const i = 'abcdefghijklmnop'.indexOf((e.key || '').toLowerCase());
        if (i >= 0 && i < rows.length) { pick(i); return true; }
        return false;
      };
    },

    /**
     * 0-EN：进化道具对「正在骑乘的同伴」使用 → 骑乘者 / 坐骑 二选一。
     *   源码 360681-360703：
     *     `if ( var_58(168, var_244) != 0 )`（168 = 坐骑槽号）
     *     `txtselecttc 2` 列两行 → `if ( var_444 == 1 ) var_244 = var_58(167, var_244)`
     *   即第 2 项选「坐骑」（167 是骑乘者持有的坐骑槽号）；`stat == 0` 时整次使用中止。
     */
    openEvolveRiding(g, idx, rider, mount) {
      if (!rider) return;
      const rows = [{ id: 'rider', label: rider.name, c: rider }];
      if (mount) rows.push({ id: 'mount', label: mount.name, c: mount });
      const html = '<div class="ci-sec">◆ 要进化哪一个？</div>'
        + rows.map((r, i) => `<div class="pui-row" data-i="${i}">`
          + `<span class="pui-key">${'ab'[i]}</span>`
          + `<span class="pui-name">${esc(r.label)}</span>`
          + `<span class="pui-dim">${r.id === 'rider' ? '骑乘者' : '坐骑'}</span></div>`).join('');
      this.rows = rows;
      this.open('evolve-pick', '进化', html, { hint: 'a/b 选择　Esc 关闭' });
      const pick = (i) => {
        const r = rows[i];
        this.close();
        if (!r) return;
        // idxOrItem 既可能是背包下标，也可能是脚下物品实例（t 窗口的地面列表）
        const res = (typeof idx === 'number' && idx >= 0)
          ? g.useItem(idx, 0, { target: r.c })
          : g.useGroundItem(idx, { target: r.c });
        const say = (t) => { if (t && Elona.UI && Elona.UI.pushMessage) Elona.UI.pushMessage(t); };
        if (res && res.message) say(res.message);
        for (const m of ((res && res.messages) || [])) say(m);
      };
      this.onPick = (row) => pick(rows.indexOf(row));
      this.onKeyFn = (e) => {
        const i = 'ab'.indexOf(e.key);
        if (i >= 0) { pick(i); return true; }
        return false;
      };
    },

    /**
     * 同伴列表（待機 / 呼び出し / 复活 / 队伍编成共用）—— 源码 284100-284160 的
     * 「誰を呼び戻す？」窗口。
     * @param {object[]} list 可选同伴
     * @param {function} onPick 收到 (chara) 回调
     */
    /**
     * @param {Function} [extra] 每行右侧的附加列（284443 的「獲得部位/技能」列）
     */
    openAllySelect(g, title, list, onPick, hint, extra) {
      const C = Elona.Companion;
      const stateOf = (c) => {
        const st = c.get(0) | 0;
        if (st === 1) return '在场';
        if (st === 6) return '死亡';
        if (st === 7) return '待命中';
        return '—';
      };
      const html = '<div class="ci-sec">◆ ' + esc(title) + '</div>'
        + list.map((c, i) => {
          const tail = extra ? String(extra(c) || '') : '';
          return `<div class="pui-row" data-i="${i}">`
            + `<span class="pui-key">${'abcdefghijklmnop'[i] || ''}</span>`
            + `<span class="pui-name">${esc(c.name)}</span>`
            + `<span class="pui-dim">Lv${c.get(38) | 0}　${stateOf(c)}`
            + (C ? `　亲和 ${c.get(17) | 0}／服从 ${c.get(169) | 0}` : '')
            + (tail ? `　<b>${esc(tail)}</b>` : '') + '</span></div>';
        }).join('');
      this.rows = list;
      this.open('ally-select', title, html, { hint: hint || 'a~p 选择　Esc 关闭' });
      const pick = (i) => {
        const c = list[i];
        if (!c) return;
        this.close();
        if (onPick) onPick(c);
      };
      this.onPick = (row) => pick(list.indexOf(row));
      this.onKeyFn = (e) => {
        const i = 'abcdefghijklmnop'.indexOf(e.key);
        if (i >= 0) { pick(i); return true; }
        return false;
      };
    },

    /**
     * 能力複合機（684，效果 32，364518-364670）：基因合成。
     *   原版流程：素体 → 供体 → y/n 确认 → 移植部位/技能/等级 → 供体消失 → 素体的人物卡。
     * @param {object} g
     * @param {object} it 能力複合機（工具，不消耗）
     */
    openGeneMachine(g, it) {
      const GM = Elona.GeneMachine;
      const C = Elona.Companion;
      if (!GM || !C) return;
      // 284033-284040：var_1790==5 只列 var_58(0)==1（在场）的同伴
      const all = C.allies(g).filter((c) => c && (c.index | 0) !== 0 && (c.get(0) | 0) === 1);
      if (all.length < 2) {
        if (Elona.UI) Elona.UI.pushMessage('至少需要两名在场的同伴才能进行基因合成。');
        return;
      }
      const skName = (id) => {
        const s = (Elona.NPC && Elona.NPC.skillName) ? Elona.NPC.skillName(id) : '';
        return (s && !/^skill \d+$/.test(s)) ? s : String(id);
      };
      if (Elona.UI) Elona.UI.pushMessage('首先是素体……要选择作为素体的同伴。');
      this.openAllySelect(g, '选择作为素体的同伴', all, (recip) => {
        const rest = all.filter((c) => c !== recip);
        if (Elona.UI) Elona.UI.pushMessage('接着是被提取基因的同伴。这个同伴在合成后会永久消失。');
        // 284271-284280 / 284440-284465：供体列表右侧显示「獲得部位/技能」预览
        const previewOf = (donor) => {
          const pv = GM.preview(g, recip, donor);
          const sk = pv.skills.length ? pv.skills.map(skName).join('、') : '无';
          return `${pv.part ? GM.PART_NAME[pv.part] : '无'}／${sk}`;
        };
        this.openAllySelect(g, `要把谁的基因合成给${recip.name}？`, rest, (donor) => {
          const pre = GM.check(g, recip, donor);
          if (!pre.ok) {
            if (Elona.UI) Elona.UI.pushMessage(pre.message);
            return;
          }
          const pv = GM.preview(g, recip, donor);
          const note = `部位：${pv.part ? GM.PART_NAME[pv.part] : '无'}　`
            + `技能：${pv.skills.length ? pv.skills.map(skName).join('、') : '无'}`;
          this.openConfirm(
            `真的要把${donor.name}（Lv${donor.get(38) | 0}）的能力合成给${recip.name}（Lv${recip.get(38) | 0}）吗？`
            + `\n${note}\n※ ${donor.name} 会永久消失，背包里的物品也会丢失。`,
            (yes) => {
              if (!yes) return;
              const r = GM.synthesize(g, recip, donor, { part: pv.part, skills: pv.skills });
              for (const m of r.messages) {
                if (Elona.UI) Elona.UI.pushMessage(m);
              }
              if (r.ok) {
                if (g.endTurn) g.endTurn();
                // 364660：合成后显示素体的人物卡（*label_2784）
                this.openCharaInfo(g, recip);
              }
            },
            { title: '基因合成' },
          );
        }, 'a~p 选择　Esc 关闭', previewOf);
      }, 'a~p 选择　Esc 关闭');
      void it;
    },

    /** 0-DG：同伴的互动菜单（i 干涉的入口之一） */
    openCompanionMenu(g, c) {
      const C = Elona.Companion;
      if (!C || !c) return;
      const st = c.get(0) | 0;
      const items = [];
      if (st === 1) items.push({ id: 'wait', label: '在这里待命' });
      if (st === 7) items.push({ id: 'call', label: '叫回身边' });
      if (st === 1) items.push({ id: 'tactical', label: '战术指示（战斗模式）' });
      // 0-DH：タッグ（组合）—— 编成（194040）/ 解散（194057）
      if (C.tagPartner(c)) {
        const pt = g.charas[C.tagPartner(c)];
        items.push({ id: 'tag-end', label: `解散搭档（与 ${pt ? pt.name : '?'}）` });
      } else if (st === 1) {
        items.push({ id: 'tag-begin', label: '收某人做搭档（自己掌握移动）' });
      }
      items.push({ id: 'info', label: '查看状态' });
      // 289885-289949（var_400 == 37）：大事な仲間 —— 基因合成 / 出售 / 解雇都会跳过
      const isPrecious = !!(Elona.Status && Elona.Status.cbit && Elona.Status.cbit(c, 1053) === 1);
      items.push({
        id: 'precious',
        label: isPrecious ? '解除「重要的同伴」' : '指定为「重要的同伴」',
      });
      const html = '<div class="ci-sec">◆ ' + esc(c.name) + '</div>'
        + `<div class="pui-kv"><span>等级</span><b>${c.get(38) | 0}</b></div>`
        + `<div class="pui-kv"><span>状态</span><b>${st === 1 ? '在场' : (st === 6 ? '死亡' : (st === 7 ? '待命' : '—'))}</b></div>`
        + `<div class="pui-kv"><span>亲和</span><b>${c.get(17) | 0}（${(Elona.Relation && Elona.Relation.romanceStage) ? Elona.Relation.romanceStage(c.get(17) | 0).jp : ''}）</b></div>`
        + `<div class="pui-kv"><span>服从</span><b>${c.get(169) | 0}</b></div>`
        + `<div class="pui-kv"><span>幸福度</span><b>${C.happiness(c)} / ${C.HAPPY_MAX}</b></div>`
        + `<div class="pui-kv"><span>戰鬥模式</span><b>${C.modeName(C.modeOf(c))}</b></div>`
        + `<div class="pui-kv"><span>搭档</span><b>${(() => {
          // 0-Y0：搭档可以是玩家（索引 0），旧的 tagPartner 会把它误判成「没有搭档」
          const pi = C.tagPartnerIndex ? C.tagPartnerIndex(c) : (C.tagPartner(c) || -1);
          const pt = (pi >= 0 && g.charas) ? g.charas[pi] : null;
          if (!pt) return '—';
          const role = (c.get(C.TAG_ROLE) | 0) === 1 ? '追随' : 'ベース';
          return `${pt.name}（${role}）`;
        })()}</b></div>`
        + items.map((it, i) => `<div class="pui-row" data-i="${i}"><span class="pui-key">${'abcdefgh'[i]}</span>`
          + `<span class="pui-name">${esc(it.label)}</span></div>`).join('');
      this.rows = items;
      this.open('companion', c.name, html, { hint: 'a~f 选择　Esc 关闭' });
      const pick = (i) => {
        const it = items[i];
        if (!it) return;
        if (it.id === 'wait') { this.close(); C.wait(g, c); return; }
        if (it.id === 'call') { this.close(); C.call(g, c); return; }
        if (it.id === 'tactical') { this.openTactical(g, c); return; }
        if (it.id === 'tag-end') {
          const r = C.tagEnd(g, c);
          if (Elona.UI && Elona.UI.pushMessage) Elona.UI.pushMessage(r.message);
          this.close();
          return;
        }
        if (it.id === 'tag-begin') {
          const cand = C.tagCandidates(g, c);
          if (!cand.length) {
            if (Elona.UI && Elona.UI.pushMessage) Elona.UI.pushMessage('没有可以收为搭档的同伴。');
            return;
          }
          this.openAllySelect(g, `和${c.name}组成搭档的是？`, cand, (t) => {
            const r = C.tagBegin(g, c, t);
            if (Elona.UI && Elona.UI.pushMessage) Elona.UI.pushMessage(r.message);
          }, 'a~p 选择　Esc 关闭');
          return;
        }
        if (it.id === 'precious') {
          // 289885-289949：置位/清位 cbit(1053)，按亲和度给一句反应
          const S = Elona.Status;
          const aff = c.get(17) | 0;
          const on = !(S && S.cbit && S.cbit(c, 1053) === 1);
          if (S && S.cbitmod) S.cbitmod(c, 1053, on);
          if (Elona.UI && Elona.UI.pushMessage) {
            if (on) {
              Elona.UI.pushMessage(aff >= 150 ? `${c.name}理所当然地挺起了胸膛。`
                : aff >= 100 ? `${c.name}有点不好意思。`
                  : aff >= 0 ? `${c.name}有点吃惊。` : `${c.name}嫌恶地咂了咂嘴。`);
            } else {
              Elona.UI.pushMessage(aff >= 150 ? `${c.name}有点绝望……。`
                : aff >= 100 ? `${c.name}在想着什么……。`
                  : aff >= 0 ? `${c.name}在害怕……。` : `${c.name}朝地上吐了口唾沫。`);
            }
          }
          this.close();
          return;
        }
        this.close();
      };
      this.onPick = (row) => pick(items.indexOf(row));
      this.onKeyFn = (e) => {
        const i = 'abcdefgh'.indexOf(e.key);
        if (i >= 0) { pick(i); return true; }
        return false;
      };
    },

    /**
     * 0-FO：家畜干涉菜单（289600-289616 / 415317-415328）。
     * 原版在按 i 选到 cbit 960 的家畜时把「带出来 / 挖残骸」等塞进同一张菜单，
     * 这里单独成窗，并把梳理、榨奶、喂食也一起放进来。
     */
    openLivestockMenu(g, c) {
      const R = Elona.Ranch;
      if (!R || !c) return;
      const items = [
        { id: 'brush', label: '梳理（爱抚之手 701 + 大型ブラシ）' },
        { id: 'milk', label: '榨奶（紧抱 710）' },
        { id: 'feed', label: '喂家畜饲料（1071）' },
        { id: 'milkfeed', label: '喂奶（574，提升成长度）' },
      ].concat(R.interactMenu(g, c));
      const gene = R.geneText(c);
      const S = (n) => c.get(n) | 0;
      const findInv = (id) => (g.player && Array.isArray(g.player.inv))
        ? g.player.inv.find((x) => x && (x.f[0] | 0) > 0 && (x.f[3] | 0) === id) : null;
      const html = '<div class="ci-sec">◆ ' + esc(c.name || '家畜') + '</div>'
        + `<div class="pui-kv"><span>家畜特性</span><b>${esc(gene.texts.length ? gene.texts.join('；') : '无')}</b></div>`
        + `<div class="pui-kv"><span>皮肉 / 蛋奶</span><b>${gene.a} / ${gene.b}</b></div>`
        + `<div class="pui-kv"><span>梳理计数</span><b>${S(177)} / 5</b></div>`
        + `<div class="pui-kv"><span>成长度</span><b>${S(59)}</b></div>`
        + `<div class="pui-kv"><span>満腹度 / 体重</span><b>${S(22)} / ${S(20)}kg</b></div>`
        + `<div class="pui-kv"><span>生病计数</span><b>${S(261)}</b></div>`
        + items.map((it, i) => `<div class="pui-row" data-i="${i}"><span class="pui-key">${'abcdefghijklmnop'[i] || '·'}</span>`
          + `<span class="pui-name">${esc(it.label)}</span></div>`).join('');
      this.rows = items;
      this.open('livestock', c.name || '家畜', html, { hint: 'a~p 选择　Esc 关闭' });
      const show = (r) => {
        if (r && r.message && Elona.UI && Elona.UI.pushMessage) Elona.UI.pushMessage(r.message);
        else if (r && r.reason && Elona.UI && Elona.UI.pushMessage) Elona.UI.pushMessage(`没能完成：${r.reason}`);
      };
      const pick = (i) => {
        const it = items[i];
        if (!it) return;
        let r = null;
        if (it.id === 'brush') r = R.brush(g, g.player, c);
        else if (it.id === 'milk') r = R.milk(g, g.player, c);
        else if (it.id === 'feed') r = R.giveItem(g, c, findInv(1071));
        else if (it.id === 'milkfeed') r = R.giveItem(g, c, findInv(574));
        else r = R.runInteract(g, c, it.id);
        show(r);
        this.close();
      };
      this.onPick = (row) => pick(items.indexOf(row));
      this.onKeyFn = (e) => {
        const i = 'abcdefghijklmnop'.indexOf(e.key);
        if (i >= 0 && i < items.length) { pick(i); return true; }
        return false;
      };
    },

    /**
     * 0-FP / 0-ZB2：自营店收款机（源码 233234-233361 的地产菜单）。
     * 由店铺里的レジスター 562 触发。原版把「家の模様替え」等地产通用选项与
     * 店铺专属选项放在同一个 `*label_2435` 菜单里；此前网页版只列了 8 项，
     * 其中「标记样本柜台 / 去除营业天赋 / 刷新持金」还是源码里没有的自定义项。
     * 现在按源码条件逐项列出，并复用 Home / ShopSale / ShopManage 的既有实现。
     */
    openShopRegister(g, siteId) {
      const M = Elona.ShopManage;
      if (!M) return;
      const cur = (Elona.Property && Elona.Property.currentSite)
        ? Elona.Property.currentSite(g) : null;
      const id = (siteId | 0) || (cur ? (cur.id | 0) : 0);
      const say = (m) => { if (m && Elona.UI && Elona.UI.pushMessage) Elona.UI.pushMessage(m); };
      if (!id) { say('这里不是自家店铺。'); return; }
      const st = M.status(g, id);
      if (!st.ok) { say('这里不是自家店铺。'); return; }
      const mapId = g.getV65 ? (g.getV65(20) | 0) : 0;
      const hasWorker = !!Elona.ShopSale.workerOf(g, id);
      const canTrain = hasWorker && st.trainingCost !== null && st.trainingCost !== 1000000;

      // 源码 233234-233361：顺序与条件完全按 var_132(16)==102 的分支。
      const items = [
        { id: 'travel', label: '整理并分享旅行经验' },                        // 27 旅経験の整理・共有
        { id: 'assign', label: '任命店主' },                                  // 4  仲間に店主を頼む
        // 5 店を拡張：var_126(18) < 400 才出现
        ...(st.extendReady ? [{ id: 'extend', label: `扩张店铺（${st.extendCost} GP）` }] : []),
        { id: 'type', label: '店铺类型变更' },                                // 11 店の種類変更
        ...(canTrain ? [{ id: 'train', label: `训练店主（青铜币 ${st.trainingCost} 枚）` }] : []),
        ...(hasWorker ? [{ id: 'feat', label: '获取营业天赋' }] : []),        // 13 営業フィート獲得
        { id: 'limit', label: '限制每日售出数' },                            // 14 1日の販売数を制限
        { id: 'design', label: '装修' },                                     // 0  家の模様替え
        { id: 'door', label: '改变门的样式' },                               // 7  生成される扉変更
        { id: 'tileset', label: '地砖组变更' },                              // 16 タイルグループ変更
        { id: 'exterior', label: '变更外观' },                               // 9  外装変更
        ...((mapId !== 7 && mapId !== 61) ? [{ id: 'name', label: '设施名称变更' }] : []), // 10
        { id: 'collect', label: '整理功能' },                                // 23 お片付け機能
        ...((mapId !== 7) ? [{ id: 'parttime', label: '招募打工者' }] : []),   // 15 バイトを募集する
      ];
      const changeText = st.changeReady
        ? '现在'
        : ((g.dateText ? g.dateText(st.changeUntil) : ('绝对小时 ' + st.changeUntil)));
      const html = '<div class="ci-sec">◆ 收款机 / ' + esc(st.worker || '没有店番') + '</div>'
        + `<div class="pui-kv"><span>经营种类</span><b>${esc(st.genreName)}</b></div>`
        + `<div class="pui-kv"><span>类型可更改</span><b>${esc(changeText)}</b></div>`
        + `<div class="pui-kv"><span>营业实绩 / 天赋</span><b>${st.sales} / ${st.feats}</b></div>`
        + `<div class="pui-kv"><span>已获天赋</span><b>${esc(st.ownedFeats.length ? st.ownedFeats.join('；') : '无')}</b></div>`
        + `<div class="pui-kv"><span>陈列上限</span><b>${st.capacity} 件</b></div>`
        + `<div class="pui-kv"><span>雅卡点数</span><b>${g.getV65 ? (g.getV65(661) | 0) : 0}</b></div>`
        + items.map((it, i) => `<div class="pui-row" data-i="${i}"><span class="pui-key">${'abcdefghijklmnop'[i] || '·'}</span>`
          + `<span class="pui-name">${esc(it.label)}</span></div>`).join('');
      this.rows = items;
      this.open('shop-register', '收款机', html, { hint: '字母键选择　Esc 关闭' });

      const snd = (n) => { if (g && g.playSnd) { try { g.playSnd(n); } catch (_) { /* 无声卡 */ } } };

      /** 通用二级字母菜单（源码 *label_2896，选完或 Esc 回到收款机主菜单） */
      const openSubMenu = (subId, title, note, opts, onChoose) => {
        const subRows = opts.map((o, idx) => ({ i: idx, value: o.value, label: o.label }));
        this.rows = subRows;
        this.open(subId, title, (note ? `<div class="pui-note">${esc(note)}</div>` : '')
          + subRows.map((row) => `<div class="pui-row" data-i="${row.i}"><span class="pui-key">${'abcdefghijklmnop'[row.i] || '·'}</span>`
            + `<span class="pui-name">${esc(row.label)}</span></div>`).join(''),
          { hint: '字母键选择　Esc 返回' });
        const finish = (row) => {
          this.onClose = null;
          onChoose(row ? row.value : 0);
        };
        this.onPick = (row) => finish(row);
        this.onKeyFn = (e) => {
          const k = 'abcdefghijklmnop'.indexOf(e.key);
          if (k >= 0 && k < subRows.length) { finish(subRows[k]); return true; }
          return false;
        };
        this.onClose = () => this.openShopRegister(g, id);
      };

      /** 233416-233518：把累积旅经验分配给队伍成员 */
      const shareTravel = () => {
        const S = Elona.Stats;
        let travel = g.getV65 ? (g.getV65(180) | 0) : 0;
        if (travel > 99999) travel = 99999;
        const sk = (c, n) => (c && typeof c.skill === 'function' ? (c.skill(n) | 0) : 0);
        const get = (c, n) => (c && typeof c.get === 'function' ? (c.get(n) | 0) : 0);
        const set = (c, n, v) => { if (c && typeof c.set === 'function') c.set(n, v); };
        let n = 0;
        const members = (Elona.Party && Elona.Party.members) ? Elona.Party.members(g) : (g.party || []);
        for (const c of members) {
          if (get(c, 0) !== 1) continue;
          const total = travel * 30 + sk(c, 182) * 30 + sk(c, 14) * 10;
          const diff = total - get(c, 180);
          if (diff < 900) continue;
          if (S && S.skillExp) S.skillExp(c, 182, c, Math.max(0, Math.min(2000, idiv(travel, 10) + 500)), 0, 0, g);
          for (let k = 100; k <= 111; k++) if (S && S.sorg && S.sorg(c, k)) S.skillExp(c, k, c, diff, 0, 0, g);
          for (let k = 150; k <= 190; k++) if (S && S.sorg && S.sorg(c, k)) S.skillExp(c, k, c, diff, 0, 0, g);
          for (let k = 300; k <= 301; k++) if (S && S.sorg && S.sorg(c, k)) S.skillExp(c, k, c, diff, 0, 0, g);
          set(c, 180, total);
          n++;
        }
        say(n ? `整理完毕，${n} 名同伴分享到了旅行经验。` : '同伴们没有从旅行中获得什么。');
      };

      /** 通用「选一名同伴」面板 */
      const pickAlly = (title, onPick) => {
        const members = (Elona.Party && Elona.Party.members) ? Elona.Party.members(g) : (g.party || []);
        if (!members.length) { say('现在没有可选择的同伴。'); this.openShopRegister(g, id); return; }
        const rows = members.map((c, idx) => ({
          i: idx, c,
          tag: ((c.get && (c.get(80) | 0) === id) ? ' [当前店主]' : ''),
        }));
        this.rows = rows;
        this.open('shop-ally', title, `<div class="pui-note">${esc(title)}</div>`
          + rows.map((r) => `<div class="pui-row" data-i="${r.i}"><span class="pui-key">${'abcdefghijklmnop'[r.i] || '·'}</span>`
            + `<span class="pui-name">${esc((r.c.name || '') + r.tag)}</span></div>`).join(''),
          { hint: '字母键选择　Esc 返回' });
        this.onPick = (row) => { this.onClose = null; onPick(row && row.c); this.openShopRegister(g, id); };
        this.onKeyFn = (e) => {
          const k = 'abcdefghijklmnop'.indexOf(e.key);
          if (k >= 0 && k < rows.length) { this.onClose = null; onPick(rows[k].c); this.openShopRegister(g, id); return true; }
          return false;
        };
        this.onClose = () => this.openShopRegister(g, id);
      };

      const pick = (i) => {
        const it = items[i];
        if (!it) return;
        const worker = Elona.ShopSale.workerOf(g, id);
        let r = null;
        switch (it.id) {
          case 'travel':
            this.close();
            this.openChoiceList('要整理并分享积累的旅行经验吗？',
              [{ text: '要', value: 1 }, { text: '不要', value: 0 }],
              (v) => { if (v === 1) shareTravel(); });
            return;
          case 'assign':
            this.close();
            pickAlly('任命谁为店主？', (c) => {
              if (!c) return;
              snd(20);
              if (c.get && (c.get(168) | 0) !== 0) {
                snd(27);
                say('需要先解散搭档。');
                return;
              }
              if (c.get && (c.get(80) | 0) === id) {
                if (Elona.Party && Elona.Party.freeAlly && Elona.Party.freeAlly(g) === 0) {
                  snd(27);
                  say('同伴已达最大数量，无法带走。');
                  return;
                }
                const rr = Elona.ShopSale.unassign(g, c);
                say((rr && rr.message) || `${c.name} 卸下了店主的职务。`);
              } else {
                const rr = Elona.ShopSale.assign(g, c, id);
                say(rr && rr.message);
              }
            });
            return;
          case 'extend': r = M.extend(g, id); break;
          case 'type': {
            // 234460-234513：先检查 360 小时冷却，再弹出 txtsetshop 8 二级菜单
            if (!st.changeReady) {
              snd(27);
              const when = g.dateText ? g.dateText(st.changeUntil) : ('绝对小时 ' + st.changeUntil);
              say(`下次可以更改类型是在 ${when}。`);
              this.openShopRegister(g, id);
              return;
            }
            this.close();
            openSubMenu('shop-type', '店铺类型变更', '要改成哪种店铺？', [
              { value: 0, label: '取消' },
              { value: 1, label: '万事屋（默认）' },
              { value: 2, label: '食品店（料理、食材专门）' },
              { value: 3, label: '魔法店（杖、魔法书、卷轴专门）' },
              { value: 4, label: '武具店（装备专门）' },
              { value: 5, label: '旅馆（宝箱、药水专门）' },
              { value: 6, label: '装饰家具店（装饰、家具、树木专门）' },
              { value: 7, label: '废品店（残骸、道具、垃圾专门）' },
            ], (v) => {
              if (v > 0) {
                const rr = M.changeType(g, id, v - 1);
                if (rr && rr.ok) snd(58);
                say(rr && rr.message);
              }
              this.openShopRegister(g, id);
            });
            return;
          }
          case 'train': r = M.train(g, id); if (r && r.ok) { snd(12); snd(61); } else snd(27); break;
          case 'feat': {
            // 234545-234648：先检查营业实绩门槛（120 / 360）与上限（2 个），再弹 txtsetshopfeat 6 二级菜单
            if (!worker) { snd(27); say('现在没有店番。'); this.openShopRegister(g, id); return; }
            if (st.feats >= 2) {
              snd(27);
              say('已经不能再获得更多营业天赋了。');
              this.openShopRegister(g, id);
              return;
            }
            if (st.feats === 0 && st.sales < 120) {
              snd(27);
              say('至少需要 120 点营业实绩……');
              this.openShopRegister(g, id);
              return;
            }
            if (st.feats === 1 && st.sales < 360) {
              snd(27);
              say('至少需要 360 点营业实绩……');
              this.openShopRegister(g, id);
              return;
            }
            this.close();
            openSubMenu('shop-feat', '获取营业天赋',
              `${st.worker} 根据营业积累的经验可以习得天赋！那是……`, [
                { value: 0, label: '取消' },
                { value: 1, label: '气度 [魅力 / 客持金上升]' },
                { value: 2, label: '审美眼 [以物易物汇率上升]' },
                { value: 3, label: '独自采购 [独自赚取增加]' },
                { value: 4, label: '提携力 [同行时买卖强化]' },
                { value: 5, label: '营业微笑 [获得魅惑攻击]' },
              ], (v) => {
                if (v === 0) {
                  say(`${st.worker} 扑了个空。`);
                } else {
                  const rr = M.grantFeat(g, id, v);
                  if (rr && rr.ok) snd(64);
                  else snd(27);
                  say(rr && rr.message);
                }
                this.openShopRegister(g, id);
              });
            return;
          }
          case 'limit': {
            // 234649-234666：弹出 txtsetshopkazu 4 二级菜单
            this.close();
            openSubMenu('shop-limit', '限制每日售出数', '要设定每日销售上限吗？', [
              { value: 0, label: '取消' },
              { value: 1, label: '无限制（默认）' },
              { value: 2, label: '1 日 15 品限定贩卖（交涉经验 +）' },
              { value: 3, label: '1 日 5 品限定贩卖（交涉经验 ++）' },
            ], (v) => {
              if (v > 0) {
                const rr = M.setSalesLimit(g, id, v - 1);
                if (rr && rr.ok) snd(58);
                say(rr && rr.message);
              }
              this.openShopRegister(g, id);
            });
            return;
          }
          case 'design':
            this.close();
            if (Elona.Home && Elona.Home.design) Elona.Home.design.start(g);
            say('单击左键铺砖（可按住拖动连铺），单击右键取砖，方向键移动屏幕，回车看地砖一览，Esc 退出。');
            return;
          case 'door':
            r = (Elona.Home && Elona.Home.cycleDoor) ? Elona.Home.cycleDoor(g) : null;
            if (r && r.ok) snd(58);
            break;
          case 'tileset':
            r = (Elona.Home && Elona.Home.cycleTileset) ? Elona.Home.cycleTileset(g) : null;
            if (r && r.ok) {
              snd(58);
              if (Elona.reloadTilesetSheet && g.map) Elona.reloadTilesetSheet(g.map.tileset);
            }
            break;
          case 'exterior':
            this.close();
            this.openTextInput('外装変更', '', (v) => {
              if (v === null) { this.openShopRegister(g, id); return; }
              let chip = parseInt(String(v).trim(), 10);
              if (!Number.isFinite(chip)) chip = 0;
              const rr = (Elona.Home && Elona.Home.setExterior) ? Elona.Home.setExterior(g, chip) : null;
              say(rr && rr.message);
              this.openShopRegister(g, id);
            }, { note: '请输入 1〜33（0 = 恢复默认外观）。' });
            return;
          case 'name':
            this.close();
            this.openTextInput('设施名称变更', '', (v) => {
              const name = v === null ? '' : String(v).trim();
              if (!name) { say('你改变了主意。'); }
              else {
                const site = (Elona.Property && Elona.Property.siteOf) ? Elona.Property.siteOf(g, id) : null;
                if (site) {
                  site.nameJp = name; site.name = name;
                  if (site.fields) site.fields[29] = 9999;       // var_132(29,map)=9999
                }
                say(`这座设施改名为「${name}」。`);
              }
              this.openShopRegister(g, id);
            }, { note: '留空或取消 = 不改名。' });
            return;
          case 'collect':
            r = (Elona.Home && Elona.Home.collectAll) ? Elona.Home.collectAll(g) : null;
            if (r && r.count) g.endTurn();
            break;
          case 'parttime': {
            const now = g.nowHours ? (g.nowHours() | 0) : 0;
            if (now < (g.partTimeUntil | 0)) {
              say('应聘者要过一段时间才会再来。');
              this.close(); return;
            }
            const rec = (Elona.Home && Elona.Home.recruit) ? Elona.Home.recruit(g) : null;
            if (!rec || !rec.ok) { say(rec && rec.message); this.close(); return; }
            for (const cand of rec.candidates || []) {
              if (!cand || !cand.chara) continue;
              cand.chara.set(150, 26);                          // var_58(150)=26（打工）
              cand.chara.set(9, 0);
              cand.chara.name = '打工的' + (cand.chara.name || '');
            }
            g.partTimeUntil = now + 240;                        // var_126(33)
            this.close();
            this.rows = rec.candidates.map((c, i) => ({ i, c }));
            this.open('shop-parttime', '招募打工者', `<div class="pui-note">${esc(rec.message || '谁要来应聘？')}</div>`
              + this.rows.map((row) => `<div class="pui-row" data-i="${row.i}"><span class="pui-name">${esc(row.c.chara.name || '')}</span>`
                + `<span class="pui-dim">${row.c.cost | 0} GP</span></div>`).join(''),
              { hint: '字母键选择　Esc 关闭' });
            this.onPick = (row) => {
              const rr = (Elona.Home && Elona.Home.hire) ? Elona.Home.hire(g, row && row.c) : null;
              say(rr && rr.message);
              this.openShopRegister(g, id);
            };
            this.onKeyFn = (e) => {
              const k = 'abcdefghijklmnop'.indexOf(e.key);
              if (k >= 0 && k < this.rows.length) { this.onPick(this.rows[k]); return true; }
              return false;
            };
            return;
          }
          default: r = { ok: false, reason: 'unknown' };
        }
        say(r && (r.message || (r.ok ? '完成。' : ('没能完成：' + r.reason))));
        this.close();
      };
      this.onPick = (row) => pick(items.indexOf(row));
      this.onKeyFn = (e) => {
        const i = 'abcdefghijklmnop'.indexOf(e.key);
        if (i >= 0 && i < items.length) { pick(i); return true; }
        return false;
      };
    },

    /** 键位设置：列出所有动作，Enter 后按新键 */
    openKeybinds() {
      const K = Elona.Keys;
      this.rows = K.ACTIONS.filter((a) => a.keys || a.special !== 'move').map((a) => a);
      const html = '<div class="pui-note">选择一项后按任意键完成绑定；Esc 取消。</div>'
        + this.rows.map((a, i) => `<div class="pui-row" data-i="${i}">`
          + `<span class="pui-key">${esc((K.bindings[a.id] || []).map((k) => (k === ' ' ? 'Space' : k)).join(' / ') || '—')}</span>`
          + `<span class="pui-name">${esc(a.label)}</span>`
          + `<span class="pui-dim">${esc(a.origin || '')}</span></div>`).join('');
      this.open('keybind', '键位设置', html, {
        wide: true, hint: 'Enter 开始录入　Esc 返回',
        onPick: (a) => {
          this.keyCapture = a.id;
          const el = this.root.querySelector('#pui-hint');
          if (el) el.textContent = `请按下「${a.label}」的新按键…（Esc 取消）`;
        },
      });
    },
  };

  // ======================================================================
  // 赌场 21 点（ブラックジャック）—— *label_2601 / *label_2602（271573-271997）
  //
  //   入口：348849-348852 —— 使用 312 パチスロマシーン / 313 カジノテーブル /
  //         314 スロットマシーン / 315 ダーツ 任意一件 → `var_2064 = 1` →
  //         *label_2589 → 与庄家对话 → *label_2601。
  //   流程：入场（首访送 10 枚）→ 下注 1/5/10/20 → 一「场」只扣一次筹码 →
  //         赢/平免费续局，输掉结束并结算景品 → 回到下注菜单 → 离开时消耗回合。
  //   规则与结算全部在 core/gamble.js，这里只负责显示与按键。
  //
  //   牌桌画面照源码 *label_2602 的 layout（271676-271700）：
  //     · 背景 `var_2061 = "bg14"`（270924 picload bg14.bmp 铺满画面）
  //     · 两组手牌牌位 cardplayeradd 0, 220, 124 / 1, 220, 240，每列 88px，5 列
  //     · 左下牌堆 var_603/var_604 = 60/160，最多叠 7 张并显示「X n」
  //     · 「親」「あなた」标签是 pos 152,154 / 152,270 的 mes
  //     · 卡面/卡背/牌座来自 interface.bmp（showcard2 25542-25614）：
  //         卡面 gcopy 3, 672,216,64,96 ／ 卡背 736,216,64,96 ／ 牌座 528,216,80,112
  // ======================================================================
  const CASINO_SHEET = { img: null, state: 0, wait: [] };

  /** interface.bmp 只加载一次；未就绪时排队回调 */
  function withCasinoSheet(cb) {
    if (CASINO_SHEET.state === 2) { try { cb(CASINO_SHEET.img); } catch (e) { /* ignore */ } return; }
    CASINO_SHEET.wait.push(cb);
    if (CASINO_SHEET.state === 1) return;
    CASINO_SHEET.state = 1;
    const im = new Image();
    CASINO_SHEET.img = im;
    im.onload = () => {
      CASINO_SHEET.state = 2;
      const q = CASINO_SHEET.wait.slice();
      CASINO_SHEET.wait.length = 0;
      for (const f of q) { try { f(im); } catch (e) { /* ignore */ } }
    };
    im.onerror = () => { CASINO_SHEET.state = 0; CASINO_SHEET.wait.length = 0; };
    im.src = 'assets/graphic/interface.bmp';
  }

  /** 花色配色（showcard2 的 var_610）：♠蓝 ♥红 ♦白 ♣绿 */
  const CASINO_SUIT_COLOR = ['#8c8cff', '#ff8c8c', '#f0f0f0', '#8cff8c'];
  const CASINO_SUIT_MARK = ['\u2660', '\u2665', '\u2666', '\u2663'];

  function casinoRankText(val) {
    return val === 1 ? 'A' : val === 11 ? 'J' : val === 12 ? 'Q' : val === 13 ? 'K' : String(val);
  }

  /** 画一张牌（card = 0..51，-1 表示暗牌） */
  function paintCasinoCard(ctx, img, x, y, card) {
    ctx.drawImage(img, 528, 216, 80, 112, x - 8, y - 8, 80, 112);      // 牌座
    if (card < 0) { ctx.drawImage(img, 736, 216, 64, 96, x, y, 64, 96); return; }  // 卡背
    ctx.drawImage(img, 672, 216, 64, 96, x, y, 64, 96);                 // 卡面
    const Gm = Elona.Gamble;
    const val = Gm.cardValue(card) | 0;
    const suit = Gm.cardSuit(card) | 0;
    const col = CASINO_SUIT_COLOR[suit] || '#f0f0f0';
    const text = casinoRankText(val);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `bold ${text.length > 1 ? 30 : 36}px "Times New Roman", "Songti SC", serif`;
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#0a0a0a';
    ctx.strokeText(text, x + 32, y + 40);
    ctx.fillStyle = col;
    ctx.fillText(text, x + 32, y + 40);
    ctx.font = '15px serif';
    ctx.lineWidth = 3;
    ctx.strokeText(CASINO_SUIT_MARK[suit] || '', x + 32, y + 68);
    ctx.fillText(CASINO_SUIT_MARK[suit] || '', x + 32, y + 68);
  }

  /** 绘制整个牌桌（逻辑坐标 680×330，CSS 缩放到面板宽度） */
  function paintCasinoTable(cv, img, v) {
    const ctx = cv.getContext && cv.getContext('2d');
    if (!ctx) return;
    const W = cv.width | 0, H = cv.height | 0;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(8,7,5,0.16)';          // 压暗 bg14，让牌面更清楚
    ctx.fillRect(0, 0, W, H);

    const CARD_GAP = 104, X0 = 152, Y_DEALER = 14, Y_PLAYER = 142, COLS = 5;

    // 牌座（showcardholder 25692-25706）：5 列 × 2 行
    for (let r = 0; r < 2; r++) {
      const y = r ? Y_PLAYER : Y_DEALER;
      for (let c = 0; c < COLS; c++) {
        ctx.drawImage(img, 528, 216, 80, 112, X0 + c * CARD_GAP - 8, y - 8, 80, 112);
      }
    }

    // 牌堆（showcardpile 25615-25633）：底面 + 最多 7 张叠放 + 「X n」
    const pileX = 24, pileY = 132;
    ctx.drawImage(img, 528, 216, 80, 112, pileX - 8, pileY - 8, 80, 112);
    const stack = Math.min(7, Math.max(0, v.remains | 0));
    for (let i = 1; i <= stack; i++) {
      ctx.drawImage(img, 736, 216, 64, 96, pileX - i * 1.5, pileY - i * 1.5, 64, 96);
    }
    ctx.font = 'bold 15px monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#0a0a0a';
    ctx.strokeText('X ' + (v.remains | 0), pileX + 6, pileY + 104);
    ctx.fillStyle = '#f0f0f0';
    ctx.fillText('X ' + (v.remains | 0), pileX + 6, pileY + 104);

    // 「親」「あなた」标签（271682-271686）
    ctx.font = 'bold 15px "Noto Sans CJK SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#0a0a0a';
    ctx.fillText('庄家', 105, Y_DEALER + 50);
    ctx.fillText('你', 105, Y_PLAYER + 50);
    ctx.fillStyle = '#e6dcc8';
    ctx.fillText('庄家', 104, Y_DEALER + 49);
    ctx.fillText('你', 104, Y_PLAYER + 49);

    // 手牌
    (v.dealerRaw || []).slice(0, COLS).forEach((c, i) => {
      paintCasinoCard(ctx, img, X0 + i * CARD_GAP, Y_DEALER, c | 0);
    });
    (v.playerRaw || []).slice(0, COLS).forEach((c, i) => {
      paintCasinoCard(ctx, img, X0 + i * CARD_GAP, Y_PLAYER, c | 0);
    });
  }

  /** 画布就绪后重绘当前这一局 */
  function refreshCasinoTable(root, g) {
    if (!root) return;
    const cv = root.querySelector('.cas-table');
    if (!cv) return;
    const Gm = Elona.Gamble;
    const v = Gm ? Gm.view(g) : null;
    if (!v) return;
    withCasinoSheet((img) => paintCasinoTable(cv, img, v));
  }

  Object.assign(P, {
    /**
     * 入场画面（*label_2601，271573-271605）：欢迎语 + 首访送 10 枚 + 「离开 / 二十一点」。
     * 原文（日文 → 中文）：
     *   カジノ《フォーチュンクッキー》へようこそ。
     *   You can bet the casino chips you have and play some games.
     *   Enjoy your stay.
     */
    openCasino(g) {
      const Gm = Elona.Gamble;
      if (!Gm) { pmsg('赌场模块未加载。'); return false; }
      const w = Gm.welcome(g);                       // 271582-271589
      const notes = [
        '欢迎来到赌场《幸运饼干》。',
        '可以用手里的筹码作赌注，玩玩游戏。',
        '请慢慢享受。',
      ];
      if (w.granted) {
        notes.push('');
        notes.push('看起来是第一次来呢。');
        notes.push(`本店赠送你 ${w.granted} 枚赌场筹码。`);
        notes.push(`获得了 ${w.granted} 枚赌场筹码！（合计：${w.chips} 枚）`);
      }
      const rows = [{ text: '离开赌场' }, { text: '二十一点' }, { text: '自动二十一点' }];
      const acts = [
        () => this.casinoExit(g),
        () => this.openCasinoBet(g),
        () => this.openCasinoAutoBet(g),
      ];
      this.casinoPanel(g, '赌场《幸运饼干》', notes, rows, acts,
        { hint: '↑↓ 选择　Enter 确定　a/b/c 快捷　Esc 离开赌场' });
      return true;
    },

    /**
     * 自动二十一点的下注画面：
     *   程序替玩家打完一整场（连胜就续局，输掉 / 出千被抓即结束），过程不显示。
     *   下注档位按用户要求只给 1 / 5 / 10。
     */
    openCasinoAutoBet(g) {
      const Gm = Elona.Gamble;
      if (!Gm) return;
      const chips = Gm.chips(g);
      const notes = [
        '自动二十一点：由店家代你叫牌，一直玩到这一场结束。',
        '对决过程不会逐局显示，只给出最终结果与景品。',
        '押下的筹码会照常扣除，景品掉落在你脚下。',
      ];
      if (chips <= 0) {                                 // 271624-271626
        notes.push('');
        notes.push('抱歉，你身上没有赌场筹码。');
      }
      notes.push('');
      notes.push(`赌场筹码剩余 ${chips} 枚`);
      const AUTO_BETS = [1, 5, 10];
      const rows = [{ text: '返回' }];
      const acts = [() => this.openCasino(g)];
      for (const b of AUTO_BETS) {
        if (chips < b) continue;
        rows.push({ text: `押上 ${b} 枚筹码` });
        acts.push(() => this.casinoAutoPlay(g, b));
      }
      this.casinoPanel(g, '赌场《幸运饼干》 — 自动二十一点', notes, rows, acts,
        { hint: '↑↓ 选择　Enter 确定　a/b/c 快捷　Esc 离开赌场' });
    },

    /** 自动对决：一次算完，只显示结果（core/gamble.js autoPlay） */
    casinoAutoPlay(g, bet) {
      const Gm = Elona.Gamble;
      const r = Gm.autoPlay(g, bet | 0);
      if (!r.ok) {
        pmsg(r.reason === 'no-chip' ? '筹码不够。' : '自动对决失败。');
        this.openCasinoAutoBet(g);
        return;
      }
      const lines = [];
      lines.push(`自动对决结束：共 ${r.rounds} 局，胜 ${r.wins} 场`
        + (r.caught ? '，出千被抓。' : '。'));
      if (r.prizes && r.prizes.length) {
        const names = r.prizes.map((it) => {
          try { return Elona.ItemDB && Elona.ItemDB.name ? Elona.ItemDB.name(it) : '物品'; }
          catch (e) { return '物品'; }
        });
        lines.push(`景品 Lv ${r.rewardLv}：${names.join('、')}`);
        lines.push('景品已经掉落在你脚下。');
      } else if (r.caught) {
        lines.push('出千被抓，这一场没有景品。（业值 -5）');
      } else if (r.wins > 0) {
        lines.push('地面放不下更多东西，景品散失了。');
      } else {
        lines.push('这一场没有胜场，没有景品。');
      }
      lines.push(`剩余筹码 ${r.chips} 枚。`);

      const rows = [{ text: '再来一场' }, { text: '返回赌场' }];
      const acts = [() => this.openCasinoAutoBet(g), () => this.openCasino(g)];
      this.casinoPanel(g, '自动二十一点 — 结果', lines, rows, acts,
        { hint: '↑↓ 选择　Enter 确定　a/b 快捷　Esc 离开赌场' });
    },

    /**
     * 下注画面（271620-271650）：
     *   ブラックジャックは、カードの合計を21に近づけるゲームです。
     *   J,Q,Kは10に、Aは1または11に数えられます。21を越えると負けです。
     *   では、賭けるチップを宣言してください。チップが多いほど、景品の質があがります。
     */
    openCasinoBet(g) {
      const Gm = Elona.Gamble;
      if (!Gm) return;
      const chips = Gm.chips(g);
      const notes = [
        '二十一点是把手里牌的点数尽量凑近 21 点的游戏。',
        'J、Q、K 都算 10 点，A 算 1 点或 11 点。超过 21 点就算输。',
        '那么，请宣告你要押下的筹码。押得越多，景品的品质越好。',
      ];
      if (chips <= 0) {                                 // 271624-271626
        notes.push('');
        notes.push('抱歉，你身上没有赌场筹码。');
      }
      notes.push('');
      notes.push(`赌场筹码剩余 ${chips} 枚`);
      const rows = [{ text: '不玩了', value: 0 }];
      const acts = [() => this.casinoExit(g)];
      for (const b of Gm.BETS) {
        if (chips < b) continue;
        rows.push({ text: `押上 ${b} 枚筹码`, value: b });
        acts.push(() => {
          const r = Gm.start(g, b | 0);
          if (!r.ok) {
            pmsg(r.reason === 'no-chip' ? '筹码不够。' : '下注失败。');
            this.openCasinoBet(g);
            return;
          }
          pmsg(`押上 ${b} 枚筹码。（剩余 ${Gm.chips(g)} 枚）`);   // 271663-271665
          this.openCasinoRound(g);
        });
      }
      this.casinoPanel(g, '赌场《幸运饼干》 — 二十一点', notes, rows, acts,
        { hint: '↑↓ 选择　Enter 确定　a/b 快捷　Esc 离开赌场' });
    },

    /**
     * 赌场通用画面：说明文字 + 选项（暗底，对应截图里的赌场窗口）。
     * @param {object} g
     * @param {string} title
     * @param {string[]} notes
     * @param {Array} rows
     * @param {Array<Function>} acts
     * @param {object} opts
     */
    casinoPanel(g, title, notes, rows, acts, opts) {
      const KEYS = 'abcdefgh';
      const body = rows.map((r, i) => `<div class="pui-row" data-i="${i}">`
        + `<span class="pui-key">${KEYS[i] || ''}</span>`
        + `<span class="pui-name">${esc(r.text)}</span></div>`).join('');
      const html = `<div class="cas-dialog">`
        + (notes || []).map((n) => `<div class="cas-p">${n ? esc(n) : '&nbsp;'}</div>`).join('')
        + `</div><div class="cas-acts">${body}</div>`;
      this.rows = rows;
      this.onClose = () => this.casinoExit(g);
      this.open('casino', title, html, {
        cls: 'casino-box',
        hint: (opts && opts.hint) || '↑↓ 选择　Enter 确定　Esc 离开赌场',
        onPick: (row) => {
          const i = this.rows ? this.rows.indexOf(row) : -1;
          this.onClose = null;
          if (i >= 0 && acts[i]) acts[i]();
          else if (opts && opts.reopen) opts.reopen();
        },
      });
      this.onKeyFn = (e) => {
        const k = String(e.key || '').toLowerCase();
        const i = KEYS.indexOf(k);
        if (i < 0 || i >= acts.length) return false;
        this.sel = i;
        this.renderSel();
        this.onClose = null;
        acts[i]();
        return true;
      };
    },

    /** 一局的界面：牌桌（interface.bmp 素材）+ 顶部状态 + 合计 + 行动 */
    openCasinoRound(g) {
      const Gm = Elona.Gamble;
      const v = Gm ? Gm.view(g) : null;
      if (!v) { this.openCasinoBet(g); return; }
      const p = g.player;
      const rows = [];
      const acts = [];
      const add = (text, fn) => { rows.push({ text }); acts.push(fn); };

      if (v.phase === 'player') {
        add('就这么定（开牌）', () => this.casinoStay(g));
        if (v.canHit) add(`再要一张（幸运 ${p.skill(19) | 0}）`, () => this.casinoHit(g));
        if (v.canCheat) add(`出千（器用 ${p.skill(12) | 0}）`, () => this.casinoCheat(g));
        if (v.canOut) add('让过（赌注 -1 枚）', () => this.casinoOut(g));
      } else if (v.result === 0) {
        add('唉……', () => this.casinoSettle(g));
      } else {
        add('进入下一局', () => this.casinoSettle(g));
      }

      // 顶部两行对应 var_1270(2)/(3)（271731-271734），外加筹码余量 var_1270(1)
      const stat = `<div class="cas-status">`
        + `<div class="cas-chip">赌场筹码剩余 <b>${v.chips | 0}</b> 枚</div>`
        + `<div class="cas-line">赌注筹码 <b>${v.bet | 0}</b> 枚　现在 <b>${v.wins | 0}</b> 连胜中</div>`
        + `<div class="cas-line">出千警戒 Lv<b>${v.alertLv || '—'}</b>　景品 Lv<b>${v.rewardLv | 0}</b></div>`
        + `</div>`;

      // 271706-271709：「あなたの合計はNです。」开牌后补一行庄家合计
      let total = `<div class="cas-total">你的合计是 <b>${v.playerScore | 0}</b> 点。`;
      if (v.phase !== 'player') total += `　庄家的合计是 <b>${v.dealerScore | 0}</b> 点。`;
      total += `</div>`;

      const KEYS = 'abcdefgh';
      const body = rows.map((r, i) => `<div class="pui-row" data-i="${i}">`
        + `<span class="pui-key">${KEYS[i] || ''}</span>`
        + `<span class="pui-name">${esc(r.text)}</span></div>`).join('');

      const html = stat
        + `<div class="cas-scene"><canvas class="cas-table" width="700" height="330"></canvas></div>`
        + total
        + `<div class="cas-acts">${body}</div>`;

      this.rows = rows;
      this.onClose = () => this.casinoExit(g);
      this.open('casino', '赌场《幸运饼干》 — ブラックジャック', html, {
        cls: 'casino-box',
        hint: '↑↓ 选择　Enter 确定　a/b/c 快捷　Esc 离开赌场',
        onPick: (row) => {
          const i = this.rows ? this.rows.indexOf(row) : -1;
          this.onClose = null;                     // 下一步自己接管，别触发退出
          if (i >= 0 && acts[i]) acts[i]();
          else this.openCasinoRound(g);
        },
      });
      // a/b/c 字母快捷（截图里的选项键位就是 a/b/c）
      this.onKeyFn = (e) => {
        const k = String(e.key || '').toLowerCase();
        const i = KEYS.indexOf(k);
        if (i < 0 || i >= acts.length) return false;
        this.sel = i;
        this.renderSel();
        this.onClose = null;
        acts[i]();
        return true;
      };
      refreshCasinoTable(this.root, g);
    },

    casinoHit(g) {
      const r = Elona.Gamble.hit(g);
      if (!r.ok) pmsg('现在不能要牌。');
      else {
        for (const b of (r.bad || [])) pmsg(`这张牌感觉不太妙……（${b} 换掉）`);   // 271790-271803
        pmsg(r.bust ? `补到 ${r.card}，合计 ${r.score} —— 超过 21 点了。`
          : `补到 ${r.card}，合计 ${r.score}。`);
      }
      this.openCasinoRound(g);
    },

    casinoStay(g) {
      const r = Elona.Gamble.stay(g);
      if (!r.ok) { this.openCasinoRound(g); return; }
      const res = r.result === 1 ? '你赢了！' : (r.result === 0 ? '你输了。' : '平局。');
      pmsg(`${res}（你 ${r.playerScore} / 庄家 ${r.dealerScore}）`);
      this.openCasinoRound(g);
    },

    casinoCheat(g) {
      const r = Elona.Gamble.cheat(g);
      if (!r.ok) { pmsg('现在不能出千。'); this.openCasinoRound(g); return; }
      if (r.caught) pmsg('出千被当场抓住了……（业值 -5，胜场清零，这一场没有景品）');
      else pmsg(`换了一张牌：${r.card}，合计 ${r.playerScore}。（警戒 Lv ${r.alertLv}）`);
      this.openCasinoRound(g);
    },

    casinoOut(g) {
      const r = Elona.Gamble.out(g);
      if (!r.ok) pmsg('赌注只剩 1 枚，不能再让了。');
      else pmsg(`你让过了这一把。（赌注降为 ${r.bet} 枚）`);
      this.openCasinoRound(g);
    },

    /**
     * 一场结束后的结算（271856-271960）：
     *   `if ( var_2076 > 0 )` —— 只有**这一场赢过**才发景品；
     *   输掉 / 出千被抓都会 break，wins 已清零，所以没有奖励。
     */
    casinoSettle(g) {
      const Gm = Elona.Gamble;
      const r = Gm.afterResult(g);
      if (!r.ok) { this.openCasinoRound(g); return; }
      if (!r.ended) { this.openCasinoRound(g); return; }
      const lv = Gm.rewardsLevel(g);
      if (r.prizes && r.prizes.length) {
        const names = r.prizes.map((it) => (Elona.ItemDB && Elona.ItemDB.name ? Elona.ItemDB.name(it) : '物品'));
        pmsg(`这一场结束。恭喜！景品 Lv ${lv}，获得：${names.join('、')}`);
      } else {
        pmsg('这一场结束了，没有拿到景品。');
      }
      this.openCasinoBet(g);                        // 271995: goto *label_2602
    },

    casinoExit(g) {
      this.onClose = null;
      this.close();
      pmsg('你离开了赌场。');
      // 源码用酒杯 / 赌桌后回到 `*label_4358`，消耗一个回合
      if (g && typeof g.endTurn === 'function') g.endTurn();
    },
  });

  Elona.Panels = P;
})(window);
