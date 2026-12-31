/**
 * 달리는 캐릭터 모듈 (character.js)
 *
 * 머리는 꾸민 얼굴(1인 모드) 또는 연필(단체 모드, 카메라 없음), 몸은 필터에 어울리는 옷을 입는다.
 * 좌표는 발바닥 가운데가 (0,0)이고 위로 갈수록 y가 작아진다. 얼굴을 포함한 키는 약 160이다.
 */

// 옷. robe가 있으면 자락이 긴 옷, tail이 있으면 꼬리를 그린다. detail은 몸 앞쪽 무늬.
const OUTFITS = {
  dog: { body: "#b9804f", shade: "#9a6538", sleeve: "#b9804f", hand: "#8a5a34", leg: "#a06c3f", shoe: "#8a5a34", tail: "#8a5a34", detail: belly("#f3dcc0", "#e0354b") },
  cat: { body: "#4a4a56", shade: "#363640", sleeve: "#4a4a56", hand: "#ffffff", leg: "#3f3f4a", shoe: "#ffffff", tail: "#4a4a56", detail: belly("#dcdce4", "#ffc928") },
  rabbit: { body: "#ffffff", shade: "#dfe3e8", sleeve: "#ffffff", hand: "#ffffff", leg: "#eef0f3", shoe: "#ffb3c4", tail: null, detail: belly("#ffe3ea", "#ff7d9c") },
  scholar: { body: "#f4f6f2", shade: "#d3dbd6", sleeve: "#f4f6f2", hand: "#f0c49c", leg: "#e7ebe6", shoe: "#1d1d22", robe: true, wide: true, detail: hanbok("#c9d2cc", "#2f6fd0") },
  king: { body: "#c8202f", shade: "#99131f", sleeve: "#c8202f", hand: "#f0c49c", leg: "#7a0f19", shoe: "#1d1d22", robe: true, wide: true, detail: royal },
  flower: { body: "#ff9fb8", shade: "#e87b99", sleeve: "#fff1b8", hand: "#f0c49c", leg: "#ffffff", shoe: "#b48cf0", robe: true, wide: true, detail: hanbok("#ffffff", "#7a4fc4") },
  jacket: { body: "#26262e", shade: "#15151a", sleeve: "#26262e", hand: "#f0c49c", leg: "#2f5fa8", shoe: "#ffffff", detail: jacket },
  heart: { body: "#ff6f91", shade: "#dd4a70", sleeve: "#ff6f91", hand: "#f0c49c", leg: "#3a3f63", shoe: "#ffffff", detail: hoodie },
  uniform: { body: "#23406e", shade: "#182d50", sleeve: "#23406e", hand: "#f0c49c", leg: "#5a6070", shoe: "#1d1d22", detail: uniform }
};

/**
 * @param s { head: 그림|null, outfit: 옷 이름, running, boost, phase(걸음), lean(도), time(초),
 *            result: { correct, t } | null, effects }
 */
function drawCharacter(ctx, s) {
  const o = OUTFITS[s.outfit] || OUTFITS.uniform;
  const stride = s.boost ? 1.35 : 1;
  const swing = s.running ? Math.sin(s.phase) : 0;          // 왼발·오른발 교대
  const bounce = s.running ? Math.abs(Math.cos(s.phase)) : 0;
  const happy = !!(s.result && s.result.correct);
  const sad = !!(s.result && !s.result.correct);

  let hop = s.running ? bounce * 7 * stride : 0;
  let lean = s.lean;
  let squash = s.running ? 1 - (1 - bounce) * 0.05 : 1 + Math.sin(s.time * 3) * 0.015; // 서 있을 때는 숨쉬기
  let sit = 0;
  if (happy && s.effects) {
    const jump = Math.abs(Math.sin(s.result.t * 6));
    hop = jump * 28;
    squash = 0.94 + jump * 0.1;
  } else if (sad) {
    sit = s.effects ? Math.min(1, s.result.t / 0.35) : 1;    // 털썩 주저앉기
    if (s.effects) lean = Math.sin(s.result.t * 20) * 10 * Math.max(0, 1 - s.result.t);
  }

  ctx.save();
  ctx.translate(0, -hop);
  ctx.rotate((lean * Math.PI) / 180);
  ctx.scale(2 - squash, squash);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const drop = sit * 15; // 주저앉은 만큼 몸이 내려온다

  if (o.tail) drawTail(ctx, o.tail, s.time, drop);
  drawLeg(ctx, o, -1, swing * stride, sit, happy, s.time);
  drawLeg(ctx, o, 1, -swing * stride, sit, happy, s.time);

  ctx.translate(0, drop);
  const arms = [-1, 1].map((side) => armPose(side, side * swing * stride, happy, sad, s.time));
  arms.forEach((a, i) => drawArm(ctx, o, i ? 1 : -1, a));
  drawTorso(ctx, o, swing);

  // 머리는 몸보다 반 박자 늦게 흔들려 무게가 느껴진다
  ctx.save();
  ctx.translate(0, -56);
  ctx.rotate(s.running ? Math.sin(s.phase - 0.7) * 0.045 : sad ? 0.1 * sit : Math.sin(s.time * 2) * 0.02);
  if (s.head) {
    const w = 116;
    const h = (w * s.head.height) / s.head.width;
    ctx.drawImage(s.head, -w / 2, -49 - h * 0.58, w, h);
  } else {
    drawPencilHead(ctx, s, happy, sad);
  }
  ctx.restore();

  if (sad) drawDizzy(ctx, s.time);
  ctx.restore();
}

/* ---------- 몸 ---------- */

/** 허벅지와 종아리가 꺾이는 다리 */
function drawLeg(ctx, o, side, swing, sit, happy, time) {
  const lift = Math.max(0, swing);
  const kick = happy ? Math.sin(time * 12) * side * 3 : 0;
  const hip = { x: side * 7, y: -25 + sit * 15 };
  const foot = { x: side * (8 + sit * 16) + kick, y: -4 - lift * 14 };
  const knee = { x: side * (9 + lift * 5 + sit * 10), y: (hip.y + foot.y) / 2 - lift * 3 - sit * 5 };
  ctx.strokeStyle = o.leg;
  ctx.lineWidth = 9;
  ctx.beginPath();
  ctx.moveTo(hip.x, hip.y);
  ctx.quadraticCurveTo(knee.x, knee.y, foot.x, foot.y);
  ctx.stroke();
  ctx.fillStyle = o.shoe;
  ctx.beginPath();
  ctx.ellipse(foot.x + side * 1.5, foot.y + 1, 8, 5.2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(30,30,40,.45)";
  ctx.lineWidth = 1.2;
  ctx.stroke();
}

function armPose(side, swing, happy, sad, time) {
  if (happy) {
    const wave = Math.sin(time * 11 + side) * 4;
    return { elbow: { x: side * 28, y: -58 }, hand: { x: side * (31 + wave), y: -78 } };
  }
  if (sad) return { elbow: { x: side * 24, y: -38 }, hand: { x: side * 27, y: -22 } };
  // 팔꿈치를 굽히고 앞뒤로 흔든다
  return { elbow: { x: side * 25, y: -39 - swing * 3 }, hand: { x: side * (20 - swing * 5), y: -36 - swing * 14 } };
}

function drawArm(ctx, o, side, { elbow, hand }) {
  ctx.strokeStyle = o.shade;
  ctx.lineWidth = o.wide ? 13 : 10;
  const path = () => {
    ctx.beginPath();
    ctx.moveTo(side * 13, -50);
    ctx.quadraticCurveTo(elbow.x, elbow.y, hand.x, hand.y);
    ctx.stroke();
  };
  path();
  ctx.strokeStyle = o.sleeve;
  ctx.lineWidth -= 2.5;
  path();
  ctx.fillStyle = o.hand;
  ctx.beginPath();
  ctx.arc(hand.x, hand.y, 5.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(30,30,40,.35)";
  ctx.lineWidth = 1.2;
  ctx.stroke();
}

function drawTorso(ctx, o, swing) {
  const hem = o.robe ? -9 : -20;          // 자락 끝
  const flare = o.robe ? 24 : 17;
  const sway = o.robe ? swing * 4 : 0;    // 자락이 걸음을 따라 흔들린다
  const shape = () => {
    ctx.beginPath();
    ctx.moveTo(-14, -57);
    ctx.quadraticCurveTo(0, -61, 14, -57);
    ctx.quadraticCurveTo(19, -40, flare + sway, hem);
    ctx.quadraticCurveTo(sway, hem + 5, -flare + sway, hem);
    ctx.quadraticCurveTo(-19, -40, -14, -57);
    ctx.closePath();
  };
  ctx.save();
  shape();
  ctx.fillStyle = o.body;
  ctx.fill();
  ctx.clip();
  // 왼쪽 가장자리 그늘
  ctx.fillStyle = o.shade;
  ctx.beginPath();
  ctx.moveTo(-30, -62);
  ctx.lineTo(-11, -62);
  ctx.quadraticCurveTo(-13, -36, -flare + 7 + sway, hem + 8);
  ctx.lineTo(-34, hem + 8);
  ctx.fill();
  o.detail(ctx, hem, sway);
  ctx.restore();
  shape();
  ctx.strokeStyle = "rgba(30,30,40,.4)";
  ctx.lineWidth = 1.4;
  ctx.stroke();
}

function drawTail(ctx, color, time, drop) {
  const wag = Math.sin(time * 10) * 9;
  ctx.strokeStyle = color;
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.moveTo(12, -26 + drop);
  ctx.quadraticCurveTo(34, -26 + drop, 35 + wag, -50 + drop);
  ctx.stroke();
}

/* ---------- 옷 무늬 (몸통 모양 안쪽에만 그려진다) ---------- */

/** 동물: 밝은 배와 목걸이 */
function belly(color, collar) {
  return (ctx) => {
    ellipse(ctx, color, 1, -33, 10, 15);
    line(ctx, collar, 4, [[-16, -54], [0, -50], [16, -54]]);
    ellipse(ctx, "#ffc928", 0, -47, 3.6, 3.6);
  };
}

/** 한복: 엇갈린 깃과 고름 */
function hanbok(collar, ribbon) {
  return (ctx, hem, sway) => {
    line(ctx, collar, 5, [[-9, -60], [5, -42]]);
    line(ctx, collar, 5, [[9, -60], [-4, -44]]);
    line(ctx, ribbon, 3.2, [[4, -42], [7 + sway, -22]]);
    line(ctx, ribbon, 3.2, [[4, -42], [0 + sway * 1.4, -26]]);
    ellipse(ctx, ribbon, 4, -42, 3.4, 2.6);
  };
}

/** 곤룡포: 가슴의 금빛 둥근 무늬와 옥대 */
function royal(ctx) {
  ellipse(ctx, "#ffc928", 0, -45, 8.5, 8.5);
  ellipse(ctx, "#c8202f", 0, -45, 6, 6);
  line(ctx, "#ffc928", 2.2, [[-3.5, -43], [-1.5, -48], [1, -43], [3.5, -48]]);
  line(ctx, "#23302b", 5.5, [[-24, -29], [24, -29]]);
  for (const x of [-12, 0, 12]) {
    ctx.fillStyle = "#8fd6b0";
    ctx.fillRect(x - 3, -31.5, 6, 5);
  }
}

function jacket(ctx) {
  fillPath(ctx, "#ffffff", (p) => {
    p.moveTo(-7, -62);
    p.lineTo(7, -62);
    p.lineTo(4, -16);
    p.lineTo(-4, -16);
  });
  line(ctx, "#5a5a66", 2.4, [[-7, -60], [-10, -48], [-4, -40]]);
  line(ctx, "#5a5a66", 2.4, [[7, -60], [10, -48], [4, -40]]);
  line(ctx, "#b9c4c9", 1.4, [[4, -40], [4, -18]]);
}

function hoodie(ctx) {
  heart(ctx, "#ffffff", 0, -40, 7);
  line(ctx, "#dd4a70", 2, [[-10, -24], [-7, -30], [7, -30], [10, -24]]);
  line(ctx, "#ffffff", 1.6, [[-4, -58], [-4, -51]]);
  line(ctx, "#ffffff", 1.6, [[4, -58], [4, -51]]);
}

function uniform(ctx) {
  fillPath(ctx, "#ffffff", (p) => {
    p.moveTo(-8, -62);
    p.lineTo(8, -62);
    p.lineTo(0, -40);
  });
  fillPath(ctx, "#e0354b", (p) => {
    p.moveTo(-2.5, -57);
    p.lineTo(2.5, -57);
    p.lineTo(3, -44);
    p.lineTo(0, -40);
    p.lineTo(-3, -44);
  });
  ellipse(ctx, "#ffc928", 0, -33, 1.7, 1.7);
  ellipse(ctx, "#ffc928", 0, -26, 1.7, 1.7);
  line(ctx, "#ffc928", 2, [[8, -47], [12, -47]]);
}

/* ---------- 연필 머리와 표정 ---------- */

function drawPencilHead(ctx, s, happy, sad) {
  // 연필대
  ctx.fillStyle = "#ffc928";
  ctx.beginPath();
  ctx.moveTo(-25, -62);
  ctx.lineTo(-25, -16);
  ctx.quadraticCurveTo(-25, 0, 0, 1);
  ctx.quadraticCurveTo(25, 0, 25, -16);
  ctx.lineTo(25, -62);
  ctx.fill();
  ctx.fillStyle = "#e8a800";
  ctx.fillRect(-25, -62, 8, 48);
  ctx.fillStyle = "#ffe07a";
  ctx.fillRect(16, -62, 4, 48);
  // 쇠테와 지우개
  ctx.fillStyle = "#b9c4c9";
  ctx.fillRect(-27, -73, 54, 13);
  line(ctx, "#8d9aa0", 1.6, [[-27, -69], [27, -69]]);
  line(ctx, "#8d9aa0", 1.6, [[-27, -64.5], [27, -64.5]]);
  fillPath(ctx, "#f28b9b", (p) => {
    p.moveTo(-25, -73);
    p.lineTo(-25, -86);
    p.quadraticCurveTo(-24, -98, 0, -98);
    p.quadraticCurveTo(24, -98, 25, -86);
    p.lineTo(25, -73);
  });
  ellipse(ctx, "rgba(255,255,255,.45)", 12, -89, 6, 3, 0.3);

  // 표정
  const ink = "#23302b";
  ellipse(ctx, "rgba(255,110,90,.45)", -15, -22, 5, 3.4);
  ellipse(ctx, "rgba(255,110,90,.45)", 15, -22, 5, 3.4);
  ctx.strokeStyle = ink;
  ctx.lineWidth = 3;
  if (happy) {
    for (const x of [-10, 10]) {
      ctx.beginPath();
      ctx.arc(x, -32, 5, Math.PI, 0);
      ctx.stroke();
    }
    fillPath(ctx, "#a8283a", (p) => p.arc(0, -22, 8, 0, Math.PI));
  } else if (sad) {
    for (const x of [-10, 10]) {
      line(ctx, ink, 3, [[x - 4, -37], [x + 4, -29]]);
      line(ctx, ink, 3, [[x + 4, -37], [x - 4, -29]]);
    }
    ctx.beginPath();
    ctx.arc(0, -12, 6, Math.PI * 1.15, Math.PI * 1.85);
    ctx.stroke();
  } else {
    const blink = s.time % 3.2 < 0.13 ? 0.12 : 1; // 가끔 눈을 깜박인다
    for (const x of [-10, 10]) {
      ellipse(ctx, ink, x, -33, 4.6, 6 * blink);
      if (blink === 1) ellipse(ctx, "#ffffff", x + 1.6, -35.5, 1.6, 2);
    }
    if (s.boost) line(ctx, ink, 3, [[-6, -17], [6, -17]]); // 전력 질주할 때는 입을 앙다문다
    else {
      ctx.beginPath();
      ctx.arc(0, -21, 6, 0.15 * Math.PI, 0.85 * Math.PI);
      ctx.stroke();
    }
  }
}

/** 틀렸을 때 머리 위를 도는 별 */
function drawDizzy(ctx, time) {
  for (let i = 0; i < 3; i++) {
    const a = time * 4 + (i * Math.PI * 2) / 3;
    const x = Math.cos(a) * 34;
    const y = -160 + Math.sin(a) * 8;
    fillPath(ctx, "#ffc928", (p) => {
      for (let k = 0; k < 10; k++) {
        const r = k % 2 ? 3 : 7;
        const b = (k / 10) * Math.PI * 2 - Math.PI / 2;
        p.lineTo(x + Math.cos(b) * r, y + Math.sin(b) * r);
      }
    });
    ctx.strokeStyle = "#b87f00";
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }
}
