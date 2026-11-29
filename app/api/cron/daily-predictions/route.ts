import { timingSafeEqual } from 'node:crypto'
import { and, desc, eq, inArray, lt } from 'drizzle-orm'
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { xsmbDraws, xsmbPredictions } from '@/lib/db/schema'
import { formulaPrediction } from '@/lib/xsmb-formulas'
import { legacyMethodPrediction } from '@/lib/xsmb-legacy-methods'
import { FORMULA_SCENARIOS, positionRulePrediction } from '@/lib/xsmb-position-rules'
import { syncRecentDraws, XSMB_USER_SCOPE } from '@/lib/xsmb-source'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 90

function isAuthorized(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  const authorization = request.headers.get('authorization')
  if (!secret || !authorization?.startsWith('Bearer ')) return false
  const actual = Buffer.from(authorization.slice('Bearer '.length)), expected = Buffer.from(secret)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}
function getVietnamDate() {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date())
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day}`
}
type CronResult = {
  saved: Array<{ scenarioId: string; provider: 'formula'; prediction: string }>
  skipped: Array<{ scenarioId: string; reason: 'already_exists' | 'insufficient_history' }>
  failures: Array<{ scenarioId: string; provider: 'system'; message: string }>
}

async function saveDailyPredictions(targetDate: string, result: CronResult) {
  const allScenarios = FORMULA_SCENARIOS
  const scenarioIds = allScenarios.map((scenario) => scenario.id)
  const priorDraws = await db.select({ date: xsmbDraws.drawDate, tail: xsmbDraws.tail, prizes: xsmbDraws.prizes }).from(xsmbDraws)
    .where(and(eq(xsmbDraws.userId, XSMB_USER_SCOPE), lt(xsmbDraws.drawDate, targetDate))).orderBy(desc(xsmbDraws.drawDate)).limit(200)
  const existing = await db.select({ scenarioId: xsmbPredictions.scenarioId }).from(xsmbPredictions).where(and(eq(xsmbPredictions.userId, XSMB_USER_SCOPE), eq(xsmbPredictions.targetDate, targetDate), inArray(xsmbPredictions.scenarioId, scenarioIds)))
  const existingIds = new Set(existing.map(({ scenarioId }) => scenarioId))
  const tails = priorDraws.filter(({ tail }) => /^\d{4}$/.test(tail)).slice(0, 10).map(({ tail }) => tail)

  for (const scenario of allScenarios) {
    if (existingIds.has(scenario.id)) { result.skipped.push({ scenarioId: scenario.id, reason: 'already_exists' }); continue }
    let prediction: string | null = null
    if (/^c[1-3]$/.test(scenario.id)) prediction = formulaPrediction(scenario.id, tails)
    else if (/^pp[1-6]$/.test(scenario.id)) prediction = legacyMethodPrediction(scenario.id as 'pp1' | 'pp2' | 'pp3' | 'pp4' | 'pp5' | 'pp6', targetDate, priorDraws)?.prediction ?? null
    else prediction = positionRulePrediction(scenario.id, targetDate, priorDraws)?.prediction ?? null
    if (!prediction) { result.skipped.push({ scenarioId: scenario.id, reason: 'insufficient_history' }); continue }
    try {
      const [saved] = await db.insert(xsmbPredictions).values({ userId: XSMB_USER_SCOPE, targetDate, scenarioId: scenario.id, scenarioName: scenario.name, provider: 'formula', modelId: null, promptSnapshot: scenario.prompt, prediction })
        .onConflictDoNothing({ target: [xsmbPredictions.userId, xsmbPredictions.targetDate, xsmbPredictions.scenarioId] }).returning({ prediction: xsmbPredictions.prediction })
      result.saved.push({ scenarioId: scenario.id, provider: 'formula', prediction: saved?.prediction ?? prediction })
    } catch (error) {
      console.error('[daily-predictions] formula persistence failed', { scenarioId: scenario.id, targetDate, message: error instanceof Error ? error.message : 'unknown' })
      result.failures.push({ scenarioId: scenario.id, provider: 'system', message: 'Không thể lưu dự đoán công thức.' })
    }
  }
}

export async function GET(request: NextRequest) {
  if (!process.env.CRON_SECRET) return NextResponse.json({ error: 'Cron secret is not configured.', saved: [], skipped: [], failures: [] }, { status: 503 })
  if (!isAuthorized(request)) return NextResponse.json({ error: 'Unauthorized.', saved: [], skipped: [], failures: [] }, { status: 401 })
  const result: CronResult = { saved: [], skipped: [], failures: [] }
  const targetDate = getVietnamDate()
  try {
    const sync = await syncRecentDraws()
    await saveDailyPredictions(targetDate, result)
    return NextResponse.json({ status: result.failures.length ? 'partial' : 'completed', targetDate, syncedDraws: sync.count, syncError: sync.syncError, ...result }, { status: result.failures.length ? 502 : 200, headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    console.error('[daily-predictions] cron failed', { name: error instanceof Error ? error.name : 'UnknownError', message: error instanceof Error ? error.message : 'unknown' })
    result.failures.push({ scenarioId: 'cron', provider: 'system', message: 'Không thể chạy dự đoán tự động. Vui lòng thử lại sau.' })
    return NextResponse.json({ status: 'failed', targetDate, ...result }, { status: 503, headers: { 'Cache-Control': 'no-store' } })
  }
}
