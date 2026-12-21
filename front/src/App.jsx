import { useEffect, useRef, useState } from 'react'
import { shrinkVideo } from './lib/shrink.js'
import { makeThumb } from './lib/thumb.js'

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3001'

// 업로드 제한 (사용자 확정 2026-12-18)
const MAX_CLIPS = 10
const MAX_CLIP_SEC = 120
const MAX_TOTAL_SEC = 600
const GROUP_MB = 12 // 한 요청에 담는 줄인 복사본 합계(서버 15MB, Gemini 요청 20MB 한도 때문)

const blobToBase64 = (blob) =>
  new Promise((ok, no) => {
    const r = new FileReader()
    r.onload = () => ok(String(r.result).slice(String(r.result).indexOf(';base64,') + 8)) // 형식 이름에 쉼표(codecs=vp9,opus)가 있어서 split(',')를 쓰면 안 된다
    r.onerror = () => no(new Error('파일을 읽지 못했어.'))
    r.readAsDataURL(blob)
  })

const toSec = (t) => String(t || '0:0').split(':').reduce((a, x) => a * 60 + (Number(x) || 0), 0)
const tc = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`

function timelineOf(clips, order) {
  const okItems = clips.flatMap((c, i) =>
    c.lines.flatMap((l, k) => (l.ok ? [{ key: `${i}-${k}`, i, k, clipName: c.name, line: l }] : [])),
  )
  return [
    ...order.map((key) => okItems.find((x) => x.key === key)).filter(Boolean),
    ...okItems.filter((x) => !order.includes(x.key)),
  ]
}

// 타임라인 -> 가편 메모.txt 내용 (한 칸 한 줄: 번호. 클립 이름  시작~끝  ★ 장면 내용)
function memoText(timeline) {
  const lines = timeline.map((x, n) => {
    const star = x.line.star ? '★ ' : ''
    return `${n + 1}. ${x.clipName}  ${x.line.start}~${x.line.end}  ${star}${x.line.scene || ''}`.trimEnd()
  })
  return ['가편 메모', `(타임라인 ${timeline.length}칸)`, '', ...lines, ''].join('\r\n')
}

function downloadMemo(timeline) {
  const url = URL.createObjectURL(new Blob([memoText(timeline)], { type: 'text/plain;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = '가편 메모.txt'
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

function App() {
  const [status, setStatus] = useState('백엔드 확인 중...')
  const [usage, setUsage] = useState(null)
  const [memo, setMemo] = useState('')
  const [files, setFiles] = useState([])
  const [notice, setNotice] = useState('')
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState('')
  const [clips, setClips] = useState([]) // {name, shotDate, durationSec, state, error, lines}
  const [order, setOrder] = useState([]) // 타임라인 순서: 줄 키("클립번호-줄번호") 목록. 화면 state만 (저장은 M4a)
  const [dragKey, setDragKey] = useState(null)
  const [overKey, setOverKey] = useState(null) // 끌고 있는 칸이 지금 놓일 자리(표시용)
  const [batchId, setBatchId] = useState(null) // 저장된 묶음 id (Supabase)
  const [thumbs, setThumbs] = useState({}) // 줄 키 -> 작은 썸네일(data URL)
  const [loaded, setLoaded] = useState(false) // 저장된 작업 불러오기를 끝냈는지
  const [restored, setRestored] = useState(false) // 새로고침으로 불러온 작업인지
  const [linked, setLinked] = useState({}) // 파일 이름 -> 다시 연결된 영상 파일(브라우저 메모리에만)
  const [saveMsg, setSaveMsg] = useState('')
  const [token, setToken] = useState(() => sessionStorage.getItem('mq1-token') || '') // 앱 잠금 증표(탭 닫으면 사라짐)
  const [pw, setPw] = useState('')
  const [lockMsg, setLockMsg] = useState('')
  const cancelRef = useRef(null)
  const folderRef = useRef(null)
  const savingRef = useRef(false)

  const loadUsage = () =>
    fetch(`${API_URL}/api/usage`).then((r) => r.json()).then(setUsage).catch(() => {})

  useEffect(() => {
    fetch(`${API_URL}/health`)
      .then((res) => res.json())
      .then((data) => setStatus(data.ok ? '백엔드 연결 OK' : '백엔드 응답 이상'))
      .catch(() => setStatus('백엔드에 연결 못 함 (back 서버가 켜져 있나?)'))
    loadUsage()
    if (token) checkLock() // 저장된 증표가 죽었으면 화면을 바로 잠금 상태로
  }, [])

  // 저장된 작업도 잠겨 있다: 잠금을 풀어야(증표가 있어야) 가장 최근 저장분을 불러온다
  useEffect(() => {
    if (!token || loaded) return
    fetch(`${API_URL}/api/workspace`, { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => r.json().then((d) => ({ ok: r.ok, status: r.status, d })))
      .then(({ ok, status, d }) => {
        if (status === 401) {
          relock('잠금이 다시 걸렸어. 비밀번호를 다시 입력해줘.')
          return
        }
        if (!ok) throw new Error(d.error || '불러오기 실패')
        const w = d.workspace
        if (w) {
          setBatchId(w.batchId)
          setMemo(w.memo || '')
          setClips(w.clips)
          setOrder(w.order)
          setThumbs(w.thumbs)
          if (w.clips.length) setRestored(true)
        }
        setLoaded(true)
      })
      .catch((e) => {
        setSaveMsg(`저장된 작업을 못 불러왔어: ${e.message}`)
        setLoaded(true)
      })
  }, [token]) // eslint-disable-line react-hooks/exhaustive-deps

  // 지금 화면 상태를 저장한다 (자동 저장과 '저장하기' 버튼이 같이 쓴다)
  async function saveNow() {
    savingRef.current = true
    try {
      const res = await fetch(`${API_URL}/api/workspace`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          batchId, memo, clips,
          timeline: timelineOf(clips, order).map((x) => ({ key: x.key, thumb: thumbs[x.key] || null })),
        }),
      })
      const d = await res.json().catch(() => ({}))
      if (res.status === 401) {
        relock('잠금이 다시 걸렸어. 비밀번호를 다시 입력해줘.')
        throw new Error('잠겨 있어서 저장 못 했어')
      }
      if (!res.ok) throw new Error(d.error || `서버 오류(${res.status})`)
      if (d.batchId !== batchId) setBatchId(d.batchId)
      setSaveMsg('저장됨')
    } catch (e) {
      setSaveMsg(`저장 실패: ${e.message}`)
    }
    savingRef.current = false
  }

  // 바뀌면 0.8초 뒤 자동 저장 (프리뷰 만드는 중에는 쉬고, 끝나면 저장)
  useEffect(() => {
    if (!token || !loaded || running || clips.length === 0) return
    const t = setTimeout(saveNow, 800)
    return () => clearTimeout(t)
  }, [token, loaded, running, memo, clips, order, thumbs]) // eslint-disable-line react-hooks/exhaustive-deps

  async function unlock(e) {
    e.preventDefault()
    setLockMsg('')
    try {
      const res = await fetch(`${API_URL}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: pw }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || `서버 오류(${res.status})`)
      sessionStorage.setItem('mq1-token', d.token)
      setToken(d.token)
      setPw('')
    } catch (err) {
      setLockMsg(err instanceof TypeError ? '백엔드에 연결 못 했어. back 서버가 켜져 있나?' : err.message)
    }
  }

  function relock(msg = '') {
    sessionStorage.removeItem('mq1-token')
    setToken('')
    setLockMsg(msg)
  }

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

  // 줄 하나의 OK/★ 표시를 바꾼다 (지금은 화면 state만, 저장은 M4a)
  function updateLine(i, k, patch) {
    setClips((cs) =>
      cs.map((c, ci) => (ci === i ? { ...c, lines: c.lines.map((l, lk) => (lk === k ? { ...l, ...patch } : l)) } : c)),
    )
    if (patch.ok) addThumb(i, k)
  }

  // OK한 줄의 썸네일: 영상이 연결돼 있고 아직 없을 때만 만든다
  async function addThumb(i, k, fromClips = clips) {
    const key = `${i}-${k}`
    const c = fromClips[i]
    const f = c && linked[c.name]
    if (!f || thumbs[key]) return
    const img = await makeThumb(f, toSec(c.lines[k].start))
    if (img) setThumbs((t) => (t[key] ? t : { ...t, [key]: img }))
  }

  // 새로고침 뒤 같은 영상 파일을 다시 고르면 이름(과 크기)으로 클립에 다시 연결한다
  function relink(e) {
    const m = {}
    let hit = 0
    for (const f of e.target.files) {
      const c = clips.find((c) => c.name === f.name)
      if (c && (c.fileSize == null || c.fileSize === f.size)) {
        m[f.name] = f
        hit++
      }
    }
    setLinked((l) => ({ ...l, ...m }))
    setNotice(hit ? `${hit}개 영상을 다시 연결했어.` : '이름이 같은 영상을 못 찾았어. 저장된 클립 이름과 같은 파일이어야 해.')
  }

  // 타임라인: OK한 줄만. 순서를 직접 바꾼 적 없으면 클립 순서·줄 순서대로, 바꿨으면 그 순서대로(새로 OK한 줄은 맨 뒤)
  const timeline = timelineOf(clips, order)

  // from번째 칸을 to번째 자리로 옮긴다 (바뀐 전체 순서를 order에 저장)
  function moveItem(from, to) {
    if (from === to || to < 0 || to >= timeline.length) return
    const keys = timeline.map((x) => x.key)
    const [moved] = keys.splice(from, 1)
    keys.splice(to, 0, moved)
    setOrder(keys)
  }

  // 증표가 아직 서버에서 유효한지 미리 확인(오래 걸리는 영상 줄이기 전에). 서버에 못 닿으면 일단 통과시키고 마지막 단계의 거부에 맡긴다
  async function checkLock() {
    try {
      const res = await fetch(`${API_URL}/api/auth-check`, { headers: { Authorization: `Bearer ${token}` } })
      if (res.status === 401) {
        relock('잠금이 다시 걸렸어(시간이 지났거나 서버가 다시 켜졌어). 비밀번호를 다시 입력해줘.')
        return false
      }
    } catch { /* 서버에 못 닿음 */ }
    return true
  }

  async function start() {
    if (!files.length) return setNotice('먼저 영상 파일을 골라줘.')
    if (!(await checkLock())) return
    const ctrl = new AbortController()
    cancelRef.current = ctrl
    setRunning(true)
    setNotice('')
    setOrder([])
    setThumbs({})
    setBatchId(null)
    setRestored(false)
    setLinked(Object.fromEntries(files.map((f) => [f.name, f])))
    setClips(files.map((f) => ({ name: f.name, fileSize: f.size, shotDate: new Date(f.lastModified).toLocaleDateString('ko-KR'), state: '대기', lines: [] })))

    // 1단계: 한 개씩 순서대로 줄인다. 실패한 클립만 표시하고 계속한다.
    const ready = [] // {i, blob, durationSec}
    let totalSec = 0
    for (let i = 0; i < files.length; i++) {
      if (ctrl.signal.aborted) {
        updateClip(i, { state: '취소됨' })
        continue
      }
      const f = files[i]
      try {
        updateClip(i, { state: '줄이는 중' })
        const { blob, durationSec } = await shrinkVideo(f, {
          signal: ctrl.signal,
          onProgress: (p) => setProgress(`${files.length}개 중 ${i + 1}번째 줄이는 중... ${Math.round(p * 100)}% (${f.name})`),
        })
        if (durationSec > MAX_CLIP_SEC) throw new Error(`클립이 ${MAX_CLIP_SEC / 60}분을 넘어서 건너뛰었어.`)
        if (totalSec + durationSec > MAX_TOTAL_SEC) throw new Error(`묶음 전체 ${MAX_TOTAL_SEC / 60}분을 넘어서 건너뛰었어.`)
        if (blob.size > GROUP_MB * 1048576) throw new Error(`줄인 복사본이 ${GROUP_MB}MB를 넘어서 건너뛰었어.`)
        totalSec += durationSec
        updateClip(i, { state: '줄임 완료, AI 대기', durationSec })
        ready.push({ i, blob, durationSec })
      } catch (err) {
        updateClip(i, { state: '실패', error: err.message })
      }
    }

    // 2단계: 줄인 복사본을 크기 합계 GROUP_MB 이하로 묶어서, 묶음마다 요청 1번(=한도 1회)으로 보낸다.
    const groups = []
    for (const r of ready) {
      const last = groups[groups.length - 1]
      if (last && last.size + r.blob.size <= GROUP_MB * 1048576) {
        last.items.push(r)
        last.size += r.blob.size
      } else groups.push({ items: [r], size: r.blob.size })
    }
    for (let g = 0; g < groups.length; g++) {
      const { items } = groups[g]
      if (ctrl.signal.aborted) {
        items.forEach((r) => updateClip(r.i, { state: '취소됨' }))
        continue
      }
      setProgress(`AI가 읽는 중... 요청 ${g + 1}/${groups.length} (클립 ${items.length}개)`)
      items.forEach((r) => updateClip(r.i, { state: 'AI가 읽는 중' }))
      try {
        const payload = await Promise.all(
          items.map(async (r) => ({ name: files[r.i].name, durationSec: r.durationSec, data: await blobToBase64(r.blob) })),
        )
        const res = await fetch(`${API_URL}/api/preview`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ memo, clips: payload }),
          signal: ctrl.signal,
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) {
          if (res.status === 429) ctrl.abort() // 한도 초과면 남은 요청은 멈춘다
          if (res.status === 401) {
            ctrl.abort() // 증표가 만료됐거나 서버가 다시 켜진 경우: 다시 잠그고 남은 요청 멈춤
            relock('잠금이 다시 걸렸어(시간이 지났거나 서버가 다시 켜졌어). 비밀번호를 다시 입력해줘.')
          }
          throw new Error(data.error || `서버 오류(${res.status})`)
        }
        data.results.forEach((out, k) => {
          if (out.lines) updateClip(items[k].i, { state: '완료', lines: out.lines })
          else updateClip(items[k].i, { state: '실패', error: 'AI가 이 클립의 결과를 안 줬어. 이 클립만 다시 해봐.' })
        })
        setUsage(data.usage)
      } catch (err) {
        items.forEach((r) => updateClip(r.i, { state: '실패', error: err.name === 'AbortError' ? '취소됨' : err.message }))
      }
    }
    setProgress(ctrl.signal.aborted ? '멈췄어.' : '끝!')
    setRunning(false)
    loadUsage()
  }

  const canStart = !(running || !files.length || !token)
  const backendOk = status === '백엔드 연결 OK'

  return (
    <>
      <header className="topbar">
        <div className="topbar-in">
          <h1>
            프리뷰 에디터
            <small>촬영한 영상에서 쓸 장면(OK 컷)을 골라 가편 순서를 만들어요</small>
          </h1>
          <span className={`chip ${backendOk ? '' : 'bad'}`} title={usage ? `AI 모델: ${usage.model}` : ''}>
            <span className="dot" />
            {backendOk ? '서버 연결됨' : status}
            {usage && ` · 오늘 AI ${usage.used}/${usage.limit}회`}
          </span>
          {token && (
            <button type="button" className="chip" onClick={() => relock()}>
              🔓 잠금 풀림 · 다시 잠그기
            </button>
          )}
        </div>
      </header>

      <main className="page">
        {!token && (
          <form onSubmit={unlock} data-testid="lock" className="card lock">
            <h2>🔒 잠겨 있어</h2>
            <p className="hint" style={{ color: 'var(--text)' }}>
              비밀번호를 넣어야 AI 프리뷰를 만들 수 있어. (저장된 작업도 잠금을 풀어야 보여)
            </p>
            <div className="lock-row">
              <input
                type="password"
                value={pw}
                onChange={(e) => setPw(e.target.value)}
                placeholder="비밀번호"
                autoComplete="current-password"
                aria-label="비밀번호"
              />
              <button type="submit" className="btn" disabled={!pw}>잠금 풀기</button>
            </div>
            {lockMsg && <p data-testid="lock-msg" className="err">{lockMsg}</p>}
          </form>
        )}

        <section className="card steps">
          <label className="step">
            <span className="step-label">① 맥락 메모 (선택: 장소·상황·등장인물·이번 영상 목표)</span>
            <textarea value={memo} onChange={(e) => setMemo(e.target.value)} rows={3} disabled={running} />
          </label>
          <div className="memo-row">
            <button type="button" className="btn" data-testid="save-memo" onClick={saveNow} disabled={!token || !loaded || running}>
              저장하기
            </button>
            <span className="hint">
              프리뷰를 만들 때 AI가 이 메모를 참고해. 영상을 고르기 전에도 저장할 수 있어.{saveMsg && ` · ${saveMsg}`}
            </span>
          </div>

          <div className="step">
            <span className="step-label">② 영상 고르기 → 프리뷰 만들기</span>
            <div className="pick-row">
              <input type="file" accept="video/*" multiple onChange={pick} disabled={running} />
              <button className="btn btn-main" onClick={start} disabled={!canStart} title={token ? '' : '먼저 잠금을 풀어줘'}>
                프리뷰 만들기 ({files.length}개)
              </button>
              {running && (
                <button className="btn" onClick={() => cancelRef.current?.abort()}>취소</button>
              )}
            </div>
            <p className="hint" style={{ marginTop: 8 }}>
              영상 원본은 서버에 안 올라가. 브라우저가 작게 줄인 복사본만 AI에 보내. (최대 {MAX_CLIPS}개, 클립당 {MAX_CLIP_SEC / 60}분, 전체 {MAX_TOTAL_SEC / 60}분) 처리 중에는 이 탭을 닫지 마.
            </p>
          </div>

          {notice && <p className="err" style={{ margin: 0 }}>{notice}</p>}
          {progress && <p className="progress">{progress}</p>}
          {restored && (
            <p data-testid="relink" className="hint" style={{ color: 'var(--text)', border: '1px dashed var(--border)', borderRadius: 10, padding: 10 }}>
              저장된 작업을 불러왔어. 영상을 다시 연결하려면 영상이 든 폴더를 골라줘.{' '}
              <button type="button" className="btn" style={{ padding: '4px 12px' }} onClick={() => folderRef.current?.click()}>폴더 선택</button>
              <input ref={folderRef} type="file" webkitdirectory="" multiple onChange={relink} data-testid="relink-folder" style={{ display: 'none' }} />
            </p>
          )}
        </section>

        {clips.length > 0 && (
          <section className="strip">
            <div className="strip-head">
              <h2>타임라인 ({timeline.length}칸)</h2>
              <button type="button" className="btn" data-testid="export-memo" disabled={timeline.length === 0} onClick={() => downloadMemo(timeline)}>
                가편 메모.txt 내려받기
              </button>
            </div>
            {timeline.length === 0 ? (
              <p className="hint">아래 프리뷰에서 OK를 체크하면 여기에 순서대로 붙어. 칸을 끌어서 순서를 바꿀 수 있어.</p>
            ) : (
              <ol data-testid="timeline">
                {timeline.map((x, n) => (
                  <li
                    key={x.key}
                    className={`cell${dragKey && overKey === x.key && dragKey !== x.key ? (timeline.findIndex((t) => t.key === dragKey) < n ? ' drop-after' : ' drop-before') : ''}`}
                    draggable
                    onDragStart={() => setDragKey(x.key)}
                    onDragOver={(e) => {
                      e.preventDefault()
                      if (overKey !== x.key) setOverKey(x.key)
                    }}
                    onDrop={() => {
                      const from = timeline.findIndex((t) => t.key === dragKey)
                      if (from >= 0) moveItem(from, n)
                      setDragKey(null)
                      setOverKey(null)
                    }}
                    onDragEnd={() => {
                      setDragKey(null)
                      setOverKey(null)
                    }}
                    style={{ opacity: dragKey === x.key ? 0.4 : 1 }}
                  >
                    <span className="grip" aria-hidden="true">⠿</span>
                    <b className="no">{n + 1}</b>
                    {thumbs[x.key] && <img src={thumbs[x.key]} alt="" />}
                    <span className="tcode">{x.line.start}~{x.line.end}</span>
                    <span className="what">
                      {x.line.star && <span className="star">★ </span>}
                      {x.line.scene}
                      <span className="src">{x.i + 1}번 {x.clipName}</span>
                    </span>
                    <button type="button" className="mv" aria-label={`${n + 1}번 칸 위로`} disabled={n === 0} onClick={() => moveItem(n, n - 1)}>↑</button>
                    <button type="button" className="mv" aria-label={`${n + 1}번 칸 아래로`} disabled={n === timeline.length - 1} onClick={() => moveItem(n, n + 1)}>↓</button>
                  </li>
                ))}
              </ol>
            )}
          </section>
        )}

        {clips.map((c, i) => (
          <section key={i} className="card">
            <h3 className="clip-title">{i + 1}. {c.name}</h3>
            <p className="meta">
              촬영일 {c.shotDate}
              {c.durationSec != null && ` · 분량 ${tc(c.durationSec)}`} · {c.state}
              {restored && ` · 영상 ${linked[c.name] ? '연결됨' : '연결 안 됨'}`}
            </p>
            {c.error && <p className="err">{c.error}</p>}
            {c.lines.length > 0 && (
              <div className="lines-wrap"><table className="lines">
                <colgroup><col style={{ width: 46 }} /><col style={{ width: 46 }} /><col style={{ width: 110 }} /><col style={{ width: 240 }} /><col style={{ width: 110 }} /><col style={{ width: 200 }} /></colgroup>
                <thead>
                  <tr>
                    <th>OK</th><th>★</th><th>타임코드</th><th>장면 내용</th><th>등장인물</th><th>대사</th>
                  </tr>
                </thead>
                <tbody>
                  {c.lines.map((l, k) => (
                    <tr key={k} className={l.ok ? 'ok' : undefined}>
                      <td>
                        <input type="checkbox" aria-label="OK" checked={!!l.ok} onChange={(e) => updateLine(i, k, { ok: e.target.checked })} />
                      </td>
                      <td>
                        <button
                          type="button"
                          className="starbtn"
                          aria-label="중요 장면 ★"
                          aria-pressed={!!l.star}
                          onClick={() => updateLine(i, k, { star: !l.star })}
                          style={{ color: l.star ? 'var(--star)' : 'var(--muted)' }}
                        >
                          {l.star ? '★' : '☆'}
                        </button>
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>{l.start}~{l.end}</td>
                      <td>{l.scene}</td>
                      <td>{l.people}</td>
                      <td>{l.dialogue}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            )}
          </section>
        ))}
      </main>
    </>
  )
}

export default App
