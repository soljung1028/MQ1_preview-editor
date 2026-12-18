// Gemini 호출 횟수 기록. 하루(미국 태평양시 기준, Gemini 한도가 리셋되는 시각) 단위로 센다.
import fs from 'node:fs'
import path from 'node:path'

const FILE = path.resolve(import.meta.dirname, '../../data/usage.json')

function today() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date())
}

function read() {
  try {
    const d = JSON.parse(fs.readFileSync(FILE, 'utf8'))
    return d.date === today() ? d : { date: today(), count: 0 }
  } catch {
    return { date: today(), count: 0 }
  }
}

export function getUsage() {
  const limit = Number(process.env.GEMINI_DAILY_LIMIT) || 500
  const { date, count } = read()
  return { date, used: count, limit, remaining: Math.max(0, limit - count), model: modelName() }
}

// 호출을 보내기 전에 센다(실패 요청도 한도에 셀 수 있어서 넉넉하게 센다. 미확인).
export function addUsage() {
  const d = read()
  d.count += 1
  fs.mkdirSync(path.dirname(FILE), { recursive: true })
  fs.writeFileSync(FILE, JSON.stringify(d))
}

export function modelName() {
  return process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite'
}
