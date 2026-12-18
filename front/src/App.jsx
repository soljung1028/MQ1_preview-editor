import { useEffect, useRef, useState } from 'react'
import { shrinkVideo } from './lib/shrink.js'

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3001'

// 업로드 제한 (치토 확정 2026-12-18)
const MAX_CLIPS = 10
const MAX_CLIP_SEC = 120
const MAX_TOTAL_SEC = 600
const MAX_UPLOAD_MB = 20

const tc = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`

function App() {
  const [status, setStatus] = useState('백엔드 확인 중...')
  const [usage, setUsage] = useState(null)
  const [memo, setMemo] = useState('')
  const [files, setFiles] = useState([])
  const [notice, setNotice] = useState('')
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState('')
  const [clips, setClips] = useState([]) // {name, shotDate, durationSec, state, error, lines}
  const cancelRef = useRef(null)

  const loadUsage = () =>
    fetch(`${API_URL}/api/usage`).then((r) => r.json()).then(setUsage).catch(() => {})

  useEffect(() => {
    fetch(`${API_URL}/health`)
      .then((res) => res.json())
      .then((data) => setStatus(data.ok ? '백엔드 연결 OK' : '백엔드 응답 이상'))
      .catch(() => setStatus('백엔드에 연결 못 함 (back 서버가 켜져 있나?)'))
    loadUsage()
  }, [])

  function pick(e) {
    const picked = [...e.target.files]
    const videos = picked.filter((f) => f.type.startsWith('video/'))
    const msgs = []
    if (videos.length < picked.length) {
      msgs.push(`비디오가 아닌 파일 ${picked.length - videos.length}개는 뺐어. (영상 파일만 올릴 수 있어)`)
    }
    if (videos.length > MAX_CLIPS) {
      msgs.push(`한 번에 최대 ${MAX_CLIPS}개까지라 앞의 ${MAX_CLIPS}개만 골랐어.`)
    }
    setNotice(msgs.join(' '))
    setFiles(videos.slice(0, MAX_CLIPS))
  }

  function updateClip(i, patch) {
    setClips((cs) => cs.map((c, k) => (k === i ? { ...c, ...patch } : c)))
  }

  async function start() {
    if (!files.length) return setNotice('먼저 영상 파일을 골라줘.')
    const ctrl = new AbortController()
    cancelRef.current = ctrl
    setRunning(true)
    setNotice('')
    setClips(files.map((f) => ({ name: f.name, shotDate: new Date(f.lastModified).toLocaleDateString('ko-KR'), state: '대기', lines: [] })))
    let totalSec = 0
    for (let i = 0; i < files.length; i++) {
      if (ctrl.signal.aborted) {
        updateClip(i, { state: '취소됨' })
        continue
      }
      const f = files[i]
      setProgress(`${files.length}개 중 ${i + 1}번째 처리 중... (${f.name})`)
      try {
        updateClip(i, { state: '줄이는 중' })
        const { blob, durationSec } = await shrinkVideo(f, {
          signal: ctrl.signal,
          onProgress: (p) => setProgress(`${files.length}개 중 ${i + 1}번째 줄이는 중... ${Math.round(p * 100)}% (${f.name})`),
        })
        if (durationSec > MAX_CLIP_SEC) throw new Error(`클립이 ${MAX_CLIP_SEC / 60}분을 넘어서 건너뛰었어.`)
        if (totalSec + durationSec > MAX_TOTAL_SEC) throw new Error(`묶음 전체 ${MAX_TOTAL_SEC / 60}분을 넘어서 건너뛰었어.`)
        if (blob.size > MAX_UPLOAD_MB * 1048576) throw new Error(`줄인 복사본이 ${MAX_UPLOAD_MB}MB를 넘어서 건너뛰었어.`)
        totalSec += durationSec
        updateClip(i, { state: 'AI가 읽는 중', durationSec })
        setProgress(`${files.length}개 중 ${i + 1}번째 AI가 읽는 중... (${f.name})`)
        const res = await fetch(`${API_URL}/api/preview`, {
          method: 'POST',
          headers: { 'Content-Type': 'video/webm', 'x-memo': encodeURIComponent(memo), 'x-duration': String(durationSec) },
          body: blob,
          signal: ctrl.signal,
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) {
          if (res.status === 429) ctrl.abort() // 한도 초과면 남은 클립은 멈춘다
          throw new Error(data.error || `서버 오류(${res.status})`)
        }
        updateClip(i, { state: '완료', lines: data.lines })
        setUsage(data.usage)
      } catch (err) {
        updateClip(i, { state: '실패', error: ctrl.signal.aborted && err.name === 'AbortError' ? '취소됨' : err.message })
      }
    }
    setProgress(ctrl.signal.aborted ? '멈췄어.' : '끝!')
    setRunning(false)
    loadUsage()
  }

  return (
    <main style={{ maxWidth: 860, margin: '24px auto', padding: '0 16px', textAlign: 'left' }}>
      <h1>프리뷰 에디터</h1>
      <p>
        {status}
        {usage && ` · 오늘 AI 호출 ${usage.used}/${usage.limit}회 (남은 ${usage.remaining}회, ${usage.model})`}
      </p>

      <label>
        묶음 맥락 메모 (선택: 장소·상황·등장인물·이번 영상 목표)
        <textarea
          value={memo}
          onChange={(e) => setMemo(e.target.value)}
          rows={3}
          style={{ width: '100%', boxSizing: 'border-box', display: 'block', marginTop: 4 }}
          disabled={running}
        />
      </label>

      <p>
        <input type="file" accept="video/*" multiple onChange={pick} disabled={running} />
        <button onClick={start} disabled={running || !files.length} style={{ marginLeft: 8 }}>
          프리뷰 만들기 ({files.length}개)
        </button>
        {running && (
          <button onClick={() => cancelRef.current?.abort()} style={{ marginLeft: 8 }}>
            취소
          </button>
        )}
      </p>
      <p style={{ fontSize: 14 }}>
        영상 원본은 서버에 안 올라가. 브라우저가 작게 줄인 복사본만 AI에 보내. (최대 {MAX_CLIPS}개, 클립당 {MAX_CLIP_SEC / 60}분, 전체 {MAX_TOTAL_SEC / 60}분)
        처리 중에는 이 탭을 닫지 마.
      </p>
      {notice && <p style={{ color: '#b00020' }}>{notice}</p>}
      {progress && <p><b>{progress}</b></p>}

      {clips.map((c, i) => (
        <section key={i} style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 12, margin: '12px 0' }}>
          <h3 style={{ margin: 0 }}>
            {i + 1}. {c.name}
          </h3>
          <p style={{ margin: '4px 0', fontSize: 14 }}>
            촬영일 {c.shotDate}
            {c.durationSec != null && ` · 분량 ${tc(c.durationSec)}`} · {c.state}
          </p>
          {c.error && <p style={{ color: '#b00020' }}>{c.error}</p>}
          {c.lines.length > 0 && (
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 15, tableLayout: 'fixed', color: 'var(--text-h)' }}>
              <colgroup><col style={{ width: 110 }} /><col /><col style={{ width: 110 }} /><col style={{ width: '30%' }} /></colgroup>
              <thead>
                <tr style={{ textAlign: 'left' }}>
                  <th>타임코드</th><th>장면 내용</th><th>등장인물</th><th>대사</th>
                </tr>
              </thead>
              <tbody>
                {c.lines.map((l, k) => (
                  <tr key={k} style={{ borderTop: '1px solid var(--border)', verticalAlign: 'top' }}>
                    <td style={{ whiteSpace: 'nowrap', padding: '8px 8px 8px 0' }}>{l.start}~{l.end}</td>
                    <td style={{ padding: 8 }}>{l.scene}</td>
                    <td style={{ padding: 8 }}>{l.people}</td>
                    <td style={{ padding: 8 }}>{l.dialogue}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      ))}
    </main>
  )
}

export default App
