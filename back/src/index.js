import express from 'express'
import cors from 'cors'
import { makePreview, AiError } from './ai/gemini.js'
import { getUsage } from './ai/usage.js'
import { saveBatch, loadLatest, DbError } from './db.js'
import { login, requireAuth } from './auth.js'

const app = express()
const PORT = process.env.PORT || 3001
const MAX_UPLOAD_MB = 15 // 한 요청에 담는 "줄인 복사본" 합계 최대(영상 원본은 안 받는다)

// 프론트(브라우저)가 이 서버를 부를 수 있게 허용. 배포 때 FRONT_ORIGIN으로 좁힌다.
app.use(cors({ origin: process.env.FRONT_ORIGIN || 'http://localhost:5173' }))

// 앱 잠금: 비밀번호가 맞으면 증표를 준다. (잠그는 건 AI 호출 /api/preview와 저장 /api/workspace. 저장도 잠그기는 배포 때 사용자가 정함)
app.post('/api/login', express.json({ limit: '1kb' }), login)
// 증표가 아직 유효한지 확인만 한다(화면이 영상 줄이기 전에 미리 물어봄)
app.get('/api/auth-check', requireAuth, (req, res) => res.json({ ok: true }))

app.get('/health', (req, res) => {
  res.json({ ok: true })
})

// 오늘 Gemini를 몇 번 불렀는지 / 남은 횟수
app.get('/api/usage', (req, res) => {
  res.json(getUsage())
})

// 줄인 복사본(webm) 여러 개를 JSON(base64)으로 받아 한 번에 프리뷰를 만든다.
// body: { memo, clips: [{ name, durationSec, data(base64) }] }
// Gemini는 요청 전체가 20MB 이하여야 해서(base64로 부풀려짐) 복사본 합계는 MAX_UPLOAD_MB(15MB)로 막는다.
// 증표 검사를 큰 본문 읽기보다 먼저 해서, 잠긴 채로는 영상 덩어리를 받지도 않는다
app.post('/api/preview', requireAuth, express.json({ limit: '24mb' }), async (req, res) => {
  const { memo = '', clips } = req.body || {}
  if (!Array.isArray(clips) || clips.length === 0 || clips.length > 10) {
    return res.status(400).json({ error: '영상이 안 왔거나 개수가 이상해(1~10개). 비디오 파일이 맞는지 확인해줘.' })
  }
  try {
    const prepared = clips.map((c) => ({
      name: String(c.name || ''),
      durationSec: Number(c.durationSec) || 0,
      mimeType: 'video/webm',
      buffer: Buffer.from(String(c.data || ''), 'base64'),
    }))
    if (prepared.some((c) => c.buffer.length < 1000)) {
      return res.status(400).json({ error: '비었거나 너무 작은 영상이 섞여 있어.' })
    }
    // 확인용(내용은 안 찍고 크기·파일 머리 4바이트만): 정상 webm은 1a45dfa3로 시작
    console.log('preview 요청:', prepared.map((c) => `${c.name} ${c.buffer.length}B ${c.buffer.subarray(0, 4).toString('hex')}`).join(' | '))
    const total = prepared.reduce((s, c) => s + c.buffer.length, 0)
    if (total > MAX_UPLOAD_MB * 1048576) {
      return res.status(413).json({ error: `줄인 복사본 합계가 ${MAX_UPLOAD_MB}MB를 넘어서 못 받아.` })
    }
    res.json(await makePreview({ clips: prepared, memo: String(memo).slice(0, 2000) }))
  } catch (e) {
    if (e instanceof AiError) {
      return res.status(e.status).json({ error: e.message, retryAfterSec: e.retryAfterSec, usage: getUsage() })
    }
    console.error('preview 오류:', e.message)
    res.status(500).json({ error: '서버 오류가 났어.' })
  }
})

// 저장·불러오기 (글자 기록과 작은 썸네일만. 영상 원본은 받지 않는다)
const dbErr = (res, e) => {
  if (e instanceof DbError) return res.status(e.status).json({ error: e.message })
  console.error('저장소 오류:', e.message)
  res.status(500).json({ error: '서버 오류가 났어.' })
}
app.get('/api/workspace', requireAuth, async (req, res) => {
  try {
    res.json({ workspace: await loadLatest() })
  } catch (e) {
    dbErr(res, e)
  }
})
app.put('/api/workspace', requireAuth, express.json({ limit: '4mb' }), async (req, res) => {
  const { batchId = null, ...snap } = req.body || {}
  if (!Array.isArray(snap.clips) || snap.clips.length > 10) return res.status(400).json({ error: '저장할 클립이 이상해.' })
  try {
    res.json(await saveBatch(batchId, snap))
  } catch (e) {
    dbErr(res, e)
  }
})

// 업로드가 너무 클 때 등 요청 오류를 한글로
app.use((err, req, res, next) => {
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: `줄인 복사본이 ${MAX_UPLOAD_MB}MB를 넘어서 못 받아.` })
  }
  console.error(err.message)
  res.status(500).json({ error: '서버 오류가 났어.' })
})

app.listen(PORT, () => {
  console.log(`back 서버 실행 중: http://localhost:${PORT}`)
})
