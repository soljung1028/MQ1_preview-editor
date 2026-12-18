// 영상 파일의 sec초 장면을 작은 JPEG 그림(글자 data URL)으로 만든다. 폭 160px, 영상 원본은 어디에도 안 보낸다.
export function makeThumb(file, sec, width = 160) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const v = document.createElement('video')
    v.muted = true
    v.preload = 'auto'
    const done = (val) => {
      URL.revokeObjectURL(url)
      resolve(val)
    }
    const timer = setTimeout(() => done(null), 15000)
    v.onerror = () => { clearTimeout(timer); done(null) }
    v.onloadedmetadata = () => { v.currentTime = Math.min(Math.max(sec, 0), Math.max(v.duration - 0.1, 0)) }
    v.onseeked = () => {
      try {
        const c = document.createElement('canvas')
        c.width = width
        c.height = Math.round((width * v.videoHeight) / v.videoWidth) || 90
        c.getContext('2d').drawImage(v, 0, 0, c.width, c.height)
        clearTimeout(timer)
        done(c.toDataURL('image/jpeg', 0.6))
      } catch {
        clearTimeout(timer)
        done(null)
      }
    }
    v.src = url
  })
}
