import { useEffect, useState } from 'react'

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3001'

function App() {
  const [status, setStatus] = useState('백엔드 확인 중...')

  useEffect(() => {
    fetch(`${API_URL}/health`)
      .then((res) => res.json())
      .then((data) => setStatus(data.ok ? '백엔드 연결 OK' : '백엔드 응답 이상'))
      .catch(() => setStatus('백엔드에 연결 못 함 (back 서버가 켜져 있나?)'))
  }, [])

  return (
    <main>
      <h1>프리뷰 에디터</h1>
      <p>{status}</p>
    </main>
  )
}

export default App
