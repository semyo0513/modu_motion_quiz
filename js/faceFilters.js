/**
 * 얼굴 필터 모듈 (faceFilters.js)
 *
 * 얼굴 점 위에 귀, 모자, 안경 같은 장식을 그린다. 그림 파일 없이 모두 코드로 그린다.
 * 좌표는 얼굴 기준이다. 두 눈 사이가 (0,0), 얼굴 너비가 1, 고개를 기울이면 함께 돈다.
 *
 * 필터를 더하려면 FACE_FILTERS에 { name, draw(ctx, f), outfit(character.js의 옷 이름) }를 추가하면 된다.
 *   f = { top, nose, mouth, chin, eyeL, eyeR, open(입을 벌렸는가), time(초) }
 */

const FACE_FILTERS = [
  { name: "강아지", draw: drawDog, outfit: "dog" },
  { name: "고양이", draw: drawCat, outfit: "cat" },
  { name: "토끼", draw: drawRabbit, outfit: "rabbit" },
  { name: "선비", draw: drawScholar, outfit: "scholar" },
  { name: "임금님", draw: drawCrown, outfit: "king" },
  { name: "꽃관", draw: drawFlowers, outfit: "flower" },
  { name: "선글라스", draw: drawSunglasses, outfit: "jacket" },
  { name: "하트 안경", draw: drawHeartGlasses, outfit: "heart" },
  { name: "맨얼굴", draw: () => {}, outfit: "uniform" }
];

const FaceFilters = {
  /** 화면 점들로 얼굴의 위치·크기·기울기를 구한다. 점은 이미 거울 방향이어야 한다. */
  frame(p) {
    // 거울 화면에서는 본인 왼눈이 화면 왼쪽에 온다.
    const x = (p.eyeL.x + p.eyeR.x) / 2;
    const y = (p.eyeL.y + p.eyeR.y) / 2;
    const angle = Math.atan2(p.eyeR.y - p.eyeL.y, p.eyeR.x - p.eyeL.x);
    const width = Math.hypot(p.sideR.x - p.sideL.x, p.sideR.y - p.sideL.y);
    const height = Math.hypot(p.chin.x - p.top.x, p.chin.y - p.top.y);
    // 옆을 보면 너비가 줄어든다. 높이로 받쳐 장식이 갑자기 작아지지 않게 한다.
    return { x, y, angle, size: Math.max(width, height * 0.75) };
  },

  /** 필터 하나를 그린다. */
  draw(ctx, index, p, open, time) {
    const { x, y, angle, size } = this.frame(p);
    if (!size) return;
    const cos = Math.cos(-angle), sin = Math.sin(-angle);
    const local = (q) => {
      const dx = (q.x - x) / size, dy = (q.y - y) / size;
      return { x: dx * cos - dy * sin, y: dx * sin + dy * cos };
    };
    const f = { open, time };
    for (const key of ["top", "nose", "mouth", "chin", "eyeL", "eyeR"]) f[key] = local(p[key]);

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(size, size);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    FACE_FILTERS[index].draw(ctx, f);
    ctx.restore();
  }
};

/* ---------- 그리기 도구 ---------- */

function fillPath(ctx, color, build) {
  ctx.fillStyle = color;
  ctx.beginPath();
  build(ctx);
  ctx.fill();
}

function ellipse(ctx, color, x, y, rx, ry, rot = 0) {
  fillPath(ctx, color, (c) => c.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2));
}

function line(ctx, color, width, points) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.stroke();
}

function heart(ctx, color, x, y, s) {
  fillPath(ctx, color, (c) => {
    c.moveTo(x, y + s);
    c.bezierCurveTo(x - s * 1.7, y - s * 0.1, x - s * 0.8, y - s * 1.2, x, y - s * 0.4);
    c.bezierCurveTo(x + s * 0.8, y - s * 1.2, x + s * 1.7, y - s * 0.1, x, y + s);
  });
}

/** 좌우로 똑같은 장식을 그린다. */
function bothSides(ctx, build) {
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, 1);
    build(ctx, side);
    ctx.restore();
  }
}

function blush(ctx, f, color = "rgba(255,110,130,.42)") {
  bothSides(ctx, (c) => ellipse(c, color, 0.33, f.nose.y + 0.03, 0.1, 0.065));
}

function tongue(ctx, f) {
  if (!f.open) return;
  const wag = Math.sin(f.time * 9) * 0.015;
  ellipse(ctx, "#ff6f86", f.mouth.x + wag, f.mouth.y + 0.17, 0.09, 0.17);
  line(ctx, "#d94a64", 0.014, [[f.mouth.x + wag, f.mouth.y + 0.08], [f.mouth.x + wag, f.mouth.y + 0.24]]);
}

/** 입을 벌리면 하트가 떠오른다. */
function mouthHearts(ctx, f, color) {
  if (!f.open) return;
  for (let i = 0; i < 5; i++) {
    const t = (f.time * 0.8 + i / 5) % 1;
    ctx.globalAlpha = 1 - t;
    heart(ctx, color, f.mouth.x + Math.sin(i * 2.4) * (0.15 + t * 0.55), f.mouth.y - t * 0.9, 0.05 + t * 0.05);
  }
  ctx.globalAlpha = 1;
}

/* ---------- 필터 ---------- */

function drawDog(ctx, f) {
  bothSides(ctx, (c) => {
    fillPath(c, "#8a5a34", (p) => {
      p.moveTo(0.2, f.top.y - 0.08);
      p.bezierCurveTo(0.42, f.top.y - 0.34, 0.74, f.top.y - 0.12, 0.72, f.top.y + 0.3);
      p.bezierCurveTo(0.7, f.top.y + 0.5, 0.52, f.top.y + 0.44, 0.5, f.top.y + 0.22);
      p.bezierCurveTo(0.48, f.top.y + 0.08, 0.36, f.top.y + 0.02, 0.2, f.top.y - 0.08);
    });
    ellipse(c, "#d9a27a", 0.6, f.top.y + 0.18, 0.055, 0.15, -0.15);
  });
  ellipse(ctx, "#2b2220", f.nose.x, f.nose.y, 0.12, 0.085);
  ellipse(ctx, "rgba(255,255,255,.75)", f.nose.x - 0.04, f.nose.y - 0.035, 0.03, 0.018);
  tongue(ctx, f);
}

function drawCat(ctx, f) {
  bothSides(ctx, (c) => {
    fillPath(c, "#3a3a44", (p) => {
      p.moveTo(0.12, f.top.y - 0.03);
      p.lineTo(0.42, f.top.y - 0.42);
      p.lineTo(0.52, f.top.y + 0.12);
      p.closePath();
    });
    fillPath(c, "#ff9fb2", (p) => {
      p.moveTo(0.24, f.top.y - 0.05);
      p.lineTo(0.4, f.top.y - 0.29);
      p.lineTo(0.45, f.top.y + 0.05);
      p.closePath();
    });
    for (const d of [-0.05, 0.02, 0.09]) {
      line(c, "#ffffff", 0.016, [[0.2, f.nose.y + 0.07 + d * 0.5], [0.62, f.nose.y + 0.03 + d * 1.7]]);
    }
  });
  fillPath(ctx, "#ff7f98", (p) => {
    p.moveTo(f.nose.x - 0.08, f.nose.y - 0.045);
    p.lineTo(f.nose.x + 0.08, f.nose.y - 0.045);
    p.lineTo(f.nose.x, f.nose.y + 0.055);
    p.closePath();
  });
  tongue(ctx, f);
}

function drawRabbit(ctx, f) {
  const wiggle = Math.sin(f.time * 3) * 0.05;
  bothSides(ctx, (c) => {
    c.translate(0.22, f.top.y - 0.02);
    c.rotate(0.16 + wiggle);
    ellipse(c, "#ffffff", 0, -0.36, 0.13, 0.42);
    ellipse(c, "#ffb3c4", 0, -0.33, 0.065, 0.31);
  });
  blush(ctx, f);
  ellipse(ctx, "#ff8fa6", f.nose.x, f.nose.y, 0.065, 0.045);
  if (f.open) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(f.mouth.x - 0.075, f.mouth.y - 0.05, 0.07, 0.13);
    ctx.fillRect(f.mouth.x + 0.005, f.mouth.y - 0.05, 0.07, 0.13);
  }
}

/** 갓과 수염 */
function drawScholar(ctx, f) {
  const y = f.top.y + 0.02;
  bothSides(ctx, (c) => line(c, "#1d1d22", 0.018, [[0.5, y], [0.47, f.mouth.y], [0.06, f.chin.y + 0.06]]));
  fillPath(ctx, "#1d1d22", (p) => {
    p.moveTo(-0.29, y);
    p.lineTo(-0.23, y - 0.5);
    p.quadraticCurveTo(0, y - 0.56, 0.23, y - 0.5);
    p.lineTo(0.29, y);
    p.closePath();
  });
  ellipse(ctx, "rgba(29,29,34,.93)", 0, y, 0.92, 0.13);
  ellipse(ctx, "#33333b", 0, y - 0.025, 0.3, 0.05);
  bothSides(ctx, (c, side) => fillPath(c, "#1d1d22", (p) => {
    const mx = f.mouth.x * side;
    const my = (f.nose.y + f.mouth.y) / 2 + 0.03;
    p.moveTo(mx + 0.01, my - 0.02);
    p.quadraticCurveTo(mx + 0.14, my - 0.03, mx + 0.27, my + 0.13);
    p.quadraticCurveTo(mx + 0.12, my + 0.07, mx + 0.01, my + 0.03);
  }));
  fillPath(ctx, "#1d1d22", (p) => {
    p.moveTo(f.chin.x - 0.12, f.chin.y - 0.06);
    p.quadraticCurveTo(f.chin.x, f.chin.y, f.chin.x + 0.12, f.chin.y - 0.06);
    p.quadraticCurveTo(f.chin.x + 0.06, f.chin.y + 0.2, f.chin.x, f.chin.y + 0.34);
    p.quadraticCurveTo(f.chin.x - 0.06, f.chin.y + 0.2, f.chin.x - 0.12, f.chin.y - 0.06);
  });
}

function drawCrown(ctx, f) {
  const y = f.top.y + 0.04;
  fillPath(ctx, "#ffc928", (p) => {
    p.moveTo(-0.42, y);
    p.lineTo(-0.5, y - 0.38);
    p.lineTo(-0.23, y - 0.18);
    p.lineTo(0, y - 0.48);
    p.lineTo(0.23, y - 0.18);
    p.lineTo(0.5, y - 0.38);
    p.lineTo(0.42, y);
    p.quadraticCurveTo(0, y + 0.08, -0.42, y);
  });
  line(ctx, "#d99a00", 0.03, [[-0.42, y - 0.07], [0, y - 0.03], [0.42, y - 0.07]]);
  [[-0.5, -0.38, "#e0354b"], [0, -0.48, "#2f6fd0"], [0.5, -0.38, "#12857a"]].forEach(([x, dy, c]) => ellipse(ctx, c, x, y + dy, 0.05, 0.05));
  ellipse(ctx, "#e0354b", 0, y - 0.14, 0.06, 0.075);
  blush(ctx, f);
  mouthHearts(ctx, f, "#ffc928");
}

function drawFlowers(ctx, f) {
  const colors = ["#ff7d9c", "#fff1b8", "#b48cf0", "#ff9c5a", "#b48cf0", "#fff1b8", "#ff7d9c"];
  const at = (i) => {
    const t = (i - 3) / 3;
    return { x: t * 0.52, y: f.top.y - 0.06 + t * t * 0.24 };
  };
  colors.forEach((_, i) => {
    const p = at(i);
    ellipse(ctx, "#4f9a5b", p.x - 0.07, p.y + 0.05, 0.09, 0.04, 0.6);
    ellipse(ctx, "#4f9a5b", p.x + 0.07, p.y + 0.05, 0.09, 0.04, -0.6);
  });
  colors.forEach((color, i) => {
    const p = at(i);
    const r = i === 3 ? 0.075 : 0.06;
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2 + i;
      ellipse(ctx, color, p.x + Math.cos(a) * r, p.y + Math.sin(a) * r, r * 0.75, r * 0.75);
    }
    ellipse(ctx, "#ffc928", p.x, p.y, r * 0.6, r * 0.6);
  });
  blush(ctx, f);
  mouthHearts(ctx, f, "#ff7d9c");
}

function drawSunglasses(ctx, f) {
  line(ctx, "#17171c", 0.05, [[-0.5, -0.05], [0.5, -0.05]]);
  bothSides(ctx, (c) => {
    fillPath(c, "#17171c", (p) => {
      p.moveTo(0.05, -0.1);
      p.lineTo(0.47, -0.1);
      p.quadraticCurveTo(0.47, 0.15, 0.27, 0.15);
      p.quadraticCurveTo(0.07, 0.15, 0.05, -0.1);
    });
  });
  for (const x of [-0.27, 0.27]) {
    line(ctx, "rgba(255,255,255,.55)", 0.025, [[x - 0.1, 0.03], [x - 0.02, -0.05]]);
  }
  mouthHearts(ctx, f, "#ffc928");
}

function drawHeartGlasses(ctx, f) {
  line(ctx, "#d61f4b", 0.035, [[-0.5, -0.02], [0.5, -0.02]]);
  bothSides(ctx, (c) => {
    heart(c, "#d61f4b", 0.25, 0.0, 0.2);
    heart(c, "#ff6f91", 0.25, -0.005, 0.155);
  });
  blush(ctx, f);
  mouthHearts(ctx, f, "#ff4d78");
}
