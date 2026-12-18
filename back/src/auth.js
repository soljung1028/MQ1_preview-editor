// 앱 잠금(M4b): 비밀번호는 서버 .env(APP_PASSWORD)에만 있고, 서버에서만 비교한다.
// 맞으면 임시 증표(토큰)를 주고, 잠근 API는 증표가 없으면 거부한다.
import crypto from 'node:crypto'

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000 // 증표는 12시간 뒤 만료
const MAX_FAILS = 5 // 틀린 비밀번호 5번이면
const FAIL_WINDOW_MS = 60 * 1000 // 1분 동안 로그인 막음(찍어 맞추기 방지)

const tokens = new Map() // 증표 -> 만료 시각 (서버 메모리에만. 서버를 껐다 켜면 다시 풀어야 함)
const fails = new Map() // 요청한 쪽 주소 -> [틀린 시각들]

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest()

function tooManyFails(ip) {
  const now = Date.now()
  const recent = (fails.get(ip) || []).filter((t) => now - t < FAIL_WINDOW_MS)
  fails.set(ip, recent)
  return recent.length >= MAX_FAILS
}

// POST /api/login  body: { password }
export function login(req, res) {
  const expected = process.env.APP_PASSWORD
  if (!expected) {
    return res.status(503).json({ error: '서버에 비밀번호가 아직 안 정해져 있어. back/.env에 APP_PASSWORD를 넣어줘.' })
  }
  const ip = req.ip
  if (tooManyFails(ip)) {
    return res.status(429).json({ error: '비밀번호를 너무 많이 틀렸어. 1분 뒤에 다시 해줘.' })
  }
  const given = String((req.body || {}).password ?? '')
  // 길이가 달라도 같은 길이(해시)로 바꿔서 비교한다
  if (!crypto.timingSafeEqual(sha(given), sha(expected))) {
    fails.get(ip).push(Date.now())
    return res.status(401).json({ error: '비밀번호가 달라.' })
  }
  const token = crypto.randomBytes(32).toString('hex')
  tokens.set(token, Date.now() + TOKEN_TTL_MS)
  res.json({ token, expiresInSec: TOKEN_TTL_MS / 1000 })
}

// 잠글 API 앞에 끼우는 검문소: "Authorization: Bearer <증표>"가 맞아야 통과
export function requireAuth(req, res, next) {
  const m = /^Bearer (\S+)$/.exec(req.get('authorization') || '')
  const exp = m && tokens.get(m[1])
  if (!exp || exp < Date.now()) {
    if (m) tokens.delete(m[1])
    return res.status(401).json({ error: '잠겨 있어. 비밀번호를 먼저 입력해줘.', locked: true })
  }
  next()
}
