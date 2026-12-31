// SVG Barcode generator + High-res PNG exporters (Color Spectrum Wall & Movie Ticket Stub)

import { fallbackColorsForTitle, hashString } from './storage.js';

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
      bars.push(`<rect x="${x}" y="0" width="${barW}" height="${height}" fill="currentColor" opacity="${0.72 + ((h >>> 6) % 28) / 100}"/>`);
    }
    x += barW + gapW;
    i++;
  }
  return `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" class="barcode-svg" aria-hidden="true">${bars.join('')}</svg>`;
}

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
        <div style="font-size:12.5px;color:rgba(255,255,255,0.75)">若手机未自动下载，可长按上方图片或截图保存</div>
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

function downloadCanvasPng(canvas, filename) {
  try {
    const url = canvas.toDataURL('image/png');
    const isNative = Boolean(window.Capacitor?.isNativePlatform?.());
    if (isNative) {
      showImagePreviewFallback(url, filename);
      return true;
    }
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    return true;
  } catch {
    return false;
  }
}

export function exportSpectrumWallPng(items, scopeLabel = 'ALL') {
  const list = items.length ? items : [];
  const W = 1200;
  const H = 720;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // Ambient dreamy gradient background
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#c08275');
  bg.addColorStop(0.45, '#7c78a8');
  bg.addColorStop(1, '#98599b');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Header text
  ctx.fillStyle = 'rgba(255,255,255,0.96)';
  ctx.font = '800 54px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(`剧影匣 · 色彩光谱墙 (${scopeLabel})`, 64, 108);

  ctx.fillStyle = 'rgba(255,255,255,0.82)';
  ctx.font = '500 28px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(`共收录 ${list.length} 部光影色彩记忆`, 64, 156);

  // Spectrum wall container
  const wallX = 64;
  const wallY = 200;
  const wallW = W - 128;
  const mainH = 340;
  const subH = 56;

  if (list.length === 0) {
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.fillRect(wallX, wallY, wallW, mainH + subH);
  } else {
    const colW = wallW / list.length;
    list.forEach((item, idx) => {
      const [fb1, fb2] = fallbackColorsForTitle(item.title);
      const c1 = item.posterColor || fb1;
      const c2 = item.posterAccent || fb2;
      const x = wallX + idx * colW;
      ctx.fillStyle = c1;
      ctx.fillRect(x, wallY, Math.ceil(colW) + 1, mainH);
      ctx.fillStyle = c2;
      ctx.fillRect(x, wallY + mainH, Math.ceil(colW) + 1, subH);
    });
  }

  // Footer caption
  ctx.fillStyle = 'rgba(255,255,255,0.72)';
  ctx.font = '500 22px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText('DRAMA VAULT · PERSONAL CINEMA ARCHIVE', 64, H - 52);

  return downloadCanvasPng(canvas, `drama-vault-spectrum-${scopeLabel.toLowerCase()}.png`);
}

function loadImageForCanvas(src) {
  return new Promise((resolve) => {
    if (!src) {
      resolve(null);
      return;
    }
    const img = new Image();
    if (!src.startsWith('data:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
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

  // Outer ambient canvas
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, c1);
  bg.addColorStop(1, c2);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Soft translucent card
  const cx = 56, cy = 56, cw = W - 112, ch = H - 112;
  ctx.save();
  roundRectPath(ctx, cx, cy, cw, ch, 34);
  ctx.clip();

  ctx.fillStyle = 'rgba(20, 22, 30, 0.56)';
  ctx.fillRect(cx, cy, cw, ch);

  // Try drawing poster on left
  const img = await loadImageForCanvas(movie.poster);
  const posterW = 340;
  if (img) {
    try {
      const scale = Math.max(posterW / img.width, ch / img.height);
      const dw = img.width * scale;
      const dh = img.height * scale;
      ctx.drawImage(img, cx + (posterW - dw) / 2, cy + (ch - dh) / 2, dw, dh);
      // Feather fade into ticket body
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

  // Right text area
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

  // Dashed tear line
  const tearY = cy + ch - 132;
  ctx.strokeStyle = 'rgba(255,255,255,0.32)';
  ctx.lineWidth = 2.5;
  ctx.setLineDash([12, 10]);
  ctx.beginPath();
  ctx.moveTo(cx + 28, tearY);
  ctx.lineTo(cx + cw - 28, tearY);
  ctx.stroke();
  ctx.setLineDash([]);

  // Bottom stub info
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 28px "PingFang SC", "Microsoft YaHei", sans-serif';
  const venue = movie.cinema || (movie.channel === 'cinema' ? '影院观影' : '线上观影');
  ctx.fillText(venue, tx, tearY + 74);

  if (movie.price > 0) {
    ctx.fillStyle = 'rgba(255,255,255,0.76)';
    ctx.font = '600 22px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(`¥${movie.price}`, tx, tearY + 108);
  }

  // Draw crisp barcode bottom-right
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

  // Ticket card border + semicircular side notches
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
  return downloadCanvasPng(canvas, `ticket-${safeName}.png`);
}
