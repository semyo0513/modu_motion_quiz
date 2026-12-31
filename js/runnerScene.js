/**
 * 달리기 화면 모듈 (runnerScene.js)
 *
 * 원고지 길 위를 캐릭터(character.js)가 달리고, 앞에서 답이 적힌 문이 다가온다.
 * 그리기만 맡는다. 위치·판정은 main.js가 정해서 아래 속성에 넣어 준다.
 */

// 1~4번 길 색. 화면 어디서나 같은 번호는 같은 색이다. (색과 함께 번호를 항상 적는다)
const LANE_COLORS = ["#2f6fd0", "#d9622b", "#7a4fc4", "#12857a"];

class RunnerScene {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.effects = true; // 관리자 설정 ANIMATION_ON

    this.lanes = 2;
    this.x = 0;          // 캐릭터 위치 -1(왼쪽 끝) ~ 1(오른쪽 끝)
    this.lane = null;    // 지금 고른 길 0부터, 없으면 null
    this.lean = 0;       // 몸 기울기(도)
    this.head = null;    // 캐릭터 머리로 쓸 그림(꾸민 얼굴). 없으면 연필 머리
    this.outfit = "uniform";
    this.boost = false;  // 전력 질주 중
    this.dust = [];      // 발밑 먼지
    this.lastStep = 0;
    this.gate = null;    // { z, labels: [문자열] } z = 캐릭터에서 문까지 거리
    this.result = null;  // { correct, answer, chosen, t }
    this.speed = 0;      // 달리는 속도 (칸/초)
    this.travel = 0;
    this.time = 0;
    this.trail = [];
    this.confetti = [];

    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }

  resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.W = this.canvas.clientWidth;
    this.H = this.canvas.clientHeight;
    this.canvas.width = Math.max(1, Math.round(this.W * dpr));
    this.canvas.height = Math.max(1, Math.round(this.H * dpr));
    this.dpr = dpr;
  }

  /** i번째 길의 가운데 위치 */
  laneCenter(i) {
    return -1 + (2 * i + 1) / this.lanes;
  }

  showResult(correct, answer, chosen) {
    this.result = { correct, answer, chosen, t: 0 };
    if (correct && this.effects) {
      const colors = [...LANE_COLORS, "#ffd23f"];
      this.confetti = Array.from({ length: 50 }, () => ({
        x: this.W / 2 + this.x * this.W * 0.3,
        y: this.H * 0.55,
        vx: (Math.random() - 0.5) * 620,
        vy: -260 - Math.random() * 420,
        a: Math.random() * 6,
        c: colors[Math.floor(Math.random() * colors.length)]
      }));
    }
  }

  clearResult() {
    this.result = null;
  }

  update(dt) {
    this.time += dt;
    this.travel += this.speed * dt;
    if (this.result) this.result.t += dt;

    if (this.speed > 0) {
      this.trail.push({ d: this.travel, x: this.x });
      while (this.trail.length && this.travel - this.trail[0].d > 3) this.trail.shift();
    }
    // 발이 땅에 닿을 때마다 먼지를 일으킨다
    const step = Math.floor(this.travel * RunnerScene.STEPS / Math.PI);
    if (this.speed > 0 && this.effects && step !== this.lastStep) {
      const side = step % 2 ? 1 : -1;
      const n = this.boost ? 4 : 2;
      for (let i = 0; i < n; i++) this.dust.push({ x: this.x, dx: side * (8 + Math.random() * 14), z: 0, t: 0, r: 5 + Math.random() * 5 });
    }
    this.lastStep = step;
    this.dust.forEach((p) => {
      p.t += dt * 2.2;
      p.z += this.speed * dt;
    });
    this.dust = this.dust.filter((p) => p.t < 1);

    this.confetti.forEach((p) => {
      p.vy += 900 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.a += dt * 6;
    });
    this.confetti = this.confetti.filter((p) => p.y < this.H + 20);
  }

  /* ---------- 원근 계산 ---------- */

  // z: 화면 맨 앞이 0, 멀어질수록 커진다. 캐릭터는 RUNNER_Z에 서 있다.
  static get RUNNER_Z() {
    return 1.2;
  }

  /** 한 칸을 가는 동안의 걸음 위상 */
  static get STEPS() {
    return 3.2;
  }

  _scale(z) {
    return 1 / (1 + 0.25 * z);
  }

  _point(x, z) {
    const s = this._scale(z);
    const top = this.H * 0.06;
    const half = Math.min(this.W * 0.47, this.H * 1.05);
    return { x: this.W / 2 + x * half * s, y: top + (this.H - top) * s, s, half };
  }

  /* ---------- 그리기 ---------- */

  draw() {
    const { ctx, W, H } = this;
    if (!W || !H) return;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this._drawFloor();
    this._drawRoad();
    const gateAhead = this.gate && this.gate.z >= 0;
    if (gateAhead) this._drawGate();
    this._drawTrail();
    if (this.boost && this.speed > 0 && this.effects) this._drawSpeedLines();
    this._drawDust();
    this._drawRunner();
    if (this.gate && !gateAhead) this._drawGate();
    this.confetti.forEach((p) => {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.a);
      ctx.fillStyle = p.c;
      ctx.fillRect(-5, -4, 10, 8);
      ctx.restore();
    });
  }

  /** 교실 마룻바닥 */
  _drawFloor() {
    const { ctx, W, H } = this;
    ctx.fillStyle = "#e3b173";
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = "rgba(120,72,24,.28)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = -14; i <= 14; i++) {
      const a = this._point(i * 0.35, 0);
      const b = this._point(i * 0.35, 400);
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
    ctx.stroke();
  }

  _quad(x0, x1, z0, z1) {
    const { ctx } = this;
    const a = this._point(x0, z0), b = this._point(x1, z0);
    const c = this._point(x1, z1), d = this._point(x0, z1);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.lineTo(c.x, c.y);
    ctx.lineTo(d.x, d.y);
    ctx.closePath();
  }

  /** 원고지 길: 칸이 이어진 줄 사이에 좁은 여백이 있다 */
  _drawRoad() {
    const { ctx } = this;
    const FAR = 90;
    ctx.fillStyle = "#ffffff";
    this._quad(-1.04, 1.04, 0, FAR);
    ctx.fill();

    if (this.lane !== null) {
      const c = this.laneCenter(this.lane);
      ctx.globalAlpha = 0.2;
      ctx.fillStyle = LANE_COLORS[this.lane];
      this._quad(c - 1 / this.lanes, c + 1 / this.lanes, 0, FAR);
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    ctx.strokeStyle = "#5aa587";
    const offset = 1 - (this.travel % 1);
    for (let i = -1; i < 26; i++) {
      const z = i + offset;
      const fade = Math.max(0, 1 - z / 26);
      if (z + 0.24 <= 0) continue;
      ctx.globalAlpha = 0.75 * fade;
      ctx.lineWidth = Math.max(0.5, 2 * this._scale(z));
      ctx.beginPath();
      [z, z + 0.24].forEach((row) => {
        if (row < 0) return;
        const a = this._point(-1, row), b = this._point(1, row);
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      });
      // 칸막이는 줄 사이 여백을 건너뛴다
      for (let c = 0; c <= 8; c++) {
        const cx = -1 + c / 4;
        const a = this._point(cx, Math.max(0, z + 0.24)), b = this._point(cx, z + 1);
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // 길 경계
    ctx.strokeStyle = "#2c7a5d";
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let i = 0; i <= this.lanes; i++) {
      const cx = -1 + (2 * i) / this.lanes;
      const a = this._point(cx, 0), b = this._point(cx, FAR);
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
    ctx.stroke();
  }

  /** 답이 적힌 문. 멀리 있을 때부터 번호가 보인다. */
  _drawGate() {
    const { ctx } = this;
    const z = this.gate.z + RunnerScene.RUNNER_Z;
    if (z < -1.5) return;
    const width = 2 / this.lanes;

    for (let i = 0; i < this.lanes; i++) {
      const c = this.laneCenter(i);
      const l = this._point(c - width * 0.46, z);
      const r = this._point(c + width * 0.46, z);
      const gw = r.x - l.x;
      const post = Math.max(2, gw * 0.05);
      const open = Math.min(gw * 0.75, this.H * 0.42 * l.s);
      const panel = Math.min(gw * 0.5, this.H * 0.26 * l.s);
      const top = l.y - open - panel;

      ctx.fillStyle = LANE_COLORS[i];
      ctx.fillRect(l.x, top + panel, post, open);
      ctx.fillRect(r.x - post, top + panel, post, open);
      ctx.fillRect(l.x, top, gw, panel);
      this._panelText(`${i + 1}`, this.gate.labels[i], l.x, top, gw, panel);

      if (this.result) {
        if (i === this.result.answer) this._redCircle(l.x + gw / 2, top + panel / 2, gw * 0.5, panel * 0.68);
        else if (i === this.result.chosen) this._redCross(l.x + gw / 2, top + panel / 2, panel * 0.42);
      }
    }
  }

  _panelText(num, label, x, y, w, h) {
    const { ctx } = this;
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const size = Math.min(h * 0.42, 34);
    if (size >= 12) {
      ctx.font = `${size}px Jua, sans-serif`;
      const tw = ctx.measureText(label).width;
      const fit = Math.min(1, (w * 0.88) / tw);
      if (size * fit >= 12) {
        ctx.font = `${size * fit}px Jua, sans-serif`;
        ctx.fillText(label, x + w / 2, y + h / 2);
        return;
      }
    }
    ctx.font = `${Math.max(8, h * 0.7)}px Jua, sans-serif`;
    ctx.fillText(num, x + w / 2, y + h / 2);
  }

  /** 선생님이 빨간 펜으로 치는 동그라미 */
  _redCircle(x, y, rx, ry) {
    const { ctx } = this;
    const p = this.effects ? Math.min(1, this.result.t / 0.35) : 1;
    ctx.strokeStyle = "#e02b20";
    ctx.lineWidth = 7;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, -0.08, -1.9, -1.9 + p * (Math.PI * 2 + 0.25));
    ctx.stroke();
  }

  _redCross(x, y, r) {
    const { ctx } = this;
    ctx.strokeStyle = "#e02b20";
    ctx.lineWidth = 7;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x + r, y - r);
    ctx.lineTo(x - r, y + r);
    ctx.moveTo(x - r, y - r);
    ctx.lineTo(x + r, y + r);
    ctx.stroke();
  }

  /** 연필이 지나온 자국 */
  _drawTrail() {
    if (this.trail.length < 2) return;
    const { ctx } = this;
    ctx.strokeStyle = "rgba(60,60,70,.55)";
    ctx.lineWidth = 5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    let started = false;
    this.trail.forEach((p) => {
      const z = RunnerScene.RUNNER_Z - (this.travel - p.d);
      if (z < 0) return;
      const pt = this._point(p.x, z);
      if (started) ctx.lineTo(pt.x, pt.y);
      else ctx.moveTo(pt.x, pt.y);
      started = true;
    });
    ctx.stroke();
  }

  /** 캐릭터 크기 배율 */
  _unit() {
    return Math.min(this.H * 0.0036, this.W * 0.0036, 1.9);
  }

  _drawDust() {
    const { ctx } = this;
    const u = this._unit();
    this.dust.forEach((p) => {
      const z = RunnerScene.RUNNER_Z - p.z * 0.4;
      if (z < -0.5) return;
      const pt = this._point(p.x, z);
      ctx.globalAlpha = 0.5 * (1 - p.t);
      ctx.fillStyle = "#b98b52";
      ctx.beginPath();
      ctx.arc(pt.x + p.dx * u * (1 + p.t), pt.y - p.t * 14 * u, p.r * u * (0.6 + p.t), 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.globalAlpha = 1;
  }

  /** 전력 질주할 때 길 양옆으로 스치는 바람 */
  _drawSpeedLines() {
    const { ctx } = this;
    ctx.strokeStyle = "rgba(255,255,255,.75)";
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.lineWidth = 4;
    for (let i = 0; i < 10; i++) {
      const side = i % 2 ? 1 : -1;
      const z = 14 - ((this.travel * 1.4 + i * 2.7) % 14);
      const x = side * (1.12 + ((i * 0.37) % 0.5));
      const a = this._point(x, z);
      const b = this._point(x, z + 1.6);
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
    ctx.stroke();
  }

  _drawRunner() {
    const { ctx } = this;
    const pos = this._point(this.x, RunnerScene.RUNNER_Z);
    const u = this._unit();
    ctx.fillStyle = "rgba(40,30,20,.22)";
    ctx.beginPath();
    ctx.ellipse(pos.x, pos.y, 27 * u, 7 * u, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.translate(pos.x, pos.y);
    ctx.scale(u, u);
    drawCharacter(ctx, {
      head: this.head,
      outfit: this.outfit,
      running: this.speed > 0,
      boost: this.boost,
      phase: this.travel * RunnerScene.STEPS,
      lean: this.lean,
      time: this.time,
      result: this.result,
      effects: this.effects
    });
    ctx.restore();
  }
}
