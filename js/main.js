/**
 * 게임 진행 모듈 (main.js)
 *
 * 시작하면 먼저 얼굴을 꾸미고(DECO), 좌우로 기울여 본 뒤(PRACTICE) 문제를 푼다.
 *
 * 한 문제의 흐름
 *   READ   문제 읽기. 문은 멀리 서 있고 시간은 줄지 않는다. 미리 길을 골라도 된다.
 *   RUN    달리기. 문에 닿을 때까지 언제든 답을 바꿀 수 있다. 답을 정하고 가만히 있으면 빨라진다.
 *   RESULT 문에 닿은 순간의 길로 판정한다.
 *   EXIT   문을 지나 다음 문제로 이어 달린다.
 * 본 문제가 끝나면 틀린 문제만 한 번 더 푼다.
 */

const GAME_CONFIG = {
  DEFAULT_TIME_LIMIT: 15,   // 시트에 TIME_LIMIT_PER_Q가 없을 때 달리는 시간(초)
  READ_MIN_SEC: 2,          // 문제 읽는 시간 = 글자 수에 비례, 아래 범위 안에서
  READ_MAX_SEC: 6,
  READ_SEC_PER_CHAR: 0.07,
  RUN_SPEED: 4,             // 달리는 속도(칸/초)
  SIDE_SPEED: 1.6,          // 좌우 이동 최고 속도
  SETTLE_SEC: 1.2,          // 답을 바꾸지 않고 이만큼 지나면 빨리 달린다
  BOOST: 2.5,               // 빨리 달릴 때의 배수
  CORRECT_SEC: 1.8,         // 결과를 보여 주는 시간
  WRONG_SEC: 3,
  GROUP_RESULT_SEC: 3.5,
  RETRY_SCORE: 50,          // 재도전 정답 점수
  NO_FACE_PAUSE_SEC: 1.2,   // 얼굴이 이만큼 안 보이면 달리기를 멈추고 기다린다
  MOUTH_HOLD_SEC: 1.2,      // 꾸미기: 입을 이만큼 벌리고 있으면 시작
  MOUTH_GROUP_RATIO: 0.6,   // 단체 꾸미기: 이 비율 이상이 함께 벌려야 시작
  GROUP_PRACTICE_SEC: 8,    // 단체 연습 한 동작의 최대 시간
  MODEL_WAIT_MS: 30000      // AI 모델을 기다리는 최대 시간. 넘으면 방향키·터치로 시작한다
};

document.addEventListener("DOMContentLoaded", () => {
  const $ = (id) => document.getElementById(id);

  const detector = new MotionDetector({ videoElement: $("webcam-video"), canvasElement: $("webcam-canvas") });
  const scene = new RunnerScene($("scene"));

  // 시작 버튼을 누르기 전에 AI 모델을 미리 받아 기다리는 시간을 줄인다.
  detector.preload().catch((err) => console.warn("AI 모델 미리 받기 실패(시작할 때 다시 시도):", err));

  /* ---------- 상태 ---------- */
  let playMode = "INDIVIDUAL";
  let deviceId = "";
  let timeLimit = GAME_CONFIG.DEFAULT_TIME_LIMIT;

  let phase = "IDLE";
  let phaseTime = 0;     // 현재 단계에서 지난 시간(초)
  let queue = [];        // 풀 문제들
  let index = 0;
  let item = null;       // 지금 문제 { source, labels, answer(0부터) }
  let isRetry = false;
  let wrongSources = [];

  let readSec = 0;
  let remaining = 0;     // 문까지 남은 시간(초)
  let resultSec = 0;
  let settled = 0;       // 답을 바꾸지 않은 시간
  let pickedAt = 0;      // 답을 고른 순간의 남은 시간(속도 보너스)
  let targetLane = null; // 키보드·터치로 고른 길
  let manual = false;    // 키보드·터치로 하는 중이면 얼굴이 없어도 멈추지 않는다
  let noFace = 0;
  let practiceStep = 0;
  let practiceHold = 0;
  let calibrated = false; // 바른 자세를 쟀는가
  let mouthHold = 0;      // 입을 벌리고 있는 시간
  let shownLook = 0;

  let stats = null;      // 점수 기록
  let votes = { left: 0, right: 0, waiting: 0, total: 0 };

  /* ---------- 시작 화면 ---------- */
  refreshCameraList();

  function selectMode(mode) {
    playMode = mode;
    $("mode-individual-btn").classList.toggle("active", mode === "INDIVIDUAL");
    $("mode-group-btn").classList.toggle("active", mode === "GROUP");
    $("mode-individual-btn").setAttribute("aria-pressed", mode === "INDIVIDUAL");
    $("mode-group-btn").setAttribute("aria-pressed", mode === "GROUP");
  }
  $("mode-individual-btn").addEventListener("click", () => selectMode("INDIVIDUAL"));
  $("mode-group-btn").addEventListener("click", () => selectMode("GROUP"));
  $("camera-select").addEventListener("change", (e) => (deviceId = e.target.value));
  $("start-game-btn").addEventListener("click", startGame);
  $("skip-practice-btn").addEventListener("click", startQuestions);
  $("deco-done-btn").addEventListener("click", finishDecorate);
  $("look-list").replaceChildren(...FACE_FILTERS.map((filter, i) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "look";
    btn.textContent = filter.name;
    btn.addEventListener("click", () => detector.setLook(i));
    return btn;
  }));
  $("home-btn").addEventListener("click", () => {
    $("result-screen").classList.add("hidden");
    $("start-screen").classList.remove("hidden");
  });
  $("sound-btn").addEventListener("click", () => {
    AudioPlayer.enabled = !AudioPlayer.enabled;
    $("sound-btn").textContent = AudioPlayer.enabled ? "🔊" : "🔇";
    $("sound-btn").setAttribute("aria-label", AudioPlayer.enabled ? "소리 끄기" : "소리 켜기");
  });

  async function refreshCameraList() {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const select = $("camera-select");
      select.innerHTML = '<option value="">기본 카메라 (자동)</option>';
      devices.filter((d) => d.kind === "videoinput" && d.deviceId).forEach((d, i) => {
        select.add(new Option(d.label || `카메라 ${i + 1}`, d.deviceId));
      });
      select.value = deviceId;
      if (select.selectedIndex < 0) select.value = deviceId = "";
    } catch (err) {
      console.warn("카메라 목록을 읽지 못했습니다:", err);
    }
  }

  /* ---------- 게임 시작 ---------- */

  async function startGame() {
    $("start-screen").classList.add("hidden");
    $("loading-overlay").classList.remove("hidden");
    $("loading-status-text").textContent = "카메라 사용을 허용해 주세요.";

    try {
      const [data, cameraOk] = await Promise.all([ApiService.getGameData(), prepareCamera()]);
      const settings = data.settings || {};
      const questions = data.questions || [];
      if (!questions.length) throw new Error("출제할 문제가 없습니다. 관리자 페이지에서 문제를 등록해 주세요.");

      timeLimit = parseInt(settings.TIME_LIMIT_PER_Q, 10) || GAME_CONFIG.DEFAULT_TIME_LIMIT;
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      scene.effects = !reduced && String(settings.ANIMATION_ON).toLowerCase() !== "false";

      queue = questions.map(makeItem);
      index = 0;
      isRetry = false;
      wrongSources = [];
      stats = { score: 0, combo: 0, maxCombo: 0, correct: 0, total: questions.length, retryOk: 0, retryTotal: 0, group: [], maxPeople: 0 };
      manual = !cameraOk;
      noFace = 0;

      const group = playMode === "GROUP";
      $("game-screen").classList.toggle("is-group", group);
      $("cam-panel").classList.toggle("hidden", !cameraOk);
      $("people-box").classList.toggle("hidden", !group);
      $("score-box").classList.toggle("hidden", group);
      updateScore();

      $("loading-overlay").classList.add("hidden");
      $("game-screen").classList.remove("hidden");
      scene.resize();
      scene.trail = [];

      scene.head = null;
      if (cameraOk) startDecorate();
      else startQuestions();
    } catch (err) {
      console.error("게임을 시작하지 못했습니다:", err);
      $("loading-overlay").classList.add("hidden");
      $("start-screen").classList.remove("hidden");
      alert(err.message);
    }
  }

  /** 카메라와 AI를 준비한다. 안 되면 false를 돌려주고 방향키·터치로 진행한다. */
  async function prepareCamera() {
    try {
      detector.setPlayMode(playMode);
      await detector.startCamera(deviceId);
      refreshCameraList(); // 권한을 받은 뒤에야 카메라 이름이 보인다
      $("loading-status-text").textContent = "고개 인식을 준비하고 있습니다.";
      await Promise.race([
        detector.preload(),
        new Promise((_, reject) => setTimeout(() => reject(new Error("AI 모델 준비 시간 초과")), GAME_CONFIG.MODEL_WAIT_MS))
      ]);
      return true;
    } catch (err) {
      console.warn("카메라 없이 진행합니다:", err);
      return false;
    }
  }

  /** 시트의 문제를 게임용으로 바꾼다. */
  function makeItem(source) {
    let options = (source.options || []).map((text, i) => ({ text: String(text), ok: i + 1 === Number(source.answer) }));
    // 단체 모드는 왼쪽/오른쪽 투표라 4지선다를 정답과 오답 하나로 줄인다.
    if (playMode === "GROUP" && options.length > 2) {
      const wrong = options.filter((o) => !o.ok);
      options = shuffle([options.find((o) => o.ok), wrong[Math.floor(Math.random() * wrong.length)]]);
    }
    return { source, labels: options.map((o) => o.text), answer: options.findIndex((o) => o.ok) };
  }

  /** 재도전은 자리를 외워서 맞히지 못하도록 선택지 순서를 섞는다. */
  function makeRetryItem(source) {
    const base = makeItem(source);
    const order = shuffle(base.labels.map((_, i) => i));
    return { source, labels: order.map((i) => base.labels[i]), answer: order.indexOf(base.answer) };
  }

  function shuffle(list) {
    const a = [...list];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  /* ---------- 단계 전환 ---------- */

  function setPhase(next) {
    phase = next;
    phaseTime = 0;
  }

  /* 얼굴 꾸미기 */

  function startDecorate() {
    resetRunner(2);
    scene.gate = null;
    detector.bigView = true;
    practiceHold = 0;
    mouthHold = 0;
    calibrated = false;
    $("game-screen").classList.add("is-deco");
    $("deco-bar").classList.remove("hidden");
    $("timer-box").classList.add("hidden");
    $("progress-text").textContent = "준비";
    showBoard("얼굴 꾸미기", "고개를 똑바로 들고 앞을 보세요", []);
    detector.startCalibration();
    setPhase("DECO");
  }

  function updateDecorate(dt) {
    const group = playMode === "GROUP";
    setText($("people-count"), `${detector.getVotes().total}명`);
    setText($("waiting-count"), `${detector.getVotes().total}명`);
    if (!detector.hasFace()) {
      setHint("얼굴이 보이지 않아요. 화면 앞으로 와 주세요");
      mouthHold = 0;
      showMouthGauge();
      return;
    }
    if (!calibrated) {
      setHint("바른 자세를 재고 있어요");
      practiceHold += dt;
      if (practiceHold < (group ? 3 : 1.6)) return;
      calibrated = true;
      detector.endCalibration();
      detector.setDecorating(true);
      $("question-text").textContent = "고개를 기울여 필터를 골라요!";
      AudioPlayer.playGo();
    }
    setHint(group ? "다 정했으면 다 같이 입을 크게 벌려요!" : "마음에 들면 입을 크게 벌려 시작해요!");

    if (!group && detector.soloLook !== shownLook) {
      shownLook = detector.soloLook;
      AudioPlayer.playSelect();
      $("look-list").children[shownLook].scrollIntoView({ block: "nearest", inline: "center" });
    }
    [...$("look-list").children].forEach((el, i) => el.classList.toggle("is-on", !group && i === shownLook));

    const open = detector.mouthOpenRatio() >= (group ? GAME_CONFIG.MOUTH_GROUP_RATIO : 1);
    mouthHold = open ? mouthHold + dt : Math.max(0, mouthHold - dt * 2);
    showMouthGauge();
    if (mouthHold >= GAME_CONFIG.MOUTH_HOLD_SEC) finishDecorate();
  }

  function showMouthGauge() {
    const percent = Math.min(100, (mouthHold / GAME_CONFIG.MOUTH_HOLD_SEC) * 100);
    $("deco-done-btn").style.setProperty("--fill", `${percent}%`);
  }

  function finishDecorate() {
    if (phase !== "DECO") return;
    if (!calibrated) detector.endCalibration();
    detector.setDecorating(false);
    detector.bigView = false;
    $("game-screen").classList.remove("is-deco");
    $("deco-bar").classList.add("hidden");
    AudioPlayer.playCombo();
    startPractice();
  }

  /* 고개 연습 */

  const PRACTICE = [
    { title: "왼쪽 길로! 고개를 왼쪽으로 기울여 보세요", hint: "기울이면 왼쪽 길로 옮겨 가요" },
    { title: "이번에는 오른쪽으로 기울여 보세요", hint: "고개를 바로 들면 그 길을 그대로 달려요" }
  ];

  function startPractice() {
    detector.resetVotes();
    $("skip-practice-btn").classList.remove("hidden");
    $("progress-text").textContent = "연습";
    showPracticeStep(0);
    setPhase("PRACTICE");
  }

  function showPracticeStep(step) {
    practiceStep = step;
    practiceHold = 0;
    phaseTime = 0;
    showBoard("고개 연습", PRACTICE[step].title, ["왼쪽 길", "오른쪽 길"]);
    setHint(PRACTICE[step].hint);
  }

  function startQuestions() {
    $("skip-practice-btn").classList.add("hidden");
    $("timer-box").classList.remove("hidden");
    startQuestion();
  }

  function startQuestion() {
    item = queue[index];
    resetRunner(item.labels.length);
    detector.resetVotes();
    remaining = timeLimit;
    pickedAt = timeLimit;
    scene.gate = { z: remaining * GAME_CONFIG.RUN_SPEED, labels: item.labels };

    $("progress-text").textContent = `${isRetry ? "재도전 " : ""}${index + 1} / ${queue.length}`;
    showBoard(item.source.category || "국어", item.source.question, item.labels);
    updateTimer();

    const chars = item.source.question.length + item.labels.join("").length;
    readSec = Math.min(GAME_CONFIG.READ_MAX_SEC, Math.max(GAME_CONFIG.READ_MIN_SEC, 1 + chars * GAME_CONFIG.READ_SEC_PER_CHAR));
    setPhase("READ");
  }

  function resetRunner(lanes) {
    scene.lanes = lanes;
    scene.x = 0;
    scene.lane = null;
    scene.speed = 0;
    scene.trail = [];
    scene.clearResult();
    targetLane = null;
    settled = 0;
    hideVerdict();
  }

  /** 문에 닿은 순간 판정 */
  function judge() {
    scene.speed = 0;
    scene.boost = false;
    if (playMode === "GROUP") judgeGroup();
    else judgeIndividual();
    markOptions();
    setHint("");
    setPhase("RESULT");
  }

  function judgeIndividual() {
    const chosen = scene.lane;
    const correct = chosen === item.answer;
    scene.showResult(correct, item.answer, chosen);

    if (correct) {
      let earned = GAME_CONFIG.RETRY_SCORE;
      if (isRetry) {
        stats.retryOk++;
      } else {
        stats.correct++;
        stats.combo++;
        stats.maxCombo = Math.max(stats.maxCombo, stats.combo);
        // 기본 100점 + 고른 순간 남은 시간 x 10, 연속 정답마다 10%씩 추가
        earned = Math.round((100 + Math.ceil(pickedAt) * 10) * (1 + (stats.combo - 1) * 0.1));
      }
      stats.score += earned;
      showVerdict(true, `정답! +${earned}점`, !isRetry && stats.combo >= 2 ? `${stats.combo}문제 연속 정답` : "");
      if (!isRetry && stats.combo >= 2) AudioPlayer.playCombo();
      else AudioPlayer.playCorrect();
      resultSec = GAME_CONFIG.CORRECT_SEC;
    } else {
      if (!isRetry) {
        stats.combo = 0;
        wrongSources.push(item.source);
      }
      showVerdict(false, chosen === null ? "길을 고르지 못했어요" : "아쉬워요!", answerText());
      AudioPlayer.playWrong();
      resultSec = GAME_CONFIG.WRONG_SEC;
    }
    updateScore();
  }

  function judgeGroup() {
    votes = detector.getVotes();
    const right = item.answer === 0 ? votes.left : votes.right;
    const wrong = votes.left + votes.right - right;
    const active = right + wrong;
    const rate = active ? Math.round((right / active) * 100) : 0;
    const passed = right > wrong;

    detector.revealAnswer(item.answer + 1);
    scene.showResult(passed, item.answer, scene.lane);
    if (isRetry) {
      if (passed) stats.retryOk++;
    } else {
      stats.group.push({ right, wrong, rate });
      if (!passed) wrongSources.push(item.source);
    }

    showVerdict(passed, passed ? "우리 반 정답!" : answerText(), active
      ? `맞은 사람 ${right}명 · 틀린 사람 ${wrong}명 · 정답률 ${rate}%`
      : "답을 고른 사람이 없어요");
    if (passed) AudioPlayer.playCorrect();
    else AudioPlayer.playWrong();
    resultSec = GAME_CONFIG.GROUP_RESULT_SEC;
  }

  function answerText() {
    return `정답은 ${item.answer + 1}번 ‘${item.labels[item.answer]}’`;
  }

  function nextQuestion() {
    index++;
    if (index < queue.length) {
      startQuestion();
    } else if (!isRetry && wrongSources.length) {
      isRetry = true;
      queue = wrongSources.map(makeRetryItem);
      index = 0;
      stats.retryTotal = queue.length;
      resetRunner(2);
      scene.gate = null;
      showBoard("재도전", `틀린 문제 ${queue.length}개, 한 번 더 풀어 봐요!`, []);
      setHint(playMode === "GROUP" ? "" : `맞히면 ${GAME_CONFIG.RETRY_SCORE}점씩 더 받아요`);
      AudioPlayer.playCombo();
      setPhase("NOTICE");
    } else {
      endGame();
    }
  }

  /* ---------- 매 프레임 ---------- */

  let lastTime = performance.now();
  function frame(now) {
    // 다른 창을 보다 돌아왔을 때 한꺼번에 시간이 흐르지 않게 한다.
    const dt = Math.min(0.1, (now - lastTime) / 1000);
    lastTime = now;
    if (phase !== "IDLE") {
      update(dt);
      scene.head = playMode === "INDIVIDUAL" && detector.hasSprite ? detector.sprite : null;
      scene.outfit = scene.head ? FACE_FILTERS[detector.soloLook].outfit : "uniform";
      scene.update(dt);
      scene.draw();
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  function update(dt) {
    phaseTime += dt;
    switch (phase) {
      case "DECO": return updateDecorate(dt);
      case "PRACTICE": return updatePractice(dt);
      case "READ": return updateRead(dt);
      case "RUN": return updateRun(dt);
      case "RESULT":
        if (phaseTime >= resultSec) {
          hideVerdict();
          scene.clearResult();
          setPhase("EXIT");
        }
        return;
      case "EXIT":
        scene.speed = GAME_CONFIG.RUN_SPEED * 2;
        scene.gate.z -= scene.speed * dt;
        if (phaseTime >= 0.4) nextQuestion();
        return;
      case "NOTICE":
        scene.speed = GAME_CONFIG.RUN_SPEED;
        if (phaseTime >= 2.5) startQuestion();
        return;
    }
  }

  function updatePractice(dt) {
    if (!detector.hasFace()) {
      setHint("얼굴이 보이지 않아요. 화면 앞으로 와 주세요");
      scene.speed = 0;
      phaseTime = 0;
      return;
    }
    setHint(PRACTICE[practiceStep].hint);

    scene.speed = GAME_CONFIG.RUN_SPEED;
    moveRunner(dt);
    const group = playMode === "GROUP";
    const wantLeft = practiceStep === 0;
    const done = group
      ? (wantLeft ? votes.left : votes.right) >= Math.max(1, votes.total * 0.7) || phaseTime > GAME_CONFIG.GROUP_PRACTICE_SEC
      : scene.lane === (wantLeft ? 0 : 1);
    practiceHold = done ? practiceHold + dt : 0;
    if (practiceHold >= 0.7) {
      AudioPlayer.playCorrect();
      if (wantLeft) showPracticeStep(1);
      else startQuestions();
    }
  }

  function updateRead(dt) {
    if (pausedForFace(dt)) {
      phaseTime -= dt;
      return;
    }
    moveRunner(dt);
    setHint(playMode === "GROUP" ? "답이 있는 쪽으로 모두 고개를 기울이세요" : "문제를 읽고, 답이 있는 길로 고개를 기울이세요");
    if (phaseTime >= readSec) {
      settled = 0;
      AudioPlayer.playGo();
      setPhase("RUN");
    }
  }

  function updateRun(dt) {
    if (pausedForFace(dt)) {
      scene.speed = 0;
      scene.boost = false;
      return;
    }
    moveRunner(dt);

    // 답을 정하고 바꾸지 않으면 기다리지 않고 빨리 달린다. 바꾸면 원래 속도로 돌아온다.
    const decided = playMode === "GROUP" ? votes.total > 0 && votes.waiting === 0 && scene.lane !== null : scene.lane !== null;
    settled = decided ? settled + dt : 0;
    const boost = settled >= GAME_CONFIG.SETTLE_SEC;
    const rate = boost ? GAME_CONFIG.BOOST : 1;
    scene.boost = boost;

    const before = Math.ceil(remaining);
    remaining = Math.max(0, remaining - dt * rate);
    scene.speed = GAME_CONFIG.RUN_SPEED * rate;
    scene.gate.z = remaining * GAME_CONFIG.RUN_SPEED;
    const after = Math.ceil(remaining);
    if (after !== before) {
      updateTimer();
      if (after > 0 && after <= 3) AudioPlayer.playTick();
    }

    if (scene.lane === null) setHint(playMode === "GROUP" ? "더 많은 쪽 길로 달려요" : "고개를 기울여 길을 고르세요");
    else if (boost) setHint("전력 질주! 지금 바꿔도 돼요");
    else setHint("문에 닿기 전까지 바꿀 수 있어요");

    if (remaining <= 0) judge();
  }

  /** 얼굴이 사라지면 달리기를 멈추고 기다린다. */
  function pausedForFace(dt) {
    if (manual || detector.hasFace()) {
      noFace = 0;
      return false;
    }
    noFace += dt;
    if (noFace < GAME_CONFIG.NO_FACE_PAUSE_SEC) return false;
    setHint("얼굴이 보이지 않아 잠시 멈췄어요. 화면 앞으로 와 주세요");
    return true;
  }

  function moveRunner(dt) {
    const before = scene.lane;
    const ease = (to, rate) => (scene.x += (to - scene.x) * Math.min(1, dt * rate));

    if (playMode === "GROUP") {
      votes = detector.getVotes();
      const active = votes.left + votes.right;
      ease(active ? ((votes.right - votes.left) / active) * 0.5 : 0, 5);
      scene.lane = votes.left === votes.right ? null : votes.left > votes.right ? 0 : 1;
      scene.lean += (0 - scene.lean) * Math.min(1, dt * 8);
      stats.maxPeople = Math.max(stats.maxPeople, votes.total);
      updateVotes();
    } else {
      const steer = detector.getSteer();
      if (steer) {
        targetLane = null;
        manual = false;
        const edge = 1 - 1 / scene.lanes;
        scene.x = Math.max(-edge, Math.min(edge, scene.x + steer * GAME_CONFIG.SIDE_SPEED * dt));
      } else if (targetLane !== null) {
        ease(scene.laneCenter(targetLane), 10);
      } else {
        ease(scene.lane === null ? 0 : scene.laneCenter(scene.lane), 6); // 고개를 바로 들면 길 가운데로
      }
      for (let i = 0; i < scene.lanes; i++) {
        if (Math.abs(scene.x - scene.laneCenter(i)) < 0.75 / scene.lanes) scene.lane = i;
      }
      const lean = Math.max(-25, Math.min(25, detector.getTilt()));
      scene.lean += (lean - scene.lean) * Math.min(1, dt * 12);
    }

    if (scene.lane !== before) {
      settled = 0;
      pickedAt = remaining;
      if (scene.lane !== null) AudioPlayer.playSelect();
      markOptions();
    }
  }

  /* ---------- 키보드·터치 ---------- */

  const canSteer = () => phase === "READ" || phase === "RUN";

  function pickLane(lane) {
    if (!canSteer() || playMode !== "INDIVIDUAL") return;
    manual = true;
    targetLane = Math.max(0, Math.min(scene.lanes - 1, lane));
  }

  window.addEventListener("keydown", (e) => {
    if (phase === "DECO" && e.key === "Enter" && e.target === document.body) finishDecorate();
    if (!canSteer()) return;
    if (playMode === "GROUP") {
      // 단체 모드: 선생님이 투표를 바로 마감한다.
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        judge();
      }
      return;
    }
    const half = scene.lanes / 2;
    const current = targetLane !== null ? targetLane : scene.lane;
    if (e.key === "ArrowLeft") pickLane(current === null ? half - 1 : current - 1);
    else if (e.key === "ArrowRight") pickLane(current === null ? half : current + 1);
    else if (Number(e.key) >= 1 && Number(e.key) <= scene.lanes) pickLane(Number(e.key) - 1);
  });

  /* ---------- 화면 글자 ---------- */

  function showBoard(category, question, labels) {
    $("question-category").textContent = category;
    $("question-text").textContent = question;
    const box = $("options-container");
    box.style.setProperty("--lanes", labels.length || 1);
    box.classList.toggle("is-four", labels.length > 2);
    box.replaceChildren(...labels.map((text, i) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "option";
      btn.style.setProperty("--lane", LANE_COLORS[i]);
      const num = document.createElement("span");
      num.className = "option-num";
      num.textContent = i + 1;
      const label = document.createElement("span");
      label.className = "option-text";
      label.textContent = text;
      const count = document.createElement("span");
      count.className = "option-count";
      btn.append(num, label, count);
      btn.addEventListener("click", () => pickLane(i));
      return btn;
    }));
    markOptions();
    if (playMode === "GROUP") updateVotes();
  }

  function markOptions() {
    [...$("options-container").children].forEach((el, i) => {
      el.classList.toggle("is-picked", !scene.result && i === scene.lane);
      el.classList.toggle("is-answer", !!scene.result && i === scene.result.answer);
      el.classList.toggle("is-wrong", !!scene.result && i === scene.result.chosen && !scene.result.correct);
    });
  }

  function setText(el, text) {
    if (el && el.textContent !== text) el.textContent = text;
  }

  function updateVotes() {
    const counts = $("options-container").querySelectorAll(".option-count");
    setText(counts[0], `${votes.left}명`);
    setText(counts[1], `${votes.right}명`);
    setText($("people-count"), `${votes.total}명`);
    setText($("waiting-count"), `${votes.waiting}명`);
  }

  function updateTimer() {
    setText($("timer-text"), String(Math.ceil(remaining)));
    $("timer-box").classList.toggle("is-urgent", remaining <= 3);
  }

  function updateScore() {
    setText($("current-score-val"), stats.score.toLocaleString());
    $("combo-badge").classList.toggle("hidden", stats.combo < 2);
    setText($("current-combo-val"), String(stats.combo));
  }

  function setHint(text) {
    setText($("hint"), text);
    $("hint").classList.toggle("hidden", !text);
  }

  function showVerdict(ok, main, sub) {
    const el = $("verdict");
    el.className = `verdict ${ok ? "is-ok" : "is-no"}`;
    $("verdict-main").textContent = main;
    $("verdict-sub").textContent = sub;
  }

  function hideVerdict() {
    $("verdict").className = "verdict hidden";
  }

  /* ---------- 끝 ---------- */

  function endGame() {
    setPhase("IDLE");
    $("game-screen").classList.add("hidden");
    AudioPlayer.playFanfare();
    const group = playMode === "GROUP";

    $("individual-ranking-section").classList.toggle("hidden", group);
    $("retry-line").classList.toggle("hidden", !stats.retryTotal);
    $("retry-line").textContent = `재도전에서 ${stats.retryTotal}문제 중 ${stats.retryOk}문제를 다시 맞혔어요`;

    if (!group) {
      $("result-main-title").textContent = "완주했어요!";
      $("final-score-label").textContent = "최종 점수";
      $("stat-title-1").textContent = "맞힌 문제";
      $("stat-title-2").textContent = "최대 연속 정답";
      $("stat-title-3").textContent = "정답률";
      RankingManager.showResult({
        totalScore: stats.score,
        correctCount: stats.correct,
        totalCount: stats.total,
        maxCombo: stats.maxCombo
      }, startGame);
      return;
    }

    const list = stats.group;
    const average = list.length ? Math.round(list.reduce((s, g) => s + g.rate, 0) / list.length) : 0;
    $("result-main-title").textContent = "우리 반 완주!";
    $("final-score-label").textContent = "우리 반 평균 정답률";
    $("final-score-val").textContent = `${average}%`;
    $("stat-title-1").textContent = "우리 반이 통과한 문제";
    $("correct-stat").textContent = `${list.filter((g) => g.right > g.wrong).length} / ${stats.total}`;
    $("stat-title-2").textContent = "최대 참여 인원";
    $("max-combo-stat").textContent = `${stats.maxPeople}명`;
    $("stat-title-3").textContent = "누적 정답";
    $("accuracy-stat").textContent = `${list.reduce((s, g) => s + g.right, 0)}명`;
    $("restart-game-btn").onclick = () => {
      $("result-screen").classList.add("hidden");
      startGame();
    };
    $("result-screen").classList.remove("hidden");
  }
});
