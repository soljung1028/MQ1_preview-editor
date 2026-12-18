// 영상 파일의 sec초 장면을 작은 JPEG 그림(글자 data URL)으로 만든다. 폭 160px, 영상 원본은 어디에도 안 보낸다.
// 이동(seek) 직후엔 화면이 아직 안 그려져 까만 그림이 나올 수 있어서, 그림이 준비될 때까지 기다리고
// 그래도 까맣다면 조금씩 뒤로 옮겨 다시 시도한다(최대 4번).
const isBlack = (ctx, w, h) => {
  const d = ctx.getImageData(0, 0, w, h).data
  let sum = 0
  for (let i = 0; i < d.length; i += 4 * 16) sum += d[i] + d[i + 1] + d[i + 2]
  return sum / (d.length / 64) < 12 // 평균 밝기가 아주 낮으면 까만 그림으로 본다
}

export function makeThumb(file, sec, width = 160) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const v = document.createElement('video')
    v.muted = true
    v.preload = 'auto'
    v.playsInline = true
    let tries = 0
    let last = null
    const done = (val) => {
      clearTimeout(timer)
      v.removeAttribute('src')
      URL.revokeObjectURL(url)
      resolve(val)
    }
    const timer = setTimeout(() => done(last), 20000)
    const frameReady = () =>
      new Promise((ok) => {
        if (v.requestVideoFrameCallback) {
          v.requestVideoFrameCallback(() => ok())
          v.play().then(() => v.pause()).catch(() => ok()) // 한 프레임 그리게 잠깐 재생
          setTimeout(ok, 800)
        } else setTimeout(ok, 300)
      })
    const seek = (t) => {
      v.currentTime = Math.min(Math.max(t, 0), Math.max((v.duration || 0) - 0.1, 0))
    }
    v.onerror = () => done(last)
    v.onloadedmetadata = () => seek(sec)
    v.onseeked = async () => {
      await frameReady()
      try {
        const c = document.createElement('canvas')
        c.width = width
        c.height = Math.round((width * v.videoHeight) / v.videoWidth) || 90
        const ctx = c.getContext('2d', { willReadFrequently: true })
        ctx.drawImage(v, 0, 0, c.width, c.height)
        last = c.toDataURL('image/jpeg', 0.6)
        if (isBlack(ctx, c.width, c.height) && tries < 4) {
          tries++
          seek(sec + tries * 0.4) // 까만 그림이면 조금 뒤 장면으로 다시
          return
        }
        done(last)
      } catch {
        done(last)
      }
    }
    v.src = url
  })
}
