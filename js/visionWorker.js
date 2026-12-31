/**
 * 얼굴 분석 작업자 (visionWorker.js)
 *
 * 얼굴 분석은 한 장면에 수십 ms가 걸린다. 게임 화면과 따로 돌려야 달리기가 끊기지 않는다.
 *
 * 받는 것: { type: "init", config } / { type: "mode", playMode } / { type: "frame", bitmap }
 * 보내는 것: { type: "ready" } / { type: "error", message } / { type: "faces", faces }
 *   faces = [{ angle, cx, cy, w, h, pts }]  angle은 도, 나머지는 화면 대비 0~1. pts는 필터를 붙일 점들
 *   1인 모드는 분석한 장면(bitmap)도 함께 돌려준다. 얼굴과 필터가 어긋나지 않게 같은 장면에 그리기 위해서다.
 *
 * 1인 모드: 가운데의 큰 얼굴을 도전자로 정하고, 그 얼굴 둘레만 분석한다. 장면 전체를 매번 훑는 것보다 훨씬 빠르다.
 * 단체 모드: 검출기는 작은 얼굴을 못 찾으므로, 화면을 겹치게 나눠 한 조각씩 확대해 찾는다.
 *           찾은 얼굴은 하나씩 잘라 확대해서 기울기를 잰다. 사람이 많으면 차례를 나눠 잰다.
 */

const TILES = [
  { x: 0, y: 0, w: 1, h: 1 },
  ...[0, 0.5].flatMap((y) => [0, 0.225, 0.45, 0.675].map((x) => ({ x, y: y * 0.9, w: 0.325, h: 0.55 })))
];
const MEASURE_PER_FRAME = 4; // 단체 모드에서 한 장면에 기울기를 재는 사람 수
// 필터를 붙일 점. 이름은 거울 화면 기준이라 본인 왼쪽이 L(화면 왼쪽)이다.
const POINTS = { eyeL: 263, eyeR: 33, nose: 1, top: 10, chin: 152, lipUp: 13, lipDown: 14, sideL: 454, sideR: 234 };
const SOLO_SCAN_EVERY = 15;  // 1인 모드에서 도전자가 바뀌었는지 살피는 간격(장면 수)
const MAX_MISS = 3;          // 이만큼 연속으로 못 재면 자리를 떠난 것으로 본다

let config = null;
let landmarker = null;
let detector = null;
let playMode = "INDIVIDUAL";
let people = [];
let tileIndex = 0;
let measureIndex = 0;
let solo = null;             // 1인 모드의 도전자 { face, view, miss }  view = 잘라 보는 정사각형(픽셀)
let soloCount = 0;
let queue = Promise.resolve();

const tileCanvas = new OffscreenCanvas(384, 384);
const tileCtx = tileCanvas.getContext("2d", { willReadFrequently: false });
const faceCanvas = new OffscreenCanvas(256, 256);
const faceCtx = faceCanvas.getContext("2d", { willReadFrequently: false });

self.onmessage = ({ data }) => {
  // 모드 전환 중에 장면이 섞이지 않도록 순서대로 처리한다.
  queue = queue.then(() => handle(data)).catch((err) => {
    self.postMessage({ type: data.type === "frame" ? "faces" : "error", faces: [], message: String((err && err.message) || err) });
  });
};

async function handle(data) {
  if (data.type === "init") {
    config = data.config;
    await loadModels();
    self.postMessage({ type: "ready" });
  } else if (data.type === "mode") {
    playMode = data.playMode;
    people = [];
    solo = null;
    if (landmarker) await landmarker.setOptions(modeOptions());
  } else if (data.type === "frame") {
    const { bitmap } = data;
    if (playMode === "GROUP") {
      try {
        self.postMessage({ type: "faces", faces: readGroup(bitmap) });
      } finally {
        bitmap.close();
      }
    } else {
      const faces = readSolo(bitmap);
      self.postMessage({ type: "faces", faces, bitmap }, [bitmap]);
    }
  }
}

function modeOptions() {
  return playMode === "GROUP" ? { runningMode: "IMAGE", numFaces: 1 } : { runningMode: "VIDEO", numFaces: 1 };
}

async function loadModels() {
  const { FilesetResolver, FaceLandmarker, FaceDetector } = await import(`${config.SDK_BASE}/vision_bundle.mjs`);
  const vision = await FilesetResolver.forVisionTasks(`${config.SDK_BASE}/wasm`);

  const withFallback = async (create) => {
    try {
      return await create("GPU");
    } catch (gpuErr) {
      console.warn("[visionWorker] GPU 사용 불가, CPU로 전환합니다:", gpuErr);
      return create("CPU");
    }
  };
  landmarker = await withFallback((delegate) => FaceLandmarker.createFromOptions(vision, {
    baseOptions: { modelAssetPath: config.FACE_MODEL, delegate },
    minFaceDetectionConfidence: 0.3,
    minFacePresenceConfidence: 0.3,
    minTrackingConfidence: 0.3,
    ...modeOptions()
  }));
  detector = await FaceDetector.createFromOptions(vision, {
    baseOptions: { modelAssetPath: config.DETECT_MODEL, delegate: "CPU" }, // 아주 가벼워 CPU로 충분하다
    runningMode: "IMAGE",
    minDetectionConfidence: 0.5
  });
}

/** 랜드마크에서 위치·크기·기울기를 뽑는다. 33 = 본인 오른눈 바깥쪽, 263 = 본인 왼눈 바깥쪽 */
function measure(lm, pxW, pxH) {
  const rightEye = lm[33];
  const leftEye = lm[263];
  // 카메라 원본에서는 본인 왼눈이 x가 더 크다. (왼눈 - 오른눈)이어야 똑바로 들었을 때 0도가 된다.
  // 좌표가 0~1 비율이므로 실제 픽셀로 되돌려야 각도가 정확하다.
  const angle = Math.atan2((rightEye.y - leftEye.y) * pxH, (leftEye.x - rightEye.x) * pxW) * (180 / Math.PI);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of lm) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const pts = {};
  for (const key in POINTS) pts[key] = { x: lm[POINTS[key]].x, y: lm[POINTS[key]].y };
  return { angle, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, w: maxX - minX, h: maxY - minY, pts };
}

/* ---------- 1인 모드 ---------- */

function readSolo(bitmap) {
  if (!solo || soloCount++ % SOLO_SCAN_EVERY === 0) chooseChallenger(bitmap);
  if (!solo) return [];

  const face = readCrop(bitmap, solo.view, (canvas) => landmarker.detectForVideo(canvas, performance.now()));
  if (!face) {
    if (++solo.miss >= MAX_MISS) solo = null;
    return [];
  }
  solo.face = face;
  solo.miss = 0;
  // 얼굴이 가장자리로 가거나 크기가 달라졌을 때만 보는 자리를 옮긴다(자주 옮기면 추적이 끊긴다).
  const { view } = solo;
  const offX = Math.abs(face.cx * bitmap.width - view.left - view.size / 2) / view.size;
  const offY = Math.abs(face.cy * bitmap.height - view.top - view.size / 2) / view.size;
  const ratio = Math.max(face.w * bitmap.width, face.h * bitmap.height) / view.size;
  if (offX > 0.18 || offY > 0.18 || ratio > 0.6 || ratio < 0.28) solo.view = viewAround(bitmap, face, 2.4);
  return [face];
}

/** 가운데에 있고 큰 얼굴을 도전자로 정한다. 이미 있으면 훨씬 유리한 얼굴이 나타났을 때만 바꾼다. */
function chooseChallenger(bitmap) {
  // 먼저 전체를 보고, 없으면 조각을 하나씩 확대해서 찾는다.
  let found = detectTile(bitmap, TILES[0]);
  if (!found.length && !solo) found = detectTile(bitmap, TILES[1 + (tileIndex++ % (TILES.length - 1))]);
  const score = (f) => (f.w * f.h) / (Math.hypot(f.cx - 0.5, f.cy - 0.5) + 0.16);
  const best = found.reduce((a, b) => (!a || score(b) > score(a) ? b : a), null);
  if (!best || (solo && (isSame(best, solo.face) || score(best) < score(solo.face) * 2.5))) return;
  solo = { face: best, view: viewAround(bitmap, best, 2.4), miss: 0 };
}

/* ---------- 단체 모드 ---------- */

function readGroup(bitmap) {
  findPeople(bitmap);
  const results = [];
  const count = Math.min(MEASURE_PER_FRAME, people.length);
  for (let i = 0; i < count; i++) {
    const person = people[measureIndex++ % people.length];
    const face = readCrop(bitmap, viewAround(bitmap, person, 2), (canvas) => landmarker.detect(canvas));
    if (face) {
      Object.assign(person, { cx: face.cx, cy: face.cy, w: face.w, h: face.h, miss: 0 });
      results.push(face);
    } else {
      person.miss++;
    }
  }
  // 떠난 사람과, 같은 얼굴을 두 번 센 것을 지운다.
  people = people.filter((p, i) => p.miss < MAX_MISS && !people.slice(0, i).some((q) => q.miss < MAX_MISS && isSame(p, q)));
  return results;
}

function isSame(a, b) {
  return Math.abs(a.cx - b.cx) < Math.max(a.w, b.w) * 0.5 && Math.abs(a.cy - b.cy) < Math.max(a.h, b.h) * 0.5;
}

/** 한 장면에 한 조각씩 살펴 새로 온 사람을 찾는다. */
function findPeople(bitmap) {
  detectTile(bitmap, TILES[tileIndex++ % TILES.length]).forEach((face) => {
    if (people.length < config.MAX_PEOPLE && !people.some((p) => isSame(p, face))) people.push({ ...face, miss: 0 });
  });
}

/** 화면의 한 조각을 확대해 얼굴이 있는 자리를 찾는다. */
function detectTile(bitmap, tile) {
  const sw = tile.w * bitmap.width;
  const sh = tile.h * bitmap.height;
  const scale = Math.min(tileCanvas.width / sw, tileCanvas.height / sh);
  tileCtx.fillStyle = "#000";
  tileCtx.fillRect(0, 0, tileCanvas.width, tileCanvas.height);
  tileCtx.drawImage(bitmap, tile.x * bitmap.width, tile.y * bitmap.height, sw, sh, 0, 0, sw * scale, sh * scale);

  return detector.detect(tileCanvas).detections.map(({ boundingBox: b }) => ({
    cx: tile.x + (b.originX + b.width / 2) / scale / bitmap.width,
    cy: tile.y + (b.originY + b.height / 2) / scale / bitmap.height,
    w: b.width / scale / bitmap.width,
    h: b.height / scale / bitmap.height
  }));
}

/* ---------- 공통 도구 ---------- */

/** 얼굴을 가운데 둔 정사각형. zoom은 얼굴 크기의 몇 배를 볼지 */
function viewAround(bitmap, p, zoom) {
  const size = Math.max(p.w * bitmap.width, p.h * bitmap.height) * zoom;
  return { left: p.cx * bitmap.width - size / 2, top: p.cy * bitmap.height - size / 2, size };
}

/** 정사각형 자리만 잘라 확대해서 재고, 결과를 장면 전체 기준으로 되돌린다. */
function readCrop(bitmap, { left, top, size }, detect) {
  faceCtx.fillStyle = "#000";
  faceCtx.fillRect(0, 0, 256, 256);
  faceCtx.drawImage(bitmap, left, top, size, size, 0, 0, 256, 256);

  const lm = (detect(faceCanvas).faceLandmarks || [])[0];
  if (!lm) return null;
  const f = measure(lm, 256, 256);
  for (const key in f.pts) {
    const q = f.pts[key];
    q.x = (left + q.x * size) / bitmap.width;
    q.y = (top + q.y * size) / bitmap.height;
  }
  return {
    pts: f.pts,
    angle: f.angle,
    cx: (left + f.cx * size) / bitmap.width,
    cy: (top + f.cy * size) / bitmap.height,
    w: (f.w * size) / bitmap.width,
    h: (f.h * size) / bitmap.height
  };
}
