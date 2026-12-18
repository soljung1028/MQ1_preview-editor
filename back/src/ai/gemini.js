// AI(Gemini) 호출은 이 폴더(back/src/ai/) 한 곳에만 둔다. 모델을 바꾸려면 .env의 GEMINI_MODEL만 고친다.
import { addUsage, getUsage, modelName } from './usage.js'

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models'

export class AiError extends Error {
  constructor(status, message, extra = {}) {
    super(message)
    this.status = status
    Object.assign(this, extra)
  }
}

const SCHEMA = {
  type: 'ARRAY',
  items: {
    type: 'OBJECT',
    properties: {
      start: { type: 'STRING', description: '구간 시작 타임코드 MM:SS' },
      end: { type: 'STRING', description: '구간 끝 타임코드 MM:SS' },
      scene: { type: 'STRING', description: '장면 내용 한두 문장' },
      people: { type: 'STRING', description: '등장인물(없으면 빈 문자열)' },
      dialogue: { type: 'STRING', description: '들리는 대사(없으면 빈 문자열)' },
    },
    required: ['start', 'end', 'scene', 'people', 'dialogue'],
  },
}

function buildPrompt(memo, durationSec) {
  return [
    '너는 영상 촬영 클립의 "프리뷰"를 쓰는 편집 보조야.',
    '이 영상을 장면이 바뀌는 지점 기준으로 구간으로 나누고, 구간마다 타임코드(MM:SS), 장면 내용, 등장인물, 대사를 JSON 배열로 줘.',
    '규칙: 구간은 시간 순서, 서로 겹치지 않게. 보이지 않거나 안 들리는 건 지어내지 말고 빈 문자열로. 장면 내용은 짧고 담백하게.',
    durationSec ? `이 클립의 길이는 약 ${Math.round(durationSec)}초야. 타임코드가 이 길이를 넘지 않게 해.` : '',
    memo ? `촬영 맥락 메모(참고용):\n${memo}` : '맥락 메모는 없음.',
  ].filter(Boolean).join('\n')
}

export async function makePreview({ videoBuffer, mimeType, memo, durationSec }) {
  const key = process.env.GEMINI_API_KEY
  if (!key) throw new AiError(500, 'GEMINI_API_KEY가 없어. back/.env에 키를 넣어줘.')

  const usage = getUsage()
  if (usage.remaining <= 0) {
    throw new AiError(429, `오늘 호출 한도(${usage.limit}회)를 다 썼어. 내일 다시 하거나 모델을 바꿔줘.`, { usage })
  }

  addUsage()
  const res = await fetch(`${ENDPOINT}/${modelName()}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{
        parts: [
          { inline_data: { mime_type: mimeType, data: videoBuffer.toString('base64') } },
          { text: buildPrompt(memo, durationSec) },
        ],
      }],
      generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA },
    }),
  })

  if (res.status === 429) {
    const retry = res.headers.get('retry-after')
    throw new AiError(429, 'Gemini가 "너무 많이 불렀다(429)"고 해. 잠시(1분쯤) 뒤에 다시 해줘. 하루 한도를 넘었을 수도 있어.', {
      retryAfterSec: retry ? Number(retry) : 60,
    })
  }
  if (!res.ok) {
    const body = await res.text()
    // 키가 응답에 섞이지 않도록 앞부분만 돌려준다.
    throw new AiError(502, `Gemini 오류(${res.status}): ${body.slice(0, 300)}`)
  }

  const data = await res.json()
  const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('')
  if (!text) throw new AiError(502, 'Gemini가 빈 답을 줬어. 다시 해봐.')
  try {
    const lines = JSON.parse(text)
    if (!Array.isArray(lines)) throw new Error('not array')
    return { lines, usage: getUsage(), usageMeta: data.usageMetadata || null }
  } catch {
    throw new AiError(502, 'Gemini 답을 표로 읽지 못했어. 다시 해봐.')
  }
}
