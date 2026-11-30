import { timingSafeEqual } from 'node:crypto'
import { and, asc, eq, inArray } from 'drizzle-orm'
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { xsmbDraws, xsmbPredictions } from '@/lib/db/schema'
import { formulaPrediction } from '@/lib/xsmb-formulas'
import { clearLegacyMethodMemo, legacyMethodPrediction } from '@/lib/xsmb-legacy-methods'
import { FORMULA_SCENARIOS, positionRulePrediction, type PositionDraw } from '@/lib/xsmb-position-rules'
import { XSMB_USER_SCOPE } from '@/lib/xsmb-source'

export const maxDuration = 60
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const MAX_RUN_MS = 45_000
const PRIOR_DRAW_LIMIT = 200
const SCENARIO_IDS = FORMULA_SCENARIOS.map(({ id }) => id)

function isAuthorized(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  const authorization = request.headers.get('authorization')
  if (!secret || !authorization?.startsWith('Bearer ')) return false

  const actual = Buffer.from(authorization.slice('Bearer '.length))
  const expected = Buffer.from(secret)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

function dateOffset(date: string, offset: number) {
  const value = new Date(`${date}T00:00:00.000Z`)
  value.setUTCDate(value.getUTCDate() + offset)
  return value.toISOString().slice(0, 10)
}

function predict(scenarioId: string, targetDate: string, priorDraws: PositionDraw[]) {
  if (/^kb(?:[7-9]|1[0-3])$/.test(scenarioId) && !priorDraws.some((draw) => draw.date === dateOffset(targetDate, -1))) return null
  if (scenarioId === 'kb11' && !priorDraws.some((draw) => draw.date === dateOffset(targetDate, -2))) return null
  if (/^c[1-3]$/.test(scenarioId)) {
    const tails = priorDraws.filter((draw) => /^\d{4}$/.test(draw.tail)).slice(-10).map(({ tail }) => tail)
    return tails.length === 10 ? formulaPrediction(scenarioId, tails) : null
  }
  if (/^pp[1-6]$/.test(scenarioId)) {
    return legacyMethodPrediction(scenarioId as 'pp1' | 'pp2' | 'pp3' | 'pp4' | 'pp5' | 'pp6', targetDate, priorDraws)?.prediction ?? null
  }
  return positionRulePrediction(scenarioId, targetDate, priorDraws)?.prediction ?? null
}

export async function GET(request: NextRequest) {
  if (!process.env.CRON_SECRET) {
    return NextResponse.json({ error: 'Cron secret is not configured.', inserted: 0, skipped: 0, processedDays: 0, remainingDays: 0, done: false }, { status: 503 })
  }
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized.', inserted: 0, skipped: 0, processedDays: 0, remainingDays: 0, done: false }, { status: 401 })
  }

  const result = { inserted: 0, skipped: 0, processedDays: 0, remainingDays: 0, done: false }
  const startedAt = Date.now()
  clearLegacyMethodMemo()

  try {
    const [drawRows, predictionRows] = await Promise.all([
      db.select({ date: xsmbDraws.drawDate, tail: xsmbDraws.tail, prizes: xsmbDraws.prizes })
        .from(xsmbDraws)
        .where(eq(xsmbDraws.userId, XSMB_USER_SCOPE))
        .orderBy(asc(xsmbDraws.drawDate)),
      db.select({ targetDate: xsmbPredictions.targetDate, scenarioId: xsmbPredictions.scenarioId })
        .from(xsmbPredictions)
        .where(and(eq(xsmbPredictions.userId, XSMB_USER_SCOPE), inArray(xsmbPredictions.scenarioId, SCENARIO_IDS))),
    ])

    const existingByDate = new Map<string, Set<string>>()
    for (const row of predictionRows) {
      const scenarioIds = existingByDate.get(row.targetDate) ?? new Set<string>()
      scenarioIds.add(row.scenarioId)
      existingByDate.set(row.targetDate, scenarioIds)
    }

    const eligibleDays: Array<{ draw: (typeof drawRows)[number]; index: number }> = []
    let priorDrawCount = 0
    drawRows.forEach((draw, index) => {
      if (priorDrawCount >= 10) eligibleDays.push({ draw, index })
      if (/^\d{4}$/.test(draw.tail)) priorDrawCount += 1
    })
    eligibleDays.reverse()
    result.remainingDays = eligibleDays.length

    for (let dayIndex = 0; dayIndex < eligibleDays.length; dayIndex += 1) {
      if (Date.now() - startedAt >= MAX_RUN_MS) break

      const { draw, index } = eligibleDays[dayIndex]
      const existing = existingByDate.get(draw.date) ?? new Set<string>()
      const missingScenarios = FORMULA_SCENARIOS.filter(({ id }) => !existing.has(id))
      if (missingScenarios.length === 0) {
        result.skipped += FORMULA_SCENARIOS.length
        result.processedDays += 1
        result.remainingDays -= 1
        continue
      }

      const priorDraws = drawRows
        .slice(Math.max(0, index - PRIOR_DRAW_LIMIT), index)
        .filter((prior) => prior.date < draw.date)
        .map(({ date, tail, prizes }) => ({ date, tail, prizes }))
      const inserts: Array<typeof xsmbPredictions.$inferInsert> = []

      for (const scenario of missingScenarios) {
        const prediction = predict(scenario.id, draw.date, priorDraws)
        if (!prediction || !/^\d{4}$/.test(prediction)) {
          result.skipped += 1
          continue
        }
        inserts.push({
          userId: XSMB_USER_SCOPE,
          targetDate: draw.date,
          scenarioId: scenario.id,
          scenarioName: scenario.name,
          provider: 'formula',
          modelId: 'backfill',
          promptSnapshot: scenario.prompt,
          prediction,
        })
      }

      result.skipped += FORMULA_SCENARIOS.length - missingScenarios.length
      if (inserts.length) {
        const saved = await db.insert(xsmbPredictions)
          .values(inserts)
          .onConflictDoNothing({ target: [xsmbPredictions.userId, xsmbPredictions.targetDate, xsmbPredictions.scenarioId] })
          .returning({ scenarioId: xsmbPredictions.scenarioId })
        result.inserted += saved.length
        result.skipped += inserts.length - saved.length
        const savedIds = existingByDate.get(draw.date) ?? new Set<string>()
        saved.forEach(({ scenarioId }) => savedIds.add(scenarioId))
        existingByDate.set(draw.date, savedIds)
      }

      result.processedDays += 1
      result.remainingDays -= 1
    }

    result.done = result.remainingDays === 0
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    console.error('[backfill-predictions] run failed', {
      name: error instanceof Error ? error.name : 'UnknownError',
      message: error instanceof Error ? error.message : 'unknown',
    })
    result.remainingDays = Math.max(result.remainingDays, 0)
    return NextResponse.json({ ...result, done: false, error: 'Không thể nạp dự đoán công thức từ lịch sử.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } })
  }
}
