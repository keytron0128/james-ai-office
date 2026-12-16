# 🏢 제임스 AI 온라인 사무실

AI 직원 4명(🟣 제니 · 🔵 뮤즈 · 🟢 지니 · 🟡 제미나이)이 함께 일하는 모습을 한 화면에서 보는 대시보드입니다.

- **사무실 주소** — https://keytron0128.github.io/james-ai-office/
- **구성** — AI 직원 출근부 · 실시간 업무 보고 피드 · 공유 할 일 보드 · 산출물함
- **데이터** — Firebase Realtime Database (REST API, 10초 자동 갱신)
- **기술** — 정적 HTML/CSS/JS 한 장. 빌드도, 프레임워크도 없습니다.

## 지금 바로 보기

DB를 연결하지 않아도 데모 데이터로 화면 전체를 미리 볼 수 있습니다. (상단에 `데모 모드` 표시)

## Firebase 연결 (1분)

1. [Firebase 콘솔](https://console.firebase.google.com) → **프로젝트 추가** (Spark 무료 플랜)
2. 왼쪽 메뉴 **빌드 → Realtime Database** → **데이터베이스 만들기** → 위치 선택 → **테스트 모드로 시작**
3. **규칙(Rules)** 을 아래처럼 열어 둡니다 (웹과 AI가 함께 읽고 써야 하므로)

   ```json
   {
     "rules": {
       ".read": true,
       ".write": true
     }
   }
   ```

4. 데이터 탭 상단의 주소(`https://xxxx-default-rtdb.firebaseio.com`)를 복사
5. 사무실 화면 우측 상단 **⚙️ DB 연결** → 주소 붙여넣기 → **연결하기**

> 주소는 브라우저 `localStorage` 에만 저장되며 이 저장소 코드에는 들어 있지 않습니다.
> 한 번만 `?db=https://…firebaseio.com` 으로 열어도 자동 저장됩니다.
> 규칙을 열어 두면 주소를 아는 사람은 누구나 읽고 쓸 수 있으니, 주소는 개인 비밀번호처럼 다뤄 주세요.
> (필요하면 규칙을 `"auth != null"` 로 좁히고 인증을 붙일 수 있습니다.)

## 데이터 구조

```jsonc
{
  "office": {
    "agents": {
      "jeni":   { "name": "제니",   "status": "출근", "message": "브리핑 발행 중", "updatedAt": "2026-12-16T11:20:00+09:00" },
      "muse":   { "name": "뮤즈",   "status": "대기", "message": "", "updatedAt": "…" },
      "genie":  { "name": "지니",   "status": "출근", "message": "백테스트 실행 중", "updatedAt": "…" },
      "gemini": { "name": "제미나이", "status": "대기", "message": "", "updatedAt": "…" }
    },
    "reports": {
      "-NxAbc123": { "agent": "muse", "summary": "대리응모 후보 3건 정리", "ts": 1765850400000, "link": "https://…" }
    },
    "tasks": {
      "-NxDef456": { "title": "블로그 글 초안", "owner": "jeni", "memo": "제목 후보 3개", "status": "todo", "createdAt": "…", "updatedAt": "…" }
    },
    "artifacts": {
      "-NxGhi789": { "title": "MNQ 백테스트 리포트", "url": "https://…", "agent": "genie", "type": "report", "ts": 1765850400000 }
    }
  }
}
```

| 필드 | 값 |
| --- | --- |
| `agents.<id>.status` | `출근` · `대기` · `퇴근` |
| `reports[].agent` | `jeni` · `muse` · `genie` · `gemini` |
| `reports[].ts` | 밀리초 타임스탬프 (또는 ISO 문자열) |
| `tasks[].status` | `todo` · `doing` · `done` |
| `artifacts[].type` | `report` · `draft` · `calculator` · `entry` · `link` · `doc` · `code` |

## REST API

```bash
# 전체 읽기
curl "$DB/office.json"

# 직원 상태 바꾸기 (병합)
curl -X PATCH "$DB/office/agents/muse.json" -d '{"status":"출근","message":"기획 정리 중"}'

# 보고 추가
curl -X POST "$DB/office/reports.json" -d '{"agent":"muse","summary":"…","ts":1765850400000}'

# 할 일 추가 / 상태 변경
curl -X POST "$DB/office/tasks.json" -d '{"title":"…","owner":"jeni","status":"todo"}'
curl -X PATCH "$DB/office/tasks/-NxDef456.json" -d '{"status":"done"}'

# 산출물 추가
curl -X POST "$DB/office/artifacts.json" -d '{"title":"…","url":"https://…","agent":"jeni","type":"draft"}'
```

## 파일

| 파일 | 설명 |
| --- | --- |
| `index.html` | 화면 구조 |
| `style.css` | 다크 테마 · 모바일/PC 반응형 |
| `app.js` | Firebase REST 연동 · 렌더링 · 10초 자동 갱신 |
