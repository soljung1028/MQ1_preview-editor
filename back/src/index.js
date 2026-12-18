import express from 'express'
import cors from 'cors'
import { makePreview, AiError } from './ai/gemini.js'
import { getUsage } from './ai/usage.js'

const app = express()
const PORT = process.env.PORT || 3001
const MAX_UPLOAD_MB = 20 // 서버로 받는 "줄인 복사본" 최대 크기(영상 원본은 안 받는다)

// 프론트(브라우저)가 이 서버를 부를 수 있게 허용. 배포 때 FRONT_ORIGIN으로 좁힌다.
app.use(cors({ origin: process.env.FRONT_ORIGIN || 'http://localhost:5173' }))

app.get('/health', (req, res) => {
  res.json({ ok: true })
})

// 오늘 Gemini를 몇 번 불렀는지 / 남은 횟수
app.get('/api/usage', (req, res) => {
  res.json(getUsage())
})

// 줄인 복사본(webm)을 받아 프리뷰를 만든다. 헤더: x-memo(URL 인코딩), x-duration(초)
app.post(
  '/api/preview',
  express.raw({ type: ['video/*'], limit: `${MAX_UPLOAD_MB}mb` }),
  async (req, res) => {
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      return res.status(400).json({ error: '영상 파일이 안 왔어. 비디오 파일이 맞는지 확인해줘.' })
    }
    try {
      const memo = decodeURIComponent(req.get('x-memo') || '').slice(0, 2000)
      const durationSec = Number(req.get('x-duration')) || 0
      const out = await makePreview({
        videoBuffer: req.body,
        mimeType: (req.get('content-type') || 'video/webm').split(';')[0],
        memo,
        durationSec,
      })
      res.json(out)
    } catch (e) {
      if (e instanceof AiError) {
        return res.status(e.status).json({ error: e.message, retryAfterSec: e.retryAfterSec, usage: getUsage() })
      }
      console.error('preview 오류:', e.message)
      res.status(500).json({ error: '서버 오류가 났어.' })
    }
  },
)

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
