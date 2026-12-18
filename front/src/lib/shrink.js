// 영상 한 개를 "재생하면서 녹화"해서 작은 webm 복사본으로 줄인다. (원본은 서버로 안 간다)
// 시험에서 얻은 규칙: 영상마다 새 video·canvas 요소 / 캔버스 타이머는 Worker / 처리 중 소리 0
export async function shrinkVideo(file, { onProgress, signal } = {}) {
  const v = document.createElement('video')
  const c = document.createElement('canvas')
  v.playsInline = true
  v.volume = 0
  const url = URL.createObjectURL(file)
  let worker = null
  let rec = null
  try {
    v.src = url
    await new Promise((ok, no) => {
      v.onloadedmetadata = ok
      v.onerror = () => no(new Error('영상을 열 수 없어. 이 브라우저가 못 읽는 형식일 수 있어.'))
    })
    const durationSec = v.duration
    if (!isFinite(durationSec) || !v.videoWidth) throw new Error('영상 정보를 못 읽었어.')
    const W = 640
    const H = Math.round((v.videoHeight * W) / v.videoWidth / 2) * 2
    c.width = W
    c.height = H
    const g = c.getContext('2d')
    const cs = c.captureStream(5)
    v.captureStream().getAudioTracks().forEach((t) => cs.addTrack(t))
    const mime = ['video/webm;codecs=vp9,opus', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m))
    rec = new MediaRecorder(cs, { mimeType: mime, videoBitsPerSecond: 500000, audioBitsPerSecond: 64000 })
    const parts = []
    rec.ondataavailable = (e) => parts.push(e.data)
    const stopped = new Promise((ok) => (rec.onstop = ok))
    worker = new Worker(
      URL.createObjectURL(new Blob(['setInterval(()=>postMessage(1),200)'], { type: 'text/javascript' })),
    )
    worker.onmessage = () => {
      if (v.ended || v.paused) return
      g.drawImage(v, 0, 0, W, H)
      onProgress?.(v.currentTime / durationSec)
    }
    const ended = new Promise((ok, no) => {
      v.onended = ok
      signal?.addEventListener('abort', () => no(new Error('취소됨')))
    })
    rec.start(1000)
    await v.play()
    await ended
    rec.stop()
    await stopped
    const blob = new Blob(parts, { type: mime })
    if (blob.size < 1000) throw new Error('줄인 복사본이 비었어(녹화 실패).')
    return { blob, durationSec }
  } finally {
    if (rec && rec.state !== 'inactive') rec.stop()
    worker?.terminate()
    v.pause()
    URL.revokeObjectURL(url)
    v.removeAttribute('src')
    v.load()
  }
}
