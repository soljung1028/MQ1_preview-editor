import express from 'express'
import cors from 'cors'

const app = express()
const PORT = process.env.PORT || 3001
// 프론트(브라우저)가 이 서버를 부를 수 있게 허용. 배포 때 FRONT_ORIGIN으로 좁힌다.
app.use(cors({ origin: process.env.FRONT_ORIGIN || 'http://localhost:5173' }))

app.get('/health', (req, res) => {
  res.json({ ok: true })
})

app.listen(PORT, () => {
  console.log(`back 서버 실행 중: http://localhost:${PORT}`)
})
