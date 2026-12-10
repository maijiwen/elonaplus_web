'use strict';
/**
 * 表现层 —— Canvas 2D 渲染
 *
 * 图块渲染规则【已确认】来自 cell_draw (start.hsp 行 33082)：
 *   gcopy <图块表>, tile%33*48, tile/33*48   → 每行 33 个图块，图块边长 48px
 *   图块表文件 = graphic/map{var_126(2)}.bmp
 * 视野内以玩家为中心绘制，超出边界的格子用 var_812（默认图块）填充。
 */
(function (global) {
  const Elona = global.Elona = global.Elona || {};

  const TILE = 48, COLS = 33;

  // ---- 界面布局常量（*label_2099，202948-202998，var_1257=1 的常规布局）----
  const UI_W = 800, UI_H = 600;
  const UI_LEFT = 136;              // var_204 / var_1256
  const UI_TOP = UI_H - 88;         // var_996 = 512（地图视口底边）
  const UI_BOTTOM = UI_H - 16;      // var_1258 = 584
  const MSG_TOP = UI_TOP;           // var_208 = 512
  const MSG_LINE_H = 15;            // var_207
  const MSG_LINES = 4;              // var_206 默认 4：消息区显示 4 行，新消息在底部
  const FONT_UI = (px) => px + 'px "Courier New", "Microsoft YaHei", "MS Gothic", "ＭＳ ゴシック", monospace';
  const FONT_HP = FONT_UI(10);      // 12 - var_205*2（英文）
  const FONT_STAT = FONT_UI(11);    // 13 - var_205*2
  const FONT_MAP = FONT_UI(10);     // 12 + var_892 - var_205*2

  /**
   * A21：天气粒子的静态表（位置/相位/速度）。只用于表现层，与游戏随机数无关，
   * 所以直接用 Math.random 生成一次即可（不消耗 g.rng 的序列）。
   */
  function makeParticles(n) {
    const out = [];
    for (let i = 0; i < n; i++) {
      out.push({
        x: Math.random() * UI_W,
        y: Math.random() * (UI_TOP + 40),
        s: Math.random(),
        ph: Math.random() * Math.PI * 2,
      });
    }
    return out;
  }
  const FONT_MSG = FONT_UI(12);     // var_203(14) - var_205*2

  const idiv = (a, b) => (b === 0 ? 0 : ((a / b) | 0));

  // ---- 物品选择窗口（display_window (800-640)/2, winposy(432), 640, 432）----
  const INV_X = 80, INV_Y = 84, INV_W = 640, INV_H = 432;
  const INV_ROWS = 16, INV_ROW_H = 19;
  // 隔行底纹（原版 cs_listbk 的 gfini/gfdec2 12,14,16 更暗，网页版羊皮纸底需要更浅）
  const ROW_ALT = 'rgba(120,100,64,0.18)';
  // 道具的知识窗（300266：600×408）
  const INFO_X = 100, INFO_Y = 96, INFO_W = 600, INFO_H = 408, INFO_ROWS = 15, INFO_ROW_H = 18;
  // 情報切替（var_2251）时耐性栏的表头（var_257 同级的元素名，50..60）
  const RESIST_HEAD = ['火', '冷', '雷', '暗', '幻', '毒', '狱', '音', '神', '沌', '魔'];
  // 列位置：原版是 x+320 + (元素-50)*20，但网页版的窗口右上角有 deco_inv 装饰（474..728），
  // 按原样画会被盖住最后几列，所以起点左移、步长收紧到 16px（300..460）。
  const RESIST_X = 300, RESIST_STEP = 15;
  // 页签文字（原版 var_365(var_486) + "アイテムの選択" / "装備品"）
  const INV_TITLE = {
    bag: '调查道具', book: '阅读', identify: '鉴定', throw: '投掷',
    offer: '供奉', equip: '装备品', 'equip-pick': '装备', use: '使用', spell: '咏唱',
    pickup: '拾取',
  };

  // var_289 / var_290（202948 附近 lang 文本表）
  const FOOD_TEXT = ['Starving!', 'Starving', 'Hungry!', 'Hungry', 'Hungry', '', '', '', '', '', 'Satisfied', 'Satisfied!', 'Bloated'];
  const WATER_TEXT = ['Drying!', 'Drying', 'Thirsty!', 'Thirsty', 'Thirsty', '', '', '', '', '', 'Wetting', 'Wetting!', 'Distended'];

  class Renderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.ctx.imageSmoothingEnabled = false;
      this.backingScale = 1;
      this.frame = 0;                 // 0-Z9u：drawMap 帧号（黑暗遮罩的帧组种子）
      this.sheets = {};   // tileset -> Image
      this.ui = null;     // interface.bmp（1440×800）
      this.uik = null;    // 0-DG：黑底透明版（图标切片用）
      this.itemSheet = null;   // item.bmp（33×46 个 48px 图标）
      this.decoInv = null;     // deco_inv.bmp（240×264）
      // 原版地图视口：var_537=17 列、var_538=11 行（800×512），玩家固定在 (8,5) 图块
      this.viewW = Math.ceil(UI_W / TILE);
      this.viewH = Math.ceil(UI_TOP / TILE);
      this.loadInterfaceSheet().catch(() => { });
      this.loadItemSheet().catch(() => { });
      this.loadDecoInv().catch(() => { });
      this.loadDecoSpell().catch(() => { });
    }

    /** 同步画布物理像素倍率（dpr * stageScale），逻辑坐标保持 800×600 不变以消除文字缩放发虚 */
    syncBackingScale(scale) {
      const s = Math.max(1, Math.min(4, Number(scale) || 1));
      this.backingScale = s;
      const pw = Math.round(UI_W * s);
      const ph = Math.round(UI_H * s);
      if (this.canvas.width !== pw) this.canvas.width = pw;
      if (this.canvas.height !== ph) this.canvas.height = ph;
    }

    /** 每帧渲染前重置逻辑坐标系与像素风采样开关 */
    beginFrame() {
      const s = this.backingScale || 1;
      this.ctx.setTransform(s, 0, 0, s, 0, 0);
      this.ctx.imageSmoothingEnabled = false;
    }

    loadItemSheet() {
      if (this.itemSheet) return Promise.resolve(this.itemSheet);
      if (!this._itemPromise) {
        this._itemPromise = new Promise((resolve) => {
          const img = new Image();
          img.onload = () => {
            // 0-EU：优先用构建期生成的 item.png（纯黑已转透明，1584×2208 → 757KB）。
            //   原 item.bmp 有 10.5MB，且必须逐像素抠黑；这里仍保留抠黑循环做兜底
            //   （若 item.png 缺失，下面的 onerror 会退回 bmp）。
            try {
              const cv = document.createElement('canvas');
              cv.width = img.width; cv.height = img.height;
              const g = cv.getContext('2d');
              g.drawImage(img, 0, 0);
              const data = g.getImageData(0, 0, cv.width, cv.height);
              const px = data.data;
              for (let i = 0; i < px.length; i += 4) {
                if (px[i] === 0 && px[i + 1] === 0 && px[i + 2] === 0) px[i + 3] = 0;
              }
              g.putImageData(data, 0, 0);
              this.itemSheet = cv;
            } catch (e) {
              this.itemSheet = img;
            }
            resolve(this.itemSheet);
          };
          img.onerror = () => {
            // item.png 不存在 → 退回原始 bmp
            const alt = new Image();
            alt.onload = () => {
              try {
                const cv = document.createElement('canvas');
                cv.width = alt.width; cv.height = alt.height;
                const g = cv.getContext('2d');
                g.drawImage(alt, 0, 0);
                const data = g.getImageData(0, 0, cv.width, cv.height);
                const px = data.data;
                for (let i = 0; i < px.length; i += 4) {
                  if (px[i] === 0 && px[i + 1] === 0 && px[i + 2] === 0) px[i + 3] = 0;
                }
                g.putImageData(data, 0, 0);
                this.itemSheet = cv;
              } catch (e) { this.itemSheet = alt; }
              resolve(this.itemSheet);
            };
            alt.onerror = () => resolve(null);
            alt.src = 'assets/graphic/item.bmp';
          };
          img.src = 'assets/graphic/item.png';
        });
      }
      return this._itemPromise;
    }

    loadDecoInv() {
      if (this.decoInv) return Promise.resolve(this.decoInv);
      if (!this._decoPromise) {
        this._decoPromise = new Promise((resolve) => {
          const img = new Image();
          img.onload = () => {
            // 原版 deco_inv 以 gmode 2（加算）绘制，黑底不可见；网页版 drawImage 会带黑框，
            // 因此做一份「纯黑→透明」的副本（窗口四角装饰/右上角挂件共用）。
            try {
              const cv = document.createElement('canvas');
              cv.width = img.width; cv.height = img.height;
              const g = cv.getContext('2d');
              g.drawImage(img, 0, 0);
              const d = g.getImageData(0, 0, cv.width, cv.height);
              const px = d.data;
              for (let i = 0; i < px.length; i += 4) {
                if (px[i] === 0 && px[i + 1] === 0 && px[i + 2] === 0) px[i + 3] = 0;
              }
              g.putImageData(d, 0, 0);
              this.decoInv = cv;
            } catch (e) { this.decoInv = img; }
            resolve(this.decoInv);
          };
          img.onerror = () => resolve(null);
          img.src = 'assets/graphic/deco_inv.bmp';
        });
      }
      return this._decoPromise;
    }

    /**
     * 0-Z87 / 291935-291938：魔法咏唱窗的装饰 `graphic/deco_spell.bmp`（240×264）。
     *   原版 `gsel 3: picload ...: gsel 0` 之后用 `gcopy 3` 取其中两块：
     *     (960,96,72,144) → 大十字架；(1032,96,72,96) → 圆形吊坠。
     *   图是黑底 + gmode 2（加算），网页版先做「纯黑→透明」副本。
     */
    loadDecoSpell() {
      if (this.decoSpell) return Promise.resolve(this.decoSpell);
      if (!this._decoSpellPromise) {
        this._decoSpellPromise = new Promise((resolve) => {
          const img = new Image();
          img.onload = () => {
            try {
              const cv = document.createElement('canvas');
              cv.width = img.width; cv.height = img.height;
              const g = cv.getContext('2d');
              g.drawImage(img, 0, 0);
              const d = g.getImageData(0, 0, cv.width, cv.height);
              const px = d.data;
              for (let i = 0; i < px.length; i += 4) {
                if (px[i] === 0 && px[i + 1] === 0 && px[i + 2] === 0) px[i + 3] = 0;
              }
              g.putImageData(d, 0, 0);
              this.decoSpell = cv;
            } catch (e) { this.decoSpell = img; }
            resolve(this.decoSpell);
          };
          img.onerror = () => resolve(null);
          img.src = 'assets/graphic/deco_spell.bmp';
        });
      }
      return this._decoSpellPromise;
    }

    /** interface.bmp —— 原版所有 HUD / 窗口切片都取自这张 1440×800 的图 */    loadInterfaceSheet() {
      if (this.ui) return Promise.resolve(this.ui);
      if (this._uiPromise) return this._uiPromise;
      this._uiPromise = new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          this.ui = img;
          // 0-DG：interface.bmp 上的小图标（模式图标 / 状态图标 / 分类图标 / 列表箭头）
          //   在原版里都以 gmode 2（加算）绘制，黑色即透明。网页版直接 drawImage 会带上黑底，
          //   因此另做一份「纯黑→透明」的副本专供图标切片使用（窗口边框仍用原图）。
          try {
            const cv = document.createElement('canvas');
            cv.width = img.width; cv.height = img.height;
            const g = cv.getContext('2d');
            g.drawImage(img, 0, 0);
            const d = g.getImageData(0, 0, cv.width, cv.height);
            const px = d.data;
            for (let i = 0; i < px.length; i += 4) {
              if (px[i] === 0 && px[i + 1] === 0 && px[i + 2] === 0) px[i + 3] = 0;
            }
            g.putImageData(d, 0, 0);
            this.uik = cv;
          } catch (e) { this.uik = img; }
          resolve(img);
        };
        img.onerror = () => resolve(null);
        img.src = 'assets/graphic/interface.bmp';
      });
      return this._uiPromise;
    }

    /** gcopy 3, sx, sy, w, h → 画到 (dx, dy) */
    gcopy(sx, sy, w, h, dx, dy) {
      if (!this.ui || w <= 0 || h <= 0) return;
      this.ctx.drawImage(this.ui, sx, sy, w, h, dx, dy, w, h);
    }

    /**
     * 0-DG：图标切片（黑底透明版 interface.bmp）。
     * 原版这些 16×16 / 24×24 / 48×48 的小图都用 gmode 2 画，黑色即透明。
     */
    gspr(sx, sy, w, h, dx, dy, dw, dh) {
      const img = this.uik || this.ui;
      if (!img || w <= 0 || h <= 0) return;
      const tw = dw === undefined ? w : dw, th = dh === undefined ? h : dh;
      // 有缩放时才开平滑：小图标（24→20 之类）用最近邻会丢掉 1px 边线；
      // 1:1 的切片不受影响，保持像素风。
      if (tw === w && th === h) {
        this.ctx.drawImage(img, sx, sy, w, h, dx, dy, tw, th);
        return;
      }
      const sm = this.ctx.imageSmoothingEnabled;
      this.ctx.imageSmoothingEnabled = true;
      this.ctx.imageSmoothingQuality = 'high';
      this.ctx.drawImage(img, sx, sy, w, h, dx, dy, tw, th);
      this.ctx.imageSmoothingEnabled = sm;
    }

    /**
     * cs_list 的光标（31598-31612）。
     *   原版不是「整行变黑」：只把名字所在的一小块**加亮**（`gfinc 50,50,50` 的加算渐变）
     *   再描一圈深棕边，右端画 16×16 的 ◆（interface.bmp 48,360）。
     */
    listCursor(x, y, w) {
      const ctx = this.ctx;
      const ww = Math.max(10, Math.min(w | 0, 480));
      const h = 19;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';   // 加算，近似源码的 gfinc
      const grd = ctx.createLinearGradient(0, y, 0, y + h);
      grd.addColorStop(0, 'rgb(56,50,42)');
      grd.addColorStop(1, 'rgb(26,23,19)');
      ctx.fillStyle = grd;
      ctx.fillRect(x, y, ww, h);
      ctx.restore();
      ctx.strokeStyle = 'rgba(72,42,14,0.9)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, ww - 1, h - 1);
      this.gspr(48, 360, 16, 16, x + ww - 20, y + 3, 16, 16);
    }

    /**
     * HSP window2（start.hsp 37141-37231）：深色半透底板 + interface.bmp 边框。
     */
    drawWindow2(x, y, w, h, frameStyle, fillStyle) {
      if (!this.ui) return;
      const ctx = this.ctx;
      const fw = Math.max(32, w | 0);
      const fh = Math.max(24, h | 0);
      const fs = (frameStyle === undefined ? 5 : frameStyle) | 0;
      const fl = (fillStyle === undefined ? 5 : fillStyle) | 0;
      const bx = 0, by = 240;

      // 底纹（24, 72, 228, 144）+ 暗色遮罩
      if (fl === 5) {
        ctx.drawImage(this.ui, 24, 72, 228, 144, x + 2, y + 2, fw - 4, fh - 5);
        ctx.fillStyle = 'rgba(20, 22, 26, 0.76)';
        ctx.fillRect(x + 2, y + 2, fw - 4, fh - 4);
      } else {
        ctx.drawImage(this.ui, 24, 72, 228, 144, x + 4, y + 4, fw - 6, fh - 8);
        if (fl === 1 || fl === 4) {
          ctx.fillStyle = 'rgba(20, 22, 26, 0.76)';
          ctx.fillRect(x + 4, y + 4, fw - 4, fh - 4);
        }
      }

      // 边框 9 宫格（16×16 边角与边条，source x = fs*48, y = 240）
      const rightX = x + (((fw / 16) | 0) * 16) - 16;
      const bottomY = y + (((fh / 16) | 0) * 16) - 16;
      const cols = Math.max(0, ((fw / 16) | 0) - 2);
      const rows = Math.max(0, ((fh / 16) | 0) - 2);
      const sx = fs * 48 + bx;
      for (let c = 0; c < cols; c++) {
        this.gcopy(sx + 16, by, 16, 16, c * 16 + x + 16, y);
        this.gcopy(sx + 16, by + 32, 16, 16, c * 16 + x + 16, y + fh - 16);
      }
      if (fw % 16 > 0) {
        this.gcopy(sx + 16, by, fw % 16, 16, rightX, y);
        this.gcopy(sx + 16, by + 32, fw % 16, 16, rightX, y + fh - 16);
      }
      for (let r = 0; r < rows; r++) {
        this.gcopy(sx, by + 16, 16, 16, x, r * 16 + y + 16);
        this.gcopy(sx + 32, by + 16, 16, 16, x + fw - 16, r * 16 + y + 16);
      }
      if (fh % 16 > 0) {
        this.gcopy(sx, by + 16, 16, fh % 16, x, bottomY);
        this.gcopy(sx + 32, by + 16, 16, fh % 16, x + fw - 16, bottomY);
      }
      this.gcopy(sx, by, 16, 16, x, y);
      this.gcopy(sx, by + 32, 16, 16, x, y + fh - 16);
      this.gcopy(sx + 32, by, 16, 16, x + fw - 16, y);
      this.gcopy(sx + 32, by + 32, 16, 16, x + fw - 16, y + fh - 16);

      if (fl === 5) {
        ctx.drawImage(this.ui, 24, 72, 228, 144, x + 2, y + 2, fw - 4, fh - 5);
        ctx.fillStyle = 'rgba(18, 18, 22, 0.72)';
        ctx.fillRect(x + 2, y + 2, fw - 4, fh - 4);
      }
    }

    /**
     * display_window 的深色木纹标题页签（window2：x+34, y-4, tabW, 32）+ 48×48 分类图标 + 描边标题。
     *   iconIdx >= 0 时在 (x+12, y-10) 画 interface.bmp (288 + iconIdx*48, 48, 48, 48)。
     */
    drawWindowTitleTab(x, y, w, title, iconIdx) {
      const ctx = this.ctx, K = Elona.UiKit;
      if (!K) return;
      const h = 32;
      const grd = ctx.createLinearGradient(0, y, 0, y + h);
      grd.addColorStop(0, '#4a3521');
      grd.addColorStop(0.45, '#2f2012');
      grd.addColorStop(1, '#1d1208');
      ctx.fillStyle = grd;
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = '#120b05';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
      ctx.fillStyle = 'rgba(255,226,180,0.22)';
      ctx.fillRect(x + 1, y + 1, w - 2, 1);
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.fillRect(x + 1, y + h - 2, w - 2, 1);
      if (iconIdx >= 0) {
        this.gspr(288 + iconIdx * 48, 48, 48, 48, x + 12, y - 10, 48, 48);
      }
      ctx.font = K.FONT(14);
      const tw = ctx.measureText(title).width;
      const tx = x + 46 + Math.max(0, (w - 46 - tw) / 2);
      K.btext(ctx, title, tx, y + 8, '#f6ecd8', K.FONT(14));
    }

    /** display_key（36940-36943）：24×18 米色梯形快捷键帽 + 字母 */
    drawKeyCap(x, y, ch, isSel) {
      const ctx = this.ctx, K = Elona.UiKit;
      if (!K) return;
      const kw = 24, kh = 18;
      ctx.beginPath();
      ctx.moveTo(x + 4, y + 1);
      ctx.lineTo(x + kw - 3, y + 1);
      ctx.lineTo(x + kw - 1, y + kh - 1);
      ctx.lineTo(x + 1, y + kh - 1);
      ctx.closePath();
      ctx.fillStyle = isSel ? '#e8d7b4' : '#d9c9a8';
      ctx.fill();
      ctx.strokeStyle = isSel ? '#8a7448' : '#6b5636';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.font = K.FONT(11);
      const cw = ctx.measureText(ch).width;
      K.vtext(ctx, ch, x + (kw - cw) / 2, y + 9, '#3a2410', K.FONT(11));
    }

    /** display_window 底部提示分隔线 + 图标 + 按键说明（37115-37128） */
    drawWindowBottomHint(x, y, w, h, hint) {
      const ctx = this.ctx, K = Elona.UiKit;
      if (!K) return;
      const lineY = y + h - 48;
      ctx.fillStyle = '#eadcbc';
      ctx.fillRect(x + 50, lineY - 1, w - 90, 1);
      ctx.fillStyle = '#c2aa92';
      ctx.fillRect(x + 50, lineY, w - 90, 1);
      this.gspr(96, 360, 24, 16, x + 30, lineY + 1);
      K.text(ctx, hint, x + 58, lineY + 5, '#1a1208', K.FONT(10));
    }

    /** 预加载图块表 */
    loadSheet(tileset) {
      if (this.sheets[tileset]) return Promise.resolve(this.sheets[tileset]);
      return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => { this.sheets[tileset] = img; resolve(img); };
        img.onerror = () => reject(new Error('图块表加载失败: map' + tileset + '.bmp'));
        img.src = 'assets/graphic/map' + tileset + '.bmp';
      });
    }

    clear() {
      const c = this.ctx;
      c.fillStyle = '#000';
      c.fillRect(0, 0, UI_W, UI_H);
    }

    /**
     * 0-FT：当前视野左上角的世界格坐标。
     *   平时 = 玩家 − (8,5)（原版 `var_537/538` 的固定半屏偏移）；
     *   装修模式下改为**镜头锚点** − (8,5)：锚点由方向键推动（`var_58(1/2,0)`），
     *   光标跟着鼠标走（`var_803/802 + var_796/797`），两者互不牵动。
     *   0-Z24 / 210858-210861：宠物竞技场（map 40）镜头改为跟随**出战的宠物**
     *   `var_58(1/2, var_1334)`，并按 210880-210890 把镜头钳在地图内。
     */
    camOrigin(game) {
      const OX = 8, OY = 5;
      const D = Elona.Home && Elona.Home.design;
      if (!(D && D.active) && Elona.Arena && Elona.Arena.watchCam) {
        const wc = Elona.Arena.watchCam(game);
        if (wc) {
          const mw = (game.map && game.map.width) | 0;
          const mh = (game.map && game.map.height) | 0;
          const x = Math.max(0, Math.min(wc.x - OX, mw - this.viewW));
          const y = Math.max(0, Math.min(wc.y - OY, mh - this.viewH));
          return { x, y, ox: OX, oy: OY };
        }
      }
      // 0-FS：装修模式下镜头锚点是 `D.camX/camY`（= 源码里被方向键推动的
      //   `var_58(1/2,0)`），光标 `D.x/D.y` 只跟着鼠标走，不再牵动镜头。
      const dActive = !!(D && D.active);
      const dCamX = dActive ? ((D.camX !== undefined ? D.camX : D.x) | 0) : 0;
      const dCamY = dActive ? ((D.camY !== undefined ? D.camY : D.y) | 0) : 0;
      const cx = dActive ? dCamX : (game.player.x | 0);
      const cy = dActive ? dCamY : (game.player.y | 0);
      // 0-Z9a：`*` 索敌/瞄准光标移出视口时让镜头跟随（同世界地图查看模式），
      //   这样才能用光标查看视野外的情报。光标仍在视口内时保持玩家居中，
      //   避免一开光标（自动锁到 7 格内的敌人）画面就跳。
      const Aim = Elona.Aim;
      if (!(D && D.active) && Aim && Aim.active && Aim.s) {
        const s = Aim.s;
        const vw = this.viewW | 0, vh = this.viewH | 0, m = 2;
        let ax = cx - OX, ay = cy - OY;
        if (s.x < ax + m) ax = (s.x | 0) - m;
        else if (s.x > ax + vw - 1 - m) ax = (s.x | 0) - (vw - 1 - m);
        if (s.y < ay + m) ay = (s.y | 0) - m;
        else if (s.y > ay + vh - 1 - m) ay = (s.y | 0) - (vh - 1 - m);
        return { x: ax, y: ay, ox: OX, oy: OY };
      }
      const alwaysCenter = (Elona.Options && Elona.Options.values && Elona.Options.values.alwaysCenter !== undefined)
        ? (Elona.Options.values.alwaysCenter | 0) : 1;
      let ox0 = cx - OX, oy0 = cy - OY;
      if (!alwaysCenter && game && game.map) {
        const mw = game.map.width | 0, mh = game.map.height | 0;
        if (mw > this.viewW) ox0 = Math.max(0, Math.min(ox0, mw - this.viewW));
        if (mh > this.viewH) oy0 = Math.max(0, Math.min(oy0, mh - this.viewH));
      }
      return { x: ox0, y: oy0, ox: OX, oy: OY };
    }

    /** 0-FT：画布像素 → 地图格（鼠标点击统一走这里，避免各处各写一份偏移） */
    screenToCell(game, sx, sy) {
      const c = this.camOrigin(game);
      return { x: c.x + Math.floor(sx / TILE), y: c.y + Math.floor(sy / TILE) };
    }

    /** 绘制地图（玩家固定在视口第 8 列 / 第 5 行，视口 800×512） */
    /**
     * 0-Z29：图集加载完之后，把 `user/graphic` 与 `user/item` 里的单格 bmp 贴上去。
     *   原版这一步在启动时做一次（303102-303158 的 `gsel 5 / gsel 1` + `picload`），
     *   网页版的两张图集都是异步加载的，所以放在 drawMap 里「都就绪了就补一次」。
     */
    _maybeUserGraphics() {
      if (this._userGfxDone) return;
      const G = Elona.GraphicOverride;
      // 不要求 UserDir.ready：内置素材包（web/assets/user/）也是合法来源，
      //   原版从来就是无条件读 user/graphic/ 的。
      if (!G || !Elona.UserDir) return;
      if (!this.itemSheet || !(this.sheets && this.sheets.character)) return;
      this._userGfxDone = true;
      G.applyTo(this).then((st) => {
        const n = (st.chara + st.pic + st.item + st.plan) | 0;
        if (n) console.log(`[用户目录] 覆盖图块 ${n} 个（角色 ${st.chara}+${st.pic} / 物品 ${st.item}+${st.plan}）`);
      }).catch(() => { });
    }

    drawMap(game) {
      this.beginFrame();
      this._maybeUserGraphics();
      this.frame = ((this.frame | 0) + 1) | 0;   // 0-Z9u：帧号供 dark 遮罩取帧组种子
      const map = game.map, ctx = this.ctx;
      const sheet = this.sheets[map.tileset];
      if (!sheet) { this.drawHud(game); return; }
      const ox = 8, oy = 5;                 // var_537/2, var_538/2
      // 0-FT：装修模式（`*label_2444`）时镜头改为跟随**光标**，
      //   原版 `var_1311/1312` 就是屏幕坐标，光标移出窗口时 `var_537/538`
      //   会整屏滚动（234300 一段在光标贴边时 `var_537 += 方向`）。
      //   这里等价实现：把光标固定在视口正中，其余按 startX/startY 平移。
      const cam = this.camOrigin(game);
      const startX = cam.x, startY = cam.y;

      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, UI_W, UI_TOP);          // 地图只占 0..511，下方是消息窗
      ctx.clip();
      // 0-DW：绘制前重算视野（原版在 *label_2114 里逐帧计算，见 core/fov.js）
      if (Elona.Fov && Elona.Fov.compute) Elona.Fov.compute(game);
      const fogTile = map.fogTile || 531;
      for (let vy = 0; vy < this.viewH; vy++) {
        for (let vx = 0; vx < this.viewW; vx++) {
          const mx = startX + vx, my = startY + vy;
          const dx = vx * TILE, dy = vy * TILE;
          if (mx < 0 || my < 0 || mx >= map.width || my >= map.height) {
            // 越界：原版用默认图块 var_812 填充
            this.drawTile(sheet, fogTile, dx, dy);
            continue;
          }
          const cell = map.cells[my][mx];
          // 0-DW：未探索 → 只画雾图块（map_setfog 写入的记忆图块）；
          //   已探索 → 画记忆图块 var_704(x,y,2)（可见时 == 真实图块）。
          const visible = map.isVisible ? map.isVisible(mx, my) : true;
          if (!visible && map.isSeen && !map.isSeen(mx, my)) {
            this.drawTile(sheet, (cell[2] !== undefined && cell[2]) ? cell[2] : fogTile, dx, dy);
            continue;
          }
          this.drawTile(sheet, (cell[2] !== undefined && cell[2]) ? cell[2] : cell[0], dx, dy);
          // 地形特性图块（cell_featread 的 id = field6 \ 1000）：门/楼梯/告示板等
          // 原版在地图对象绘制段 229643 另绘 kind==2 的图块，这里用 feat id 直接绘制。
          // 陷阱(type 14)不绘制，避免暴露未发现的陷阱。
          // 0-EU：feat / deco 是叠在地面上的「贴图」，原图里它们周围是纯黑背景
          //   （打开的门 236、告示板 727、街告示板 732 的黑底占 6 成以上）。
          //   直接 drawImage 会盖出黑方块，所以改走「边缘连通的纯黑→透明」的副本；
          //   门板内部的黑色纹路不连边，仍保留。
          // 0-DW：feat / deco 只在本帧可见时绘制（原版 33676：field2 == field0 才画）
          const featTile = cell[6] % 1000;
          const featType = Math.floor(cell[6] / 1000) % 100;
          if (visible && featTile && featType !== 14) {
            this.drawTileKeyed(sheet, map.tileset, featTile, dx, dy);
          }
          // 装饰层 field[7]：源码里**只有 spillblood / spillfrag 写过它**
          //   （196648 / 196669），语义是「血迹 / 碎片标量」，不是地图图块 id。
          //   绘制见 32654-32665 / 33675-33688：把 deco 拆成
          //     deco \ 10  → chara.bmp 第 24 行第 N 个 48px 图块（血 1..6 档 / 碎片）
          //     deco / 10  → chara.bmp 第 24 行 x = 288 + (deco/10)*48 处（同一行的连续切片）
          //   0-ZA1：此前误当作「地图图块 id + 50% 透明」绘制，等于永远画不出血。
          const deco = cell[7] | 0;
          if (visible && deco) this.drawBloodStain(deco, dx, dy);
          // 0-Z9w：已探索但不在视野内 → 压暗，改由 drawFogShade 在物品/角色之后统一叠，
          //   否则后画的地面物品不会被压暗（原版靠整幅遮罩，物品自然一起变暗）。
        }
      }
      this.drawGroundItems(game, startX, startY);
      this.drawLightGlows(game, startX, startY);   // 0-Z9w：光源光晕（地图层，在角色之下）
      this.drawMefs(game, startX, startY);
      this.drawCharas(game, startX, startY);
      this.drawFogShade(game, startX, startY);     // 0-Z9w：视野外已探索区域压暗
      // 玩家不一定在正中（装修时光标居中），按实际相对位置画
      this.drawPlayer(game, game.player.x - startX, game.player.y - startY);
      if (Elona.Hud && Elona.Hud.drawCharaBars) {
        Elona.Hud.drawCharaBars(this, game, startX, startY);
      }
      this.drawEffects(game, startX, startY);
      this.drawWeatherOverlay(game);      // 天气滤镜（雨/雪/以太风）
      // 0-Z9t/0-Z9u：昼夜色调（249342-249564）与黑暗遮罩（33039-35901），
      // 两者都在天气之后、光斑/UI 之前叠加，顺序与源码的 map_prepareTile 一致。
      this.drawDayNightTone(game);
      this.drawDarkness(game, startX, startY);
      this.drawTorchLight(game, startX, startY);   // 0-FY：火把光照遮罩（暖光）
      this.drawTargetOverlay(game, startX, startY);
      this.drawDesignCursor(game, startX, startY);
      this.drawDirArrows(game, startX, startY);
      ctx.restore();
      // A395：互动对象的双立绘（289363-289421）画在场景之上、HUD 之下
      this.drawFaceLayer();
      this.drawHud(game);
      if (Elona.UI && Elona.UI.invOpen) this.drawInventory(game);
      // 0-HO：商店列表按 x 打开的道具知识窗（与主界面共用 UI.invInfo）
      else if (Elona.UI && Elona.UI.invInfo) this.drawItemKnowledge(game);
    }

    /**
     * 0-CE：绘制地面物品（此前完全没画，导致城镇家具/掉落物都看不到）。
     * 图形来自 item.bmp（Elona.ItemDB.graphic），缩小到 30px 叠在地块上；
     * 同格有角色时不画（角色优先），物品数量 > 1 时右下角标数量。
     * 原版绘制段：map 对象 kind==0 的物品在 *label_2873 绘制（229618-229660 附近）。
     */
    drawGroundItems(game, startX, startY) {
      const items = game.groundItems;
      if (!items || !items.length || !this.itemSheet) return;
      if (!Elona.ItemDB || !Elona.ItemDB.graphic) return;
      const ctx = this.ctx;
      // 原版按整格绘制（36234：gcopy 3, 144 + idx*48, 752, 48, 48）
      // 0-DF：大件图标是 48×96（data/tables/item_icons.json），底对齐格子底部向上延伸，
      //   因此必须按 y 从小到大绘制（远处的先画，近处的高家具才能正确遮挡）。
      const list = items.slice().sort((a, b) =>
        ((a.f[6] | 0) - (b.f[6] | 0)) || ((a.f[5] | 0) - (b.f[5] | 0)));
      // 0-Z87 / cell_refresh（29565-29568）：同格物品超过 3 件时，整格只画一个
      //   「袋」图标（item.bmp graphic 363），不再把全部图标叠在一起。
      const countAt = new Map();
      for (const it of list) {
        if (!it || (it.f[0] | 0) <= 0) continue;
        const k = (it.f[5] | 0) + ':' + (it.f[6] | 0);
        countAt.set(k, (countAt.get(k) | 0) + 1);
      }
      const bagDrawn = new Set();
      for (const it of list) {
        if (!it || (it.f[0] | 0) <= 0) continue;
        const x = it.f[5] | 0, y = it.f[6] | 0;
        const vx = x - startX, vy = y - startY;
        if (vx < 0 || vy < -1 || vx >= this.viewW || vy >= this.viewH + 1) continue;
        // 0-Z9w：视野外**已探索**的地面物品仍然要画（记忆里有），只是随后被
        //   drawFogShade 压暗；未探索的格子才完全不画。原版物品层同样取自记忆。
        if (game.map && game.map.isVisible && !game.map.isVisible(x, y)) {
          const seen = game.map.isSeen ? game.map.isSeen(x, y) : false;
          if (!seen) continue;
        }
        // 同格站着角色时**照常绘制**：原版的物品层（map 对象 kind==0）先画，
        //   角色层随后叠上去；角色贴图的黑色背景已抠成透明，因此物品未与角色
        //   重叠的部分会露出来，只有重叠部分被角色挡住（用户要求的表现）。
        //   此前这里 `continue` 跳过整格，导致物品被完全隐藏。
        // 0-Z87：图标取物品的 var_99(2) 图像字段（`item.graphic`/f[2]），而不是 id。
        //   果树 526 的 create 表把 v99_2 设成 591；果实耗尽时源码只改 var_99(2)=592
        //   （342646 枯树），id 仍是 526。此前按 id 取图标，所以贴图永远不变。
        const cellKey = x + ':' + y;
        let gid = (it.f[2] | 0) > 0 ? (it.f[2] | 0) : Elona.ItemDB.graphic(it.id);
        if ((countAt.get(cellKey) | 0) > 3) {
          if (bagDrawn.has(cellKey)) continue;
          bagDrawn.add(cellKey);
          gid = 363;                                  // 29566：多件物品 → 袋
        }
        if (!Number.isFinite(gid) || gid < 0) continue;
        const ih = (Elona.ItemDB.iconHeight ? Elona.ItemDB.iconHeight(gid) : TILE) | 0;
        const sx = (gid % COLS) * TILE, sy = Math.floor(gid / COLS) * TILE;
        if (sx + TILE > this.itemSheet.width || sy + ih > this.itemSheet.height) continue;
        const dx = vx * TILE;
        // 0-Z9x：`pos var_835, var_832 - var_598(4, g)`（33890）。
        //   窗户类（graphic 378/379/382/639/651）offset=48 → 贴图落在**上一格**，
        //   与墙壁格重叠显示；物品本身仍在这一格（光晕/触发/拾取都在这一格）。
        const iyoff = (Elona.ItemDB.iconOffset ? Elona.ItemDB.iconOffset(gid) : 0) | 0;
        const dy = vy * TILE + TILE - ih - iyoff;      // 底对齐格底，再按 var_598(4) 上移
        ctx.drawImage(this.itemSheet, sx, sy, TILE, ih, dx, dy, TILE, ih);
        // 0-Z97：标本先把怪物贴图叠进箱内，再把箱体图标盖回去（源码 33822-33977）
        if ((gid | 0) === 531 && (it.f[22] | 0) > 0) {
          this.drawSpecimenSprite(ctx, it, dx, dy, TILE, ih);
          ctx.drawImage(this.itemSheet, sx, sy, TILE, ih, dx, dy, TILE, ih);
        }
        const n = (gid === 363) ? 1 : (it.f[0] | 0);
        if (n > 1) {
          ctx.save();
          ctx.font = 'bold 13px "Courier New", monospace';
          ctx.textAlign = 'right';
          ctx.textBaseline = 'bottom';
          ctx.fillStyle = 'rgba(0,0,0,0.9)';
          ctx.fillText(String(n), dx + TILE + 1, dy + ih + 1);
          ctx.fillStyle = '#fff';
          ctx.fillText(String(n), dx + TILE, dy + ih);
          ctx.restore();
        }
      }
    }

    /**
     * 0-Z9w：视野外「已探索」区域的压暗 —— 对应原版 `var_105(x,y) != var_104`。
     *   原版把记忆图块画完后靠整幅 `gmode 6 alpha var_828` 遮罩压暗；网页版按格叠
     *   半透明黑，好处是同格的地面物品也会一起变暗（原版同样一起变暗）。
     *   未探索的格子不压（渲染时已整格换成雾图块）。
     */
    drawFogShade(game, startX, startY) {
      const map = game && game.map;
      if (!map || !map.isVisible) return;
      const ctx = this.ctx;
      ctx.save();
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      for (let vy = 0; vy < this.viewH; vy++) {
        for (let vx = 0; vx < this.viewW; vx++) {
          const mx = startX + vx, my = startY + vy;
          if (mx < 0 || my < 0 || mx >= map.width || my >= map.height) continue;
          if (map.isVisible(mx, my)) continue;
          if (map.isSeen && !map.isSeen(mx, my)) continue;
          ctx.fillRect(vx * TILE, vy * TILE, TILE, TILE);
        }
      }
      ctx.restore();
    }

    /**
     * 0-Z9w：光源/发光物品的光晕 —— 源码 35805-35815。
     *   `pos var_835, var_832 - var_595(3, id)`
     *   `gmode 5, 48, 48, var_595(2, id) + rnd(var_595(5, id) + 1)`
     *   `gcopy 3, 192 + var_595(0, id) * 48 + rnd(var_595(1, id) + 1) * 48, 704`
     * 缓冲 3 = interface.bmp；光晕精灵在 y=704、x=192+idx*48（已逐格取样核对）。
     * 只在当前可见格绘制（`var_105 == var_104`），且白天只画 always 的光源。
     */
    drawLightGlows(game, startX, startY) {
      const ui = this.ui;
      const items = game && game.groundItems;
      const L = Elona.Light;
      if (!ui || !items || !L || !L.LIGHT_MEF || !L.lightMefOf) return;
      const map = game.map;
      const night = L.isNight ? L.isNight(game) : true;
      const ctx = this.ctx;
      const frame = this.frame | 0;
      // 抖动值：同一帧组内稳定（原版是 `randomize var_255/5` 重播种，不消耗主随机流）。
      //   **必须取无符号**：`x ^ (x>>>13)` 在 JS 里会得到有符号 int32，
      //   负值再做 % 会得到负数，alpha 就会跌到 base-fv（火把甚至跌到 0）——
      //   表现为光源疯狂闪烁（0-Z9x 已修）。
      const jitter = (k, mod) => {
        const m = mod | 0;
        if (m <= 0) return 0;
        let x = Math.imul((frame >> 3) + k * 2654435761, 2246822519) >>> 0;
        x ^= x >>> 13;
        return (x >>> 0) % m;
      };
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';      // gmode 5 = 加算合成
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (!it || (it.f[0] | 0) <= 0) continue;
        const mef = L.lightMefOf(it.id);
        const info = mef ? L.LIGHT_MEF[mef] : null;
        if (!info || info.sprite === undefined) continue;
        // 35807：白天只画 always 的光源（窗/街灯等只在夜里发光）
        if (!night && !info.always) continue;
        const x = it.f[5] | 0, y = it.f[6] | 0;
        if (map && map.isVisible && !map.isVisible(x, y)) continue;   // 35808
        const vx = x - startX, vy = y - startY;
        if (vx < 0 || vy < 1 || vx >= this.viewW || vy >= this.viewH + 1) continue;
        const fr = jitter(i, (info.frames | 0) + 1);                 // rnd(帧数+1)
        const sx = 192 + (info.sprite | 0) * TILE + fr * TILE;
        const sy = 704;
        if (sx + TILE > ui.width || sy + TILE > ui.height) continue;
        const a = (info.alpha | 0) + jitter(i + 977, (info.fv | 0) + 1);
        ctx.globalAlpha = Math.max(0, Math.min(255, a)) / 255;
        ctx.drawImage(ui, sx, sy, TILE, TILE,
          vx * TILE, vy * TILE - (info.yoff | 0), TILE, TILE);
      }
      ctx.globalAlpha = 1;
      ctx.restore();
    }

    /**
     * 绘制地面魔法效果（mef）。
     * 原版使用独立特效图；这里用半透明色块表示类型，避免依赖未提取的素材。
     */
    drawMefs(game, startX, startY) {
      if (!game.mef || !game.mef.s) return;
      const ctx = this.ctx;
      const colors = {
        1: 'rgba(120,200,60,.35)', 2: 'rgba(180,180,180,.45)',
        3: 'rgba(80,200,80,.35)', 5: 'rgba(255,120,40,.45)',
        6: 'rgba(60,120,255,.35)', 9: 'rgba(30,30,60,.5)',
      };
      for (let vy = 0; vy < this.viewH; vy++) {
        for (let vx = 0; vx < this.viewW; vx++) {
          const mx = startX + vx, my = startY + vy;
          // 0-DW：视野外的地面魔法效果不画
          if (game.map.isVisible && !game.map.isVisible(mx, my)) continue;
          const cell = game.map.cell(mx, my);
          if (!cell || !cell[8]) continue;
          const m = game.mef.s[cell[8] - 1];
          if (!m || !m[0]) continue;
          let col = colors[m[0]];
          if (!col) col = (m[0] >= 13 && m[0] <= 22)
            ? 'rgba(80,120,220,.35)' : 'rgba(255,255,255,.2)';
          ctx.fillStyle = col;
          ctx.fillRect(vx * TILE, vy * TILE, TILE, TILE);
          // mef type 7：原版 603024-603030 以 `*var_490(4)*` 的文本形式显示
          if (m[0] === 7) {
            ctx.fillStyle = '#fff';
            ctx.font = 'bold 14px "Courier New", monospace';
            ctx.textAlign = 'center';
            ctx.fillText('*' + (m[4] | 0) + '*', vx * TILE + TILE / 2, vy * TILE + TILE / 2);
          }
        }
      }
    }

    /**
     * A395：互动对象与坐骑的立绘层 —— 289363-289421。
     *
     * 原版在方向选定后、互动菜单之前，用 `picload` + `gcopy` 把
     * `\user\graphic2\face<431>_<表情>.bmp`（300×500）直接贴在屏幕上：
     *   右侧 `pos var_216 - 300, var_217 - 588`（= 500, 12）
     *   左侧 `pos 0, var_217 - 588`（= 0, 12）
     * 这里画在同一块画布上，并只在互动窗口打开期间显示（原版立绘同样
     * 只在这次互动里存在）。`var_58(431) == 0` 时不画 —— 原版亦然。
     */
    faceImage(file) {
      if (!this._faceCache) this._faceCache = new Map();
      let rec = this._faceCache.get(file);
      if (rec) return rec;
      // `picload var_2220, 1`（289369）第二参 1 = 黑透明：BMP 里的纯黑要先抠成透明，
      //   否则 300×500 的图会带一块黑底盖住地图。
      rec = { canvas: null, bad: false };
      if (this._faceCache.size > 24) {
        // 立绘 300×500 解成位图约 0.6MB，按最老的淘汰，避免一路累积
        const oldest = this._faceCache.keys().next();
        if (!oldest.done) this._faceCache.delete(oldest.value);
      }
      this._faceCache.set(file, rec);
      const img = new Image();
      img.onload = () => {
        try {
          const cv = document.createElement('canvas');
          cv.width = img.naturalWidth;
          cv.height = img.naturalHeight;
          const g = cv.getContext('2d');
          g.drawImage(img, 0, 0);
          const d = g.getImageData(0, 0, cv.width, cv.height);
          const px = d.data;
          for (let i = 0; i < px.length; i += 4) {
            if (px[i] === 0 && px[i + 1] === 0 && px[i + 2] === 0) px[i + 3] = 0;
          }
          g.putImageData(d, 0, 0);
          rec.canvas = cv;
        } catch (e) {
          rec.bad = true;
        }
      };
      img.onerror = () => { rec.bad = true; };
      img.src = `assets/user/graphic2/${file}`;
      return rec;
    }

    drawFaceLayer() {
      const I = Elona.Interact;
      if (!I || !I.faces || !I.faces.length) return;
      // 立绘属于「这次互动」的演出：只有互动窗口开着才画
      if (!Elona.UI || !Elona.UI.npcOpen) return;
      const ctx = this.ctx;
      ctx.save();
      for (const f of I.faces) {
        const rec = this.faceImage(f.file);
        if (!rec.canvas) continue;
        ctx.drawImage(rec.canvas, f.x, f.y, f.w, f.h);
      }
      ctx.restore();
    }

    /**
     * 近距离能力的方向箭头 —— 315670「どの方向？」/ `*label_2893`（305110-305231）。
     *
     * 【原版精确行为】（对照 start.hsp，用户提供了原版截图）：
     *   · 以**玩家格中心**为原点（var_451/1166 = 玩家屏幕坐标 + 24），
     *     在 8 个相邻格的**中心**各画一个 **28×28** 的三角箭头
     *     （`grotate 3, 212, 432, angle, 28, 28`，sprite 来自 interface.bmp）。
     *     相邻格中心偏移恰好是一格 = 48px（`var_451 ± 48` / `var_1166 ± 48`）。
     *   · alpha 脉冲：`gmode 4, 28, 28, 200 - (var_1773/2 \ 20) * (var_1773/2 \ 20)`，
     *     即 `200 - (帧/2 mod 20)^2` —— 箭头随时间淡入淡出。
     *   · **没有**格子底色高亮，**没有**白色方格边框 —— 之前的实现用整格
     *     黄色 fillRect + strokeRect + 巨大文字箭头，既不像原版样式，
     *     箭头也错位到格子边界上（用户反馈第 4 点）。
     *
     * 【本实现】按源码在每格中心画一个指向**该方向**（背离玩家）的半透明
     *   灰色三角箭头，跟随时间脉冲；箭头位置与玩家周围 8 格严格对齐。
     *   `core/dirsel.js` 与 `core/interact.js` 共用这一套。
     */
    drawDirArrows(game, startX, startY) {
      const D = (Elona.DirSel && Elona.DirSel.active) ? Elona.DirSel
        : ((Elona.Interact && Elona.Interact.active) ? Elona.Interact : null);
      if (!D) return;
      const ctx = this.ctx;
      const cells = D.arrowCells(game);
      // 原版 grotate 的角度（弧度）：上=0, 右=0.5π, 下=1π, 左=1.5π,
      // 右上=0.25π, 右下=0.75π, 左上=1.75π, 左下=1.25π。
      // 依 dx/dy 直接算：angle = atan2(dy, dx) + π/2（画布 y 向下，顺时针为正）。
      // alpha 脉冲复刻 200-(t mod 20)^2（t = 帧号/2），折到 0.12..0.55。
      const t = Math.floor(performance.now() / 55);
      const m = t % 20;
      const pulse = 0.18 + (200 - m * m) / 200 * 0.42;
      const pxSize = 28;
      for (const c of cells) {
        const vx = c.x - startX, vy = c.y - startY;
        if (vx < 0 || vy < 0 || vx >= this.viewW || vy >= this.viewH) continue;
        // 关键：箭头画在**格子中心**（原版 var_451/1166 + 每格偏移 48），
        // 而不是像旧实现那样铺满整格 / 落在格边界。
        const cx = vx * TILE + TILE / 2;
        const cy = vy * TILE + TILE / 2;
        const dx = c.x - game.player.x, dy = c.y - game.player.y;
        const angle = Math.atan2(dy, dx) + Math.PI / 2;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(angle);
        ctx.globalAlpha = Math.max(0.08, Math.min(0.62, pulse));
        ctx.fillStyle = '#4a5568';           // 半透明灰色（原版截图的灰色箭头）
        ctx.strokeStyle = 'rgba(255,255,255,.45)';
        ctx.lineWidth = 1;
        // 28×28 的等腰三角箭头，尖端朝上（旋转后指向该格方向）
        const h = pxSize / 2;
        ctx.beginPath();
        ctx.moveTo(0, -h);                    // 尖
        ctx.lineTo(h * 0.72, h * 0.62);       // 右下
        ctx.lineTo(0, h * 0.28);              // 底部内凹（箭羽）
        ctx.lineTo(-h * 0.72, h * 0.62);      // 左下
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    }

    /**
     * 0-FS：装修模式的光标 —— `*label_2444`（234300-234340）用 `var_1311/1312`
     * 画一个方框，并把要铺的图块以半透明叠在上面（原版 `gmode 4` 的预览）。
     * 光标移到哪一格，就把当前选中的地砖 `var_1663` 预览在那里。
     */
    drawDesignCursor(game, startX, startY) {
      const H = Elona.Home;
      if (!H || !H.design || !H.design.active) return;
      const D = H.design;
      const ctx = this.ctx;
      const vx = (D.x | 0) - startX, vy = (D.y | 0) - startY;
      if (vx < 0 || vy < 0 || vx >= this.viewW || vy >= this.viewH) return;
      const px = vx * TILE, py = vy * TILE;
      const sheet = this.sheets[game.map.tileset];
      ctx.save();
      if (sheet) {
        ctx.globalAlpha = 0.45;
        this.drawTile(sheet, D.tile | 0, px, py);
        ctx.globalAlpha = 1;
      }
      ctx.strokeStyle = '#ffd24a';
      ctx.lineWidth = 2;
      ctx.strokeRect(px + 1, py + 1, TILE - 2, TILE - 2);
      ctx.restore();
    }

    /**
     * 瞄准 / 锁定覆盖层 —— `*label_2672`（283536-283808）。
     *
     * 原版这一段做三件事：
     *   ① `get_route` + `route_info` 把「玩家 → 光标」的每一格 `gfini 50,50,100`
     *      （50% 白色）+ `gfinc 25,25,25` 铺成半透明路径；
     *   ② 光标格 `gfini` 后描白框（283552 / 283605）；
     *   ③ `txttargetnpc`（283056）在左下角 `x=100, y=var_217-45-行号*20` 打 3 行信息。
     * 本项目 0-GW 之前只画了光标、信息走 HTML 弹窗；现在按原版全部画到画布上：
     *   · 路径：只在瞄准会话进行中画（确认锁定后就退出光标模式，不再残留覆盖层）；
     *   · 信息：瞄准会话进行中显示（锁定后由消息窗播报一次）。
     */
    drawTargetOverlay(game, startX, startY) {
      const ctx = this.ctx;
      const Aim = Elona.Aim;
      if (!Aim || !game || !game.player) return;
      const cur = Aim.cursor || null;
      // 确认锁定后（Aim.s = null）不再画任何覆盖层：原版锁定成功就退出光标模式，
      //   只有绿色的「目标框」是旧实现的残留，会让玩家以为还在瞄准。
      if (!cur) return;
      const me = game.player;
      const dest = { x: cur.x | 0, y: cur.y | 0 };

      // ① 半透明路径
      if (dest && Aim.pathCells) {
        const cells = Aim.pathCells(game, me.x | 0, me.y | 0, dest.x, dest.y, 40);
        for (const c of cells) {
          const vx = c.x - startX, vy = c.y - startY;
          if (vx < 0 || vy < 0 || vx >= this.viewW || vy >= this.viewH) continue;
          const px = vx * TILE, py = vy * TILE;
          ctx.fillStyle = 'rgba(255,255,255,0.28)';
          ctx.fillRect(px, py, TILE, TILE);
          ctx.fillStyle = 'rgba(255,255,255,0.10)';
          ctx.fillRect(px + 6, py + 6, TILE - 12, TILE - 12);
        }
      }

      // ② 光标
      const box = (x, y, fill, stroke) => {
        const vx = x - startX, vy = y - startY;
        if (vx < 0 || vy < 0 || vx >= this.viewW || vy >= this.viewH) return;
        const px = vx * TILE, py = vy * TILE;
        ctx.fillStyle = fill;
        ctx.fillRect(px, py, TILE, TILE);
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 2;
        ctx.strokeRect(px + 1, py + 1, TILE - 2, TILE - 2);
      };
      const info = Aim.inspect(game, { skipLos: Aim.s && Aim.s.skipLos });
      // 看不见的格子用红色提示（283740 会拦下锁定；skipLos 时始终视作可见）
      box(cur.x, cur.y, info.inSight ? 'rgba(255,255,255,.42)' : 'rgba(255,80,80,.35)',
        info.inSight ? '#ffffff' : '#ff9090');

      // ③ 左下角的目标信息（只在瞄准中显示）
      if (cur && Aim.describe) {
        const info = Aim.describe(game);
        const lines = (info && info.lines) || [];
        if (lines.length) {
          const baseY = UI_TOP - 52;                 // var_217 - var_810 - 45（留出与消息窗的间距）
          ctx.save();
          ctx.font = FONT_UI(13);                    // 源码 14 - var_205*2
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          for (let i = 0; i < lines.length; i++) {
            // 数组第 0 行是「现在目标是…」，原版画在最高处；最后一行贴着 baseY
            const ty = baseY - (lines.length - 1 - i) * 20;
            if (ty < 0) continue;
            const tx = 100;
            // 黑描边 + 白字：亮色地形（草地/雪地）上也读得清
            ctx.lineWidth = 3;
            ctx.strokeStyle = 'rgba(0,0,0,.9)';
            ctx.lineJoin = 'round';
            ctx.strokeText(lines[i], tx, ty);
            ctx.fillStyle = '#ffffff';
            ctx.fillText(lines[i], tx, ty);
          }
          ctx.restore();
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
        }
      }
    }

    /** 事件 21 的粒子效果（mef type 7 删除时）——近似 *label_4376 209874-209919 */
    drawEffects(game, startX, startY) {
      if (!game.effects || !game.effects.length) return;
      const ctx = this.ctx;
      const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
      const px = game.player.x, py = game.player.y;
      const ox = 8, oy = 5;
      const sx = (startX === undefined) ? (px - ox) : startX;
      const sy = (startY === undefined) ? (py - oy) : startY;
      // 定期清理已结束的动画，避免 game.effects 无限累积
      for (let i = game.effects.length - 1; i >= 0; i--) {
        const ef = game.effects[i];
        const maxDur = ef.kind === 'beam' ? ((ef.dur | 0) || 500) * 1.85
          : ef.kind === 'particles' ? 950
          : ef.kind === 'deathfrag' ? 150
          : ((ef.dur | 0) || 900) + 120;
        if (now - (ef.t || 0) > maxDur) game.effects.splice(i, 1);
      }
      for (const e of game.effects) {
        if (e.kind === 'beam') { this.drawBeam(e, now, sx, sy); continue; }
        if (e.kind === 'ball') { this.drawBall(e, now, sx, sy); continue; }
        if (e.kind === 'breath') { this.drawBreath(e, now, sx, sy); continue; }
        if (e.kind === 'bolt') { this.drawBolt(e, now, sx, sy); continue; }
        if (e.kind === 'sparkle') { this.drawSparkle(e, now, sx, sy); continue; }
        if (e.kind === 'rain') { this.drawRain(e, now, sx, sy); continue; }
        if (e.kind === 'meteor') { this.drawMeteor(e, now, sx, sy); continue; }
        // 0-HS：`animeload N`（角色动画）与 `var_1117 = 15`（投掷飞行）
        if (e.kind === 'anime') { this.drawCharaAnime(e, now, sx, sy); continue; }
        if (e.kind === 'throwfly') { this.drawThrowFly(e, now, sx, sy); continue; }
        // A522：能力过场立绘（210326-210350 的 10 帧 grotate 演出）
        if (e.kind === 'cutin') { this.drawCutin(e, now); continue; }
        // 0-ZA1：敌人被击杀时的崩散（animeblood，194903-195106）
        if (e.kind === 'deathfrag') { this.drawDeathFrag(e, now, sx, sy); continue; }
        if (e.kind !== 'particles') continue;
        const age = (now - e.t) / 900;                 // 0 → 1
        if (age < 0 || age > 1) continue;
        const cx = (e.x - px + ox) * TILE + TILE / 2;
        const cy = (e.y - py + oy) * TILE + TILE / 2;
        ctx.fillStyle = `rgba(255,240,180,${(1 - age).toFixed(3)})`;
        for (let i = 0; i < 24; i++) {
          const a = (i / 24) * Math.PI * 2;
          const r = age * TILE * 1.6;
          const s = 3 * (1 - age) + 1;
          ctx.fillRect(cx + Math.cos(a) * r, cy + Math.sin(a) * r - age * 24, s, s);
        }
      }
    }

    /** `animeload N` 用的动画贴图（`assets/graphic/anime{N}.bmp`），按编号缓存 */
    animeSheet(id) {
      if (!this._animeCache) this._animeCache = {};
      const k = id | 0;
      if (this._animeCache[k] === undefined) {
        const im = new Image();
        im.src = 'assets/graphic/anime' + k + '.bmp';
        this._animeCache[k] = im;
      }
      return this._animeCache[k];
    }

    /**
     * 角色动画（源码 `animeload N, chara`）。
     * 贴图是 96×96 一帧、从左到右排（多行时先行后列），原版 `gmode 2` 加算绘制，
     * 黑色即透明 —— 这里用 `lighter` 复现，所以不需要抠图。
     * 帧间隔按源码 `var_1072`（毫秒/帧，投掷路径里源码会临时抬到 50），取 50ms。
     */
    drawCharaAnime(e, now, startX, startY) {
      const img = this.animeSheet(e.id);
      if (!img || !img.complete || !img.naturalWidth) return;
      const F = 96;
      const cols = Math.max(1, Math.floor(img.naturalWidth / F));
      const rows = Math.max(1, Math.floor(img.naturalHeight / F));
      const total = cols * rows;
      const age = now - e.t;
      if (age < 0) return;
      const fi = Math.floor(age / 50);
      if (fi >= total) return;
      const sx0 = (fi % cols) * F;
      const sy0 = Math.floor(fi / cols) * F;
      const dx = (e.x - startX + 0.5) * TILE - F / 2;
      const dy = (e.y - startY + 0.5) * TILE - F / 2;
      const ctx = this.ctx;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.drawImage(img, sx0, sy0, F, F, dx, dy, F, F);
      ctx.restore();
    }

    /**
     * A522：能力过场立绘（源码 210326-210475，*label_2111 的 var_1302==66 分支）。
     * 原版把 user/graphic2/cutinN.bmp 贴进缓冲，随后 10 帧 grotate 旋转放大
     * （角度 200/400/500/600…×var_1331，尺寸 200→600），并 snd 177（在 game.playCutin）。
     * 网页用 Canvas translate/rotate/scale 复现这 10 帧；gmode 4 的 alpha 250 ≈ 0.98。
     */
    cutinSheet(no) {
      if (!this._cutinCache) this._cutinCache = Object.create(null);
      const k = no | 0;
      if (this._cutinCache[k] === undefined) {
        const im = new Image();
        im.src = 'assets/user/graphic2/cutin' + k + '.bmp';
        this._cutinCache[k] = im;
      }
      return this._cutinCache[k];
    }

    drawCutin(e, now) {
      const img = this.cutinSheet(e.no);
      if (!img || !img.complete || !img.naturalWidth) return;
      const age = now - e.t;
      const dur = (e.dur | 0) || 1000;
      if (age < 0 || age > dur) return;
      const FRAMES = 10;
      let fi = Math.floor(age / (dur / FRAMES));
      if (fi >= FRAMES) fi = FRAMES - 1;
      // 源码 210355-210410 的 grotate 尺寸序列（200,400,500,600,600…）；
      // 角度按帧线性放大，模拟绕中心旋转切入。var_1331 原版取 1（正常演出）。
      const scale = [0.67, 1.0, 1.33, 1.6, 1.73, 1.8, 1.87, 1.93, 2.0, 2.0][fi];
      const spin = (200 + fi * 80) * Math.PI / 180;
      const ctx = this.ctx;
      const W = UI_W, H = UI_H;
      ctx.save();
      ctx.globalAlpha = 0.98;                    // gmode 4, alpha 250
      ctx.translate(W / 2, H / 2 - 40);          // 源码 y 偏移 -88
      ctx.rotate(Math.sin(spin) * 0.45);         // 旋转切入，避免整圈倒置
      const dw = 300 * scale, dh = 250 * scale;
      ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
      ctx.restore();
    }

    /**
     * 投掷物飞行（源码 340898 `var_1117 = 15` + `gosub *label_2111`）。
     * 原版是逐帧 gcopy/gzoom 叠加，网页用「物品图标沿抛物线飞过」等价表现。
     */
    drawThrowFly(e, now, startX, startY) {
      const dur = (e.dur | 0) || 260;
      const age = now - e.t;
      if (age < 0 || age > dur) return;
      const t = age / dur;
      const x0 = (e.x0 - startX + 0.5) * TILE;
      const y0 = (e.y0 - startY + 0.5) * TILE;
      const x1 = (e.x1 - startX + 0.5) * TILE;
      const y1 = (e.y1 - startY + 0.5) * TILE;
      const cx = x0 + (x1 - x0) * t;
      const cy = y0 + (y1 - y0) * t - Math.sin(t * Math.PI) * TILE * 1.2;
      const ctx = this.ctx;
      if (this.itemSheet && Elona.ItemDB) {
        const gid = Elona.ItemDB.graphic(e.itemId);
        if (Number.isFinite(gid) && gid >= 0) {
          const sx = (gid % COLS) * TILE, sy = Math.floor(gid / COLS) * TILE;
          if (sx + TILE <= this.itemSheet.width && sy + TILE <= this.itemSheet.height) {
            ctx.drawImage(this.itemSheet, sx, sy, TILE, TILE,
              cx - TILE / 2, cy - TILE / 2, TILE, TILE);
            return;
          }
        }
      }
      ctx.fillStyle = '#ffe8a0';
      ctx.fillRect(cx - 3, cy - 3, 6, 6);
    }

    /**
     * 射线动画 —— 沿 `get_route` 的路径逐格飞出（0-GW）。
     * 与伤害结算无关（伤害在 Spell.effectType1 里已经算完），只是把「射线沿着
     * 锁定路径移动」这件事画出来：头部一格最亮，尾部依次变淡，结束时整体消失。
     */
    drawBeam(e, now, startX, startY) {
      const cells = e.cells || [];
      if (!cells.length) return;
      const dur = (e.dur | 0) || 500;
      const t = (now - e.t) / dur;                 // 0 → 1（飞行），>1 淡出
      if (t < 0 || t > 1.8) return;
      const fade = t <= 1 ? 1 : Math.max(0, 1 - (t - 1) / 0.8);
      const n = cells.length;
      const col = e.color || '#dff0ff';
      const ctx = this.ctx;
      // 格中心（世界坐标已换算成屏幕像素）
      const px = (i) => ((cells[Math.max(0, Math.min(n - 1, i))].x - startX) * TILE) + TILE / 2;
      const py = (i) => ((cells[Math.max(0, Math.min(n - 1, i))].y - startY) * TILE) + TILE / 2;
      const pos = Math.min(n, Math.max(0, t * n));     // 头部在「第几格」
      const whole = Math.min(n, Math.floor(pos));
      const pts = [];
      for (let i = 0; i < whole; i++) pts.push([px(i), py(i)]);
      if (whole < n) {
        const f = pos - whole;
        const a = Math.max(0, whole - 1);
        pts.push([px(a) + (px(whole) - px(a)) * f, py(a) + (py(whole) - py(a)) * f]);
      }
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      // 光束主体：外层彩色 + 内层白芯
      if (pts.length >= 2) {
        const stroke = (color, alpha, w) => {
          ctx.strokeStyle = this._rgba(color, alpha);
          ctx.lineWidth = w;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.beginPath();
          ctx.moveTo(pts[0][0], pts[0][1]);
          for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
          ctx.stroke();
        };
        stroke(col, 0.30 * fade, TILE * 0.52);
        stroke(col, 0.45 * fade, TILE * 0.26);
        stroke('#ffffff', 0.60 * fade, TILE * 0.10);
      }
      // 头部光核
      const hx = pts.length ? pts[pts.length - 1][0] : px(0);
      const hy = pts.length ? pts[pts.length - 1][1] : py(0);
      const hg = ctx.createRadialGradient(hx, hy, 1, hx, hy, TILE * 0.45);
      hg.addColorStop(0, this._rgba('#ffffff', 0.9 * fade));
      hg.addColorStop(0.4, this._rgba(col, 0.6 * fade));
      hg.addColorStop(1, this._rgba(col, 0));
      ctx.fillStyle = hg;
      ctx.beginPath();
      ctx.arc(hx, hy, TILE * 0.45, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    /**
     * 离屏缓存一张带元素调色的单帧动画切片（模拟源码 `gfdec2` 按元素 RGB 染色）。
     * 原版 anime5/34/51 等是灰度/白底发光贴图，先用 multiply 染上元素色，再用 lighter 叠到主画布。
     */
    _tintedFrame(img, sx, sy, sw, sh, color) {
      const key = `${img.src}|${sx},${sy},${sw},${sh}|${color}`;
      if (!this._tintCache) this._tintCache = Object.create(null);
      if (this._tintCache[key]) return this._tintCache[key];
      const cv = document.createElement('canvas');
      cv.width = sw; cv.height = sh;
      const cx = cv.getContext('2d');
      cx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
      if (color && color !== '#ffffff') {
        cx.globalCompositeOperation = 'multiply';
        cx.fillStyle = color;
        cx.fillRect(0, 0, sw, sh);
        cx.globalCompositeOperation = 'destination-in';
        cx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
      }
      if (Object.keys(this._tintCache).length > 128) this._tintCache = Object.create(null);
      this._tintCache[key] = cv;
      return cv;
    }

    /**
     * 球形/范围魔法动画（源码 *label_2111 `var_1302 == 2`，206145-206229）。
     * 使用 `anime5.bmp`（960×144）：
     *   · 第 0 行 (0..96)：10 帧 96×96 中心爆发；
     *   · 第 2 行 (y=96)：10 帧 48×48 范围内每格能量球贴图；
     *   按元素主色调染色后以 `lighter` 加算绘制。
     */
    drawBall(e, now, startX, startY) {
      const dur = (e.dur | 0) || 520;
      const age = now - e.t;
      if (age < 0 || age > dur) return;
      const fi = Math.min(9, Math.floor((age / dur) * 10));
      const col = e.color || '#dff0ff';
      const img = this.animeSheet(5);
      const ctx = this.ctx;
      const cells = e.cells || [];
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      if (img && img.complete && img.naturalWidth >= 960 && img.naturalHeight >= 144) {
        // 范围内每格 48×48（anime5.bmp y=96）
        const cellFr = this._tintedFrame(img, fi * 48, 96, 48, 48, col);
        for (const c of cells) {
          const vx = c.x - startX, vy = c.y - startY;
          if (vx < 0 || vy < 0 || vx >= this.viewW || vy >= this.viewH) continue;
          ctx.drawImage(cellFr, vx * TILE, vy * TILE, TILE, TILE);
        }
        // 中心 96×96 爆发（anime5.bmp y=0）
        const cx = (e.x - startX + 0.5) * TILE;
        const cy = (e.y - startY + 0.5) * TILE;
        const centerFr = this._tintedFrame(img, fi * 96, 0, 96, 96, col);
        ctx.globalAlpha = Math.max(0.2, 1 - (fi * fi * 2) / 250);
        ctx.drawImage(centerFr, cx - 48, cy - 48, 96, 96);
      } else {
        // 贴图未就绪时的矢量兜底
        const t = age / dur;
        const alpha = (1 - t) * 0.65;
        ctx.fillStyle = this._rgba(col, alpha);
        for (const c of cells) {
          const vx = c.x - startX, vy = c.y - startY;
          if (vx < 0 || vy < 0 || vx >= this.viewW || vy >= this.viewH) continue;
          ctx.fillRect(vx * TILE + 4, vy * TILE + 4, TILE - 8, TILE - 8);
        }
      }
      ctx.restore();
    }

    /**
     * 吐息/放射动画（源码 *label_2111 `var_1302 == 3`，205780-205869）。
     * 使用 `anime51.bmp`（576×96，6 帧 96×96，音波系用 `anime34.bmp`），沿目标方向旋转铺在每个扩散格上。
     */
    drawBreath(e, now, startX, startY) {
      const dur = (e.dur | 0) || 340;
      const age = now - e.t;
      if (age < 0 || age > dur) return;
      const fi = Math.min(5, Math.floor((age / dur) * 6));
      const col = e.color || '#dff0ff';
      const img = this.animeSheet(e.isSound ? 34 : 51);
      const cells = e.cells || [];
      if (!cells.length) return;
      const ang = Math.atan2((e.y1 | 0) - (e.y0 | 0), (e.x1 | 0) - (e.x0 | 0)) + Math.PI / 2;
      const ctx = this.ctx;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = Math.max(0.25, 1 - (fi * fi * 2) / 250);
      if (img && img.complete && img.naturalWidth >= 576 && img.naturalHeight >= 96) {
        const fr = this._tintedFrame(img, fi * 96, 0, 96, 96, col);
        for (const c of cells) {
          const vx = c.x - startX, vy = c.y - startY;
          if (vx < 0 || vy < 0 || vx >= this.viewW || vy >= this.viewH) continue;
          const cx = (vx + 0.5) * TILE, cy = (vy + 0.5) * TILE;
          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate(ang);
          ctx.drawImage(fr, -48, -48, 96, 96);
          ctx.restore();
        }
      } else {
        ctx.fillStyle = this._rgba(col, 0.55 * (1 - age / dur));
        for (const c of cells) {
          const vx = c.x - startX, vy = c.y - startY;
          if (vx < 0 || vy < 0 || vx >= this.viewW || vy >= this.viewH) continue;
          ctx.fillRect(vx * TILE + 6, vy * TILE + 6, TILE - 12, TILE - 12);
        }
      }
      ctx.restore();
    }

    /** 单体魔法箭/投射物飞行动画（源码 *label_2111 `var_1302 == 1 / 17`，208134-208163） */
    drawBolt(e, now, startX, startY) {
      const dur = (e.dur | 0) || 220;
      const age = now - e.t;
      if (age < 0 || age > dur) return;
      const t = age / dur;
      const col = e.color || '#dff0ff';
      const x0 = (e.x0 - startX + 0.5) * TILE;
      const y0 = (e.y0 - startY + 0.5) * TILE;
      const x1 = (e.x1 - startX + 0.5) * TILE;
      const y1 = (e.y1 - startY + 0.5) * TILE;
      const cx = x0 + (x1 - x0) * t;
      const cy = y0 + (y1 - y0) * t;
      const ctx = this.ctx;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      // 尾迹
      ctx.strokeStyle = this._rgba(col, 0.65 * (1 - t * 0.4));
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x0 + (x1 - x0) * Math.max(0, t - 0.32), y0 + (y1 - y0) * Math.max(0, t - 0.32));
      ctx.lineTo(cx, cy);
      ctx.stroke();
      // 光球弹头
      const g = ctx.createRadialGradient(cx, cy, 1, cx, cy, 14);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.35, this._rgba(col, 0.9));
      g.addColorStop(1, this._rgba(col, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, 14, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    /** 治疗/Buff/Debuff/传送星尘粒子（源码 *label_2111 `var_1302 == 5 / 6 / 11`，205752-205776） */
    drawSparkle(e, now, startX, startY) {
      const dur = (e.dur | 0) || 460;
      const age = now - e.t;
      if (age < 0 || age > dur) return;
      const t = age / dur;
      const col = e.color || '#ffe878';
      const vx = e.x - startX, vy = e.y - startY;
      if (vx < -1 || vy < -1 || vx > this.viewW || vy > this.viewH) return;
      const bx = vx * TILE + TILE / 2;
      const by = vy * TILE + TILE / 2;
      const dir = e.up === false ? 1 : -1;
      const ctx = this.ctx;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = this._rgba(col, (1 - t) * 0.9);
      for (let i = 0; i < 14; i++) {
        const seed = (i * 73 + (e.x | 0) * 19 + (e.y | 0) * 31) % 360;
        const a = (seed * Math.PI) / 180;
        const rx = Math.cos(a) * (6 + (i % 4) * 5);
        const ry = dir * t * (18 + (i % 5) * 4) + Math.sin(a) * 6;
        const sz = Math.max(1.5, (1 - t) * 4.5);
        ctx.fillRect(bx + rx - sz / 2, by + ry - sz / 2, sz, sz);
      }
      ctx.restore();
    }

    /** 治愈之雨/狂气治愈之雨（源码 *label_2111 `var_1302 == 46`） */
    drawRain(e, now, startX, startY) {
      const dur = (e.dur | 0) || 650;
      const age = now - e.t;
      if (age < 0 || age > dur) return;
      const t = age / dur;
      const col = e.color || '#ffd878';
      const ctx = this.ctx;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = this._rgba(col, (1 - t) * 0.7);
      ctx.lineWidth = 2;
      for (let i = 0; i < 40; i++) {
        const rx = ((i * 97 + Math.floor(t * 20)) % Math.max(1, UI_W));
        const ry = (((i * 53) % UI_TOP) + t * 140) % UI_TOP;
        ctx.beginPath();
        ctx.moveTo(rx, ry);
        ctx.lineTo(rx - 4, ry + 14);
        ctx.stroke();
      }
      ctx.restore();
    }

    /** 流星魔法（源码 *label_2111 `var_1302 == 22`，209793-209860，anime17.bmp） */
    drawMeteor(e, now) {
      const dur = (e.dur | 0) || 950;
      const age = now - e.t;
      if (age < 0 || age > dur) return;
      const t = age / dur;
      const img = this.animeSheet(17);
      const ctx = this.ctx;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const count = 18;
      for (let i = 0; i < count; i++) {
        const phase = t * 1.4 - (i % 5) * 0.08;
        if (phase < 0 || phase > 1) continue;
        const tx = ((i * 137 + 80) % Math.max(1, UI_W - 60)) + 30;
        const ty = ((i * 89 + 60) % Math.max(1, UI_TOP - 60)) + 30;
        const mx = tx + (1 - Math.min(1, phase * 1.4)) * 180;
        const my = ty - (1 - Math.min(1, phase * 1.4)) * 220;
        if (img && img.complete && img.naturalWidth >= 960 && img.naturalHeight >= 192) {
          if (phase < 0.7) {
            const fi = Math.min(7, Math.floor((phase / 0.7) * 8));
            ctx.drawImage(img, fi * 96, 0, 96, 96, mx - 48, my - 48, 96, 96);
          } else {
            const ei = Math.min(4, Math.floor(((phase - 0.7) / 0.3) * 5));
            ctx.drawImage(img, ei * 192, 96, 192, 96, tx - 96, ty - 48, 192, 96);
          }
        } else {
          ctx.fillStyle = this._rgba('#ff7830', 1 - phase);
          ctx.beginPath();
          ctx.arc(mx, my, 8, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }

    /** '#rrggbb' + alpha → rgba() 字符串（光束用） */
    _rgba(hex, a) {
      const h = String(hex || '#ffffff').replace('#', '');
      const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
      const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
      return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
    }

    // =====================================================================
    // HUD / 消息窗 —— 严格按 *label_2102 / *label_2106 / msg_write 的坐标绘制
    // =====================================================================

    /** 无阴影文字（对应 HSP 的 mes） */
    text(s, x, y, color, font) {
      const ctx = this.ctx;
      ctx.font = font; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      ctx.fillStyle = color; ctx.fillText(s, x, y);
    }

    /** 带黑色描边的白字（对应 HSP 的 bmes） */
    btext(s, x, y, color, font) {
      const ctx = this.ctx;
      ctx.font = font; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      ctx.fillStyle = '#000'; ctx.fillText(s, x + 1, y + 1);
      ctx.fillStyle = color; ctx.fillText(s, x, y);
    }

    /**
     * 天气滤镜 —— 原版用独立的雨/雪图层（cell_draw 的天气段），
     * 本项目没有对应素材，改为在整张地图上叠一层半透明色 + 程序化雨/雪粒子（A21）。
     * 以太风用紫色调，与原版 `envEffect` 的氛围一致。
     */
    drawWeatherOverlay(game) {
      if (Elona.Options && Elona.Options.values && Elona.Options.values.envEffect === 0) return;
      if (!Elona.Weather || !game) return;
      const w = Elona.Weather.current(game);
      if (!w) return;
      const ctx = this.ctx;
      const tint = {
        1: 'rgba(130,40,160,0.13)',   // 以太风
        2: 'rgba(225,235,255,0.16)',  // 雪
        3: 'rgba(40,70,130,0.12)',    // 雨
        4: 'rgba(20,40,90,0.20)',     // 暴雨
      }[w];
      if (!tint) return;
      ctx.save();
      ctx.fillStyle = tint;
      ctx.fillRect(0, 0, UI_W, UI_TOP);
      // A21：程序化雨/雪（原版是独立的雨滴/雪花图层，没有位图素材）
      this.drawWeatherParticles(w);
      ctx.restore();
    }

    /** 雨/雪粒子的绘制（只在天气 2/3/4 生效；坐标按时间推进，不消耗游戏随机数） */
    drawWeatherParticles(w) {
      if (w !== 2 && w !== 3 && w !== 4) return;
      const ctx = this.ctx;
      const now = (typeof performance !== 'undefined' && performance.now)
        ? performance.now() : Date.now();
      const t = now / 1000;
      ctx.beginPath();
      ctx.rect(0, 0, UI_W, UI_TOP);
      ctx.clip();
      if (w === 2) {
        // 雪：白色小点，缓慢下落 + 横向摆动
        const P = this._snowP || (this._snowP = makeParticles(90));
        ctx.fillStyle = 'rgba(255,255,255,0.75)';
        for (const p of P) {
          const y = (p.y + t * (14 + p.s * 10)) % (UI_TOP + 20) - 10;
          const x = (p.x + Math.sin(t * 0.8 + p.ph) * 12 + UI_W) % UI_W;
          const r = 1 + p.s * 1.2;
          ctx.fillRect(x, y, r, r);
        }
      } else {
        // 雨：斜线；暴雨（4）更多更长更快
        const heavy = w === 4;
        const P = this._rainP || (this._rainP = makeParticles(heavy ? 260 : 150));
        ctx.strokeStyle = heavy ? 'rgba(185,205,235,0.55)' : 'rgba(190,210,240,0.42)';
        ctx.lineWidth = 1;
        const speed = heavy ? 900 : 620;
        const len = heavy ? 18 : 12;
        for (const p of P) {
          const y = (p.y + t * (speed * (0.8 + p.s * 0.4))) % (UI_TOP + 40) - 20;
          const x = (p.x - t * (heavy ? 160 : 110) + p.ph * 3) % UI_W;
          const xx = x < 0 ? x + UI_W : x;
          ctx.moveTo(xx, y);
          ctx.lineTo(xx - len * 0.28, y + len);
        }
        ctx.stroke();
      }
    }

    /**
     * 0-Z9t：全图昼夜色调 —— *label_2468（start.hsp 249342-249564）。
     * 原版按小时算 var_400 RGB 后以 `gmode 4 alpha 30` 半透明盖在整张地图上。
     * 项目已有 ResidualMap.lighting() 计算（数据表 residual_map.json），
     * 此前是死代码；这里把它的结果真正画出来。
     */
    drawDayNightTone(game) {
      if (!game || !Elona.Light || !Elona.Light.tone) return;
      const t = Elona.Light.tone(game);
      if (!t) return;
      const [r, g, b] = t.rgb;
      if ((r | 0) === 0 && (g | 0) === 0 && (b | 0) === 0) return;  // 白天不遮
      const ctx = this.ctx;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, UI_W, UI_TOP);
      ctx.clip();
      ctx.fillStyle = `rgba(${r},${g},${b},${t.alpha})`;
      ctx.fillRect(0, 0, UI_W, UI_TOP);
      ctx.restore();
    }

    /**
     * 0-Z9u / 0-Z9y：黑暗遮罩 —— 源码 33039 / 35858 / 35901 的 var_828。
     * alpha 越小越亮：`var_65(89)`（画面亮度选项，默认 70）；
     * 火把点燃且在 地城 kind20..27 时 -50；可见格上的光源按 (6-dist)*strength
     * **逐格**递减（以光源为中心，越往外越暗，而非整屏统一变亮）；下限 25。
     */
    drawDarkness(game, startX, startY) {
      if (!game || !game.map || !Elona.Light || !Elona.Light.baseDarkness) return;
      const L = Elona.Light;
      const base = L.baseDarkness(game);
      const sources = L.collectSources ? L.collectSources(game) : [];
      const ctx = this.ctx;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, UI_W, UI_TOP);
      ctx.clip();
      if (!sources.length) {
        const a = Math.max(L.DARK_FLOOR, base | 0);
        ctx.fillStyle = `rgba(0,0,0,${(a / 255).toFixed(3)})`;
        ctx.fillRect(0, 0, UI_W, UI_TOP);
        ctx.restore();
        return;
      }
      const sx0 = startX | 0, sy0 = startY | 0;
      const map = game.map;
      let lastA = -1;
      for (let vy = 0; vy < this.viewH; vy++) {
        const my = sy0 + vy;
        for (let vx = 0; vx < this.viewW; vx++) {
          const mx = sx0 + vx;
          if (my < 0 || my >= map.height || mx < 0 || mx >= map.width) continue;
          const a = L.darknessAt(game, mx, my, base, sources);
          if (a !== lastA) {
            ctx.fillStyle = `rgba(0,0,0,${(a / 255).toFixed(3)})`;
            lastA = a;
          }
          ctx.fillRect(vx * TILE, vy * TILE, TILE, TILE);
        }
      }
      ctx.restore();
    }

    /**
     * 0-FY：火把光照 —— 353931-353954 的 var_65(37) 与 249360-249375 的画面色调。
     *   原版点火把时把夜间色调改为 (80,65,50) 的暖棕，并把 var_1893 从 15 降到 8；
     *   33041 在野外地图另给亮度 -50。网页版用「以玩家为中心的径向暖光 + 外围压暗」
     *   表达同一效果，且**只在火把点亮时**叠加，避免改变默认的白天画面。
     */
    drawTorchLight(game, startX, startY) {
      if (!game || !game.getV65 || (game.getV65(37) | 0) !== 1) return;
      const ctx = this.ctx;
      const hour = game.getV65(13) | 0;
      const night = hour >= 20 || hour < 6;
      const R = TILE * 8;                       // var_1893 = 8 格
      const px = (game.player.x - startX + 0.5) * TILE;
      const py = (game.player.y - startY + 0.5) * TILE;
      const outer = night ? 'rgba(24,16,8,0.58)' : 'rgba(40,26,8,0.18)';
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, UI_W, UI_TOP);
      ctx.clip();
      const grad = ctx.createRadialGradient(px, py, R * 0.12, px, py, R);
      grad.addColorStop(0, 'rgba(255,196,110,0.02)');
      grad.addColorStop(0.6, night ? 'rgba(120,80,35,0.10)' : 'rgba(255,205,120,0.02)');
      grad.addColorStop(1, outer);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, UI_W, UI_TOP);
      ctx.restore();
    }

    drawHud(game) {
      if (!this.ui) return;
      const p = game.player;
      if (!p || !game.map) return;

      // *label_2102：底部条（0,448,192,16）+ 消息窗底纹（496,528,192,72）
      for (let x = 0; x < UI_W; x += 192) {
        const w = Math.min(192, UI_W - x);
        this.gcopy(0, 448, w, 16, x, UI_BOTTOM);
        this.gcopy(496, 528, w, 72, x, MSG_TOP);
      }
      this.gcopy(120, 504, UI_LEFT, 88, 0, MSG_TOP);          // 左面板
      this.gspr(208, 376, 16, 16, UI_LEFT + 6, UI_BOTTOM);    // 模式图标
      for (let c = 0; c < 10; c++) {                          // 10 个状态图标
        const xoff = c === 8 ? 8 : (c === 9 ? 14 : 0);
        this.gspr(c * 16, 376, 16, 16, UI_LEFT + c * 47 + 148 + xoff, UI_BOTTOM + 1);
      }
      // 地图名（var_494(0)）/ 层数（maplevel）
      // 0-ZAv：原版 `var_494(0) = mapname(var_65(20))` 是汉化名；网页版地图.name
      //   是内部文件名（vernis / home0 / crop_1），此前直接画出来就是英文。
      const mapLabel = (game.mapLabel ? game.mapLabel() : '') || game.map.name || '';
      this.text(String(mapLabel).slice(0, 16), UI_LEFT + 24, UI_BOTTOM + 2, '#000', FONT_MAP);

      // 0-Z38 / *label_4325：原版按 `/` 后是由展开窗口独占画面 —— 底部 HP/MP/金钱栏
      //   （x > UI_LEFT）会被窗口盖住，否则数值条压在消息上就看不清了；左侧数据栏
      //   （Lv / 技能经验等，x < UI_LEFT）露在窗口外仍可见。所以先画状态栏、再画消息。
      //   未展开时消息与状态栏不重叠，顺序无影响。
      this.drawBars(p);
      this.drawStatSlots(p);
      this.drawMoney(p);
      this.drawStatusLines(p, game);
      this.drawMessages();
      // 0-DD：界面增强层（时钟 / 技能监视 / 法术状态 / 小地图）
      if (Elona.Hud) {
        Elona.Hud.drawClock(this, game);
        Elona.Hud.drawWatch(this, game);        // 0-DF：只画玩家锁定过的条目（透明）
        Elona.Hud.drawSkillMonitor(this, game); // F2 调试用全表（默认关闭）
        Elona.Hud.drawBuffBox(this, game);
        Elona.Hud.drawMinimap(this, game);
      }
    }

    /** HP/MP 条与睡意/满腹度细条（203124-203226） */
    drawBars(p) {
      // 原版 var_1262/1264 = 258/398；界面上把两条一起往前（左）挪一段，
      // 让它们靠近左侧 Lv 区、与右侧 Sp/金钱之间留出更清楚的间隔。
      const BAR_SHIFT = 56;
      const x1 = idiv(UI_W - 84, 2) - 100 - BAR_SHIFT;   // 258 → 202
      const x2 = idiv(UI_W - 84, 2) + 40 - BAR_SHIFT;    // 398 → 342
      const y = UI_TOP - 12;                 // var_1263/1265 = 500

      // 0-DF：去掉 0-DD 加的半透明暗底 —— 原版数值条直接压在地形上
      this.gcopy(312, 504, 104, 15, x1, y);       // HP 框
      this.gcopy(312, 504, 104, 15, x2 - 10, y);  // MP 框

      const hp = p.get(50) | 0, hpMax = p.get(51) | 0;
      if (hp > 0) {
        const w = Math.min(100, idiv(hp * 84, hpMax));
        this.gcopy(412 - w, 520, w, 5, x1 + 16, y + 5);
      }
      // HP 下方细条：var_58(182) = **斗志**（203137-203151）
      //   0..100 用普通条；>100（変身/進化/高品质）用「超级条」并按其超出量绘制
      const sat = p.get(182) | 0;
      if (sat > 0 && sat <= 100) {
        const w = Math.min(100, idiv(sat * 84, 100));
        this.gcopy(412 - w, 525, w, 2, x1 + 16, y + 10);
      } else if (sat > 100) {
        const w = Math.min(100, idiv((sat - 100) * 84, 100));
        this.gcopy(1439 - w, 492, w, 2, x1 + 16, y + 10);
      }
      // MP 下方细条：var_58(60) = **破防計量（ガードブレイク）**（203153-203164）
      //   >= 100 → 120 表示破防；每回合 -1 降到 100 归 0（216287-216305）
      //   显示上限为 0：原版任何递减点都判 >0，不会出现负值；负数只可能来自
      //   老存档/上限下调后的异常回血，这里兜底钳住，避免出现「-3%」。
      const slp = Math.max(0, p.get(60) | 0);
      if (slp > 0 && slp <= 100) {
        const w = Math.min(100, idiv(slp * 84, 100));
        this.gcopy(532 - w, 525, w, 2, x2 + 6, y + 10);
      } else if (slp > 100) {
        this.gcopy(1355, 585, 84, 2, x2 + 6, y + 10);
      }
      const mp = p.get(55) | 0, mpMax = p.get(56) | 0;
      if (mp > 0) {
        const w = Math.min(100, idiv(mp * 84, mpMax));
        this.gcopy(532 - w, 520, w, 5, x2 + 6, y + 5);
      }

      this.btext(hp + '(' + hpMax + ')', x1 + 20, y - 8, '#fff', FONT_HP);
      this.btext(mp + '(' + mpMax + ')', x2 + 10, y - 8, '#fff', FONT_HP);
      this.btext(sat + '%', x1 + 106, y + 1, '#fff', FONT_HP);
      this.btext(slp + '%', x2 + 96, y + 1, '#fff', FONT_HP);
    }

    /** 底部 10 格：8 项属性 + 速度 + DV/PV（203227-203281） */
    drawStatSlots(p) {
      const y = UI_BOTTOM + 2;               // var_1269 = 586
      for (let c = 0; c < 10; c++) {
        const x = UI_LEFT + c * 47 + 168 - 2;   // var_1268 = 302 + 47c
        if (c < 8) {
          this.gcopy(0, 440, 28, 16, x, y);
          const color = (p.get(240 + c) | 0) < 0 ? 'rgb(200,0,0)' : '#000';
          this.text(String(p.skill(10 + c) | 0), x, y, color, FONT_STAT);
        } else if (c === 8) {
          this.gcopy(0, 440, 34, 16, x + 8, y);
          const base = p.skill(18) | 0;
          const spd = Math.max(10, idiv((p.get(11) | 0) * (100 + (p.get(37) | 0)), 100));
          const color = base > spd ? 'rgb(200,0,0)' : (base < spd ? 'rgb(0,120,0)' : '#000');
          this.text(String(spd), x + 8, y, color, FONT_STAT);
        } else {
          this.gcopy(0, 440, 64, 16, x + 14, y);
          let dvMul = p.get(77) | 0, pvMul = p.get(76) | 0;
          if ((p.get(71) | 0) < 0) dvMul = 100;
          if ((p.get(70) | 0) < 0) pvMul = 100;
          let dv = idiv((p.get(71) | 0) * dvMul, 100) + dvMul - 100;   // var_1276
          let pv = idiv(((p.get(70) | 0) + idiv(pvMul, 25)) * pvMul, 100); // var_1277
          if ((p.get(60) | 0) >= 100) { dv = 0; pv = 0; }             // 睡眠中
          this.text(dv + '/' + pv, x + 14, y, '#000', FONT_STAT);
        }
      }
    }

    /** 金钱 / pp / Sp / Lv（203294-203317） */
    drawMoney(p) {
      const yy = UI_TOP - 16;                // var_1269 = 496
      // 0-DF：去掉 0-DD 加的半透明暗底（原版直接压在地形上）

      let xx = UI_W - 220;                   // var_1268 = 580
      this.gspr(0, 392, 24, 24, xx, yy - 4);
      this.btext((p.get(30) | 0) + ' gp', xx + 28, yy + 2, '#fff', FONT_STAT);
      xx = UI_W - 90;                        // 710
      this.gspr(24, 392, 24, 24, xx, yy - 4);
      this.btext((p.get(31) | 0) + ' pp', xx + 28, yy + 2, '#fff', FONT_STAT);
      this.btext('Sp' + (p.get(52) | 0) + '/' + (p.get(53) | 0),
        UI_W - 292, yy + 2, '#fff', FONT_STAT);
      this.gspr(48, 392, 24, 24, 4, yy - 4);
      this.btext('Lv' + (p.get(38) | 0) + '/' + ((p.get(36) | 0) - (p.get(35) | 0)),
        32, UI_TOP - 14, '#fff', FONT_STAT);
    }

    /** 左下方状态文字行（203327-...），先实现饥饿 / 口渴两项 */
    drawStatusLines(p, game) {
      let y = UI_TOP - 50;                   // var_1269 = 462
      const line = (txt, color) => {
        if (!txt) return;
        this.gcopy(84, 416, 95, 15, 8, y);   // var_205=1 的英文底板
        this.text(txt, 14, y + 1, color, FONT_STAT);
        y -= 20;
      };

      // 天气（203971：bmes ... var_272(var_65(17))）—— 只在非晴朗时占一行
      if (game && Elona.Weather) {
        const w = Elona.Weather.current(game);
        if (w !== 0) line(Elona.Weather.name(w), Elona.Weather.color(w));
        // 以太病：原版无数值显示，这里按千分制给出百分比（便于观察累积）
        const eth = game.getV65(Elona.Weather.V_ETHER) | 0;
        if (eth > 0) line(`以太病 ${idiv(eth % 1000, 10)}%`, 'rgb(150,0,150)');
      }

      // 0-DD：饱食 / 口渴 / 各类状态异常统一由 Hud.statusLines 提供
      //   （顺序与源码 203327+ 一致：先饥饿、再口渴，其后是 cbit/状态表条目）
      const rows = (Elona.Hud && Elona.Hud.statusLines) ? Elona.Hud.statusLines(game) : [];
      for (const r of rows) line(r.text, r.color);
    }

    // =====================================================================
    // 物品选择窗口 —— 复刻 *label_2826 / *label_2825（297090-297366）
    // =====================================================================

    /**
     * 提示栏用的按键名 —— 取 `Elona.Keys.bindings[action][0]`（config.txt 可自定义），
     * 取不到时用 fallback。空格键显示为 Space。
     */
    keyHint(actionId, fallback) {
      const b = (Elona.Keys && Elona.Keys.bindings && Elona.Keys.bindings[actionId]) || [];
      if (!b.length) return fallback;
      const k = String(b[0]);
      return k === ' ' ? 'Space' : k;
    }

    /** 物品名颜色（cs_list 的 1 模式，31620-31634） */
    itemColor(it) {
      if (!it || typeof it === 'number') return '#0a0a0a';
      let color = '#0a0a0a';
      if ((it.f[8] | 0) >= 3) {
        color = 'rgb(10,40,120)';                        // 已鉴定 = 蓝
        const b = it.f[17] | 0;
        if (b === 1) color = 'rgb(10,110,30)';           // 祝福 = 绿
        else if (b === -1) color = 'rgb(150,10,10)';     // 诅咒 = 红
        else if (b === -2) color = 'rgb(100,10,100)';    // 堕落 = 紫
      }
      // 31632-31634：`ibit(13)`（大事なもの／保持指定）→ 名称染成暗黄色，
      //   解除后回落到鉴定/祝福/诅咒色。此前只判断了装备槽，锁定后颜色不变。
      const kept = (Elona.ItemDB && Elona.ItemDB.ibit) ? (Elona.ItemDB.ibit(13, it) | 0) : 0;
      if (it.eqSlot >= 0 || kept) color = 'rgb(120,80,0)';
      return color;
    }

    /**
     * 装备窗（*label_2815 295513-295900）：
     *   行 = 种族肢体（var_121(1) → var_58(100..)），左列部位名、第二列快捷键方块、
     *   第三列装备名（空 = 「-」）、右侧重量；底部「装備重量/命中修正/ダメージ修正/DV/PV」。
     */
    drawEquipWindow(game) {
      const UI = Elona.UI, K = Elona.UiKit, E = Elona.Equipment;
      if (!UI || !K || !this.ui || !E) return;
      const ctx = this.ctx;
      const rows = UI.equipmentRows(game);
      let sel = UI.equipSel | 0;
      if (sel >= rows.length) sel = Math.max(0, rows.length - 1);
      if (sel < 0) sel = 0;
      // var_893 = 14：一页 14 行，超过时用 +/- 翻页（var_894 / var_895）
      const pages = Math.max(1, Math.ceil(rows.length / 14));
      const page = Math.min(pages - 1, Math.floor(sel / 14));
      const start = page * 14;

      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.fillRect(0, 0, UI_W, UI_H);
      K.drawWindow(ctx, this.ui, INV_X, INV_Y, INV_W, INV_H);

      // 标题页签「装備品」
      const title = '装备品';
      const tabW = 288 + Math.max(0, Math.min(200, title.length * 16 - 120));
      this.drawWindowTitleTab(INV_X + 34, INV_Y - 4, tabW, title, 1);
      if (this.decoInv) {
        const d = this.decoInv;
        ctx.drawImage(d, 0, 0, 144, 48, INV_X + INV_W - 136, INV_Y - 6, 144, 48);
        ctx.drawImage(d, 0, 48, 48, 72, INV_X + INV_W - 186, INV_Y - 6, 48, 72);
        // 情報切替 时这块装饰会盖住右侧的耐性栏，先让位
        if (!UI.invInfoCols) {
          ctx.drawImage(d, 0, 48, 48, 72, INV_X + INV_W - 246, INV_Y - 6, 48, 72);
        }
        ctx.drawImage(d, 0, 120, 48, 72, INV_X - 6, INV_Y - 6, 48, 72);
      }

      // 表头（display_topic 295618 / 295621）
      const topic = (x, label) => {
        this.gspr(120, 360, 24, 16, x, INV_Y + 37, 24, 16);
        ctx.font = K.FONT(12);
        const tw = ctx.measureText(label).width;
        K.text(ctx, label, x + 26, INV_Y + 38, '#000', K.FONT(12));
        ctx.fillStyle = '#000';
        ctx.fillRect(x + 22, INV_Y + 51, tw + 14, 1);
      };
      topic(INV_X + 28, '部位/装备品名称');
      // 295619：情報切替 时隐藏「重さ」表头，改为显示耐性栏
      const infoCols = !!UI.invInfoCols;
      if (!infoCols) topic(INV_X + 486, '重量');
      else this.drawResistHead(ctx, K, INV_X + RESIST_X, INV_Y + 40);

      // 行（var_893 = 14）
      const rowH = 19;
      ctx.save();
      ctx.beginPath();
      ctx.rect(INV_X + 26, INV_Y + 56, 588, 14 * rowH + 2);
      ctx.clip();
      for (let i = 0; i < 14; i++) {
        const idx = start + i;
        if (idx >= rows.length) break;
        const r = rows[idx];
        const rowY = INV_Y + 60 + i * rowH;
        const isSel = idx === sel;
        if (i % 2 === 0) {
          ctx.fillStyle = ROW_ALT;
          ctx.fillRect(INV_X + 70, rowY, 540, 18);
        }
        // 装备窗同样走 cs_list（295749）：光标只加亮装备名那一块，不是整行压黑
        // 部位图标（295669-295670：gcopy 3, 600 + (type-1)*24, 336, 24, 24，1:1 原尺寸）
        if (r.type >= 1 && r.type <= 11) {
          this.gspr(600 + (r.type - 1) * 24, 336, 24, 24, INV_X + 18, rowY - 4, 24, 24);
        }
        // 部位名（295666：利手槽显示「利手」而不是「手」）
        const part = r.dominant ? '利手' : E.typeName(r.type);
        ctx.font = K.FONT(12);
        K.vtext(ctx, part, INV_X + 44, rowY + 9, '#241a0c', K.FONT(12));
        // 快捷键方块（display_key 295663）
        const lx = INV_X + 92, ly = rowY - 1;
        ctx.fillStyle = isSel ? 'rgba(253,246,227,0.9)' : 'rgba(215,205,180,0.95)';
        ctx.fillRect(lx, ly, 22, 17);
        ctx.strokeStyle = '#5a4a30';
        ctx.strokeRect(lx + 0.5, ly + 0.5, 21, 16);
        K.text(ctx, 'abcdefghijklmn'.charAt(i), lx + 7, ly + 2,
          '#241a0c', K.FONT(11));
        // 装备名 / 「-」
        const it = r.item;
        let name = '-';
        let color = '#5a5040';
        if (it) {
          name = Elona.ItemDB.name(it);
          const n = it.f[0] | 0;
          if (n > 1) name = `${n} ${name}`;
          color = this.itemColor(it);
        }
        ctx.font = K.FONT(12);
        let nm = name;
        // 295...：情報切替 时名称截到 22 字符，给耐性栏让位
        if (infoCols) {
          while (nm.length > 1 && ctx.measureText(nm).width > 165) nm = nm.slice(0, -1);
        } else {
          while (nm.length > 1 && ctx.measureText(nm).width > 400) nm = nm.slice(0, -1);
        }
        // cs_list 的光标块：x+114 起、宽度 strlen*7+32+30（295749 的 prm_647=30）
        if (isSel) {
          const tw = Math.min(ctx.measureText(nm).width + 32 + 30, 480);
          this.listCursor(INV_X + 114, rowY - 1, tw);
        }
        K.vtext(ctx, nm, INV_X + 124, rowY + 9, color, K.FONT(12));
        // 耐性栏（equipinfo 31474：只画 type 2 的附魔）
        if (infoCols && it) this.drawResistRow(ctx, K, it, INV_X + RESIST_X, rowY + 2);
        // 重量（右列；空部位同样画「-」，与原版 cs_list 一致）
        ctx.font = K.FONT(12);
        if (!infoCols) {
          K.vtext(ctx, it ? K.cnvweight((it.f[7] | 0) * Math.max(1, it.f[0] | 0)) : '-',
            INV_X + 600, rowY + 9, color, K.FONT(12), 'right');
        }
      }
      ctx.restore();

      // 底部：装備重量 / 命中修正 / ダメージ修正 / DV/PV（295645-295652）
      const p = game.player;
      const w = E.totalWeight(p);
      const wc = E.weightClass(game, w);
      const dvpv = E.dvPv(p);
      const note = `装备重量: ${K.cnvweight(w)}(${E.WEIGHT_TEXT[wc]})`
        + ` 命中修正:${p.get(72) | 0} 伤害修正:${p.get(73) | 0}`
        + ` DV/PV:${dvpv.dv}/${dvpv.pv}`;
      ctx.font = K.FONT(11);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#000';
      ctx.fillText(note, INV_X + 30, INV_Y + 367);
      ctx.textAlign = 'right';
      ctx.fillText(`Page.${page + 1}/${pages}`, INV_X + INV_W - 40, INV_Y + 367);
      ctx.textAlign = 'left';
      // 295616：var_346 + var_347 + var_343（既知の情報 / 情報切替 / 閉じる）
      this.drawWindowBottomHint(INV_X, INV_Y, INV_W, INV_H,
        '↑↓[选择]  x[知识]  z[切换]  Enter[穿脱]  a~n[部位]  Esc[关闭]');
      if (UI.invInfo) this.drawItemKnowledge(game);
    }

    /**
     * 0-GU / 297030-297089：物品窗右上方的命令页签栏（`var_993 == 1`）。
     *   源码坐标：x = 800 - 650 + 156 = 306, y = 34, w = 475, h = 22
     *   底板为 `window2(..., 5, 5)` 深色木框 + 左侧翅膀 `interface.bmp (64,288,50,32)`，
     *   每项画 48×48 分类图标 `interface.bmp (288 + icon*48, 48, 48, 48)` + 中文名称 + 按键提示，
     *   当前命令图标叠加高亮；下方显示 `Tab [切换]`。
     * @param {object} game
     * @param {CanvasRenderingContext2D} ctx
     * @param {object} K
     * @param {Array<{id?:number,name:string,icon:number,key?:string,active:boolean}>} [customTabs]
     */
    drawItemCmdBar(game, ctx, K, customTabs) {
      const IC = Elona.ItemCmd;
      const UI = Elona.UI;
      let tabs = customTabs;
      if (!tabs) {
        if (!IC) return;
        // 297041-297057 的组号 → 页签条命令列表（itemcmd.tabs：任何窗口都给出完整组，
        //   连续放置/野外组缺项时回退通常组，保证「所有道具窗口都有切换页签」）
        const cmds = IC.tabs ? IC.tabs(game) : IC.commands(IC.group(game));
        if (!cmds.length) return;
        const cur = (UI && UI.currentItemCmdId) ? UI.currentItemCmdId(game) : IC.current(game);
        tabs = cmds.map((id) => ({
          id,
          name: IC.name(id, 'ch') || IC.name(id, 'jp'),
          icon: IC.icon(id),
          key: IC.keyHint(id),
          active: id === cur,
        }));
      }
      if (!tabs || !tabs.length) return;

      const barX = UI_W - 650 + 156; // 306
      const barY = 34;
      const barW = 475;
      const barH = 22;

      ctx.save();
      this.drawWindow2(barX, barY, barW, barH, 5, 5);
      // 297035-297036：左侧翅膀装饰 (64, 288, 50, 32)
      this.gspr(64, 288, 50, 32, barX - 28, barY - 8);

      const drawCenteredBText = (str, cx, ty, color, font) => {
        ctx.font = font;
        const w = ctx.measureText(str).width;
        K.btext(ctx, str, cx - w / 2, ty, color, font);
      };

      for (let i = 0; i < tabs.length; i++) {
        const t = tabs[i];
        const ix = barX + i * 44 + 20;
        const iy = barY - 24;
        if (t.icon >= 0) {
          this.gspr(288 + t.icon * 48, 48, 48, 48, ix, iy);
          if (t.active) {
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.globalAlpha = 0.28;
            this.gspr(288 + t.icon * 48, 48, 48, 48, ix, iy);
            ctx.restore();
          }
        }
        const cx = barX + i * 44 + 44;
        drawCenteredBText(t.name, cx, barY + 7, t.active ? '#ffffff' : '#a5a5a5', K.FONT(11));
        if (t.key) {
          drawCenteredBText(`(${t.key})`, cx, barY + 18, '#ebebeb', K.FONT(10));
        }
      }

      if (tabs.length > 1) {
        K.btext(ctx, 'Tab,Shift+Tab [切换]', barX + 145, barY + 30, '#ffffff', K.FONT(12));
      }
      ctx.restore();
    }

    /**
     * 0-Z96 / 源码 297196-297211（var_486 == 25 收下物品窗）右上角浮窗：
     *   Dv/Pv + 装备重量（含「重装備」等档位文字）。
     *   Dv/Pv 计算与 *label_2815 装备窗一致（297160-297175），这里按对方字段算。
     */
    drawExchangeStatPanel(game, npc) {
      if (!npc) return;
      const ctx = this.ctx, K = Elona.UiKit;
      // 放在标题页签右侧的空白处（页签最长约到 INV_X+400），避免超出 800px 画布
      const X = INV_X + INV_W - 206, Y = INV_Y - 34, W = 196, H = 62;
      ctx.save();
      // 源码 297198-297199 用 `window` 画不透明窗口；此前 fillStyle=5 是半透明暗底，
      // 会透出下面的地图道具/角色（截图里被烤肉遮挡）。改用不透明羊皮纸底。
      this.drawWindow2(X, Y, W, H, 5, 0);
      ctx.fillStyle = '#efe4c8';
      ctx.fillRect(X + 4, Y + 4, W - 8, H - 9);
      const idiv = (a, b) => Math.trunc(a / b);
      let dvRate = npc.get(77) | 0, pvRate = npc.get(76) | 0;
      if ((npc.get(71) | 0) < 0) dvRate = 100;
      if ((npc.get(70) | 0) < 0) pvRate = 100;
      let dv = idiv((npc.get(71) | 0) * dvRate, 100) + dvRate - 100;
      let pv = idiv(((npc.get(70) | 0) + idiv(pvRate, 25)) * pvRate, 100);
      if ((npc.get(60) | 0) >= 100) { dv = 0; pv = 0; }
      K.text(ctx, `Dv:${dv} Pv:${pv}`, X + 12, Y + 12, '#0a0a0a', K.FONT(12));
      const w = (npc.get(64) | 0);
      const wc = Elona.Equipment ? Elona.Equipment.weightClass(game, w) : 0;
      const wt = (Elona.Equipment && Elona.Equipment.WEIGHT_TEXT[wc]) || '中装备';
      K.text(ctx, `装备重量:${K.cnvweight(w)}(${wt})`, X + 12, Y + 32, '#0a0a0a', K.FONT(12));
      ctx.restore();
    }

    /**
     * 0-Z96 / 源码 297212-297220（var_486 == 25）窗口底部「装備箇所:」行：
     *   按 var_58(100..129) 顺序列出肢体名；槽值 \10000 != 0（已穿戴）用蓝色，
     *   否则灰色（297214-297217 的 `color 50,50,200` / `color 100,100,100`）。
     */
    drawExchangeEquipLine(game, npc) {
      if (!npc) return;
      const ctx = this.ctx, K = Elona.UiKit;
      const E = Elona.Equipment;
      if (!E) return;
      const Y = INV_Y + 348;
      let x = INV_X + 26;
      K.text(ctx, '装备部位:', x, Y, '#0a0a0a', K.FONT(11));
      x += 56;
      ctx.font = K.FONT(11);
      ctx.textBaseline = 'top';
      for (let n = 0; n < 30; n++) {
        const v = npc.get(100 + n) | 0;
        if (v === 0) break;                    // 源码 297213 是 continue，但槽表以 0 结尾
        const type = Math.trunc(v / 10000);
        if (!type) continue;
        const label = E.typeName(type, 'ch') || E.typeName(type, 'jp');
        if (!label) continue;
        const equipped = (v % 10000) !== 0;    // 低 16 位有物品下标 = 已穿戴
        K.text(ctx, label, x, Y, equipped ? '#3232c8' : '#646464', K.FONT(11));
        x += ctx.measureText(label).width + 6;
      }
    }

    /**
     * 魔法咏唱窗 —— `*label_2772`（291915-292100）。
     *
     * 布局（全部按源码坐标）：
     *   窗口 display_window((800-720)/2, winposy(438), 720, 438)
     *   表头 display_topic：x+28「魔法の名称」/ x+190「消費MP(ｽﾄｯｸ) LV/成功 (潜在)」/ x+460「効果」
     *   装饰 deco_spell.bmp：大十字架 (x+W-78, y, 72×144)、圆吊坠 (x+W-180, y, 72×96)
     *   行：16 行 × 19px，从 y+66 开始；偶数行有 cs_listbk 底纹（x+70 起）
     *   每行：快捷键字母(x+58) → 属性图标(x+40) → 名称(x+84) →
     *         MP(库存) 右对齐到 x+296 → LV/成功%(潜力) 在 x+305 → 效果说明 x+420
     *   右下角 Page.x/y；底部一行按键提示（源码 `mes var_121(1)`）。
     */
    drawSpellcastWindow(game) {
      const UI = Elona.UI, K = Elona.UiKit, S = Elona.Spell;
      if (!UI || !K || !this.ui || !S) return;
      const ctx = this.ctx;
      const p = game.player;
      const rows = UI.inventoryRows ? UI.inventoryRows(game) : [];
      const W = 720, H = 438;
      const X = ((UI_W - W) / 2) | 0, Y = 81;          // winposy(438) = (600-438)/2
      const NROWS = 16, RH = 19;
      const ICON = 40;                                  // 4:5 缩放的 48px 图元：可见部分约 20px
      const pages = Math.max(1, Math.ceil(rows.length / NROWS));
      let sel = UI.invSel | 0;
      if (sel >= rows.length) sel = Math.max(0, rows.length - 1);
      if (sel < 0) sel = 0;
      const page = Math.min(pages - 1, Math.floor(sel / NROWS));
      const start = page * NROWS;

      // label_2132：整屏淡出
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.fillRect(0, 0, UI_W, UI_H);
      K.drawWindow(ctx, this.ui, X, Y, W, H);

      // ---- 标题页签（display_window 的 window2：x+34, y-4, 45%W+clamp, 32）
      const title = '魔法咏唱';
      const clamp = Math.max(0, Math.min(200, title.length * 8 - 120));
      const tabW = ((45 * W / 100) | 0) + clamp;
      this.drawWindowTitleTab(X + 34, Y - 4, tabW, title, 13);

      // ---- 表头（display_topic）
      const topic = (x, label) => {
        this.gspr(120, 360, 24, 16, x, Y + 37, 24, 16);
        ctx.font = K.FONT(12);
        const w = ctx.measureText(label).width;
        K.text(ctx, label, x + 26, Y + 38, '#000', K.FONT(12));
        ctx.fillStyle = '#000';
        ctx.fillRect(x + 22, Y + 51, w + 14, 1);
      };
      topic(X + 28, '魔法名称');
      topic(X + 190, '消耗MP(库存) LV/成功 (潜力)');
      topic(X + 460, '效果');

      // ---------------- 列表 ----------------
      // 属性图标来自 48px 的原图格，缩到 24px。画布全局是 imageSmoothingEnabled=false
      // （像素地图需要），直接缩会把 1px 细线整行丢掉，图标看起来又小又碎 —— 原版是平滑缩放。
      const smooth = ctx.imageSmoothingEnabled;
      ctx.save();
      ctx.beginPath();
      ctx.rect(X + 30, Y + 60, W - 40, NROWS * RH + 6);
      ctx.clip();
      for (let i = 0; i < NROWS; i++) {
        const idx = start + i;
        if (idx >= rows.length) break;
        const sid = rows[idx] | 0;
        const rowY = Y + 66 + i * RH;
        const isSel = idx === sel;
        // 291977-291981：偶数行 `gfini 620,18` 底纹（x+70 起 620 宽）
        if (i % 2 === 0) {
          ctx.fillStyle = ROW_ALT;
          ctx.fillRect(X + 70, rowY, 620, 18);
        }
        // cs_list 的光标只加亮「名字」这一小块，行底纹保持不变（31598-31612）
        const fg = '#2a1a08';
        // display_key（36940-36943）：24×18 的按键帽 + 字母
        this.drawKeyCap(X + 58, rowY - 2, String.fromCharCode(97 + i), isSel);
        // 291991-291994：属性图标 —— grotate 的源区 48×48、倍率 48/64 = 0.75，即 36×36；
        //   图元本身只有 20~29px，所以可见部分约 17px，比 14px 文字略大（原版即如此）。
        const attr = S.field(sid, 0) | 0;
        if (this.itemSheet && attr >= 10) {
          const sx = (attr - 10) * TILE, sy = 672;
          if (sx >= 0 && sx + TILE <= this.itemSheet.width && sy + TILE <= this.itemSheet.height) {
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(this.itemSheet, sx, sy, TILE, TILE, X + 20, rowY - 12, ICON, ICON);
            ctx.imageSmoothingEnabled = smooth;
          }
        }
        // 名称（中文优先）—— 292000-292006：已登记快捷槽的法术名后跟 `{n}`
        const nm = S.actionName(sid);
        const baseName = nm ? (nm.ch || nm.jp || nm.en || ('魔法 ' + sid)) : ('魔法 ' + sid);
        const mark = (Elona.QuickSlot && Elona.QuickSlot.bindingLabel)
          ? Elona.QuickSlot.bindingLabel(game, sid) : '';
        const name = baseName + mark;
        ctx.font = K.FONT(13);
        // 光标块宽度 = 文字宽 + 32（源码 `strlen*7 + 32`），文字再右移 4px
        if (isSel) this.listCursor(X + 84, rowY - 1, Math.min(ctx.measureText(name).width + 32, 480));
        // 0-Z91：按字形上下沿居中到 19px 行中线（rowY+9），不再顶端对齐
        K.vtext(ctx, name, X + 88, rowY + 9, fg, K.FONT(13));
        // 292007-292009：MP(库存)，右对齐到 x+296
        const mp = S.calcSpellCostMp(sid, p, game) | 0;
        const stock = (p.spellStock && (p.spellStock[sid - 400] | 0)) || 0;
        const mpTxt = `${mp}(${stock})`;
        ctx.font = K.FONT(12);
        K.vtext(ctx, mpTxt, X + 296 - ctx.measureText(mpTxt).width, rowY + 9, fg, K.FONT(12));
        // 292013：LV/成功率(潜力)
        const lv = p.skill ? (p.skill(sid) | 0) : 0;
        const fail = S.calcSpellFail ? (S.calcSpellFail(sid, p, game) | 0) : 0;
        const pot = (Elona.Stats && Elona.Stats.sgrowth) ? (Elona.Stats.sgrowth(p, sid) | 0) : 0;
        K.vtext(ctx, `${lv}/${fail}% (${pot}%)`, X + 305, rowY + 9, fg, K.FONT(12));
        // 292011-292015：效果说明（var_121 截断到 40 字）
        const eff = (S.spellEffectText ? S.spellEffectText(sid, p, game) : '') || '';
        const clip = (eff.length > 40) ? (eff.slice(0, 40) + '…') : eff;
        K.vtext(ctx, clip, X + 420, rowY + 9, fg, K.FONT(12));
      }
      ctx.restore();

      // 291965-291968：deco_spell.bmp 的两块装饰（源图黑底已抠透明）。
      //   放在列表之后画：长效果文字被装饰自然盖住，装饰本身保持完整（原版视觉如此）。
      if (this.decoSpell) {
        const d = this.decoSpell;
        ctx.drawImage(d, 0, 0, 72, 144, X + W - 78, Y, 72, 144);
        ctx.drawImage(d, 72, 0, 72, 96, X + W - 180, Y, 72, 96);
      }

      // Page.x/y：display_window 里 `x+W-strlen*7-40, y+H-65-H\8`
      const pg = `Page.${page + 1}/${pages}`;
      ctx.font = K.FONT(12);
      K.text(ctx, pg, X + W - pg.length * 7 - 40, Y + H - 65 - ((H / 8) | 0), '#2a1a08', K.FONT(12));

      // 底部按键提示（源码 `mes var_121(1)` 的位置，y+H-43）
      ctx.strokeStyle = 'rgba(120,100,64,0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(X + 50, Y + H - 48);
      ctx.lineTo(X + W - 40, Y + H - 48);
      ctx.stroke();
      const hint = '＋- [切换页]　Shift,Esc [关闭]　0～9 [快捷]　* [非显示]　/ [全显示]';
      ctx.font = K.FONT(11);
      K.text(ctx, hint, X + 58, Y + H - 43, '#2a1a08', K.FONT(11));
    }

    drawInventory(game) {
      const UI = Elona.UI, K = Elona.UiKit;
      if (!UI || !K || !this.ui) return;
      // w 键的装备窗是「部位表」，与物品列表共用窗口但布局不同（*label_2815）
      if (UI.invMode === 'equip') { this.drawEquipWindow(game); return; }
      // 0-Z87：v 键的魔法咏唱窗（*label_2772，291915-292100）是 720×438 的独立窗口
      if (UI.invMode === 'spell') { this.drawSpellcastWindow(game); return; }
      const ctx = this.ctx;
      const rows = UI.inventoryRows ? UI.inventoryRows(game) : [];
      // 0-GU / 296794：使用模式的标题取 var_365(var_486) + 「アイテムの選択」
      const IC = Elona.ItemCmd;
      const useCmd = (IC && UI.invMode === 'use') ? IC.current(game) : 0;
      const isShop = UI.invMode === 'shop' && !!game.shopSession;
      const shopSess = isShop ? game.shopSession : null;
      const medalShop = isShop && ((shopSess.role | 0) === 1016);
      const shopBuy = UI.shopMode === 'buy';
      const title = isShop
        ? (medalShop
          ? `兑换物品（${Elona.Shop ? Elona.Shop.roleName(shopSess.role) : '米拉尔工房'}）`
          : `${shopBuy ? '购买物品' : '出售物品'}（${Elona.Shop ? Elona.Shop.roleName(shopSess.role) : '商店'}）`)
        : UI.invMode === 'picker'
          ? ((UI.invPicker && UI.invPicker.title) || '选择物品')
          : UI.invMode === 'exchange'
            // 0-Z96：截图「渡すアイテムの選択 / もらうアイテムの選択」
            ? ((UI.invExchange && UI.invExchange.tab === 'take') ? '收下物品' : '交出物品')
            : UI.invMode === 'container'
              // 0-Z95：对应截图「取るアイテムの選択 / 入れるアイテムの選択」
              ? ((UI.invContainer && UI.invContainer.tab === 'put') ? '存入物品' : '取出物品')
              : (IC && UI.invMode === 'use')
                ? IC.pickTitle(useCmd || 14)
                : (INV_TITLE[UI.invMode] || 'Items');
      const pages = Math.max(1, Math.ceil(rows.length / INV_ROWS));
      let sel = UI.invSel | 0;
      if (sel >= rows.length) sel = Math.max(0, rows.length - 1);
      const page = Math.min(pages - 1, Math.floor(sel / INV_ROWS));
      const start = page * INV_ROWS;

      // label_2132：整屏淡出
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.fillRect(0, 0, UI_W, UI_H);

      K.drawWindow(ctx, this.ui, INV_X, INV_Y, INV_W, INV_H);

      // 标题页签（与魔法咏唱窗统一的深色木纹页签 + 48×48 分类图标）
      const tabW = 288 + Math.max(0, Math.min(200, title.length * 8 - 120));
      let ic = (IC && UI.invMode === 'use') ? IC.icon(useCmd || 14) : -1;
      if (ic < 0 && IC && UI.invCmdBar && UI.invCmdId) ic = IC.icon(UI.invCmdId);
      if (ic < 0 && isShop) ic = 17;
      if (ic < 0 && (UI.invMode === 'container' || UI.invMode === 'exchange')) ic = 17;
      this.drawWindowTitleTab(INV_X + 34, INV_Y - 4, tabW, title, ic >= 0 ? ic : 1);
      // 0-GU / 297059-297084：命令条（当前组 + 高亮当前命令）
      if (IC && (UI.invMode === 'use' || UI.invCmdBar)) this.drawItemCmdBar(game, ctx, K);
      // 0-Z92：商店上方买卖切换条（购买 / 出售，1016 奖章店只有兑换）
      if (isShop && !medalShop) {
        this.drawItemCmdBar(game, ctx, K, [
          { name: '购买', icon: 17, active: shopBuy },
          { name: '出售', icon: 17, active: !shopBuy },
        ]);
      }
      // 0-Z95：容器存取窗顶部标签「取出 / 存入」（截图的 取る / 入れる）
      if (UI.invMode === 'container') {
        const cTab = (UI.invContainer && UI.invContainer.tab) || 'take';
        this.drawItemCmdBar(game, ctx, K, [
          { name: '取出', icon: 17, active: cTab === 'take' },
          { name: '存入', icon: 17, active: cTab === 'put' },
        ]);
      }
      // 0-Z96：同伴交出 / 收下窗顶部标签（截图的 渡す / もらう）
      if (UI.invMode === 'exchange') {
        const ex = UI.invExchange || {};
        const isTake = ex.tab === 'take';
        const tabs = (ex.allowTake === false)
          ? [{ name: '交出', icon: 17, active: true }]
          : [{ name: '交出', icon: 17, active: !isTake }, { name: '收下', icon: 17, active: isTake }];
        this.drawItemCmdBar(game, ctx, K, tabs);
      }

      // deco_inv.bmp：窗口四角的皮革装饰
      if (this.decoInv) {
        const d = this.decoInv;
        ctx.drawImage(d, 0, 0, 144, 48, INV_X + INV_W - 136, INV_Y - 6, 144, 48);
        ctx.drawImage(d, 0, 48, 48, 72, INV_X + INV_W - 186, INV_Y - 6, 48, 72);
        if (!UI.invInfoCols) {
          ctx.drawImage(d, 48, 48, 48, 72, INV_X + INV_W - 246, INV_Y - 6, 48, 72);
        }
        ctx.drawImage(d, 0, 120, 48, 72, INV_X - 6, INV_Y - 6, 48, 72);
      }

      // 表头（display_topic）
      const topic = (x, label) => {
        this.gspr(120, 360, 24, 16, x, INV_Y + 37, 24, 16);
        ctx.font = K.FONT(12);
        const tw = ctx.measureText(label).width;
        K.text(ctx, label, x + 26, INV_Y + 38, '#000', K.FONT(12));
        ctx.fillStyle = '#000';
        ctx.fillRect(x + 22, INV_Y + 51, tw + 14, 1);
      };
      topic(INV_X + 28, '道具名称');
      const isBook = UI.invMode === 'book';
      const infoCols = !!UI.invInfoCols;
      if (isShop && !infoCols) {
        const medals = (Elona.Medal && Elona.Medal.count) ? (Elona.Medal.count(game) | 0) : 0;
        if (medalShop) {
          K.text(ctx, `持有小奖章: ${medals} 枚`, INV_X + 320, INV_Y + 37, '#2a1a08', K.FONT(12));
        } else {
          this.gspr(0, 392, 24, 24, INV_X + 318, INV_Y + 32, 24, 24);
          K.text(ctx, `${shopSess.keeper.get(30)} gp`, INV_X + 346, INV_Y + 37, '#000', K.FONT(12));
        }
      }
      if (infoCols) this.drawResistHead(ctx, K, INV_X + RESIST_X, INV_Y + 40);
      else topic(INV_X + 526, isShop ? (medalShop ? '奖章' : '价格') : (isBook ? '价格' : '重量'));

      // 列表
      ctx.save();
      ctx.beginPath();
      // 0-Z9d：行首图标左侧留出窗口内框的宽度。
      //   原先裁剪区从 INV_X+16、图标画在 INV_X+19，窗口左框约 24px，
      //   冰箱这类贴图靠格左边缘的物品会被框压掉一条（容器选择窗尤其明显）。
      ctx.rect(INV_X + 8, INV_Y + 50, 604, INV_ROWS * INV_ROW_H + 8);
      ctx.clip();
      for (let i = 0; i < INV_ROWS; i++) {
        const idx = start + i;
        if (idx >= rows.length) break;
        const row0 = rows[idx];
        // 0-Z50：旧选择器传 { idx, item } 包装行；统一 UI 后仍兼容其筛选数据
        const row = (row0 && typeof row0 === 'object' && row0.item && !row0.f) ? row0.item : row0;
        const rowY = INV_Y + 60 + i * INV_ROW_H;
        if (i % 2 === 0) {
          ctx.fillStyle = ROW_ALT;
          ctx.fillRect(INV_X + 70, rowY, 540, 18);
        }

        let name = '', right = '', id = -1, count = 0, weight = 0;
        if (UI.invMode === 'spell') {
          const nameObj = Elona.Spell ? Elona.Spell.actionName(row) : null;
          name = nameObj ? (nameObj.en || nameObj.jp || `#${row}`) : `#${row}`;
          const mp = Elona.Spell ? Elona.Spell.calcSpellCostMp(row, game.player, game) : 0;
          const st = game.player.spellStock[row - 400] | 0;
          right = `MP ${mp} x${st}`;
        } else if (typeof row === 'number') {
          id = row;
          name = Elona.ItemDB.name(id);
          count = (Elona.ItemDB.eq(id) || {}).value || 0;
          right = isBook ? `${Elona.ItemDB.value(id)} gp` : K.cnvweight(0);
        } else {
          id = row.id;
          count = row.f[0] | 0;
          // 列表用实例名（含 ego/材质/称号/祝福前缀），与原版 itemname 一致
          name = Elona.ItemDB.instanceName(row);
          // 0-DF / 0-ZAg：会列出脚下物品的窗口统一加标记（源码中它们来自 header -1）
          //   X 键背包窗（bag）同样会并列显示脚下物品，沿用同一个标记。
          if (row._onGround) {
            name = '〔地面〕' + name;
          }
          weight = (row.f[7] | 0) * count;
          if (isShop) {
            const price = medalShop
              ? Elona.Shop.exchangePrice(row)
              : Elona.Shop.unitPrice(game, row, shopBuy ? 0 : 1);
            const unit = medalShop ? ' 枚' : ' gp';
            right = `${price}${unit}`;
            name = `${name} (${K.cnvweight(row.f[7] | 0)})`;
          } else {
            right = UI.invMode === 'picker' && UI.invPicker && UI.invPicker.decorate
              ? String(UI.invPicker.decorate(row) || '')
              : K.cnvweight(weight);
          }
        }
        // itemname 30332-30367：数量 > 1 时加「数字 + 量词」（7瓶…）
        if (count > 1) {
          const unit = (typeof row === 'object' && row) ? Elona.ItemDB.counterUnit(row) : ' ';
          name = count + unit + name;
        }

        // 选中行（cs_list 31598-31612：名字块加亮 + 右端 ◆，不是整行压黑）

        // display_key（297278 / 36940-36943）：快捷键字母帽 a..p
        this.drawKeyCap(INV_X + 58, rowY - 2, String.fromCharCode(97 + i), idx === sel);

        // 物品图标（item.bmp 的 48px 切片，优先读实例 f[2]）
        const rowIt = (row && typeof row === 'object') ? (row.f ? row : row.item) : null;
        if (id >= 0 && this.itemSheet) {
          const g = Elona.ItemDB.graphic((typeof row === 'object' && row) ? row : id);
          if (Number.isFinite(g) && g >= 0) {
            const sx = (g % COLS) * TILE, sy = Math.floor(g / COLS) * TILE;
            if (sx + TILE <= this.itemSheet.width && sy + TILE <= this.itemSheet.height) {
              // 297332-297334：`grotate 1, 0,960,0, w*var_452/h, var_452`
              //   中心对齐 (INV_X+37, rowY+9) → 左上角 (INV_X+19, rowY-9)，与右侧快捷键帽(INV_X+58)不重叠。
              //   48→36 是非整数缩放，必须开平滑，否则 1px 细线会被整行丢掉。
              const sm = ctx.imageSmoothingEnabled;
              ctx.imageSmoothingEnabled = true;
              ctx.imageSmoothingQuality = 'high';
              ctx.drawImage(this.itemSheet, sx, sy, TILE, TILE, INV_X + 19, rowY - 9, 36, 36);
              // 0-Z97：标本叠加怪物贴图后再盖上箱体（源码 33822-33977）
              if (g === 531 && rowIt && (rowIt.f[22] | 0) > 0) {
                this.drawSpecimenSprite(ctx, rowIt, INV_X + 19, rowY - 9, 36, 36);
                ctx.drawImage(this.itemSheet, sx, sy, TILE, TILE, INV_X + 19, rowY - 9, 36, 36);
              }
              ctx.imageSmoothingEnabled = sm;
            }
          }
        }
        // 297347-297349：已装备物品（var_99(18) != 0）画 12×12 黄色「E」标记（interface.bmp 12,348）
        if (rowIt && (rowIt.eqSlot | 0) >= 0) {
          this.gspr(12, 348, 12, 12, INV_X + 46, rowY + 4);
        }

        // 名称
        let nm = name;
        ctx.font = K.FONT(12);
        const nameMax = infoCols ? 205 : 470;
        while (nm.length > 1 && ctx.measureText(nm).width > nameMax) nm = nm.slice(0, -1);
        const isSel = idx === sel;
        // cs_list 内部把文字再右移 4px（31642 `pos prm_644 + 4`），光标块从 x 起算
        if (isSel) {
          this.listCursor(INV_X + 84, rowY - 1,
            Math.min(ctx.measureText(nm).width + 32, 480));
        }
        K.vtext(ctx, nm, INV_X + 88, rowY + 9, this.itemColor(row), K.FONT(12));
        // 耐性栏（equipinfo 31474）
        if (infoCols && typeof row === 'object' && row) {
          this.drawResistRow(ctx, K, row, INV_X + RESIST_X, rowY + 2);
        }

        // 右列（重量 / 价格 / MP）—— 与名字同一行中线
        K.vtext(ctx, right, INV_X + 600, rowY + 9, '#0a0a0a', K.FONT(12), 'right');
      }
      ctx.restore();

      // 底部：总重 + 页码（display_note / showscroll）
      const p = game.player;
      let total = 0;
      if (UI.invMode === 'container' || UI.invMode === 'exchange') {
        // 0-Z95 / 0-Z96：容器 / 同伴交换窗统计的是**当前列表**的重量
        for (const r0 of rows) {
          const it = (r0 && typeof r0 === 'object' && r0.item && !r0.f) ? r0.item : r0;
          if (it && it.f) total += (it.f[7] | 0) * (it.f[0] | 0);
        }
      } else {
        // 297140：原版右下角显示的是 `cnvweight(var_58(43,0))`（含特性/装备修正的
        //   实际负重），不是重新遍历背包求和 —— 两边算法不同时，会出现「界面没超重、
        //   却提示被货物压住」的错觉，这里改成读同一个变量。
        total = p.get(43) | 0;
        if (!total) {
          for (const it of p.inv) if (it) total += (it.f[7] | 0) * (it.f[0] | 0);
        }
      }
      const maxW = p.get(44) | 0;
      const cargo = game.getV65 ? (game.getV65(80) | 0) : 0;
      const cargoMax = game.getV65 ? (game.getV65(82) | 0) : 0;
      const cargoPart = cargoMax > 0
        ? ` 荷车 ${K.cnvweight(cargo)}/${K.cnvweight(cargoMax)}` : '';
      const note = isShop
        ? (medalShop
          ? `${rows.length} 件（小奖章 ${((Elona.Medal && Elona.Medal.count) ? (Elona.Medal.count(game) | 0) : 0)} 枚  负重 ${K.cnvweight(total)}/${K.cnvweight(maxW)}）`
          : `${rows.length} 件（金币 ${p.get(30)} gp  店等级 ${shopSess.keeper.get(151)}  负重 ${K.cnvweight(total)}/${K.cnvweight(maxW)}）`)
        : `${rows.length} 件（重量合计 ${K.cnvweight(total)}/${K.cnvweight(maxW)}${cargoPart}）`;
      // 0-Z96 / 297196：右上角 Dv/Pv + 装备重量浮窗（截图蓝圈）。
      //   必须在列表之后画：面板 x=514..710 与列表重量列/裁剪区重叠，
      //   提前画会被后续行内容盖住。
      if (UI.invMode === 'exchange' && UI.invExchange && UI.invExchange.npc) {
        this.drawExchangeStatPanel(game, UI.invExchange.npc);
      }
      // 0-Z96 / 297212：收下物品窗底部「装备部位:」行，已穿戴蓝色/未穿戴灰色（截图红圈）
      if (UI.invMode === 'exchange' && UI.invExchange && UI.invExchange.npc) {
        this.drawExchangeEquipLine(game, UI.invExchange.npc);
      }
      ctx.font = K.FONT(10);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#000';
      // 0-FJ：原来右对齐到 INV_X+580，运费文字一长就会压到右下角的 Page.x/x
      ctx.fillText(note, INV_X + 30, INV_Y + 367);
      const pageText = `Page.${page + 1}/${pages}`;
      ctx.textAlign = 'right';
      ctx.fillText(pageText, INV_X + INV_W - 40, INV_Y + 367);
      ctx.textAlign = 'left';
      // 297101：var_340 + var_346 + var_347 + var_343（+ 保持指定，仅 Examine）
      const hint = isShop
        ? (medalShop
          ? '↑↓[选择]  ←→[翻页]  Enter[兑换1]  Shift+Enter[兑换5]  x[知识]  Esc[关闭]'
          : '↑↓[选择]  ←→[翻页]  Tab[买卖]  Enter[交易1]  Shift+Enter[×5]  r[刷新]  x[知识]  Esc[关闭]')
        : (UI.invMode === 'picker')
          ? '↑↓[选择]  Enter[决定]  Esc[取消]'
          : (UI.invMode === 'container')
            ? ((UI.invContainer && UI.invContainer.tab === 'put')
              ? '↑↓[选择]  Tab[取出]  Enter[存入]  x[知识]  Esc[关闭]'
              : '↑↓[选择]  Tab[存入]  Enter[取出]  x[知识]  Esc[关闭]')
            : (UI.invMode === 'exchange')
              ? ((UI.invExchange && UI.invExchange.tab === 'take')
                ? '↑↓[选择]  Tab[交出]  Enter[收下]  x[知识]  Esc[关闭]'
                : ((UI.invExchange && UI.invExchange.allowTake === false)
                  ? '↑↓[选择]  Enter[交出]  x[知识]  Esc[关闭]'
                  : '↑↓[选择]  Tab[收下]  Enter[交出]  x[知识]  Esc[关闭]'))
              : (UI.invMode === 'bag')
              // 297100-297106：`var_2216`（key_mode2）→「保持指定」、
              //   `var_348`（key_mode）→「情報切替」。两者都走 config.txt，不能写死，
              //   这里取当前绑定（Keys.bindings）的第一个键显示。
              ? `↑↓[选择]  x[知识]  ${this.keyHint('quickslot', 'z')}[情报切换]  `
                + `${this.keyHint('lockitem', '*')}[指定重要物品]  Enter[决定]  Esc[关闭]`
              : '↑↓[选择]  x[知识]  z[切换]  Enter[决定]  Esc[关闭]';
      this.drawWindowBottomHint(INV_X, INV_Y, INV_W, INV_H, hint);
      // 道具的知识窗盖在列表上（原版从列表按 x / 回车进入，Esc 返回列表）
      if (UI.invInfo) this.drawItemKnowledge(game);
    }

    /** 耐性栏表头（var_2251 的 "火 冷 雷 闇 幻 毒 獄 音 神 沌 魔"） */
    drawResistHead(ctx, K, x, y) {
      ctx.font = K.FONT(11);
      for (let i = 0; i < RESIST_HEAD.length; i++) {
        K.text(ctx, RESIST_HEAD[i], x + i * RESIST_STEP, y, '#000', K.FONT(10));
      }
    }

    /**
     * 单件物品的耐性栏（equipinfo 31474-31515）：
     *   遍历 15 个附魔，只取 `id \ 10000 == 2`（耐性），
     *   列位置 = x + (元素 - 50) * 20，文字 = (|power/2/50|+1)，>5 时显示 "+"。
     */
    drawResistRow(ctx, K, it, x, y) {
      if (!it || !it.f) return;
      for (let n = 0; n < 15; n++) {
        const eid = it.f[40 + n * 2] | 0;
        if (eid === 0) break;
        if (Math.trunc(eid / 10000) !== 2) continue;
        const elem = eid % 10000;
        if (elem < 50 || elem > 60) continue;
        const pw = it.f[41 + n * 2] | 0;
        let lv = Math.abs(Math.trunc(Math.trunc(pw / 2) / 50)) + 1;
        const txt = lv > 5 ? '+' : String(lv);
        ctx.font = K.FONT(10);
        K.text(ctx, txt, x + (elem - 50) * RESIST_STEP, y, pw >= 0 ? '#1a4a1a' : '#7a1a1a', K.FONT(10));
      }
    }

    /**
     * 道具的知识窗（*label_2833 300264-300330）
     *   标题「道具的知识」+ 道具名 topic + 15 行 × 18px + Page.x/y + 底部提示
     */
    drawItemKnowledge(game) {
      const UI = Elona.UI, K = Elona.UiKit, II = Elona.ItemInfo;
      if (!UI || !K || !II || !UI.invInfo) return;
      const ctx = this.ctx;
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.fillRect(0, 0, UI_W, UI_H);
      K.drawWindow(ctx, this.ui, INFO_X, INFO_Y, INFO_W, INFO_H);

      const title = '道具的知识';
      const tabW = 300;
      ctx.fillStyle = '#cfc3b2';
      ctx.fillRect(INFO_X + 34, INFO_Y - 4, tabW, 32);
      ctx.strokeStyle = '#6b5d49';
      ctx.lineWidth = 1;
      ctx.strokeRect(INFO_X + 34.5, INFO_Y - 3.5, tabW - 1, 31);
      ctx.font = K.FONT(13);
      K.btext(ctx, title, INFO_X + 34 + (tabW - ctx.measureText(title).width) / 2,
        INFO_Y + 2, '#fff', K.FONT(13));

      const info = II.build(game, UI.invInfo);
      // 道具名 topic（display_topic itemname）
      this.gspr(120, 360, 24, 16, INFO_X + 24, INFO_Y + 30, 24, 16);
      ctx.font = K.FONT(13);
      let nm = info.name;
      while (nm.length > 1 && ctx.measureText(nm).width > INFO_W - 100) nm = nm.slice(0, -1);
      K.text(ctx, nm, INFO_X + 52, INFO_Y + 30, this.itemColor(UI.invInfo), K.FONT(13));
      const tw = ctx.measureText(nm).width;
      ctx.fillStyle = '#000';
      ctx.fillRect(INFO_X + 48, INFO_Y + 48, tw + 12, 1);

      // 折行 + 分页
      const lines = this.wrapInfoLines(ctx, info.lines, INFO_W - 110, K.FONT(12));
      const pages = Math.max(1, Math.ceil(lines.length / INFO_ROWS));
      let page = UI.invInfoPage | 0;
      if (page < 0) page = 0;
      if (page >= pages) page = pages - 1;
      const start = page * INFO_ROWS;

      ctx.save();
      ctx.beginPath();
      ctx.rect(INFO_X + 30, INFO_Y + 56, INFO_W - 50, INFO_ROWS * INFO_ROW_H + 4);
      ctx.clip();
      const COL = { 1: '#006400', 2: '#000064', 3: '#506400', 4: '#503200', 8: '#006464', 9: '#b40000', 7: '#000' };
      for (let i = 0; i < INFO_ROWS; i++) {
        const ln = lines[start + i];
        if (!ln) break;
        const y = INFO_Y + 62 + i * INFO_ROW_H;
        const color = COL[ln.icon] || '#000';
        if (ln.icon > 0) {
          this.gspr(72 + ln.icon * 24, 336, 24, 24, INFO_X + 36, y - 4, 18, 18);
        }
        ctx.font = K.FONT(12);
        if (ln.align === 'right') {
          ctx.textAlign = 'right';
          ctx.textBaseline = 'top';
          ctx.fillStyle = color;
          ctx.fillText(ln.text, INFO_X + INFO_W - 40, y);
          ctx.textAlign = 'left';
        } else {
          K.text(ctx, ln.text, INFO_X + 68, y, color, K.FONT(12));
        }
      }
      ctx.restore();

      // 底部
      ctx.font = K.FONT(11);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#000';
      ctx.fillText('回车、Shift/Esc [关闭]  ←/→[翻页]', INFO_X + 30, INFO_Y + INFO_H - 42);
      ctx.textAlign = 'right';
      ctx.fillText(`Page.${page + 1}/${pages}`, INFO_X + INFO_W - 40, INFO_Y + INFO_H - 42);
      ctx.textAlign = 'left';
    }

    /** 情报行折行：返回 [{icon, text, align}]，同一逻辑行折出的第 2 行起 icon = 0 */
    wrapInfoLines(ctx, lines, maxW, font) {
      ctx.font = font;
      const out = [];
      for (const ln of lines) {
        const raw = String(ln.text || '');
        if (ln.align === 'right') { out.push(ln); continue; }
        let cur = '';
        let first = true;
        for (const ch of raw) {
          const test = cur + ch;
          if (cur && ctx.measureText(test).width > maxW) {
            out.push({ icon: first ? ln.icon : 0, text: cur, align: 'left' });
            first = false;
            cur = ch;
          } else {
            cur = test;
          }
        }
        out.push({ icon: first ? ln.icon : 0, text: cur, align: 'left' });
      }
      return out;
    }

    /**
     * 消息窗文字（msg_write：x=var_204+6，y=var_208+6，行高 15）
     * 0-DD：支持纵向展开到 5 倍高度（F4 循环 4 → 8 → 12 → 16 → 20 行），
     *       展开时窗口向视野方向长高，原版行为一致（不保留更早的消息）。
     */
    drawMessages() {
      const extra = (Elona.Hud && Elona.Hud.opts) ? (Elona.Hud.opts.msgExpand | 0) : 0;
      const cfgLines = (Elona.Options && Elona.Options.values && (Elona.Options.values.msgLine | 0) > 0)
        ? (Elona.Options.values.msgLine | 0) : MSG_LINES;
      const lines = this.messageLines();
      const font = FONT_MSG;
      if (extra > 0) {
        // 0-Z37 / *label_4325（597465-）：展开窗口覆盖在地图视口上，**宽度与消息区相同**
        //   （左 var_219=var_204-2，宽 var_910=var_216-var_204+6），左侧 HP/MP 状态栏露在框外；
        //   只向上长高（var_907=(var_227-3)*var_207，顶 106→底 511），消息贴窗口底部。
        const ctx = this.ctx;
        const total = cfgLines + extra;                  // var_227 = 30
        const winH = (total - 3) * MSG_LINE_H;            // var_911 = (var_227-3)*var_207 = 405
        const left = UI_LEFT - 2;                         // var_219 = var_204-2
        const width = UI_W - UI_LEFT + 6;                 // var_910 = var_216-var_204+6
        const top = MSG_TOP - winH - 1;                   // var_221 = var_208-winH-1
        ctx.save();
        ctx.fillStyle = 'rgba(0,0,0,0.92)';
        ctx.fillRect(left, top, width, winH);
        ctx.restore();
        // showtitle「過去のメッセージ / Log」+「何かキーを押すと閉じる」
        this.text('按下任意键关闭', left + width - 96, top + 3, 'rgba(230,220,190,0.9)', FONT_UI(11));
        // 消息贴底：label_4325 末尾 `cnt=0 → pos var_208（最底）、var_400=var_226-3（最新）`，
        //   cnt 增大则 y 上移、取更早的消息 —— 即**最新消息在最下，越往上越早**。
        const shown = lines.slice(-(total - 3));
        const baseY = MSG_TOP - 4;
        for (let i = 0; i < shown.length; i++) {
          // shown 是「旧→新」顺序，倒序画到「底→顶」：最新一条落在 baseY
          const line = shown[shown.length - 1 - i];
          this.text(line.text, left + 4, baseY - i * MSG_LINE_H, line.color, font);
        }
        return;
      }
      const shown = lines.slice(-cfgLines);
      const startY = MSG_TOP + 6;
      for (let i = 0; i < shown.length; i++) {
        this.text(shown[i].text, UI_LEFT + 6, startY + i * MSG_LINE_H, shown[i].color, font);
      }
    }

    /** 把 UI.messages 折行并按版本缓存 */
    messageLines() {
      const UI = Elona.UI;
      const version = (UI && UI.msgVersion) | 0;
      if (this._msgCache && this._msgCache.v === version) return this._msgCache.lines;
      const ctx = this.ctx;
      ctx.font = FONT_MSG;
      const maxW = UI_W - UI_LEFT - 12;      // var_216 - var_204 - 6
      const TC = Elona.TextColor;
      const lines = [];
      for (const msg of ((UI && UI.messages) || [])) {
        // HSP txtef：解析每条消息的颜色标记，折行后的各行沿用同一颜色
        const parsed = TC ? TC.parse(msg) : { text: String(msg), color: '#fff' };
        const color = parsed.color || '#fff';
        for (const raw of parsed.text.split('\n')) {
          let cur = '';
          for (const ch of raw) {
            const test = cur + ch;
            if (cur && ctx.measureText(test).width > maxW) {
              const sp = cur.lastIndexOf(' ');
              if (sp > 0) { lines.push({ text: cur.slice(0, sp), color }); cur = cur.slice(sp + 1) + ch; }
              else { lines.push({ text: cur, color }); cur = ch; }
            } else {
              cur = test;
            }
          }
          lines.push({ text: cur, color });
        }
      }
      this._msgCache = { v: version, lines };
      return lines;
    }

    /** 绘制玩家以外的角色（NPC/怪物），使用 character.bmp 第 24 行 */
    drawCharas(game, startX, startY) {
      const ch = this.sheets.character;
      if (!ch) return;
      const ctx = this.ctx;
      // 0-DD：骑乘中的坐骑不单独绘制（玩家贴图的 ridebk/ride 层已包含它）
      const mountIdx = (game.getV65 ? (game.getV65(183) | 0) : 0);
      // 0-Z2：源码 35105-35270 的组队画法 —— 格子表只登记 base（cell_swap 对
      //   168==1 直接 return），画完 base 后把 var_859 换成搭档（167）在同一格
      //   再完整画一次，中心偏移 `var_58(168) * 12` px；Pcc_show=1 时两侧都按
      //   24×40（≈75%）缩小绘制。即「两张完整贴图缩小并排叠在一格」，不是左右各半。
      const TAG_SCALE = 0.75;          // 24/32（Pcc_show=1 缩小口径）
      const TAG_OFF = 12;              // 追随侧中心偏移（普通图；世界图为 8）
      const TAG_SZ = Math.round(TILE * TAG_SCALE);   // 36
      const C = Elona.Companion;
      for (const c of game.charas) {
        if (!c || c.index === 0 || c.get(0) !== 1) continue;
        if (mountIdx !== 0 && (c.index | 0) === mountIdx && (c.get(196) | 0) === 0) continue;
        const vx = c.x - startX, vy = c.y - startY;
        if (vx < 0 || vy < 0 || vx >= this.viewW || vy >= this.viewH) continue;
        // 0-DW：视野外的角色不画（原版 var_58(6,c)=var_104 只在可见时更新）
        if (game.map.isVisible && !game.map.isVisible(c.x, c.y)) continue;
        // 0-Z2：tag_begin 把追随側坐标写成 base 坐标（290750-290751），两人同格。
        //   源码绘制追随側时由 base 分支（35105）补画，这里跳过 168==1 的单独绘制。
        const pair = (C && C.tagPairOf) ? C.tagPairOf(game, c) : null;
        if (pair && pair.follower === c) continue;
        const dx = vx * TILE, dy = vy * TILE;
        // 0-W0：脚下道具图像（34275-34347）。cbit 1025 = 画在角色之后（后层）
        const markId = c.get(447) | 0;
        const behind = markId > 0 && !!(Elona.Status && Elona.Status.cbit(c, 1025));
        if (behind) this.drawItemMark(ctx, c, dx, dy);

        /**
         * 画一名角色。cx 为精灵水平中心（px）：组队时 base=格中心（+24）、
         *   追随侧=中心+TAG_OFF（源码 `pos var_835 + 22 + var_58(168) * 12`，
         *   grotate 以 pos 为中心）。cx 传 null 时按普通 48×48 整格绘制。
         *   组队两侧按 Pcc_show=1 口径统一缩到 75%，底边对齐格底。
         */
        const drawOne = (who, cx) => {
          if (!who) return;
          const scaled = cx != null;
          const bx = scaled ? cx - 18 : dx;      // (cx - TAG_SZ/2) - (36-24)/2
          const by = scaled ? dy + (TILE - TAG_SZ) : dy;
          ctx.save();
          let drawn = false;
          if (Elona.PCC && who.pcc) {
            if (Elona.PCC.ready(who, game) && Elona.PCC.draw(ctx, who, bx, by, scaled ? TAG_SZ : TILE, game)) drawn = true;
            else Elona.PCC.preload(who, game).catch(() => { });
          }
          if (!drawn) {
            const idx = this.charaSpriteIndex(who);
            if (idx >= 0) {
              const sz = scaled ? TAG_SZ : TILE;
              this.drawCharaSprite(ctx, ch, idx, scaled ? bx : dx, scaled ? by : dy, sz, sz);
            }
          }
          ctx.restore();
        };

        if (pair && pair.base === c && pair.follower) {
          // base 居中 + 追随侧右移 12px 叠画：原版「组队两人缩小合在一格」。
          drawOne(c, dx + TILE / 2);
          drawOne(pair.follower, dx + TILE / 2 + TAG_OFF);
        } else {
          drawOne(c, null);
        }

        if (markId > 0 && !behind) this.drawItemMark(ctx, c, dx, dy);
        // 0-Z1 / 源码 34609：0..15 同伴（cbit992 & 关系10）本来就显示状态条，
        //   听诊器（c.__hpbar / cbit966）只是额外覆盖开关键；组队时条长按 34960 减半。
        //   >=16 的 NPC 走 hud.canInspect 的 HP 条，不在这里画完整状态条。
        const isAlly = (c.index | 0) > 0 && (c.index | 0) < 16
          && (c.get(9) | 0) === 10;
        if (c.__hpbar || isAlly) this.drawAllyBars(c, dx, dy, !!pair);
      }
    }

    /**
     * 0-W0：脚下道具图像（var_58(447)）。源码 34275-34347 的
     *   pos (x+12+448, y+18+449) + grotate(角度=47*6.545°, 宽=W/2+46*2,
     *   高=H/2+99*2, cbit 1052 时水平镜像)。参数由 NPCEdit.markGeometry
     *   统一给出，编辑器 canvas 与地图用同一套，拖动时地图实时跟着变。
     */
    drawItemMark(ctx, c, dx, dy) {
      const id = c.get(447) | 0;
      if (id <= 0 || !this.itemSheet || !Elona.ItemDB || !Elona.ItemDB.graphic) return;
      const gid = Elona.ItemDB.graphic(id);
      if (!Number.isFinite(gid) || gid < 0) return;
      const h = (Elona.ItemDB.iconHeight ? (Elona.ItemDB.iconHeight(gid) | 0) : TILE) || TILE;
      const m = (Elona.NPCEdit && Elona.NPCEdit.markGeometry)
        ? Elona.NPCEdit.markGeometry(c, TILE, h)
        : {
          x: 12 + (c.get(448) | 0), y: (h > 48 ? 14 : 18) + (c.get(449) | 0),
          w: TILE / 2 + (c.get(46) | 0) * 2, h: h / 2 + (c.get(99) | 0) * 2,
          flip: 1, angle: 0,
        };
      const sx = (gid % COLS) * TILE, sy = Math.floor(gid / COLS) * TILE;
      if (sx + TILE > this.itemSheet.width || sy + h > this.itemSheet.height) return;
      ctx.save();
      ctx.translate(dx + m.x + m.w / 2, dy + m.y + m.h / 2);
      ctx.rotate(m.angle);
      ctx.scale(m.flip, 1);
      ctx.drawImage(this.itemSheet, sx, sy, TILE, h, -m.w / 2, -m.h / 2, m.w, m.h);
      ctx.restore();
    }

    /**
     * 同伴贴图下方的 HP / MP / 斗志条（听诊器 toggles c.__hpbar）。
     * 源码 34800-34960：只有使用听诊器监视（c.__hpbar）时才绘制贴图下方的状态条。
     */
    drawAllyBars(c, dx, dy, inTag) {
      const ctx = this.ctx;
      // 0-Z1：源码 34800-34960 —— 168==0 时条长 30，组队时缩为 15 并右移
      const w = inTag ? (TILE - 8) / 2 : TILE - 8;
      const x = dx + 4, y = dy + TILE - 7;
      ctx.save();

      // 1) HP 条（红色）
      const hp = c.get(50) | 0, hpMax = Math.max(1, c.get(51) | 0);
      const hpRatio = Math.max(0, Math.min(1, hp / hpMax));
      ctx.fillStyle = 'rgba(0,0,0,0.66)';
      ctx.fillRect(x - 1, y - 1, w + 2, 5);
      if (hpRatio > 0) {
        ctx.fillStyle = 'rgb(196,32,32)';
        ctx.fillRect(x, y, Math.round(hpRatio * w), 3);
      }

      // 2) MP 条（蓝色）
      const mp = c.get(55) | 0, mpMax = Math.max(1, c.get(56) | 0);
      if (mpMax > 0) {
        const mpRatio = Math.max(0, Math.min(1, mp / mpMax));
        const my = y + 4;
        ctx.fillStyle = 'rgba(0,0,0,0.66)';
        ctx.fillRect(x - 1, my - 1, w + 2, 3);
        if (mpRatio > 0) {
          ctx.fillStyle = 'rgb(60,130,220)';
          ctx.fillRect(x, my, Math.round(mpRatio * w), 2);
        }
      }

      // 3) 斗志条（黄色/紫色）
      const morale = c.get(182) | 0;
      if (morale > 0) {
        const mRatio = Math.max(0, Math.min(1, morale / 100));
        const ry = y + 7;
        ctx.fillStyle = 'rgba(0,0,0,0.66)';
        ctx.fillRect(x - 1, ry - 1, w + 2, 3);
        ctx.fillStyle = morale > 100 ? 'rgb(180,70,220)' : 'rgb(220,180,40)';
        ctx.fillRect(x, ry, Math.round(mRatio * w), 2);
      }

      ctx.restore();
    }

    /**
     * 角色贴图在 character.bmp 中的网格序号 —— cell_draw 34423-34433：
     *   var_847 = (var_58(7) - var_58(435)*1000) / 1000      → 调色板号（未实现）
     *   var_838 = var_58(7) \ 1000 + var_58(435)*1000
     *   var_58(7) == 0 且 var_58(435) == 1 → 13000
     *   694..724 区间直接使用原值
     * var_597 网格：列 = idx \ 33，行 = idx / 33（48px/格，33 列）。
     */
    /**
     * 按源码 `var_597` 的几何画角色贴图 —— 0-Z30。
     *
     * 184 个 idx 的 var_597(3) = var_452*2（96px = 两格高），网页版原先一律
     * 取 48×48，于是绿龙/巨像这类怪物只露出上半身。这里取完整高度并把
     * **脚底对齐到原来的格子底边**（源码 var_597(4) 已让两格贴图的脚底与
     * 一格贴图齐平：h - anchor = 96-64 = 48-16 = 32）。
     * @param {number} idx charaSpriteIndex() 的结果
     * @param {number} dw/dh 目标宽高（组队叠画时是 36×36）
     */
    drawCharaSprite(ctx, sheet, idx, dx, dy, dw, dh) {
      if (!sheet || idx < 0) return false;
      const S = Elona.CharaSprite;
      const srcH = S ? (S.heightOf(idx) | 0) : TILE;
      const w = dw === undefined ? TILE : dw;
      const h = dh === undefined ? TILE : dh;
      const sx = (idx % COLS) * TILE;
      const sy = Math.floor(idx / COLS) * TILE;
      if (sx + TILE > sheet.width || sy + srcH > sheet.height) return false;
      const destH = Math.round(h * srcH / TILE);
      ctx.drawImage(sheet, sx, sy, TILE, srcH, dx, dy - (destH - h), w, destH);
      return true;
    }

    /**
     * 0-ZA1：血迹 / 碎片（源码 32654-32665 / 33675-33688）。
     *
     * `var_704(x,y,7)`（= cell[7]）一个整数同时编码两件事：
     *   deco \ 10      → chara.bmp 第 24 行第 N 个 48px 图块（1..6 档血迹 / 碎片），
     *                    源码 `if (var_838 > 6) var_838 = 6` 限到 6。
     *   deco / 10（实数）→ chara.bmp 第 24 行 x = 288 + (deco/10)*48 处的横向切片。
     * 两段都画在角色图集 y = 1152 这一行，所以直接用 character.bmp。
     */
    drawBloodStain(deco, dx, dy) {
      const B = Elona.Blood;
      const sheet = this.sheets.character;
      if (!B || !sheet) return;
      const s = B.spriteOf(deco);
      if (!s) return;
      const ctx = this.ctx;
      const CW = 48;                     // chara.bmp 的图块边长（与地图 TILE 同尺寸）
      const ROW = B.ROW_Y | 0;           // 1152
      const draw = (sx) => {
        if (sx < 0 || ROW + CW > sheet.height) return;
        if (sx + CW > sheet.width) return;
        ctx.drawImage(sheet, sx, ROW, CW, CW, dx, dy, TILE, TILE);
      };
      ctx.save();
      // 第一段：`if (var_838(1)) gcopy 5, var_838(1) * var_452 + 288, 1152`
      if (s.frac) draw(Math.trunc((B.BASE_X | 0) + s.frac * CW));
      // 第二段：`if (var_838) gcopy 5, var_838 * var_452, 1152`
      if (s.col) draw((s.col | 0) * CW);
      ctx.restore();
    }

    /**
     * 0-ZA1：`animeblood`（194903-195106）的崩散帧。
     *   源码把死者贴图在 gsel 1 里做一次粒子化，然后 20 个 24×24 碎片按抛物线
     *   散开，共 6 帧、每帧 `await var_1072 + 15`（≈15ms）。
     *   `var_1078 = rnd(48)-24`、`var_1079 = rnd(16)` 在动画开始时一次生成。
     */
    drawDeathFrag(e, now, sx, sy) {
      const sheet = this.sheets.character;
      const dead = e.chara;
      if (!sheet || !dead || typeof dead.get !== 'function') return;
      const idx = this.charaSpriteIndex(dead);
      if (idx < 0) return;
      const f = Math.floor(((now - (e.t || 0)) | 0) / 15);
      if (f < 0 || f > 5) return;                 // repeat 6
      const baseX = (idx % COLS) * TILE;
      const baseY = Math.floor(idx / COLS) * TILE;
      if (baseX + 24 > sheet.width || baseY + 24 > sheet.height) return;
      const ctx = this.ctx;
      // var_1080 = cnt * 2；碎片大小 = 24 - var_1080*2
      const sz = Math.max(4, 24 - f * 4);
      const spread = f * 2;                       // var_1080
      const rot = 0.2 * f;                        // grotate 第 4 参
      const cx = (e.x - sx) * TILE + TILE / 2;
      const cy = (e.y - sy) * TILE + TILE / 2;
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      for (const p of (e.parts || [])) {
        const ox = p.ox | 0, oy = p.oy | 0;
        // pos var_1073 + 24 + var_1078 + …（质心在格子中点右侧 24）
        let px = cx + ox + (ox < 3 ? -spread : 0) + (ox > -4 ? spread : 0);
        let py = cy + oy + (spread * spread) / 2 - 12 + f;
        ctx.save();
        ctx.translate(px, py);
        if (rot) ctx.rotate(rot);
        ctx.drawImage(sheet, baseX, baseY, 24, 24, -sz / 2, -sz / 2, sz, sz);
        ctx.restore();
      }
      ctx.restore();
    }

    charaSpriteIndex(c) {
      let raw = c.get(7) | 0;
      const css = c.get(435) | 0;
      if (raw === 0) {
        if (css === 1) raw = 13000;
        else return -1;
      }
      if (raw >= 694 && raw <= 724) return raw;
      return (raw % 1000) + css * 1000;
    }

    /**
     * 0-Z97：标本（物品 503 / 图标 531）的贴图叠加 —— 源码 33822-33977。
     *   原版把怪物贴图（gcopy 5，取自 `var_597` 的角色图）画进标本箱内，
     *   再用箱体图标盖一层。这里用 f[22]（222867：graphic%1000 + css*1000）取怪物贴图。
     */
    drawSpecimenSprite(ctx, item, dx, dy, w, h) {
      if (!item || !item.f || (item.f[22] | 0) <= 0) return false;
      const sheet = this.sheets && this.sheets.character;
      if (!sheet) return false;
      const f22 = item.f[22] | 0;
      const raw = f22 % 1000, css = Math.floor(f22 / 1000);
      if (raw <= 0) return false;
      const idx = (raw >= 694 && raw <= 724) ? raw : raw + css * 1000;
      const bx = dx + w * 0.12, by = dy + h * 0.10;
      const bw = w * 0.76, bh = h * 0.72;
      // 怪物贴图按正方形缩放，避免非等比拉伸
      const s = Math.min(bw, bh);
      const ix = bx + (bw - s) / 2, iy = by + (bh - s) / 2;
      ctx.save();
      ctx.beginPath();
      ctx.rect(bx, by, bw, bh);
      ctx.clip();
      this.drawCharaSprite(ctx, sheet, idx, ix, iy, s, s);
      ctx.restore();
      return true;
    }

    drawTile(sheet, tileId, dx, dy) {
      const sx = (tileId % COLS) * TILE;
      const sy = Math.floor(tileId / COLS) * TILE;
      if (sx + TILE > sheet.width || sy + TILE > sheet.height || tileId < 0) return;
      this.ctx.drawImage(sheet, sx, sy, TILE, TILE, dx, dy, TILE, TILE);
    }

    /**
     * 0-EU：把「与图块边缘连通的纯黑」抠成透明后再画（按 tileset + 图块 id 缓存）。
     *
     * 为什么不用整张表的黑→透明副本：门（726）这类**整块都是画面**的图块，内部也有
     * 纯黑像素，整表抠会把门板打穿。只抠「从四边泛洪能到达的黑」＝背景，既能让
     * 打开的门（236）、告示板（727/732）透出地面，又不会破坏关闭的门。
     */
    drawTileKeyed(sheet, tileset, tileId, dx, dy) {
      const cv = this.keyedTile(sheet, tileset, tileId);
      if (cv) this.ctx.drawImage(cv, dx, dy, TILE, TILE);
      else this.drawTile(sheet, tileId, dx, dy);
    }

    /** 取得（并缓存）抠过背景的 48×48 图块画布 */
    keyedTile(sheet, tileset, tileId) {
      const id = tileId | 0;
      if (id < 0 || !sheet) return null;
      const sx = (id % COLS) * TILE, sy = Math.floor(id / COLS) * TILE;
      if (sx + TILE > sheet.width || sy + TILE > sheet.height) return null;
      if (!this._keyed) this._keyed = new Map();
      const key = (tileset | 0) + ':' + id;
      const hit = this._keyed.get(key);
      if (hit !== undefined) return hit;
      let cv = null;
      try {
        cv = document.createElement('canvas');
        cv.width = TILE; cv.height = TILE;
        const g = cv.getContext('2d');
        g.drawImage(sheet, sx, sy, TILE, TILE, 0, 0, TILE, TILE);
        const img = g.getImageData(0, 0, TILE, TILE);
        const px = img.data;
        const isBlack = (p) => px[p * 4] === 0 && px[p * 4 + 1] === 0 && px[p * 4 + 2] === 0;
        const seen = new Uint8Array(TILE * TILE);
        const stack = [];
        const push = (x, y) => {
          if (x < 0 || y < 0 || x >= TILE || y >= TILE) return;
          const p = y * TILE + x;
          if (seen[p] || !isBlack(p)) return;
          seen[p] = 1; stack.push(p);
        };
        for (let i = 0; i < TILE; i++) { push(i, 0); push(i, TILE - 1); push(0, i); push(TILE - 1, i); }
        while (stack.length) {
          const p = stack.pop();
          px[p * 4 + 3] = 0;
          const x = p % TILE, y = (p - x) / TILE;
          push(x - 1, y); push(x + 1, y); push(x, y - 1); push(x, y + 1);
        }
        g.putImageData(img, 0, 0);
      } catch (e) {
        cv = null;   // 取不到像素（跨域等）→ 退回原图
      }
      // 每个抠黑图块是一张独立的小 canvas（= 一张 GPU 纹理）。屏幕上同屏最多 ~154 格，
      // 512 已足够覆盖多套图集；上限过高会让显存随跑图数量一路涨上去。
      if (this._keyed.size > 512) this._keyed.clear();
      this._keyed.set(key, cv);
      return cv;
    }

    /**
     * 绘制角色图块。
     * 【已确认】cell_draw 中角色图块来自 character.bmp 的第 24 行：
     *   gcopy 5, index*48, 1152   (1152 = 24 * 48)
     * 玩家外观在原版由 create_pcpic 叠加 PCC 部件生成，属后续模块；
     * 垂直切片先用 character.bmp 的一条固定精灵。
     */
    drawPlayer(game, ox, oy) {
      const ctx = this.ctx;
      const ch = this.sheets.character;
      const dx = ox * TILE, dy = oy * TILE;
      const p = game.player;
      // 0-Z2：玩家为 base（168=-1）且同伴 168=1 同格时，追随側由 drawCharas 跳过，
      //   这里按源码 33357-33536（玩家绘制段的搭档补画）画「玩家 + 同伴」两张
      //   完整贴图缩小并排叠在一格（同伴中心偏移 +12px），世界地图坐标体系不同，
      //   所以要求双方 x/y 相同才叠画，避免把同伴画到错误的格子上。
      const pair = (Elona.Companion && Elona.Companion.tagPairOf)
        ? Elona.Companion.tagPairOf(game, p) : null;
      const tagBase = !!(pair && pair.base === p && pair.follower
        && (pair.follower.x | 0) === (p.x | 0) && (pair.follower.y | 0) === (p.y | 0));
      // 0-W0：玩家自己的脚下道具图像（33164-33221 / 33557-33614）
      const markId = p ? (p.get(447) | 0) : 0;
      const behind = markId > 0 && !!(Elona.Status && Elona.Status.cbit(p, 1025));
      if (behind) this.drawItemMark(ctx, p, dx, dy);
      const TAG_SZ = Math.round(TILE * 0.75);   // Pcc_show=1 缩小口径（24×40 ≈ 75%）
      /** 与 drawCharas 相同的缩小叠画；playerPath 决定 PCC 是否无条件尝试 */
      const drawOne = (who, cx, playerPath) => {
        if (!who) return;
        const scaled = cx != null;
        const bx = scaled ? cx - 18 : dx;
        const by = scaled ? dy + (TILE - TAG_SZ) : dy;
        ctx.save();
        let drawn = false;
        if (Elona.PCC) {
          const usePcc = playerPath || !!who.pcc;
          if (usePcc && Elona.PCC.ready(who, game) && Elona.PCC.draw(ctx, who, bx, by, scaled ? TAG_SZ : TILE, game)) drawn = true;
          else if (usePcc) Elona.PCC.preload(who, game).catch(() => { });
        }
        if (!drawn && ch) {
          let idx = this.charaSpriteIndex(who);
          if (playerPath && idx < 0) idx = 16;  // 冒险者外观占位
          if (idx >= 0) {
            const sz = scaled ? TAG_SZ : TILE;
            if (!this.drawCharaSprite(ctx, ch, idx, scaled ? bx : dx, scaled ? by : dy, sz, sz)
              && playerPath) {
              ctx.fillStyle = '#ffd700';
              ctx.fillRect(dx + 8, dy + 8, TILE - 16, TILE - 16);
            }
          } else if (playerPath) {
            ctx.fillStyle = '#ffd700';
            ctx.fillRect(dx + 8, dy + 8, TILE - 16, TILE - 16);
          }
        }
        ctx.restore();
      };
      if (tagBase) {
        drawOne(p, dx + TILE / 2, true);
        drawOne(pair.follower, dx + TILE / 2 + 12, false);
      } else {
        drawOne(p, null, true);
      }
      if (markId > 0 && !behind) this.drawItemMark(ctx, p, dx, dy);
    }

    /**
     * 世界地图步行模式 —— 0-CH：改为绘制原版世界地图 ntyris（95×55）的地块，
     * 与普通地图同样的 48px 图块与视野跟随，而不是把 world.bmp 拉伸。
     */
    drawWorldMap(game) {
      this.beginFrame();
      const ctx = this.ctx;
      const WM = Elona.WorldMap;
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, UI_W, UI_H);
      if (!WM || !WM.cells) {
        ctx.fillStyle = '#e8d18a';
        ctx.font = FONT_MSG;
        ctx.textAlign = 'center';
        ctx.fillText('正在载入世界地图……', UI_W / 2, UI_H / 2);
        return;
      }
      // 0-GW：世界地图上要画玩家立绘，角色表也必须就绪（平时只在进城时载入）
      if (!this.sheets.character) this.loadCharacterSheet().catch(() => { });
      // 世界地图的 tileset（ntyris = 0）可能与当前城镇不同，需要按需加载
      let sheet = this.sheets[WM.tileset];
      if (!sheet) {
        this.loadSheet(WM.tileset).catch(() => { });
      }
      const w = game.worldMap;
      const look = game.worldLook;             // 0-FT：查看模式的光标（null = 正常）
      const cam = look || w;                   // 镜头中心：查看时跟光标，否则跟玩家
      const ox = 8, oy = 5;
      // 0-Z23：把镜头起点钳制在 [0, 地图尺寸-视口]，使地图边缘正好贴住视口边缘。
      // 【源码】283648-283661 玩家坐标 limit 在 [0,var_126(0/1))；283665-283681
      //   查看光标 var_1311/1312 也 limit 在 [0,width/height)。原版玩家/光标永不出界，
      //   视野越界部分由 gfini 裁剪（不绘制），所以地图外不会出现平铺图块。
      //   网页版此前不钳制、越界格填 tile 531（墓碑），于是地图边缘外出现一整片
      //   规则重复的「草地+墓碑」—— 正是截图里红圈的现象。
      const startX = Math.max(0, Math.min((cam.x | 0) - ox, WM.width - this.viewW));
      const startY = Math.max(0, Math.min((cam.y | 0) - oy, WM.height - this.viewH));
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, UI_W, UI_TOP);
      ctx.clip();
      for (let vy = 0; vy < this.viewH; vy++) {
        for (let vx = 0; vx < this.viewW; vx++) {
          const mx = startX + vx, my = startY + vy;
          const dx = vx * TILE, dy = vy * TILE;
          // 兜底：即使视口比地图还大，越界格画海洋（264）而不是墓碑（531），
          //   与世界地图边缘的浅海衔接，绝不出现重复地形。
          let tile = 264;
          if (mx >= 0 && my >= 0 && mx < WM.width && my < WM.height) {
            tile = WM.cells[my][mx][0] | 0;
          }
          if (sheet) this.drawTile(sheet, tile, dx, dy);
          else { ctx.fillStyle = '#203020'; ctx.fillRect(dx, dy, TILE, TILE); }
        }
      }
      // 249758：`cell_featset var_132(1,cnt), var_132(2,cnt), var_132(15,cnt), 15, cnt\100, cnt/100`
      //   —— 据点在世界上就是 `var_132(15)` 这个图块，直接画在入口格上。
      //   `var_132(15)` 的图（城镇 132 / 城堡 140 / 洞窟 133、138 等）四周是纯黑，
      //   所以走 keyed 版把「连到边缘的黑」抠成透明，露出底层地形。
      const ST = Elona.Sites;
      const wid = (game.getV65 ? (game.getV65(850) | 0) : 0) || 4;
      const siteCells = new Set();          // 已画过地标的格（"x,y"），用于避免再叠圆点
      const placed = (ST && ST.ready && ST.ready())
        ? ST.ofWorld(wid, { placed: true }, game) : [];
      if (sheet) {
        for (const s of placed) {
          if (!s || !s.fields) continue;
          const fig = s.fields[15] | 0;
          if (!fig) continue;
          const mx = s.fields[1] | 0, my = s.fields[2] | 0;
          if (mx < startX || my < startY
            || mx >= startX + this.viewW || my >= startY + this.viewH) continue;
          siteCells.add(mx + ',' + my);
          this.drawTileKeyed(sheet, WM.tileset, fig, (mx - startX) * TILE, (my - startY) * TILE);
        }
      }
      // 玩家标记（画在城镇标记之前，避免挡住城镇名）
      //   0-FT：查看模式下镜头不跟玩家，所以标记要按玩家真实世界坐标换算。
      //   0-GW：世界地图上也画玩家立绘（character.bmp / PCC 合成图），
      //        贴图未就绪时才退回原来的白点。
      const pvx = (w.x | 0) - startX, pvy = (w.y | 0) - startY;
      if (pvx >= 0 && pvy >= 0 && pvx < this.viewW && pvy < this.viewH) {
        const px = pvx * TILE + TILE / 2, py = pvy * TILE + TILE / 2;
        // 先垫一层淡光晕，深色地形上也能看清自己
        ctx.beginPath();
        ctx.arc(px, py, TILE * 0.42, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,248,200,.22)';
        ctx.fill();
        const pccReady = !!(Elona.PCC && Elona.PCC.ready && Elona.PCC.ready(game.player, game));
        if (!pccReady && Elona.PCC && Elona.PCC.preload) {
          Elona.PCC.preload(game.player, game).catch(() => { });
        }
        const hasSprite = !!(this.sheets.character
          && (this.charaSpriteIndex(game.player) >= 0 || pccReady));
        if (hasSprite) {
          this.drawPlayer(game, pvx, pvy);
        } else {
          const pulse = 5 + Math.sin(performance.now() / 250) * 1.2;
          ctx.beginPath();
          ctx.arc(px, py, pulse, 0, Math.PI * 2);
          ctx.fillStyle = '#fff';
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = '#000';
          ctx.stroke();
        }
        if (look) {
          // 查看模式下镜头已离开玩家，给标记加个「你」，免得找不到自己
          ctx.font = FONT_UI(10);
          ctx.textAlign = 'center';
          ctx.fillStyle = 'rgba(0,0,0,.85)';
          ctx.fillText('你', px + 1, py - 6);
          ctx.fillStyle = '#fff';
          ctx.fillText('你', px, py - 7);
        }
      }
      // 0-Z76：挖宝掉落物（313055-313092）—— 原版世界地图不画物品图标，
      //   但网页版需要提示"脚下有东西可以拾取"：脚下格有本世界物品时画金色小点，
      //   配合日志「有什么东西滚到了脚下」。
      {
        const px0 = w.x | 0, py0 = w.y | 0;
        const here = (game.groundItems || []).filter((it) => it && (it.f[0] | 0) > 0
          && (it._worldId | 0) === wid && (it.f[5] | 0) === px0 && (it.f[6] | 0) === py0);
        const hvx = px0 - startX, hvy = py0 - startY;
        if (here.length && hvx >= 0 && hvy >= 0 && hvx < this.viewW && hvy < this.viewH) {
          const gx = hvx * TILE + TILE - 11;
          const gy = hvy * TILE + 11;
          ctx.beginPath();
          ctx.arc(gx, gy, 6, 0, Math.PI * 2);
          ctx.fillStyle = '#ffd23f';
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = '#4a3000';
          ctx.stroke();
        }
      }
      // 城镇标记（世界坐标与地图格一一对应）
      // 0-ZAs：按用户要求**不再在世界地图上画城镇名字**，只保留圆点/地标贴图；
      //   城镇名仍在查看模式的光标说明与消息栏地图名中出现。
      const towns = (Elona.Towns && Elona.Towns.LIST) || [];
      const townName = (t) => ((Elona.Towns && Elona.Towns.labelOf) ? Elona.Towns.labelOf(t) : t.label);
      ctx.textAlign = 'center';
      ctx.font = FONT_UI(10);
      for (const t of towns) {
        const vx = t.wx - startX, vy = t.wy - startY;
        if (vx < 0 || vy < 0 || vx >= this.viewW || vy >= this.viewH) continue;
        const x = vx * TILE + TILE / 2, y = vy * TILE + TILE / 2;
        const current = game.map && game.map.name === t.name;
        const hasArt = siteCells.has(t.wx + ',' + t.wy);
        if (!hasArt) {
          ctx.fillStyle = current ? '#ffd700' : '#f0e0b0';
          ctx.beginPath();
          ctx.arc(x, y, 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.lineWidth = 1;
          ctx.strokeStyle = '#000';
          ctx.stroke();
        }
      }
      // 0-FA：站点 / 随机地城入口（*label_2469 的槽位 450..499 与 35 个固定站点）。
      //   贴图已在上面按 `var_132(15)` 铺好；这里只补「状态点 + 名字」，
      //   没有贴图的条目（全表 12 条 var_132(15)==0）才回退成原来的圆点/菱形。
      if (ST && ST.ready && ST.ready()) {
        for (const s of placed) {
          if (!s || !s.fields) continue;
          const mx = s.fields[1] | 0, my = s.fields[2] | 0;
          const vx = mx - startX, vy = my - startY;
          if (vx < 0 || vy < 0 || vx >= this.viewW || vy >= this.viewH) continue;
          const x = vx * TILE + TILE / 2, y = vy * TILE + TILE / 2;
          const k = s.fields[0] | 0;
          const nefia = k >= 20 && k <= 27;
          const cleared = (s.fields[20] | 0) === -1;
          const awake = (s.fields[32] | 0) !== 0;
          const isProp = !!s.player;                 // 0-FF：玩家自建地产
          const hasArt = siteCells.has(mx + ',' + my);
          if (!hasArt) {
            // 无地标图的条目：沿用原来的色块标记
            ctx.save();
            ctx.translate(x, y);
            ctx.beginPath();
            if (nefia) {
              ctx.moveTo(0, -8); ctx.lineTo(7, 0); ctx.lineTo(0, 8); ctx.lineTo(-7, 0); ctx.closePath();
            } else {
              ctx.rect(-4, -4, 8, 8);
            }
            ctx.fillStyle = isProp ? '#8ef0a0'
              : (cleared ? 'rgba(120,120,125,.9)'
                : (awake ? '#e86ad6' : (s.dyn ? '#ff9a3c' : '#7ec8ff')));
            ctx.fill();
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = '#000';
            ctx.stroke();
            ctx.restore();
          } else if (isProp || s.dyn) {
            // 有地标图的动态条目：只在右上角补一个小状态点，不遮住贴图
            ctx.beginPath();
            ctx.arc(x + 16, y - 16, 3, 0, Math.PI * 2);
            ctx.fillStyle = isProp ? '#8ef0a0'
              : (cleared ? 'rgba(170,170,175,.95)' : (awake ? '#e86ad6' : '#ff9a3c'));
            ctx.fill();
            ctx.lineWidth = 1;
            ctx.strokeStyle = '#000';
            ctx.stroke();
          }
          if (!s.dyn && !isProp) continue;           // 固定站点只画贴图，避免文字刷屏
          const label = ST.nameOf(s.id, undefined, game);
          const ty = hasArt ? y + 34 : y - 12;
          // 有贴图时把「危险度 / 已攻略」并进同一行，避免第二行压到下一格
          const line = hasArt
            ? `${label}　${cleared ? '已攻略' : ''}${s.fields[17] | 0}层`
            : label;
          ctx.font = FONT_UI(hasArt ? 9 : 10);
          ctx.fillStyle = 'rgba(0,0,0,.85)';
          ctx.fillText(line, x + 1, ty + 1);
          ctx.fillStyle = isProp ? '#b6ffc8' : (awake ? '#ffb6f0' : '#ffe0a0');
          ctx.fillText(line, x, ty);
          if (isProp) { ctx.fillStyle = '#ffffff'; continue; }   // 地产没有「层数」
          if (hasArt) continue;                                  // 已合并进同一行
          ctx.font = FONT_UI(9);
          ctx.fillStyle = '#ffffff';
          ctx.fillText(`${cleared ? '已攻略 ' : ''}${s.fields[17] | 0}层`, x, ty + 11);
        }
      }
      // 0-FT：查看模式 —— 光标恒在视口正中（黄虚线框），左下角报坐标 / 地名
      if (look) {
        const cx = ox * TILE, cy = oy * TILE;
        ctx.save();
        ctx.strokeStyle = '#ffd24a';
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(cx + 1, cy + 1, TILE - 2, TILE - 2);
        ctx.setLineDash([]);
        ctx.restore();

        let place = '';
        for (const t of (Elona.Towns && Elona.Towns.LIST) || []) {
          if (t.wx === (look.x | 0) && t.wy === (look.y | 0)) { place = townName(t); break; }
        }
        if (!place && ST && ST.ready && ST.ready()) {
          const hit = placed.find((x) => x && x.fields
            && (x.fields[1] | 0) === (look.x | 0) && (x.fields[2] | 0) === (look.y | 0));
          if (hit) place = ST.nameOf(hit.id, undefined, game) || '';
        }
        const txt = `(${look.x}, ${look.y})${place ? '　' + place : ''}`;
        ctx.save();
        ctx.font = FONT_UI(11);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        const tw = ctx.measureText(txt).width;
        // 贴右上角：左下角被 HUD 的 HP/MP 状态条压着（UI_TOP 下方就是状态行）
        const rx = UI_W - tw - 18, ry = 26;
        ctx.fillStyle = 'rgba(14,12,9,0.72)';
        ctx.fillRect(rx - 6, ry - 3, tw + 12, 16);
        ctx.fillStyle = '#ffe9a8';
        ctx.fillText(txt, rx, ry - 1);
        ctx.restore();

        // 0-ZAu：左下角据点说明 —— 源码 `txttargetnpc`（283121-283140）：
        //   世界地图（var_126(6)==1）上光标格的特性为 type 15 时显示
        //   `mapname(sub + arg3*100, 1)`，type 34 时显示 `txtbuilding(sub, arg3)`。
        //   本项目把玩家地产也写进世界地图特性表，但槽位编码是 99xx，
        //   因此先从 g.propertySites 里按坐标取出，直接给「这里有◯◯。」。
        const descLines = [];
        const lx = look.x | 0, ly = look.y | 0;
        let prop = null;
        for (const k of Object.keys(game.propertySites || {})) {
          const ps = game.propertySites[k];
          if (ps && ((ps.x | 0) === lx) && ((ps.y | 0) === ly)
            && ((ps.world | 0) === (wid | 0) || (ps.world | 0) === 0)) { prop = ps; break; }
        }
        if (prop) {
          const pname = prop.nameJp || prop.name || '建筑';
          descLines.push(`这里有${pname}。`);
        } else if (ST && ST.ready && ST.ready()) {
          const feat = ST.worldFeatAt(game, wid, lx, ly);
          const ftype = Math.floor(feat / 1000) % 100;
          if (ftype === 15) {
            // 源码 var_2180 是 site 的**槽位序号**；本项目 world_sites.json 以
            //   地图 id 为键，必须先用 siteAtFeat 把槽位换成 site.id 再查 mapname。
            const hit = ST.siteAtFeat(game, wid, lx, ly);
            const d = hit ? ST.mapDesc(hit.id, game) : '';
            if (d) descLines.push(d);
          } else if (ftype === 34) {
            const sub = Math.floor(feat / 100000) % 100;
            const arg3 = Math.floor(feat / 10000000);
            const d = ST.nameOf(sub + arg3 * 100, undefined, game);
            if (d) descLines.push(`这里有${d}。`);
          }
        }
        // 地面物品（源码 283118 的 txtitemoncell）
        const onCell = (game.groundItems || []).filter((it) => it && (it.f[0] | 0) > 0
          && (it.f[5] | 0) === lx && (it.f[6] | 0) === ly);
        if (onCell.length && Elona.ItemDB && Elona.ItemDB.instanceName) {
          descLines.push(`${Elona.ItemDB.instanceName(onCell[0])}散落在这里。`);
        }
        if (descLines.length) {
          const baseY = UI_TOP - 52;          // var_217 - var_810 - 45
          ctx.save();
          ctx.font = FONT_UI(13);
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          for (let i = 0; i < descLines.length; i++) {
            const ty = baseY - (descLines.length - 1 - i) * 20;
            if (ty < 0) continue;
            ctx.lineWidth = 3;
            ctx.strokeStyle = 'rgba(0,0,0,.9)';
            ctx.lineJoin = 'round';
            ctx.strokeText(descLines[i], 100, ty);
            ctx.fillStyle = '#fff';
            ctx.fillText(descLines[i], 100, ty);
          }
          ctx.restore();
        }
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
      }
      ctx.restore();

      // 0-DD：世界地图也是普通地图，套用同一套 HUD（时钟 / 消息栏 / 小地图 / 数值条）
      this.drawHud(game);
      // 操作提示放在视野顶部中央（底部留给 HP/MP 条）
      {
        const ctx = this.ctx;
        const lookKey = (Elona.Keys && Elona.Keys.text)
          ? Elona.Keys.text('target') : '*';
        const msg = game.worldLook
          ? `查看模式：方向键移动光标　${lookKey} / Esc 退出`
          : `方向键移动　城镇/地点按回车进入　${lookKey} 查看　M 返回`;
        ctx.save();
        ctx.font = FONT_UI(11);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        const tx = UI_W / 2, ty = 6;
        const tw = ctx.measureText(msg).width;
        ctx.fillStyle = 'rgba(14,12,9,0.66)';
        ctx.fillRect(tx - tw / 2 - 6, ty - 2, tw + 12, 16);
        ctx.fillStyle = 'rgba(255,252,220,0.95)';
        ctx.fillText(msg, tx, ty);
        ctx.restore();
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
      }
      // 0-ZA0：世界地图上也要画 Canvas 物品窗口。
      //   原版在世界地图上可以按 x 开背包、按 r 读书（产权证书 232703 就是
      //   「只能在世界地图使用」）、按 g 拾取挖出的宝物。此前 drawWorldMap
      //   漏了这一层：按 r 后 `UI.invOpen` 被置位，但没有任何窗口被绘制，
      //   而按键分派又因为 `modalOpen()` 为真把后续按键全部吞掉 ——
      //   表现为「按 r 没反应，之后按什么键都没反应」。
      if (Elona.UI && Elona.UI.invOpen) this.drawInventory(game);
      else if (Elona.UI && Elona.UI.invInfo) this.drawItemKnowledge(game);
    }

    loadCharacterSheet() {
      if (this.sheets.character) return Promise.resolve(this.sheets.character);
      return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          // 原版以黑色为透明色（cell_draw 的 gmode 2）；把纯黑背景处理成透明，
          // 这样 NPC 贴图会叠在当前格子的地图背景上。
          try {
            const cv = document.createElement('canvas');
            cv.width = img.width; cv.height = img.height;
            const g = cv.getContext('2d');
            g.drawImage(img, 0, 0);
            const data = g.getImageData(0, 0, cv.width, cv.height);
            const p = data.data;
            for (let i = 0; i < p.length; i += 4) {
              if (p[i] === 0 && p[i + 1] === 0 && p[i + 2] === 0) p[i + 3] = 0;
            }
            g.putImageData(data, 0, 0);
            this.sheets.character = cv;
            resolve(cv);
          } catch (_) {
            this.sheets.character = img;
            resolve(img);
          }
        };
        img.onerror = () => resolve(null);
        img.src = 'assets/graphic/character.bmp';
      });
    }
  }

  Elona.Renderer = Renderer;
  Elona.TILE_SIZE = TILE;
})(window);
