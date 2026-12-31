// SVG Barcode + Artistic 3-Mode Color Spectrum Wall + Native Android Filesystem/Share Exporters

import { fallbackColorsForTitle, hashString } from './storage.js';

// ==================== COLOR SCIENCE & CINEMA REFINEMENT ====================
export function hexToRgb(hex) {
  const clean = String(hex || '#2b3a55').replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, '0');
  const num = parseInt(full.slice(0, 6), 16);
  if (Number.isNaN(num)) return [43, 58, 85];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = ((g - b) / d + (g < b ? 6 : 0)) / 6; break;
      case g: h = ((b - r) / d + 2) / 6; break;
      default: h = ((r - g) / d + 4) / 6; break;
    }
  }
  return [h * 360, s * 100, l * 100];
}

export function hslToHex(h, s, l) {
  h = ((h % 360) + 360) % 360;
  s = Math.max(0, Math.min(100, s)) / 100;
  l = Math.max(0, Math.min(100, l)) / 100;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0, g = 0, b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return (
    '#' +
    [r + m, g + m, b + m]
      .map((v) => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, '0'))
      .join('')
  );
}

/**
 * Gently elevates muddy dark/grey average poster colors into luminous film-grade tones
 * while preserving the poster's authentic hue and light/dark character.
 */
export function refineCinemaColor(hex) {
  const [r, g, b] = hexToRgb(hex);
  let [h, s, l] = rgbToHsl(r, g, b);
  const isNeutral = s < 11;
  if (isNeutral) {
    l = Math.max(18, Math.min(82, l * 0.85 + 10));
    s = Math.min(12, s + 3);
  } else {
    s = Math.min(76, Math.max(26, s * 1.28 + 8));
    l = Math.max(22, Math.min(70, l * 0.78 + 14));
  }
  return {
    hex: hslToHex(h, s, l),
    hi: hslToHex(h + 6, Math.min(82, s + 6), Math.min(80, l + 13)),
    lo: hslToHex(h - 6, Math.min(80, s + 4), Math.max(12, l - 14)),
    h,
    s,
    l,
    isNeutral,
  };
}

export function nameCinemaMood(h, s, l) {
  if (s < 14) {
    if (l < 30) return '暗房炭黑';
    if (l < 58) return '胶片银灰';
    return '月光微白';
  }
  if (h < 18 || h >= 342) return l < 42 ? '酒红暗影' : '绯红暮色';
  if (h < 42) return l < 45 ? '焦糖陶土' : '胶片琥珀';
  if (h < 68) return '暖阳鎏金';
  if (h < 152) return l < 42 ? '雾林松青' : '青柠薄荷';
  if (h < 196) return '海盐青瓷';
  if (h < 238) return l < 42 ? '午夜靛蓝' : '晴空蔚蓝';
  if (h < 285) return '星云紫罗';
  return '蔷薇晚霞';
}

/**
 * Analyze all works into:
 * - sorted: works ordered smoothly around the cinema spectrum (warm -> cool -> neutral)
 * - pillars: aggregated/sampled 28-36 rich pillars for Movie Barcode mode
 * - clusters: Top 6 mood color clusters for Mood Palette & top swatches
 */
export function buildSpectrumModel(items) {
  const enriched = items.map((item) => {
    const [fb1, fb2] = fallbackColorsForTitle(item.title);
    const primary = refineCinemaColor(item.posterColor || fb1);
    const accent = refineCinemaColor(item.posterAccent || fb2);
    return { item, primary, accent };
  });

  // Sort smoothly: chromatic colors from warm rose/red -> amber -> green -> cyan -> indigo -> violet, then neutral film tones
  const sorted = [...enriched].sort((a, b) => {
    if (a.primary.isNeutral !== b.primary.isNeutral) return a.primary.isNeutral ? 1 : -1;
    if (a.primary.isNeutral) return b.primary.l - a.primary.l;
    const ha = (a.primary.h + 15) % 360;
    const hb = (b.primary.h + 15) % 360;
    if (Math.abs(ha - hb) > 4) return ha - hb;
    return b.primary.l - a.primary.l;
  });

  // Aggregate into 32 elegant pillars if items > 36 so Movie Barcode stays lush & readable
  const maxPillars = 36;
  let pillars = sorted;
  if (sorted.length > maxPillars) {
    pillars = [];
    for (let i = 0; i < maxPillars; i++) {
      const idx = Math.min(sorted.length - 1, Math.floor((i * sorted.length) / maxPillars));
      pillars.push(sorted[idx]);
    }
  }

  // Build 6 representative mood clusters by hue/neutral buckets
  const bucketDefs = [
    { key: 'warm_red', test: (c) => !c.isNeutral && (c.h < 28 || c.h >= 332) },
    { key: 'amber', test: (c) => !c.isNeutral && c.h >= 28 && c.h < 76 },
    { key: 'green', test: (c) => !c.isNeutral && c.h >= 76 && c.h < 168 },
    { key: 'blue', test: (c) => !c.isNeutral && c.h >= 168 && c.h < 248 },
    { key: 'violet', test: (c) => !c.isNeutral && c.h >= 248 && c.h < 332 },
    { key: 'neutral', test: (c) => c.isNeutral },
  ];

  const clusters = bucketDefs
    .map((b) => {
      const members = enriched.filter((e) => b.test(e.primary));
      if (!members.length) return null;
      let rSum = 0, gSum = 0, bSum = 0;
      for (const m of members) {
        const [r, g, bl] = hexToRgb(m.primary.hex);
        rSum += r; gSum += g; bSum += bl;
      }
      const avgHex =
        '#' +
        [rSum / members.length, gSum / members.length, bSum / members.length]
          .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'))
          .join('');
      const refined = refineCinemaColor(avgHex);
      const rep = members[Math.floor(members.length / 2)].item;
      return {
        hex: refined.hex,
        hi: refined.hi,
        lo: refined.lo,
        name: nameCinemaMood(refined.h, refined.s, refined.l),
        count: members.length,
        pct: Math.max(1, Math.round((members.length / enriched.length) * 100)),
        repTitle: rep.title,
        repId: rep.id,
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.count - a.count);

  return { sorted, pillars, clusters };
}

// ==================== BARCODE SVG ====================
export function generateBarcodeSvg(seed, width = 88, height = 28) {
  let h = hashString(seed || 'ticket');
  const bars = [];
  let x = 0;
  let i = 0;
  while (x < width - 2 && i < 60) {
    h = Math.imul(h ^ (i * 2654435761), 1597334677) >>> 0;
    const barW = (h % 3) + 1;
    const gapW = ((h >>> 3) % 2) + 1;
    if (x + barW <= width) {
      bars.push(
        `<rect x="${x}" y="0" width="${barW}" height="${height}" fill="currentColor" opacity="${0.72 + ((h >>> 6) % 28) / 100}"/>`
      );
    }
    x += barW + gapW;
    i++;
  }
  return `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" class="barcode-svg" aria-hidden="true">${bars.join('')}</svg>`;
}

// ==================== NATIVE ANDROID FILESYSTEM + SHARE EXPORTER ====================
function showImagePreviewFallback(dataUrl, title) {
  let overlay = document.getElementById('export-img-overlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'export-img-overlay';
    overlay.className = 'modal-backdrop';
    overlay.innerHTML = `
      <div class="glass-sheet compact-sheet" style="padding:16px;gap:12px;align-items:center">
        <div style="display:flex;justify-content:space-between;align-items:center;width:100%">
          <strong id="export-img-title">已生成图片</strong>
          <button type="button" class="sheet-close" id="btn-close-export-img">×</button>
        </div>
        <img id="export-img-el" style="width:100%;border-radius:14px;border:1px solid rgba(255,255,255,0.22)" alt="">
        <div style="font-size:12.5px;color:rgba(255,255,255,0.78)">可长按上方图片或截图保存至手机相册</div>
      </div>
    `;
    document.body.appendChild(overlay);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay || e.target.id === 'btn-close-export-img') {
        overlay.classList.add('hidden');
      }
    });
  }
  overlay.querySelector('#export-img-title').textContent = title;
  overlay.querySelector('#export-img-el').src = dataUrl;
  overlay.classList.remove('hidden');
}

/**
 * Exports a text/JSON file or Base64 PNG cleanly on BOTH Native Android APK and Web browsers:
 * - On Android APK: writes to Capacitor Directory.Cache and opens native Android Share Sheet
 *   (save to files, send to WeChat File Helper, QQ, gallery, etc.)
 * - On Web browser: downloads directly into the browser Download folder.
 */
export async function exportNativeOrWebFile({
  filename,
  textData = null,
  pngDataUrl = null,
  mimeType = 'application/json;charset=utf-8',
  title = '导出文件',
}) {
  const isNative = Boolean(window.Capacitor?.isNativePlatform?.());
  const Filesystem = window.Capacitor?.Plugins?.Filesystem;
  const Share = window.Capacitor?.Plugins?.Share;

  if (isNative && Filesystem && Share) {
    try {
      const writeOpts = pngDataUrl
        ? {
            path: filename,
            data: pngDataUrl.replace(/^data:image\/[a-z+]+;base64,/i, ''),
            directory: 'CACHE',
            recursive: true,
          }
        : {
            path: filename,
            data: textData || '',
            directory: 'CACHE',
            encoding: 'utf8',
            recursive: true,
          };

      const written = await Filesystem.writeFile(writeOpts);
      await Share.share({
        title,
        dialogTitle: `保存或分享 ${filename}`,
        files: [written.uri],
      });
      return { ok: true, mode: 'native-share', uri: written.uri };
    } catch (err) {
      // User dismissed share sheet vs genuine failure
      const msg = String(err?.message || err || '');
      if (/cancel/i.test(msg)) {
        return { ok: true, mode: 'cancelled' };
      }
      if (pngDataUrl) {
        showImagePreviewFallback(pngDataUrl, title);
        return { ok: true, mode: 'preview' };
      }
      return { ok: false, error: msg };
    }
  }

  // Fallback for native without plugins: preview image
  if (isNative && pngDataUrl) {
    showImagePreviewFallback(pngDataUrl, title);
    return { ok: true, mode: 'preview' };
  }

  // Standard Web browser download
  try {
    let href = pngDataUrl;
    let revokeLater = false;
    if (!href) {
      const blob = new Blob([textData || ''], { type: mimeType });
      href = URL.createObjectURL(blob);
      revokeLater = true;
    }
    const a = document.createElement('a');
    a.href = href;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    if (revokeLater) setTimeout(() => URL.revokeObjectURL(href), 1500);
    return { ok: true, mode: 'web-download' };
  } catch (err) {
    return { ok: false, error: String(err?.message || '导出失败') };
  }
}

function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// ==================== GALLERY-GRADE COLOR SPECTRUM PNG EXPORT ====================
export async function exportSpectrumWallPng(items, scopeLabel = 'ALL', mode = 'flow') {
  const model = buildSpectrumModel(items);
  const W = 1200;
  const H = 820;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // Deep atmospheric frosted cinema backdrop
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#5a3f54');
  bg.addColorStop(0.5, '#3b4266');
  bg.addColorStop(1, '#4c3259');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Subtle glow orbs
  const g1 = ctx.createRadialGradient(180, 120, 10, 180, 120, 420);
  g1.addColorStop(0, 'rgba(232,146,118,0.42)');
  g1.addColorStop(1, 'transparent');
  ctx.fillStyle = g1;
  ctx.fillRect(0, 0, W, H);

  const g2 = ctx.createRadialGradient(1020, 680, 10, 1020, 680, 460);
  g2.addColorStop(0, 'rgba(130,158,236,0.36)');
  g2.addColorStop(1, 'transparent');
  ctx.fillStyle = g2;
  ctx.fillRect(0, 0, W, H);

  // Header
  ctx.fillStyle = 'rgba(255,255,255,0.96)';
  ctx.font = '800 50px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(`剧影匣 · 光影色彩光谱 (${scopeLabel})`, 64, 102);

  const modeLabel = mode === 'barcode' ? '电影条形码' : mode === 'palette' ? '主色星云' : '流光光谱';
  ctx.fillStyle = 'rgba(255,255,255,0.78)';
  ctx.font = '500 26px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(`共收录 ${items.length} 部作品海报色调  ·  ${modeLabel}`, 64, 148);

  // Main artwork box
  const boxX = 64, boxY = 186, boxW = W - 128, boxH = 380;
  ctx.save();
  roundRectPath(ctx, boxX, boxY, boxW, boxH, 28);
  ctx.clip();

  if (model.sorted.length === 0) {
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(boxX, boxY, boxW, boxH);
  } else if (mode === 'palette') {
    const cards = model.clusters.slice(0, 6);
    const cols = 3, rows = 2, gap = 16;
    const cw = (boxW - gap * (cols - 1)) / cols;
    const ch = (boxH - gap * (rows - 1)) / rows;
    cards.forEach((c, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const x = boxX + col * (cw + gap);
      const y = boxY + row * (ch + gap);
      ctx.save();
      roundRectPath(ctx, x, y, cw, ch, 22);
      ctx.clip();
      const cg = ctx.createLinearGradient(x, y, x + cw, y + ch);
      cg.addColorStop(0, c.hi);
      cg.addColorStop(0.55, c.hex);
      cg.addColorStop(1, c.lo);
      ctx.fillStyle = cg;
      ctx.fillRect(x, y, cw, ch);
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.fillRect(x, y + ch - 68, cw, 68);
      ctx.fillStyle = '#fff';
      ctx.font = '700 28px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(c.name, x + 22, y + ch - 28);
      ctx.textAlign = 'right';
      ctx.fillStyle = 'rgba(255,255,255,0.88)';
      ctx.font = '700 24px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(`${c.pct}%`, x + cw - 22, y + ch - 28);
      ctx.textAlign = 'left';
      ctx.restore();
    });
  } else if (mode === 'barcode') {
    const list = model.pillars;
    const colW = boxW / list.length;
    list.forEach((entry, idx) => {
      const x = boxX + idx * colW;
      const g = ctx.createLinearGradient(x, boxY, x, boxY + boxH);
      g.addColorStop(0, entry.primary.hi);
      g.addColorStop(0.55, entry.primary.hex);
      g.addColorStop(0.84, entry.primary.lo);
      g.addColorStop(1, entry.accent.hex);
      ctx.fillStyle = g;
      ctx.fillRect(x, boxY, Math.ceil(colW) + 1, boxH);
    });
  } else {
    // Fluid cinema spectrum ribbon (smooth continuous gradient)
    const grad = ctx.createLinearGradient(boxX, 0, boxX + boxW, 0);
    const list = model.pillars;
    list.forEach((entry, idx) => {
      const stop = list.length === 1 ? 0.5 : idx / (list.length - 1);
      grad.addColorStop(stop, entry.primary.hex);
    });
    ctx.fillStyle = grad;
    ctx.fillRect(boxX, boxY, boxW, boxH);

    // Soft top cinema sheen + bottom luminous depth
    const vSheen = ctx.createLinearGradient(0, boxY, 0, boxY + boxH);
    vSheen.addColorStop(0, 'rgba(255,255,255,0.22)');
    vSheen.addColorStop(0.45, 'rgba(255,255,255,0)');
    vSheen.addColorStop(1, 'rgba(12,8,20,0.42)');
    ctx.fillStyle = vSheen;
    ctx.fillRect(boxX, boxY, boxW, boxH);

    // Subtle vertical light seams
    const colW = boxW / list.length;
    for (let i = 1; i < list.length; i++) {
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      ctx.fillRect(boxX + i * colW, boxY, 1.5, boxH);
    }
  }
  ctx.restore();

  // Outer specular border
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.lineWidth = 2;
  roundRectPath(ctx, boxX, boxY, boxW, boxH, 28);
  ctx.stroke();

  // Bottom Top-5 Cinema Swatches Row
  const topSwatches = model.clusters.slice(0, 5);
  if (topSwatches.length > 0) {
    const swY = 602;
    const gap = 16;
    const swW = (boxW - gap * (topSwatches.length - 1)) / topSwatches.length;
    topSwatches.forEach((c, idx) => {
      const sx = boxX + idx * (swW + gap);
      ctx.save();
      roundRectPath(ctx, sx, swY, swW, 124, 20);
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.2)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(sx + 34, swY + 42, 18, 0, Math.PI * 2);
      ctx.fillStyle = c.hex;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.65)';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = '#fff';
      ctx.font = '700 22px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(c.name, sx + 64, swY + 49);

      ctx.fillStyle = 'rgba(255,255,255,0.72)';
      ctx.font = '500 18px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(`${c.hex.toUpperCase()} · ${c.pct}%`, sx + 22, swY + 98);
      ctx.restore();
    });
  }

  ctx.fillStyle = 'rgba(255,255,255,0.62)';
  ctx.font = '500 20px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText('DRAMA VAULT · PERSONAL CINEMA COLOR ARCHIVE', 64, H - 36);

  const dataUrl = canvas.toDataURL('image/png');
  return exportNativeOrWebFile({
    filename: `drama-vault-spectrum-${mode}.png`,
    pngDataUrl: dataUrl,
    title: '剧影匣 · 色彩光谱墙',
  });
}

// ==================== HIGH-RES MOVIE TICKET STUB PNG EXPORT ====================
function loadImageForCanvas(src) {
  return new Promise((resolve) => {
    if (!src) {
      resolve(null);
      return;
    }
    const img = new Image();
    if (!src.startsWith('data:')) img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export async function exportMovieTicketPng(movie) {
  const W = 1080;
  const H = 640;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  const [c1, c2] = [
    movie.posterColor || fallbackColorsForTitle(movie.title)[0],
    movie.posterAccent || fallbackColorsForTitle(movie.title)[1],
  ];

  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, c1);
  bg.addColorStop(1, c2);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const cx = 56, cy = 56, cw = W - 112, ch = H - 112;
  ctx.save();
  roundRectPath(ctx, cx, cy, cw, ch, 34);
  ctx.clip();

  ctx.fillStyle = 'rgba(20, 22, 30, 0.56)';
  ctx.fillRect(cx, cy, cw, ch);

  const img = await loadImageForCanvas(movie.poster);
  const posterW = 340;
  if (img) {
    try {
      const scale = Math.max(posterW / img.width, ch / img.height);
      const dw = img.width * scale;
      const dh = img.height * scale;
      ctx.drawImage(img, cx + (posterW - dw) / 2, cy + (ch - dh) / 2, dw, dh);
      const fade = ctx.createLinearGradient(cx + posterW - 140, 0, cx + posterW + 10, 0);
      fade.addColorStop(0, 'rgba(20,22,30,0)');
      fade.addColorStop(1, 'rgba(20,22,30,0.92)');
      ctx.fillStyle = fade;
      ctx.fillRect(cx + posterW - 140, cy, 160, ch);
    } catch {
      // ignore CORS taint
    }
  } else {
    const pGrad = ctx.createLinearGradient(cx, cy, cx + posterW, cy + ch);
    pGrad.addColorStop(0, c2);
    pGrad.addColorStop(1, c1);
    ctx.fillStyle = pGrad;
    ctx.fillRect(cx, cy, posterW, ch);
  }

  const tx = cx + posterW + 34;
  ctx.fillStyle = 'rgba(255,255,255,0.78)';
  ctx.font = '600 24px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(`${movie.hall || '普通厅'}  ·  ${movie.ticketCode || 'MV-0001'}`, tx, cy + 72);

  if (movie.rating > 0) {
    ctx.fillStyle = '#ffd166';
    ctx.font = '700 30px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`★ ${Number(movie.rating).toFixed(1)}`, cx + cw - 38, cy + 72);
    ctx.textAlign = 'left';
  }

  ctx.fillStyle = '#ffffff';
  ctx.font = '800 44px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText((movie.title || '').slice(0, 16), tx, cy + 146);

  if (movie.originalTitle) {
    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    ctx.font = '500 24px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(movie.originalTitle.slice(0, 28), tx, cy + 190);
  }

  const metaLine = [
    movie.year ? `${movie.year}年` : '',
    movie.runtime ? `${movie.runtime} 分钟` : '',
    movie.tags?.slice(0, 3).join(' / '),
  ]
    .filter(Boolean)
    .join('  ·  ');
  ctx.fillStyle = 'rgba(255,255,255,0.76)';
  ctx.font = '500 22px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(metaLine, tx, cy + 250);

  const tearY = cy + ch - 132;
  ctx.strokeStyle = 'rgba(255,255,255,0.32)';
  ctx.lineWidth = 2.5;
  ctx.setLineDash([12, 10]);
  ctx.beginPath();
  ctx.moveTo(cx + 28, tearY);
  ctx.lineTo(cx + cw - 28, tearY);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = '#ffffff';
  ctx.font = '700 28px "PingFang SC", "Microsoft YaHei", sans-serif';
  const venue = movie.cinema || (movie.channel === 'cinema' ? '影院观影' : '线上观影');
  ctx.fillText(venue, tx, tearY + 74);

  if (movie.price > 0) {
    ctx.fillStyle = 'rgba(255,255,255,0.76)';
    ctx.font = '600 22px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(`¥${movie.price}`, tx, tearY + 108);
  }

  let h = hashString(movie.ticketCode || movie.id);
  let bx = cx + cw - 230;
  const by = tearY + 34;
  ctx.fillStyle = 'rgba(255,255,255,0.82)';
  for (let i = 0; i < 36 && bx < cx + cw - 36; i++) {
    h = Math.imul(h ^ (i * 2654435761), 1597334677) >>> 0;
    const bw = (h % 4) + 2;
    const gw = ((h >>> 3) % 3) + 2;
    ctx.fillRect(bx, by, bw, 68);
    bx += bw + gw;
  }

  ctx.restore();

  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.lineWidth = 2;
  roundRectPath(ctx, cx, cy, cw, ch, 34);
  ctx.stroke();

  const notchY = cy + ch - 132;
  ctx.fillStyle = c1;
  ctx.beginPath();
  ctx.arc(cx, notchY, 20, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = c2;
  ctx.beginPath();
  ctx.arc(cx + cw, notchY, 20, 0, Math.PI * 2);
  ctx.fill();

  const safeName = (movie.title || 'ticket').replace(/[^\w\u4e00-\u9fa5-]+/g, '_');
  const dataUrl = canvas.toDataURL('image/png');
  return exportNativeOrWebFile({
    filename: `ticket-${safeName}.png`,
    pngDataUrl: dataUrl,
    title: `电影票根 · ${movie.title}`,
  });
}
