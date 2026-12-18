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

const LINE = {
  type: 'OBJECT',
  properties: {
    start: { type: 'STRING', description: '구간 시작 타임코드 MM:SS' },
    end: { type: 'STRING', description: '구간 끝 타임코드 MM:SS' },
    scene: { type: 'STRING', description: '장면 내용 한두 문장' },
    people: { type: 'STRING', description: '등장인물(없으면 빈 문자열)' },
    dialogue: { type: 'STRING', description: '들리는 대사(없으면 빈 문자열)' },
  },
  required: ['start', 'end', 'scene', 'people', 'dialogue'],
}
// 클립마다 하나씩, clip은 "클립 N"의 N(1부터)
const SCHEMA = {
  type: 'ARRAY',
  items: {
    type: 'OBJECT',
    properties: { clip: { type: 'INTEGER' }, lines: { type: 'ARRAY', items: LINE } },
    required: ['clip', 'lines'],
  },
}

function buildPrompt(memo, clips) {
  return [
    '너는 영상 촬영 클립의 "프리뷰"를 쓰는 편집 보조야.',
    `영상 ${clips.length}개가 "클립 1"부터 순서대로 온다. 클립마다 따로, 장면이 바뀌는 지점 기준으로 구간을 나누고 구간마다 타임코드(MM:SS, 그 클립 안의 시간), 장면 내용, 등장인물, 대사를 줘.`,
    '결과는 JSON 배열: 클립마다 {clip: 클립 번호, lines: [구간들]} 하나씩.',
    '규칙: 구간은 시간 순서, 서로 겹치지 않게. 보이지 않거나 안 들리는 건 지어내지 말고 빈 문자열로. 장면 내용은 짧고 담백하게.',
    clips.map((c, i) => `클립 ${i + 1} 길이: 약 ${Math.round(c.durationSec)}초 (타임코드가 이 길이를 넘지 않게)`).join('\n'),
    memo ? `촬영 맥락 메모(참고용):\n${memo}` : '맥락 메모는 없음.',
  ].join('\n')
}

function send(key, clips, memo) {
  return fetch(`${ENDPOINT}/${modelName()}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{
        parts: [
          ...clips.flatMap((c, i) => [
            { text: `클립 ${i + 1}` },
            { inline_data: { mime_type: c.mimeType, data: c.buffer.toString('base64') } },
          ]),
          { text: buildPrompt(memo, clips) },
        ],
      }],
      generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA },
    }),
  })
}

// clips: [{ name, buffer, mimeType, durationSec }] — 한 번의 요청(=한도 1회)에 여러 클립을 담는다.
export async function makePreview({ clips, memo }) {
  const key = process.env.GEMINI_API_KEY
  if (!key) throw new AiError(500, 'GEMINI_API_KEY가 없어. back/.env에 키를 넣어줘.')

  const usage = getUsage()
  if (usage.remaining <= 0) {
    throw new AiError(429, `오늘 호출 한도(${usage.limit}회)를 다 썼어. 내일 다시 하거나 모델을 바꿔줘.`, { usage })
  }

  // 503(Gemini가 붐빔)은 잠깐 뒤 한 번만 자동으로 다시 시도한다. 시도마다 호출 횟수에 센다(보수적).
  let res
  for (let attempt = 0; attempt < 2; attempt++) {
    addUsage()
    res = await send(key, clips, memo)
    if (res.status !== 503) break
    await new Promise((ok) => setTimeout(ok, 8000))
  }
  if (res.status === 429) {
    const retry = res.headers.get('retry-after')
    throw new AiError(429, 'Gemini가 "너무 많이 불렀다(429)"고 해. 잠시(1분쯤) 뒤에 다시 해줘. 하루 한도를 넘었을 수도 있어.', {
      retryAfterSec: retry ? Number(retry) : 60,
    })
  }
  if (res.status === 503) {
    throw new AiError(503, 'Gemini가 지금 붐빈대(503). 잠깐 쉬었다가 다시 눌러줘. (자동으로 한 번 더 시도했는데도 안 됐어)')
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
    const arr = JSON.parse(text)
    if (!Array.isArray(arr)) throw new Error('not array')
    // 클립 번호로 결과를 짝짓는다. 빠진 클립은 lines가 null.
    const results = clips.map((_, i) => {
      const hit = arr.find((r) => Number(r.clip) === i + 1)
      return { index: i, lines: Array.isArray(hit?.lines) ? hit.lines : null }
    })
    return { results, usage: getUsage(), usageMeta: data.usageMetadata || null }
  } catch {
    throw new AiError(502, 'Gemini 답을 표로 읽지 못했어. 다시 해봐.')
  }
}
