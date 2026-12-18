# M4a 요약 (Supabase 저장 + 새로고침 유지)

- 전용 프로젝트 `mq1-preview-editor`(서울). `todo-app`과 안 섞음. 표 4개: batches·clips·preview_lines·timeline_items, 모두 RLS 켬(정책 없음 → 공개 키로는 못 읽고 못 씀). SQL은 `db/001_tables.sql`.
- 구조: 브라우저 → 백엔드(`/api/workspace` GET·PUT, `back/src/db.js`) → Supabase. 키는 `back/.env`(SUPABASE_URL, SUPABASE_SECRET_KEY)에만. 화면은 바뀌면 0.8초 뒤 자동 저장, 시작할 때 가장 최근 묶음을 불러옴. 프리뷰를 새로 만들면 새 묶음.
- 저장: 메모·클립(이름·크기·촬영일·분량)·프리뷰 줄(OK·★ 포함)·타임라인 순서·썸네일(폭 160px JPEG 글자). 영상 원본은 안 올림.
- 영상 재연결: 불러온 작업에서 같은 파일을 다시 고르면 이름+크기가 같을 때 연결.
- 확인함: 데모 데이터로 저장→새로고침 뒤 유지, 재연결(크기 다르면 안 붙음), 표 4개 RLS 켜짐. 안 한 것: 진짜 영상으로 썸네일 생성(코드만, 눈으로 미확인), 실제 Gemini 프리뷰 저장, MCP 작동.
- 알려진 한계: 저장은 묶음 하나를 지우고 다시 넣는 방식이라 도중 실패하면 일부만 남을 수 있음(트랜잭션 아님). 묶음 목록 화면 없음(마지막 작업만).
