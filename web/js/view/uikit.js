'use strict';
/**
 * 表现层公共绘制工具 —— 复刻 HSP 的 window / display_topic / cnvweight 等。
 *
 * window (start.hsp 37077-37138) 用 interface.bmp 的 (0,48) 起 9 宫格拼出羊皮纸窗口：
 *   左上/左下 64×48、中间 8×48、右上/右下 56×48；中部 64×8 / 8×8 / 56×8。
 */
(function (global) {
  const Elona = global.Elona = global.Elona || {};

  // config.txt 的 font2（英文）= Courier New；中文优先微软雅黑避免落到日文字体发虚
  const FONT = (px) => px + 'px "Courier New", "Microsoft YaHei", "MS Gothic", "ＭＳ ゴシック", monospace';

  function loadImage(src) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  function text(ctx, s, x, y, color, font) {
    ctx.font = font;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = color;
    ctx.fillText(s, Math.round(x), Math.round(y));
  }

  /**
   * 垂直居中的文字：按实际字形上下沿（actualBoundingBox）把基线放到 cy 的中心。
   *   HSP 的 mes 是以字形基线绘制的，行内文字天然居中；canvas 的 textBaseline='top'
   *   是按 em 框顶端对齐，13px 字号在 19px 行里会有 2~3px 的偏上，看起来就「贴着上边框」。
   */
  function vtext(ctx, s, x, cy, color, font, align) {
    ctx.font = font;
    ctx.textAlign = align || 'left';
    ctx.textBaseline = 'alphabetic';
    const m = ctx.measureText(s);
    const asc = (m.actualBoundingBoxAscent || 0);
    const desc = (m.actualBoundingBoxDescent || 0);
    const off = (asc || desc) ? (asc - desc) / 2 : 0;
    ctx.fillStyle = color;
    ctx.fillText(s, Math.round(x), Math.round(cy + off));
  }

  /** bmes：带黑色描边（左下偏移 1px）的文字 */
  function btext(ctx, s, x, y, color, font) {
    const rx = Math.round(x), ry = Math.round(y);
    ctx.font = font;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#000';
    ctx.fillText(s, rx + 1, ry + 1);
    ctx.fillStyle = color;
    ctx.fillText(s, rx, ry);
  }

  /** cnvweight：克 → "1.5s"（19957-19959） */
  function cnvweight(g) {
    const a = Math.abs(g | 0);
    return ((a / 1000) | 0) + '.' + (((a % 1000) / 100) | 0) + 's';
  }

  /** HSP window：用 interface.bmp 拼出窗口边框与内部纹理（w/h 建议为 8 的倍数） */
  function drawWindow(ctx, img, x, y, w, h) {
    if (!img) return;
    const copy = (sx, sy, sw, sh, dx, dy) => {
      ctx.drawImage(img, sx, sy, sw, sh, dx, dy, sw, sh);
    };
    const rightX = x + w - (w % 8) - 64;
    let bottomY = y + h - (h % 8) - 64;
    if (bottomY < y + 14) bottomY = y + 14;
    const cols = (w / 8) | 0;
    const rows = ((h / 8) | 0) - 14;

    // 上下边框
    for (let c = 0; c < cols; c++) {
      if (c === 0) {
        copy(0, 48, 64, 48, x, y);
        copy(0, 192, 64, 48, x, bottomY);
      } else if (c < cols - 8) {
        const sx = ((c - 8) % 18) * 8 + 36;
        copy(sx, 48, 8, 48, c * 8 + x, y);
        copy(sx + 18, 192, 8, 48, c * 8 + x, bottomY);
      } else {
        copy(208, 48, 56, 48, rightX, y);
        copy(208, 192, 56, 48, rightX, bottomY);
        break;
      }
    }
    // 内部纹理
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (c === 0) {
          copy(0, (r % 12) * 8 + 96, 64, 8, x, r * 8 + y + 48);
        } else if (c < cols - 15) {
          copy(64 + (c % 18) * 8, (r % 12) * 8 + 96, 8, 8, c * 8 + x + 56, r * 8 + y + 48);
        } else {
          copy(208, (r % 12) * 8 + 96, 56, 8, rightX, r * 8 + y + 48);
          break;
        }
      }
    }
  }

  /**
   * 从 BMP/图像中裁切指定区域，并以边缘纯黑（r<=8 && g<=8 && b<=8）做 flood-fill 透明抠图，
   * 导出 PNG data URL。避免误伤图案内部的黑色线条。
   */
  function cropKeyedDataUrl(img, sx, sy, sw, sh, edgeFlood) {
    const cv = document.createElement('canvas');
    cv.width = sw; cv.height = sh;
    const ctx = cv.getContext('2d');
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
    const im = ctx.getImageData(0, 0, sw, sh);
    const d = im.data;
    const isBlack = (idx) => d[idx] <= 8 && d[idx + 1] <= 8 && d[idx + 2] <= 8;
    if (edgeFlood) {
      const seen = new Uint8Array(sw * sh);
      const q = [];
      const push = (x, y) => {
        if (x < 0 || y < 0 || x >= sw || y >= sh) return;
        const p = y * sw + x;
        if (seen[p]) return;
        if (!isBlack(p * 4)) return;
        seen[p] = 1;
        q.push(p);
      };
      for (let x = 0; x < sw; x++) { push(x, 0); push(x, sh - 1); }
      for (let y = 0; y < sh; y++) { push(0, y); push(sw - 1, y); }
      let head = 0;
      while (head < q.length) {
        const p = q[head++];
        d[p * 4 + 3] = 0;
        const x = p % sw, y = (p / sw) | 0;
        push(x + 1, y); push(x - 1, y); push(x, y + 1); push(x, y - 1);
      }
    } else {
      for (let i = 0; i < d.length; i += 4) {
        if (isBlack(i)) d[i + 3] = 0;
      }
    }
    ctx.putImageData(im, 0, 0);
    return cv.toDataURL('image/png');
  }

  let _featAssetsPromise = null;
  /**
   * 懒加载「天赋与体质」窗口所需的原版图元（interface.bmp + deco_feat.bmp），
   * 写入 CSS 变量供 panels.js（F 键）与 charcreate.js（创角）共用。
   */
  function ensureFeatAssets() {
    if (_featAssetsPromise) return _featAssetsPromise;
    _featAssetsPromise = (async () => {
      if (typeof document === 'undefined') return false;
      const [iface, deco] = await Promise.all([
        loadImage('assets/graphic/interface.bmp'),
        loadImage('assets/graphic/deco_feat.bmp'),
      ]);
      const st = document.documentElement.style;
      if (iface) {
        try {
          st.setProperty('--feat-badge', `url(${cropKeyedDataUrl(iface, 816, 48, 48, 48, true)})`);
          for (let i = 0; i < 6; i++) {
            st.setProperty(`--feat-ico-${i}`, `url(${cropKeyedDataUrl(iface, 384 + i * 24, 336, 24, 24, true)})`);
          }
          // 若 --pui-tile 尚未设置，顺便填充
          if (!st.getPropertyValue('--pui-tile')) {
            const cv = document.createElement('canvas');
            cv.width = 144; cv.height = 96;
            cv.getContext('2d').drawImage(iface, 64, 96, 144, 96, 0, 0, 144, 96);
            st.setProperty('--pui-tile', `url(${cv.toDataURL('image/png')})`);
          }
        } catch (_) { /* ignore */ }
      }
      if (deco) {
        try {
          st.setProperty('--feat-deco-sword', `url(${cropKeyedDataUrl(deco, 0, 0, 48, 192, true)})`);
          st.setProperty('--feat-deco-tl', `url(${cropKeyedDataUrl(deco, 48, 0, 48, 144, true)})`);
          st.setProperty('--feat-deco-tr', `url(${cropKeyedDataUrl(deco, 0, 192, 96, 72, true)})`);
          st.setProperty('--feat-deco-bl', `url(${cropKeyedDataUrl(deco, 48, 144, 96, 48, true)})`);
        } catch (_) { /* ignore */ }
      }
      return true;
    })();
    return _featAssetsPromise;
  }

  Elona.UiKit = { FONT, loadImage, text, btext, vtext, cnvweight, drawWindow, ensureFeatAssets };
})(window);
