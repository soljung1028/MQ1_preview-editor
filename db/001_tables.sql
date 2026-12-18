-- MQ1_preview-editor: 저장용 표 4개 (글자 기록 + 작은 썸네일만. 영상 원본은 저장하지 않는다)
-- 실행: Supabase 전용 프로젝트(mq1-preview-editor)의 SQL Editor 또는 CLI

-- 묶음: 맥락 메모
create table if not exists public.batches (
  id          uuid primary key default gen_random_uuid(),
  memo        text not null default '',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- 클립: 파일 이름·크기로 새로고침 뒤 같은 파일을 다시 연결한다
create table if not exists public.clips (
  id            uuid primary key default gen_random_uuid(),
  batch_id      uuid not null references public.batches(id) on delete cascade,
  clip_no       int  not null,            -- 화면에 보이는 클립 순서(0부터)
  file_name     text not null,
  file_size     bigint,
  shot_date     text,                     -- 촬영 일자(화면 표시 그대로)
  duration_sec  numeric,
  state         text not null default '대기',
  error         text,
  unique (batch_id, clip_no)
);

-- 프리뷰 줄: AI가 만든 구간 + OK·★
create table if not exists public.preview_lines (
  id        uuid primary key default gen_random_uuid(),
  clip_id   uuid not null references public.clips(id) on delete cascade,
  line_no   int  not null,                -- 클립 안 줄 순서(0부터)
  start_tc  text not null,                -- MM:SS
  end_tc    text not null,
  scene     text not null default '',
  people    text not null default '',
  dialogue  text not null default '',
  ok        boolean not null default false,
  star      boolean not null default false,
  unique (clip_id, line_no)
);

-- 타임라인: OK한 줄의 순서 + 작은 썸네일(작은 JPEG의 data URL 글자)
create table if not exists public.timeline_items (
  id         uuid primary key default gen_random_uuid(),
  batch_id   uuid not null references public.batches(id) on delete cascade,
  line_id    uuid not null references public.preview_lines(id) on delete cascade,
  position   int  not null,               -- 타임라인 순서(0부터)
  thumbnail  text,
  unique (batch_id, line_id)
);

create index if not exists clips_batch_idx on public.clips(batch_id);
create index if not exists lines_clip_idx on public.preview_lines(clip_id);
create index if not exists timeline_batch_idx on public.timeline_items(batch_id, position);

-- 행 수준 보안(RLS): 모든 표에 켠다.
-- 정책을 하나도 만들지 않으므로 브라우저용 공개 키(anon)로는 읽기·쓰기가 모두 막힌다.
-- 백엔드는 서비스 키(secret)로 접근하며, 이 키는 RLS를 건너뛴다. 키는 back/.env에만 둔다.
alter table public.batches        enable row level security;
alter table public.clips          enable row level security;
alter table public.preview_lines  enable row level security;
alter table public.timeline_items enable row level security;
