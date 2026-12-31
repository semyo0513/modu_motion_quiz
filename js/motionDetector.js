/**
 * 고개 인식 모듈 (motionDetector.js)
 *
 * 하는 일: 카메라 장면을 분석 작업자(visionWorker.js)에 보내고, 돌아온 얼굴들을 사람별로 이어서
 *          "고개를 어느 쪽으로 얼마나 기울였는가"를 연속값으로 알려 준다.
 * 정답 판정이나 게임 진행은 모른다. 게임(main.js)이 매 프레임 getSteer() / getVotes()로 읽어 간다.
 *
 * 각도 부호: 화면(거울 모드)에서 오른쪽으로 기울이면 +, 왼쪽으로 기울이면 -, 똑바로 들면 0.
 */

const MOTION_CONFIG = {
  // latest 대신 버전을 고정한다. 라이브러리가 바뀌어 수업 중에 갑자기 멈추는 일을 막는다.
  SDK_BASE: "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0",
  FACE_MODEL: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
  DETECT_MODEL: "https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite",
  MAX_PEOPLE: 30,      // 단체 모드에서 세는 최대 인원

  TILT_ON_DEG: 8,      // 이 각도를 넘으면 기울인 것으로 본다
  TILT_OFF_DEG: 5,     // 이 각도 아래로 돌아오면 똑바로 든 것으로 본다 (경계에서 떨리지 않게 ON과 차이를 둔다)
  TILT_FULL_DEG: 20,   // 이 각도에서 최고 속도
  MIN_STEER: 0.4,      // 살짝만 기울여도 나는 최소 속도 (0~1)

  VOTE_DEG: 10,        // 단체 모드: 투표로 인정하는 각도
  VOTE_HOLD_MS: 250,   // 단체 모드: 이만큼 유지해야 투표로 인정
  CARRY_OVER_MS: 1000, // 새 문제 직후, 앞 문제에서 기울인 고개를 새 답으로 읽지 않는 시간

  LOOK_REPEAT_MS: 900, // 꾸미기: 계속 기울이고 있으면 이 간격으로 다음 필터로 넘어간다
  MOUTH_OPEN: 0.13,    // 입을 벌린 것으로 보는 정도(입술 사이 / 얼굴 높이)
  FRAME_WIDTH: 960,    // 1인 모드에서 분석하고 화면에 보여 줄 장면의 너비

  MAX_BASELINE_DEG: 12,  // 연습에서 잡는 '바른 자세' 보정의 한계
  TRACK_KEEP_MS: { INDIVIDUAL: 700, GROUP: 2500 },  // 얼굴을 놓쳐도 같은 사람으로 기다려 주는 시간
};

/** One Euro 필터: 가만히 있을 때는 떨림을 없애고, 빠르게 움직일 때는 지연 없이 따라간다. */
class OneEuroFilter {
  constructor(minCutoff = 1.4, beta = 0.05) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.x = null;
    this.dx = 0;
    this.t = 0;
  }

  static alpha(cutoff, dt) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }

  next(value, tMs) {
    if (this.x === null) {
      this.x = value;
      this.t = tMs;
      return value;
    }
    const dt = Math.max(0.001, (tMs - this.t) / 1000);
    this.t = tMs;
    const rawDx = (value - this.x) / dt;
    this.dx += OneEuroFilter.alpha(1, dt) * (rawDx - this.dx);
    this.x += OneEuroFilter.alpha(this.minCutoff + this.beta * Math.abs(this.dx), dt) * (value - this.x);
    return this.x;
  }
}

class MotionDetector {
  constructor({ videoElement, canvasElement }) {
    this.video = videoElement;
    this.canvas = canvasElement;
    this.playMode = "INDIVIDUAL"; // "INDIVIDUAL" | "GROUP"

    this.worker = null;
    this.workerReady = false;
    this.workerBusy = false;  // 앞 장면 분석이 끝나야 다음 장면을 보낸다
    this.modelPromise = null;
    this.stream = null;
    this.deviceId = null;
    this.loopStarted = false;
    this.lastVideoTime = -1;

    this.tracks = [];       // 지금 화면에 있는 사람들
    this.nextTrackId = 1;
    this.primaryId = null;  // 1인 모드의 도전자
    this.calibrating = false;
    this.reveal = null;     // 단체 모드 정답 공개: 정답 번호 또는 null
    this.ignoreUntil = 0;
    this.lastResultAt = 0;  // 마지막 분석 결과가 온 시각. 얼굴을 놓쳤는지는 이 시각과 비교한다(느린 기기에서도 맞게)

    this.decorating = false; // 꾸미기 단계: 고개를 기울이면 필터가 바뀐다
    this.soloLook = 0;       // 1인 모드의 필터. 얼굴을 잠깐 놓쳐도 남는다
    this.bigView = false;    // 카메라를 크게 보여 주는 중
    this.frame = null;       // 1인 모드: 방금 분석한 장면
    this.sprite = document.createElement("canvas"); // 1인 모드: 캐릭터에 붙일 꾸민 얼굴
    this.sprite.width = 360;
    this.sprite.height = 480;
    this.hasSprite = false;
  }

  /* ---------- 준비 ---------- */

  /** AI 모델을 미리 받아 둔다. 여러 번 불러도 한 번만 실행한다. 실패하면 다음 호출에서 다시 시도한다. */
  preload() {
    if (!this.modelPromise) {
      this.modelPromise = this._loadModel().catch((err) => {
        this.modelPromise = null;
        throw err;
      });
    }
    return this.modelPromise;
  }

  _loadModel() {
    return new Promise((resolve, reject) => {
      const worker = new Worker("js/visionWorker.js");
      const fail = (message) => {
        worker.terminate();
        this.worker = null;
        this.workerReady = false;
        this.workerBusy = false;
        reject(new Error(message));
      };
      worker.onerror = (e) => fail(e.message || "얼굴 분석 작업자를 시작하지 못했습니다.");
      worker.onmessage = ({ data }) => {
        if (data.type === "ready") {
          this.workerReady = true;
          resolve();
        } else if (data.type === "error") {
          fail(data.message);
        } else if (data.type === "faces") {
          this.workerBusy = false;
          this._updateTracks(data.faces, performance.now());
          if (data.bitmap) {
            if (this.frame) this.frame.close();
            this.frame = data.bitmap;
          }
          if (this.playMode === "INDIVIDUAL") {
            this._renderSprite();
            this._draw();
          }
        }
      };
      this.worker = worker;
      const { SDK_BASE, FACE_MODEL, DETECT_MODEL, MAX_PEOPLE } = MOTION_CONFIG;
      worker.postMessage({ type: "init", config: { SDK_BASE, FACE_MODEL, DETECT_MODEL, MAX_PEOPLE } });
      worker.postMessage({ type: "mode", playMode: this.playMode });
    });
  }

  setPlayMode(playMode) {
    this.playMode = playMode;
    this.tracks = [];
    this.primaryId = null;
    this.reveal = null;
    this.hasSprite = false;
    if (this.frame) this.frame.close();
    this.frame = null;
    if (this.worker) this.worker.postMessage({ type: "mode", playMode });
  }

  /** 카메라를 켠다. 이미 같은 카메라가 켜져 있으면 그대로 쓴다. */
  async startCamera(deviceId = "") {
    if (this.stream && this.stream.active && this.deviceId === deviceId && this.cameraMode === this.playMode) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("이 브라우저는 카메라를 지원하지 않습니다.");
    }
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());

    const pick = deviceId ? { deviceId: { exact: deviceId } } : { facingMode: "user" };
    // 단체 모드는 멀리 있는 얼굴 때문에 고해상도를 먼저 시도한다.
    const attempts = [
      ...(this.playMode === "GROUP" ? [{ ...pick, width: { ideal: 1920 }, height: { ideal: 1080 } }] : []),
      { ...pick, width: { ideal: 1280 }, height: { ideal: 720 } },
      deviceId ? pick : true
    ];

    let stream = null;
    let lastErr = null;
    for (const video of attempts) {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
        break;
      } catch (err) {
        lastErr = err;
        if (err.name === "NotAllowedError") break; // 권한 거부는 다시 물어도 같다
      }
    }
    if (!stream) throw lastErr || new Error("카메라를 열 수 없습니다.");

    this.stream = stream;
    this.deviceId = deviceId;
    this.cameraMode = this.playMode;
    this.lastVideoTime = -1;
    this.video.muted = true;
    this.video.srcObject = stream;
    try {
      await this.video.play();
    } catch (err) {
      console.warn("[MotionDetector] 영상 자동 재생 실패:", err);
    }
    this._startLoop();
  }

  /* ---------- 게임이 읽어 가는 값 ---------- */

  /** 얼굴이 보이는가 */
  hasFace() {
    if (this.playMode === "GROUP") return this.tracks.length > 0;
    const p = this._primary();
    return !!p && this.lastResultAt - p.seenAt < 500;
  }

  /** 1인 모드 조종값: -1(왼쪽 최고 속도) ~ 0(똑바로) ~ +1(오른쪽 최고 속도) */
  getSteer() {
    const p = this._primary();
    return p && this.lastResultAt - p.seenAt < 250 ? p.steer : 0;
  }

  /** 1인 모드의 현재 각도(도). 캐릭터가 고개를 따라 기우는 데 쓴다. */
  getTilt() {
    const p = this._primary();
    return p ? p.tilt : 0;
  }

  /** 단체 모드 집계 { left, right, waiting, total } */
  getVotes() {
    const left = this.tracks.filter((t) => t.vote === 1).length;
    const right = this.tracks.filter((t) => t.vote === 2).length;
    const total = this.tracks.length;
    return { left, right, waiting: total - left - right, total };
  }

  /** 새 문제: 지난 투표를 지우고, 아직 기울어 있는 고개는 바로 들 때까지(최대 CARRY_OVER_MS) 무시한다. */
  resetVotes() {
    this.reveal = null;
    this.ignoreUntil = performance.now() + MOTION_CONFIG.CARRY_OVER_MS;
    this.tracks.forEach((t) => {
      t.stale = t.side !== 0;
      t.vote = 0;
      t.voteSince = 0;
      t.voteSide = 0;
    });
  }

  /** 꾸미기 시작 / 끝 */
  setDecorating(on) {
    this.decorating = on;
  }

  /** 필터를 직접 고른다. 단체 모드에서는 모두에게 씌운다. */
  setLook(index) {
    this.soloLook = index;
    this.tracks.forEach((t) => (t.look = index));
  }

  /** 입을 벌린 사람의 비율 0~1. 필터를 바꾸느라 기울인 사람은 세지 않는다. */
  mouthOpenRatio() {
    const list = this.playMode === "GROUP" ? this.tracks : [this._primary()].filter(Boolean);
    return list.length ? list.filter((t) => t.open && !t.side).length / list.length : 0;
  }

  /** 단체 모드: 얼굴 위에 정답/오답 표시 */
  revealAnswer(answer) {
    this.reveal = answer;
  }

  /** 바른 자세 재기 시작 / 끝. 카메라가 비뚤거나 고개가 원래 기운 학생을 보정한다. */
  startCalibration() {
    this.calibrating = true;
    this.tracks.forEach((t) => (t.samples = []));
  }

  endCalibration() {
    this.calibrating = false;
    const limit = MOTION_CONFIG.MAX_BASELINE_DEG;
    this.tracks.forEach((t) => {
      if (t.samples.length >= 3) {
        const sorted = [...t.samples].sort((a, b) => a - b);
        const median = sorted[Math.floor(sorted.length / 2)];
        t.baseline = Math.max(-limit, Math.min(limit, median));
      }
      t.samples = [];
    });
  }

  /* ---------- 인식 루프 ---------- */

  _startLoop() {
    if (this.loopStarted) return; // 다시 시작해도 루프는 하나만 돈다
    this.loopStarted = true;
    const loop = () => {
      this._step();
      // 단체 모드는 사람마다 분석 시점이 달라, 매 화면 부드럽게 이어 그린다.
      if (this.playMode === "GROUP") this._draw();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  async _step() {
    if (!this.workerReady || this.workerBusy || this.video.readyState < 2 || !this.video.videoWidth) return;
    // 카메라는 보통 초당 30장, 화면은 60장이다. 새 장면이 없으면 직전 결과를 그대로 둔다.
    if (this.video.currentTime === this.lastVideoTime) return;
    this.lastVideoTime = this.video.currentTime;

    this.workerBusy = true;
    try {
      // 1인 모드는 얼굴이 크게 잡히므로 줄여 보낸다. 단체 모드는 확대해서 봐야 하므로 원본을 보낸다.
      const width = MOTION_CONFIG.FRAME_WIDTH;
      const shrink = this.playMode === "INDIVIDUAL" && this.video.videoWidth > width;
      const bitmap = shrink
        ? await createImageBitmap(this.video, { resizeWidth: width, resizeHeight: Math.round((width * this.video.videoHeight) / this.video.videoWidth) })
        : await createImageBitmap(this.video);
      this.worker.postMessage({ type: "frame", bitmap }, [bitmap]);
    } catch (err) {
      this.workerBusy = false; // 이 장면만 건너뛴다
    }
  }

  /** 이번 장면의 얼굴을 앞 장면의 사람과 잇는다. */
  _updateTracks(faces, now) {
    this.lastResultAt = now;
    const pairs = [];
    faces.forEach((f, fi) => {
      this.tracks.forEach((t) => {
        const dist = Math.hypot(f.cx - t.cx, f.cy - t.cy);
        if (dist < Math.max(f.w, t.w) * 1.2) pairs.push({ fi, t, dist });
      });
    });
    pairs.sort((a, b) => a.dist - b.dist);

    const usedFaces = new Set();
    const usedTracks = new Set();
    pairs.forEach(({ fi, t }) => {
      if (usedFaces.has(fi) || usedTracks.has(t.id)) return;
      usedFaces.add(fi);
      usedTracks.add(t.id);
      this._applyFace(t, faces[fi], now);
    });

    faces.forEach((f, fi) => {
      if (usedFaces.has(fi)) return;
      const t = {
        id: this.nextTrackId++, filter: new OneEuroFilter(), baseline: 0, samples: [],
        look: this.playMode === "GROUP" ? this.nextTrackId % (FACE_FILTERS.length - 1) : this.soloLook,
        nextLookAt: 0, open: false, shown: null, side: 0, steer: 0, vote: 0, voteSide: 0, voteSince: 0
      };
      this._applyFace(t, f, now);
      this.tracks.push(t);
    });

    const keep = MOTION_CONFIG.TRACK_KEEP_MS[this.playMode];
    this.tracks = this.tracks.filter((t) => now - t.seenAt < keep);
    if (this.playMode === "INDIVIDUAL") this._choosePrimary();
  }

  _applyFace(t, face, now) {
    Object.assign(t, { cx: face.cx, cy: face.cy, w: face.w, h: face.h, pts: face.pts, seenAt: now });
    const { lipUp, lipDown, top, chin } = face.pts;
    t.open = Math.hypot(lipDown.x - lipUp.x, lipDown.y - lipUp.y) > MOTION_CONFIG.MOUTH_OPEN * Math.hypot(chin.x - top.x, chin.y - top.y);
    const smooth = t.filter.next(face.angle, now);
    if (this.calibrating) t.samples.push(smooth);
    t.tilt = smooth - t.baseline;

    const abs = Math.abs(t.tilt);
    const sign = Math.sign(t.tilt);
    const { TILT_ON_DEG, TILT_OFF_DEG, TILT_FULL_DEG, MIN_STEER, VOTE_DEG, VOTE_HOLD_MS } = MOTION_CONFIG;

    if (abs > TILT_ON_DEG) t.side = sign;
    else if (abs < TILT_OFF_DEG || sign !== t.side) t.side = 0;
    const power = Math.min(1, Math.max(0, (abs - TILT_OFF_DEG) / (TILT_FULL_DEG - TILT_OFF_DEG)));
    if (t.side === 0 || now > this.ignoreUntil) t.stale = false;
    t.steer = t.stale ? 0 : t.side * (MIN_STEER + (1 - MIN_STEER) * power);

    // 꾸미기: 오른쪽으로 기울이면 다음 필터, 왼쪽이면 이전 필터
    if (!t.side) t.nextLookAt = 0;
    else if (this.decorating && now >= t.nextLookAt) {
      t.look = (t.look + t.side + FACE_FILTERS.length) % FACE_FILTERS.length;
      t.nextLookAt = now + MOTION_CONFIG.LOOK_REPEAT_MS;
      if (this.playMode === "INDIVIDUAL" && t.id === this.primaryId) this.soloLook = t.look;
    }

    // 단체 투표: 잠깐 유지하면 인정한다. 고개를 바로 들어도 투표는 남고, 반대로 기울이면 바뀐다.
    const voteSide = !t.stale && abs > VOTE_DEG ? (sign > 0 ? 2 : 1) : 0;
    if (voteSide !== t.voteSide) {
      t.voteSide = voteSide;
      t.voteSince = now;
    }
    if (voteSide && this.reveal === null && now - t.voteSince >= VOTE_HOLD_MS) t.vote = voteSide;
  }

  /** 도전자: 가운데에 있고 큰 얼굴. 한 번 정하면 다른 얼굴이 훨씬 유리할 때만 바꾼다. */
  _choosePrimary() {
    const score = (t) => (t.w * t.h) / (Math.hypot(t.cx - 0.5, t.cy - 0.5) + 0.16);
    const best = this.tracks.reduce((a, b) => (!a || score(b) > score(a) ? b : a), null);
    const current = this._primary();
    if (!current || (best && score(best) > score(current) * 2.5)) {
      this.primaryId = best ? best.id : null;
    }
  }

  _primary() {
    return this.tracks.find((t) => t.id === this.primaryId) || null;
  }

  /* ---------- 카메라 화면 위 표시 ---------- */

  _draw() {
    const cw = this.canvas.clientWidth;
    const ch = this.canvas.clientHeight;
    if (!cw || !ch) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (this.canvas.width !== Math.round(cw * dpr) || this.canvas.height !== Math.round(ch * dpr)) {
      this.canvas.width = Math.round(cw * dpr);
      this.canvas.height = Math.round(ch * dpr);
    }
    const ctx = this.canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);

    // 단체 모드와 꾸미기에서는 가장자리가 잘리지 않게(contain), 작은 화면과 휴대폰 세로 화면에서는 꽉 차게(cover) 보여 준다.
    const solo = this.playMode === "INDIVIDUAL";
    const source = solo && this.frame ? this.frame : null;
    const vw = source ? source.width : this.video.videoWidth;
    const vh = source ? source.height : this.video.videoHeight;
    if (!vw) return;
    const s = solo && (!this.bigView || ch > cw) ? Math.max(cw / vw, ch / vh) : Math.min(cw / vw, ch / vh);
    // 거울 화면에 맞게 x만 뒤집는다(글자는 뒤집히지 않는다).
    const px = (x) => cw / 2 - (x - 0.5) * vw * s;
    const py = (y) => ch / 2 + (y - 0.5) * vh * s;

    if (source) {
      ctx.save();
      ctx.translate(cw / 2, ch / 2);
      ctx.scale(-s, s);
      ctx.drawImage(source, -vw / 2, -vh / 2);
      ctx.restore();
    }

    const now = performance.now();
    this.tracks.forEach((t) => {
      if (solo && (t.id !== this.primaryId || this.lastResultAt - t.seenAt > 200)) return;
      const pts = this._mapPoints(this._shownPoints(t, solo), px, py);
      FaceFilters.draw(ctx, t.look, pts, t.open, now / 1000);
      if (!solo && !this.decorating) {
        const r = Math.max(t.w * vw, t.h * vh) * s * 0.62;
        this._drawVoter(ctx, t, px(t.cx), py(t.cy), r);
      }
    });
  }

  /** 그릴 점. 단체 모드는 띄엄띄엄 재므로 새 위치까지 부드럽게 옮긴다. */
  _shownPoints(t, exact) {
    if (exact || !t.shown) {
      t.shown = {};
      for (const key in t.pts) t.shown[key] = { ...t.pts[key] };
    } else {
      for (const key in t.pts) {
        t.shown[key].x += (t.pts[key].x - t.shown[key].x) * 0.25;
        t.shown[key].y += (t.pts[key].y - t.shown[key].y) * 0.25;
      }
    }
    return t.shown;
  }

  _mapPoints(pts, px, py) {
    const out = {};
    for (const key in pts) out[key] = { x: px(pts[key].x), y: py(pts[key].y) };
    out.mouth = { x: (out.lipUp.x + out.lipDown.x) / 2, y: (out.lipUp.y + out.lipDown.y) / 2 };
    return out;
  }

  /** 1인 모드: 얼굴만 오려 바로 세우고 필터를 씌운다. 캐릭터 머리로 쓴다. */
  _renderSprite() {
    const t = this._primary();
    if (!t || !this.frame || this.lastResultAt !== t.seenAt) return; // 얼굴을 놓치면 마지막 모습을 남긴다
    const { width: vw, height: vh } = this.frame;
    const pts = this._mapPoints(t.pts, (x) => (1 - x) * vw, (y) => y * vh);
    const f = FaceFilters.frame(pts);
    if (!f.size) return;

    const { width: W, height: H } = this.sprite;
    const ctx = this.sprite.getContext("2d");
    const k = (W * 0.5) / f.size; // 얼굴 너비가 그림의 절반. 나머지는 귀와 모자 자리
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.translate(W / 2, H * 0.58);
    ctx.scale(k, k);
    ctx.rotate(-f.angle);
    ctx.translate(-f.x, -f.y);

    ctx.save();
    ctx.translate((pts.top.x + pts.chin.x) / 2, (pts.top.y + pts.chin.y) / 2);
    ctx.rotate(f.angle);
    const ry = Math.hypot(pts.chin.x - pts.top.x, pts.chin.y - pts.top.y) * 0.68; // 이마 위 머리카락까지
    ctx.beginPath();
    ctx.ellipse(0, -ry * 0.2, f.size * 0.57, ry, 0, 0, Math.PI * 2);
    ctx.clip();
    ctx.rotate(-f.angle);
    ctx.translate(-(pts.top.x + pts.chin.x) / 2, -(pts.top.y + pts.chin.y) / 2);
    ctx.translate(vw, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(this.frame, 0, 0);
    ctx.restore();

    FaceFilters.draw(ctx, t.look, pts, t.open, performance.now() / 1000);
    this.hasSprite = true;
  }

  /** 단체 모드: 학생마다 고른 번호 또는 정답 여부 */
  _drawVoter(ctx, t, x, y, r) {
    let color = "rgba(255,255,255,.75)";
    let label = "";
    if (this.reveal !== null) {
      if (t.vote) {
        const ok = t.vote === this.reveal;
        color = ok ? "#7be495" : "#ff6b5e";
        label = ok ? "○ 정답" : "✕ 오답";
      }
    } else if (t.vote) {
      color = LANE_COLORS[t.vote - 1];
      label = `${t.vote}번`;
    }
    if (!label) return; // 아직 고르지 않은 학생은 필터만 보인다
    ctx.lineWidth = 3;
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.font = "700 15px Pretendard, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const w = ctx.measureText(label).width + 16;
    const ly = Math.max(13, y - r - 14);
    ctx.fillStyle = color;
    ctx.fillRect(x - w / 2, ly - 12, w, 24);
    ctx.fillStyle = this.reveal !== null ? "#10231d" : "#ffffff";
    ctx.fillText(label, x, ly + 1);
  }
}
