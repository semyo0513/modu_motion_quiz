# 🎓 모두의 모션인식 퀴즈 (Motion Quiz)

> **국어 수업에서 고개로 달리는 퀴즈 웹앱**  
> 고개를 기울이면 캐릭터가 원고지 길을 옮겨 가고, 고른 길의 문을 통과하면 정답이 공개됩니다.

---

## 🌟 게임 방식

| 단계 | 내용 |
|------|------|
| 얼굴 꾸미기 | 고개를 좌우로 기울여 필터 9종(강아지, 고양이, 토끼, 선비, 임금님, 꽃관, 선글라스, 하트 안경, 맨얼굴)을 고른다. 입을 크게 벌리거나 버튼을 누르면 시작한다. 1인 모드는 꾸민 얼굴이 필터에 어울리는 옷을 입은 캐릭터가 된다. |
| 고개 연습 | 왼쪽, 오른쪽으로 한 번씩 기울여 본다. 건너뛸 수 있다. |
| 문제 읽기 | 글자 수에 따라 2~6초. 이 동안 시간은 줄지 않는다. |
| 달리기 | 설정한 시간 동안 문으로 달린다. 문에 닿기 전까지 답을 바꿀 수 있다. 답을 정하고 가만히 있으면 빨라진다. |
| 결과 | 문에 닿은 순간의 길로 판정하고 정답을 보여 준다. |
| 재도전 | 본 문제가 끝나면 틀린 문제만 선택지 순서를 섞어 한 번 더 푼다. 1인 모드는 맞히면 50점. |

- **1인 대표**: 화면 가운데 학생 한 명의 고개로 움직인다. 2지·4지선다 모두 고개로 고른다.
- **우리 반 단체**: 학생마다 고개로 투표하고 더 많은 쪽 길로 달린다(최대 30명까지 집계). 고개를 바로 들어도 투표는 남고, 반대로 기울이면 바뀐다. 4지선다는 정답과 오답 하나로 줄여 낸다. 교사는 Enter 또는 Space로 바로 마감할 수 있다.
- **카메라가 없을 때**: 1인 모드는 방향키, 숫자키, 선택지 터치로 할 수 있다.
- 얼굴이 보이지 않으면 달리기를 멈추고 기다린다.
- 카메라 영상은 기기 안에서만 분석하고 저장하거나 전송하지 않는다.

게임 속도와 시간은 `js/main.js`의 `GAME_CONFIG`, 고개 민감도는 `js/motionDetector.js`의 `MOTION_CONFIG`에서 바꾼다.

---

## 📁 디렉터리 구조

```
/
├── index.html            # 메인 퀴즈 게임 및 웹캠 비전 화면
├── admin.html            # 관리자 문제 등록/수정/환경설정 대시보드
├── css/
│   ├── style.css         # 관리자 화면과 함께 쓰는 공통 모양
│   └── game.css          # 게임 화면
├── js/
│   ├── api.js            # GAS 통신 및 로컬 Mock 데이터셋 Fallback
│   ├── audio.js          # Web Audio API 기반 무지연 효과음 합성 모듈
│   ├── motionDetector.js # 카메라, 사람별 고개 기울기와 투표
│   ├── faceFilters.js    # 얼굴 필터 그림(FACE_FILTERS에 추가)
│   ├── visionWorker.js   # 얼굴 분석(MediaPipe)을 따로 돌리는 작업자
│   ├── character.js      # 달리는 캐릭터(필터별 옷, 동작, 표정)
│   ├── runnerScene.js    # 달리기 화면 그리기
│   ├── ranking.js        # 랭킹보드 집계 및 PlayLog 연동 모듈
│   └── main.js           # 게임 진행, 점수, 재도전
├── gas/
│   └── Code.gs           # Google Apps Script 웹앱 백엔드 소스코드
├── 모션인식_퀴즈_웹앱_제작계획.md # 초기 기획서
└── README.md             # 사용 및 배포 안내서
```

---

## 🚀 배포 및 연동 가이드

### 1단계: Google Sheets 스프레드시트 생성
1. [Google Sheets](https://sheets.new)에서 새 스프레드시트를 생성합니다.
2. 아래 3개 시트를 생성하고 헤더를 입력합니다 (또는 Apps Script를 실행하면 자동 생성됩니다).
   - **`Settings` 시트**: `key`, `value`, `description`
   - **`Questions` 시트**: `id`, `type`, `question`, `option1`, `option2`, `option3`, `option4`, `answer`, `category`, `difficulty`, `createdAt`
   - **`PlayLog` 시트**: `playerName`, `score`, `correctCount`, `totalCount`, `playedAt`

### 2단계: Google Apps Script (`Code.gs`) 배포
1. 스프레드시트 상단 메뉴의 **확장 프로그램 > Apps Script**를 클릭합니다.
2. `gas/Code.gs`의 전체 소스코드를 복사하여 Apps Script 에디터에 붙여넣고 저장합니다.
3. 상단 **배포 > 새 배포**를 클릭합니다.
4. 톱니바퀴 아이콘 > **웹 앱**을 선택합니다:
   - **설명**: 모션 퀴즈 API v1
   - **다음 사용자로 실행**: `나(내 계정)`
   - **액세스 권한이 있는 사용자**: `모든 사용자(Anyone)` ★ (중요)
5. **배포**를 누르고 발급되는 **웹 앱 URL (`https://script.google.com/macros/s/.../exec`)**을 복사합니다.

### 3단계: 프론트엔드 연동
1. `js/api.js` 파일의 상단 `GAS_WEBAPP_URL` 상수에 복사한 웹 앱 URL을 붙여넣습니다.
   ```javascript
   const GAS_WEBAPP_URL = "https://script.google.com/macros/s/.../exec";
   ```
   *(또는 배포 후 `admin.html` 관리자 페이지에 접속하여 입력하셔도 바로 저장됩니다.)*

### 4단계: GitHub Pages 무료 배포
1. 본 프로젝트 폴더 전체를 GitHub 저장소(Repository)에 커밋 & 푸시합니다.
2. GitHub 저장소의 **Settings > Pages** 메뉴로 이동합니다.
3. **Branch**를 `main` (또는 `master`), 폴더를 `/ (root)`로 지정하고 **Save**를 누릅니다.
4. 잠시 후 발급되는 `https://<username>.github.io/<repo-name>/` 주소로 접속하면 즉시 웹캠을 이용해 게임을 플레이할 수 있습니다.

---

## 💻 로컬에서 바로 테스트하기

별도의 빌드 과정 없이 정적 웹 서버로 바로 실행 가능합니다.

```bash
# Python 내장 웹서버 실행 예시 (PowerShell / 터미널)
python -m http.server 8000
```
브라우저에서 `http://localhost:8000` (게임 메인) 또는 `http://localhost:8000/admin.html` (관리자)로 접속합니다.
- 기본 관리자 비밀번호: `1234`
- 웹캠 권한 팝업이 뜨면 **[허용]**을 눌러주세요.
