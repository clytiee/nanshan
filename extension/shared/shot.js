/**
 * 把纸面逐字绘制到 canvas（只含纸面，不含任何按钮），再按设置导出 PNG / 复制到剪贴板。
 * popup 与整页共用。
 */
/**
 * 把纸面背景画进 canvas：自定义背景图按 cover 裁切，内置渐变用 createLinearGradient 重建。
 * 认不出来（或没开「包括背景图」）就退回纯底色。
 */
async function paintBackground(ctx, paper, rect, wantBg) {
  const cs = getComputedStyle(paper);
  if (wantBg) {
    const bg = cs.backgroundImage;
    if (bg && bg !== 'none') {
      const urlM = bg.match(/url\((["']?)(.+?)\1\)/);
      if (urlM) {
        try {
          const img = await loadImage(urlM[2]);
          // cover：铺满纸面，居中裁切
          const scale = Math.max(rect.width / img.width, rect.height / img.height);
          const w = img.width * scale;
          const h = img.height * scale;
          ctx.drawImage(img, (rect.width - w) / 2, (rect.height - h) / 2, w, h);
          return true;
        } catch { /* 图没加载成功就走底色 */ }
      } else if (/linear-gradient/i.test(bg)) {
        const g = parseLinearGradient(ctx, rect, bg);
        if (g) { ctx.fillStyle = g; ctx.fillRect(0, 0, rect.width, rect.height); return true; }
      }
    }
  }
  ctx.fillStyle = cs.backgroundColor || '#fff';
  ctx.fillRect(0, 0, rect.width, rect.height);
  return false;
}

function loadImage(src) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error('背景图加载失败'));
    img.src = src;
  });
}

/** 解析 linear-gradient(158deg, #a 0%, #b 55%, #c 100%) —— 支持 deg / to xxx 与百分比色标 */
function parseLinearGradient(ctx, rect, text) {
  const inner = text.slice(text.indexOf('(') + 1, text.lastIndexOf(')'));
  const parts = [];
  let depth = 0, buf = '';
  for (const ch of inner) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { parts.push(buf.trim()); buf = ''; } else buf += ch;
  }
  if (buf.trim()) parts.push(buf.trim());

  let angle = 180; // 默认 to bottom
  const stops = [];
  for (const p of parts) {
    const deg = p.match(/^(-?[\d.]+)deg$/);
    if (deg) { angle = parseFloat(deg[1]); continue; }
    const dir = p.match(/^to\s+(left|right|top|bottom)/);
    if (dir) { angle = { top: 0, right: 90, bottom: 180, left: 270 }[dir[1]]; continue; }
    if (/^(#|rgb|rgba|hsl|hsla)/i.test(p)) {
      const m = p.match(/^(.*?)\s+(-?[\d.]+)%$/);
      stops.push({ color: m ? m[1].trim() : p, pos: m ? parseFloat(m[2]) : null });
    }
  }
  if (!stops.length) return null;
  // 没有位置的色标按顺序均分
  stops.forEach((s, i) => { if (s.pos === null) s.pos = (i / Math.max(1, stops.length - 1)) * 100; });

  const rad = (angle * Math.PI) / 180;
  const dx = Math.sin(rad);
  const dy = -Math.cos(rad);
  const len = Math.abs(rect.width * dx) + Math.abs(rect.height * dy);
  const cx = rect.width / 2;
  const cy = rect.height / 2;
  const g = ctx.createLinearGradient(cx - dx * len / 2, cy - dy * len / 2, cx + dx * len / 2, cy + dy * len / 2);
  for (const s of stops) {
    try { g.addColorStop(Math.min(1, Math.max(0, s.pos / 100)), s.color); }
    catch { /* 颜色写不进去就跳过这一档 */ }
  }
  return g;
}

export async function shootPaper(card, title, settings, meta = {}) {
  const paper = card.querySelector('.paper');
  // 文件名用「题目·作者·朝代」，缺哪项就跳过哪项
  const byline = [meta.author, meta.dynasty].filter(Boolean).join('·');

  // 竖排内容会横向滚动，先把纸面临时展开到全文尺寸，否则只截到可见视口
  const savedW = paper.style.width;
  const savedOverflow = paper.style.overflowX;
  const savedCardW = card.style.width;
  paper.style.width = 'max-content';
  paper.style.overflowX = 'visible';
  card.style.width = 'max-content';
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

  const rect = paper.getBoundingClientRect();
  const restore = () => {
    paper.style.width = savedW;
    paper.style.overflowX = savedOverflow;
    card.style.width = savedCardW;
  };
  if (rect.width < 2 || rect.height < 2) { restore(); return false; }

  const dpr = window.devicePixelRatio || 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);

  await paintBackground(ctx, paper, rect, settings.shotBg === true);

  const range = document.createRange();
  const walker = document.createTreeWalker(paper, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    const text = node.nodeValue || '';
    const parent = node.parentElement;
    if (text.trim() && parent) {
      const style = getComputedStyle(parent);
      if (style.display !== 'none' && style.visibility !== 'hidden') {
        ctx.fillStyle = style.color;
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'center';
        ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        let pos = 0;
        for (const ch of text) {
          const len = ch.length;
          if (ch !== '\n' && ch !== '\t' && ch !== ' ') {
            range.setStart(node, pos);
            range.setEnd(node, pos + len);
            const r = range.getBoundingClientRect();
            if (r.width > 0 && r.height > 0) {
              ctx.fillText(ch, r.left - rect.left + r.width / 2, r.top - rect.top + r.height / 2);
            }
          }
          pos += len;
        }
      }
    }
    node = walker.nextNode();
  }
  restore();

  const blob = await new Promise(res => canvas.toBlob(res, 'image/png'));
  if (!blob) throw new Error('画布导出为空');

  const wantClip = settings.shotClipboard === true;
  const wantDownload = settings.shotDownload !== false || !wantClip;
  const done = [];

  if (wantClip) {
    if (!navigator.clipboard?.write) throw new Error('当前环境不支持写剪贴板');
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    done.push('已复制到剪贴板');
  }

  if (wantDownload) {
    if (!chrome.downloads) throw new Error('缺少 downloads 权限，请重新加载扩展');
    const url = URL.createObjectURL(blob);
    const base = [title || '诗文', byline].filter(Boolean).join('·');
    const safe = String(base).replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);
    await chrome.downloads.download({ url, filename: `诗文-${safe}.png`, saveAs: false });
    setTimeout(() => URL.revokeObjectURL(url), 8000);
    done.push('已保存图片');
  }

  return done.join('，');
}
