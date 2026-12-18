// Supabase 저장·불러오기 (이 파일만 DB를 만진다). 키는 back/.env의 SUPABASE_SECRET_KEY (서버에만).
import { createClient } from '@supabase/supabase-js'

let client = null
export const dbReady = () => !!(process.env.SUPABASE_URL && process.env.SUPABASE_SECRET_KEY)

function db() {
  if (!dbReady()) throw new DbError('저장소(Supabase) 키가 아직 back/.env에 없어.', 503)
  client ??= createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } })
  return client
}

export class DbError extends Error {
  constructor(message, status = 500) {
    super(message)
    this.status = status
  }
}

const check = ({ data, error }, what) => {
  if (error) {
    console.error(`DB 오류(${what}):`, error.message)
    throw new DbError(`저장소에서 ${what} 중 오류가 났어.`, 500)
  }
  return data
}

// 화면의 전체 상태를 한 묶음으로 저장한다. batchId가 없으면 새 묶음을 만든다.
// snap: { memo, clips: [{name, fileSize, shotDate, durationSec, state, error, lines: [{start,end,scene,people,dialogue,ok,star}]}],
//         timeline: [{key: "클립번호-줄번호", thumb}] }  (timeline은 화면에 보이는 순서)
// 묶음 안의 클립·줄·타임라인은 지우고 다시 넣는다(표 4개 모두 이 묶음 것만).
export async function saveBatch(batchId, snap) {
  const d = db()
  const now = new Date().toISOString()
  const memo = String(snap.memo || '').slice(0, 2000)
  let id = batchId
  if (id) {
    const rows = check(await d.from('batches').update({ memo, updated_at: now }).eq('id', id).select('id'), '묶음 수정')
    if (!rows.length) id = null
  }
  if (!id) id = check(await d.from('batches').insert({ memo }).select('id').single(), '묶음 만들기').id
  check(await d.from('clips').delete().eq('batch_id', id), '이전 클립 정리')

  const clips = snap.clips || []
  if (clips.length) {
    const clipRows = check(
      await d.from('clips').insert(
        clips.map((c, i) => ({
          batch_id: id, clip_no: i, file_name: String(c.name || ''), file_size: c.fileSize ?? null,
          shot_date: c.shotDate ?? null, duration_sec: c.durationSec ?? null,
          state: String(c.state || '대기'), error: c.error ?? null,
        })),
      ).select('id, clip_no'),
      '클립 저장',
    )
    const clipId = new Map(clipRows.map((r) => [r.clip_no, r.id]))
    const lineRows = clips.flatMap((c, i) =>
      (c.lines || []).map((l, k) => ({
        clip_id: clipId.get(i), line_no: k, start_tc: String(l.start || ''), end_tc: String(l.end || ''),
        scene: String(l.scene || ''), people: String(l.people || ''), dialogue: String(l.dialogue || ''),
        ok: !!l.ok, star: !!l.star,
      })),
    )
    if (lineRows.length) {
      const saved = check(await d.from('preview_lines').insert(lineRows).select('id, clip_id, line_no'), '프리뷰 줄 저장')
      const clipNoById = new Map(clipRows.map((r) => [r.id, r.clip_no]))
      const lineId = new Map(saved.map((r) => [`${clipNoById.get(r.clip_id)}-${r.line_no}`, r.id]))
      const items = (snap.timeline || [])
        .filter((t) => lineId.has(t.key))
        .map((t, pos) => ({ batch_id: id, line_id: lineId.get(t.key), position: pos, thumbnail: t.thumb || null }))
      if (items.length) check(await d.from('timeline_items').insert(items), '타임라인 저장')
    }
  }
  return { batchId: id }
}

// 가장 최근에 저장한 묶음 하나를 화면 모양으로 돌려준다. 없으면 null.
export async function loadLatest() {
  const d = db()
  const [b] = check(await d.from('batches').select('id, memo').order('updated_at', { ascending: false }).limit(1), '불러오기')
  if (!b) return null
  const clipRows = check(await d.from('clips').select('*').eq('batch_id', b.id).order('clip_no'), '클립 불러오기')
  const ids = clipRows.map((c) => c.id)
  const lineRows = ids.length ? check(await d.from('preview_lines').select('*').in('clip_id', ids).order('line_no'), '줄 불러오기') : []
  const items = check(await d.from('timeline_items').select('line_id, position, thumbnail').eq('batch_id', b.id).order('position'), '타임라인 불러오기')

  const keyOf = new Map()
  const clipNoById = new Map(clipRows.map((c) => [c.id, c.clip_no]))
  const clips = clipRows.map((c) => ({
    name: c.file_name, fileSize: c.file_size, shotDate: c.shot_date, durationSec: c.duration_sec,
    state: c.state, error: c.error || undefined, lines: [],
  }))
  for (const l of lineRows) {
    const i = clipNoById.get(l.clip_id)
    clips[i].lines[l.line_no] = { start: l.start_tc, end: l.end_tc, scene: l.scene, people: l.people, dialogue: l.dialogue, ok: l.ok, star: l.star }
    keyOf.set(l.id, `${i}-${l.line_no}`)
  }
  const order = []
  const thumbs = {}
  for (const t of items) {
    const key = keyOf.get(t.line_id)
    if (!key) continue
    order.push(key)
    if (t.thumbnail) thumbs[key] = t.thumbnail
  }
  return { batchId: b.id, memo: b.memo, clips, order, thumbs }
}
