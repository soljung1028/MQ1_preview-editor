# D 요약 (배포)

- 결과: 프론트·백엔드를 Render 무료 플랜(백엔드 Web Service, 프론트 Static Site)에, DB는 Supabase(`mq1-preview-editor`)에 배포. 프론트 https://mq1-front.onrender.com , 백엔드 https://mq1-back.onrender.com . 배포 주소에서 잠금과 영상 줄이기·프리뷰 만들기를 사용자가 직접 눌러 확인함.
- T2의 ❓ 해결: 이 앱은 ffmpeg.wasm이 아니라 브라우저 재생+녹화(MediaRecorder)로 영상을 줄이므로 COOP/COEP 같은 특수 헤더 설정이 필요 없었고, 배포 주소에서 그대로 동작함.
- 설정: 백엔드 Root Directory `back`, Build `npm install`, Start `npm start`. 프론트 Root Directory `front`, Build `npm install && npm run build`, Publish `dist`, 환경변수 `VITE_API_URL`=백엔드 주소. 백엔드 환경변수 `FRONT_ORIGIN`=프론트 주소(CORS), 그 외 키·비밀번호는 사용자가 Render 화면에서 직접 입력(코드·대화창에 안 씀). 코드 수정은 저장 API 잠금 하나뿐.
- 결정(사용자): 저장 API(`/api/workspace`)도 AI 호출과 같은 비밀번호 증표로 잠금(M4b의 "저장 API는 안 잠금" 결정을 바꿈, 커밋 bdac85b). 배포 서버가 로컬과 같은 DB를 써서, 잠그지 않으면 링크를 아는 사람이 저장된 작업을 읽고 덮어쓸 수 있었기 때문. 이제 잠금을 풀어야 저장 작업이 불러와지고 저장됨.
- 확인함: 백엔드 `/health` 200, 증표 없이 `/api/workspace` 읽기·쓰기 401, 허용 주소가 프론트 주소로 바뀐 CORS 응답, 시크릿 창에서 링크만 열면 저장 작업 안 보임 → 비밀번호 입력 후 불러옴, 틀린 비밀번호 거부 문구, 영상 1개로 프리뷰 만들기 성공(Gemini 1회).
- 안 한 것·한계: 사용자별 작업장(로그인·여러 사용자)은 PRD의 Won't라 안 만듦(비밀번호를 아는 한 명이 쓰는 구조). Render 무료 백엔드는 15분 쉬면 잠들어 첫 요청이 최대 약 1분 걸리고, 재시작하면 증표와 하루 호출 횟수 기록(`back/data/usage.json`)이 초기화됨. Public Git Repository 방식이라 자동 배포가 없어 수정 때마다 수동 배포(Render CLI `render deploys create` 또는 Manual Deploy)가 필요함(나중에 GitHub 연결로 바꿀 예정, 방법 미확인). Render MCP는 설치·연결은 확인했으나 이 세션에서는 도구가 안 보여 호출은 못 해봄. `docs/요약_M4b.md`의 "저장 API는 안 잠근다" 문구는 아직 안 고침.
