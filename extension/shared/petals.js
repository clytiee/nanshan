/**
 * 梅花：花瓣随气流打旋飘落，落在纸面与视口边缘就停住，不像雪那样融掉。
 * 与 snow.js 同一块 canvas（pointer-events: none），不挡任何操作；
 * 系统开启「减少动态效果」时直接不启用。
 */

const SIZE = 64;                 // 单张贴图的边长（绘制时缩放）
const REST_ALPHA = 0.72;         // 落定花瓣的透明度：像压在纸里，不完全遮字
const PAPER_REST_MAX = 28;       // 纸面上沿同时停住的花瓣上限
const GROUND_REST_MAX = 30;      // 视口底边同时停住的花瓣上限
const REST_MS = 26000;           // 停住多久后被风卷走（不淡出，直接继续飘）
const DRIFT = 26;                // 横向摆动幅度（px）

/** 三种瓣形：正面水滴、侧面窄瓣、半开小瓣；配上几档色 */
const PETAL_SHAPES = [
  // 正面：宽水滴
  (g, R) => {
    g.moveTo(0, -R);
    g.bezierCurveTo(R * 0.98, -R * 0.5, R * 0.78, R * 0.46, 0, R * 0.92);
    g.bezierCurveTo(-R * 0.78, R * 0.46, -R * 0.98, -R * 0.5, 0, -R);
  },
  // 侧面：细长瓣
  (g, R) => {
    g.moveTo(0, -R * 1.06);
    g.bezierCurveTo(R * 0.6, -R * 0.42, R * 0.52, R * 0.5, 0, R);
    g.bezierCurveTo(-R * 0.52, R * 0.5, -R * 0.6, -R * 0.42, 0, -R * 1.06);
  },
  // 半开：顶上一道浅缺
  (g, R) => {
    g.moveTo(0, -R * 0.86);
    g.bezierCurveTo(R * 0.34, -R * 1.06, R * 0.86, -R * 0.72, R * 0.78, R * 0.1);
    g.bezierCurveTo(R * 0.7, R * 0.78, R * 0.3, R, 0, R * 0.96);
    g.bezierCurveTo(-R * 0.3, R, -R * 0.7, R * 0.78, -R * 0.78, R * 0.1);
    g.bezierCurveTo(-R * 0.86, -R * 0.72, -R * 0.34, -R * 1.06, 0, -R * 0.86);
  },
];

// 落梅用「瓣根浓、瓣尖淡」的径向渐变。早先把瓣心做成近白，浅纸上一圈粉边包着白心，
// 远看就是空心的——所以核心色必须本身就是饱和的粉，不能靠纸色透出来
const TONES = {
  light: [
    { core: 'rgba(198,84,104,.96)', edge: 'rgba(247,206,212,.92)', vein: 'rgba(168,66,86,.34)' },
    { core: 'rgba(210,110,128,.95)', edge: 'rgba(252,222,226,.9)', vein: 'rgba(186,92,110,.3)' },
    { core: 'rgba(178,66,88,.96)', edge: 'rgba(244,196,204,.92)', vein: 'rgba(150,54,74,.34)' },
  ],
  dark: [
    { core: 'rgba(230,134,154,.97)', edge: 'rgba(255,226,232,.92)', vein: 'rgba(255,206,216,.26)' },
    { core: 'rgba(214,106,126,.97)', edge: 'rgba(255,214,222,.9)', vein: 'rgba(250,190,202,.24)' },
    { core: 'rgba(198,88,110,.97)', edge: 'rgba(252,204,214,.92)', vein: 'rgba(244,176,190,.24)' },
  ],
};

/** 预渲染：三种瓣形 × 三种色调 × 两个翻转方向，避免每帧现画渐变 */
function makeSprites(tones) {
  const out = [];
  PETAL_SHAPES.forEach((draw, si) => {
    tones.forEach((tone, ti) => {
      for (const flip of [1, -1]) {
        const c = document.createElement('canvas');
        c.width = SIZE;
        c.height = SIZE;
        const g = c.getContext('2d');
        g.translate(SIZE / 2, SIZE / 2);
        g.scale(flip, 1);
        const R = SIZE * 0.34;
        // 瓣身：中心落在瓣根，根浓梢淡，像真花瓣的染色走向
        const grad = g.createRadialGradient(0, R * 0.25, R * 0.06, 0, 0, R * 1.25);
        grad.addColorStop(0, tone.core);
        grad.addColorStop(0.62, tone.edge);
        grad.addColorStop(1, tone.edge);
        g.beginPath();
        draw(g, R);
        g.closePath();
        g.fillStyle = grad;
        g.fill();
        // 极细的瓣缘，纸白背景下也能看出边界
        g.lineWidth = 0.8;
        g.strokeStyle = tone.vein;
        g.stroke();
        // 一两道淡脉，只在最大的那种瓣上加，多了显脏
        if (si === 0) {
          g.beginPath();
          g.moveTo(0, -R * 0.7);
          g.quadraticCurveTo(R * 0.12, 0, 0, R * 0.62);
          g.lineWidth = 0.7;
          g.strokeStyle = tone.vein;
          g.globalAlpha = 0.55;
          g.stroke();
          g.globalAlpha = 1;
        }
        out.push(c);
      }
    });
  });
  return out;
}

export function startPetals(canvas) {
  if (!canvas) return () => {};
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return () => {};

  let dpr = 1;
  let W = 0;
  let H = 0;
  let petals = [];
  let paperRect = { left: 0, right: 0, top: 0 };
  let raf = 0;
  let last = 0;
  let clock = 0;
  let paperRest = 0;
  let groundRest = 0;
  const sprites = { light: makeSprites(TONES.light), dark: makeSprites(TONES.dark) };

  const rand = (a, b) => a + Math.random() * (b - a);

  function measurePaper() {
    const paper = document.querySelector('.card .paper');
    if (!paper) return;
    const r = paper.getBoundingClientRect();
    paperRect = { left: r.left, right: r.right, top: r.top };
  }

  function spawn(p, initial) {
    p.size = rand(9, 17);                                   // 花瓣尺寸（px）
    p.x = rand(-30, W + 30);
    p.y = initial ? rand(-H, H) : rand(-70, -12);
    p.vy = rand(16, 38) * (0.8 + p.size / 34);              // px/s，比雪还轻一点
    p.drift = rand(DRIFT * 0.5, DRIFT);                     // 横向摆幅
    p.phase = rand(0, Math.PI * 2);
    p.freq = rand(0.6, 1.3);                                // 摆动快慢
    p.rot = rand(0, Math.PI * 2);
    p.spin = rand(-0.9, 0.9);                               // 自转角速度（rad/s）
    p.flipPhase = rand(0, Math.PI * 2);
    p.flipFreq = rand(0.7, 1.9);                            // 翻转（忽正忽侧）快慢
    p.variant = Math.floor(rand(0, sprites.light.length));
    // 目的地先定好：一半落在纸上沿，一半一路落到视口底边。
    // 不这么分的话，纸面几乎横贯整屏，经过纸顶的花全被接住，地面就永远留不下东西
    p.target = Math.random() < 0.5 ? 'paper' : 'ground';
    p.rest = null;
    p.skipped = false;
    return p;
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = document.documentElement.clientWidth;
    H = window.innerHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width = `${W}px`;
    canvas.style.height = `${H}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const want = Math.round(Math.min(150, Math.max(40, W / 11)));
    petals = Array.from({ length: want }, () => spawn({}, true));
    paperRest = 0;
    groundRest = 0;
    measurePaper();
  }

  function step(dt) {
    ctx.clearRect(0, 0, W, H);
    measurePaper();

    const dark = document.body.dataset.mode === 'dark';
    const set = dark ? sprites.dark : sprites.light;
    const ds = dt / 1000;

    for (const p of petals) {
      if (!p.rest) {
        const prevY = p.y;
        p.y += p.vy * ds;
        p.x += Math.sin(clock * 0.001 * p.freq + p.phase) * p.drift * ds;
        p.rot += p.spin * ds;
        p.flipPhase += p.flipFreq * ds;
        if (p.x < -40) p.x = W + 30;
        if (p.x > W + 40) p.x = -30;

        // 落点：去纸上的花落在纸上沿，去地面的花从纸前飘过、一路落到视口底边。
        // 两处各自限流——共用一份名额的话，纸面开阔、先接住大半，地面就一片也留不下
        const onPaper = p.target === 'paper'
          && p.x >= paperRect.left && p.x <= paperRect.right && paperRect.top > 0;
        const surface = onPaper ? paperRect.top : H;
        const room = onPaper ? paperRest < PAPER_REST_MAX : groundRest < GROUND_REST_MAX;
        if (p.y >= surface && prevY <= surface + 2 && !p.skipped && room) {
          // 纸面上的压进去一点，像真的落在纸上；地面上的抬起来，别只露半个瓣
          p.y = onPaper ? surface + p.size * 0.22 : H - p.size * 0.25;
          p.rest = true;
          p.restOn = onPaper ? 'paper' : 'ground';
          p.restAt = clock;
          p.spin = 0;                                  // 落定后不再打转
          if (onPaper) paperRest++; else groundRest++;
        } else if (p.y > H + 80) {
          spawn(p, false);
        }
      } else if (clock - p.restAt > REST_MS) {
        // 停够一会儿被风卷走：是「飘走」不是「化掉」，没有淡出过程。
        // 标记 skipped 让它这一趟不再落座，飘出画面后重新从顶上进来
        p.rest = false;
        p.skipped = true;
        if (p.restOn === 'paper') paperRest--; else if (p.restOn === 'ground') groundRest--;
        p.restOn = null;
        p.spin = rand(-0.9, 0.9);
        p.vy = rand(22, 42);
      }
      draw(p, set);
    }
  }

  function draw(p, set) {
    const s = p.size;
    // 翻转：横向缩放按余弦收缩，缩到 0 附近等于侧过去；负值借镜像翻面
    const c = Math.cos(p.flipPhase);
    const sx = (c < 0 ? -1 : 1) * Math.max(0.12, Math.abs(c));
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    ctx.scale(sx, 1);
    // 飘落时按满不透明度画，纸色不会透上来把粉瓣冲淡；落定后才压暗成「压在纸上」
    ctx.globalAlpha = p.rest ? REST_ALPHA : 1;
    ctx.drawImage(set[p.variant], -s / 2, -s / 2, s, s);
    ctx.restore();
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (!last) last = now;
    const dt = Math.min(64, now - last);
    last = now;
    clock += dt;
    step(dt);
  }

  resize();
  window.addEventListener('resize', resize);
  raf = requestAnimationFrame(frame);
  const onVisible = () => {
    if (document.hidden) {
      cancelAnimationFrame(raf);
      raf = 0;
    } else if (!raf) {
      last = 0;
      raf = requestAnimationFrame(frame);
    }
  };
  document.addEventListener('visibilitychange', onVisible);

  return () => {
    cancelAnimationFrame(raf);
    window.removeEventListener('resize', resize);
    document.removeEventListener('visibilitychange', onVisible);
    ctx.clearRect(0, 0, W, H);
  };
}
