import { FORMULA_SCENARIOS, positionRulePrediction, type PositionDraw } from '@/lib/xsmb-position-rules'
import { formulaPrediction } from '@/lib/xsmb-formulas'
import { clearLegacyMethodMemo, legacyMethodPrediction, type LegacyMethodId } from '@/lib/xsmb-legacy-methods'

export const BACKTEST_FREEZE_DATE = '2026-11-27'
export type BacktestWindow = 'all' | '90' | '30' | 'before-freeze' | 'after-freeze'
export type BacktestPositionMetric = { hits: number; rate: number | null; expectedRate: number | null; pValue: number | 'mẫu nhỏ'; adjustedPValue: number | 'mẫu nhỏ' }
export type BacktestScenarioMetric = {
  scenarioId: string; name: string; n: number
  positions: [BacktestPositionMetric, BacktestPositionMetric, BacktestPositionMetric, BacktestPositionMetric]
  totalHits: number; expectedTotalHits: number; fullHits: number; expectedFullHits: number
}
export type BacktestResult = { freezeDate: string; todayDate: string; tests: number; groups: Record<BacktestWindow, BacktestScenarioMetric[]> }
type EvaluatedDraw = { date: string; candidates: [string[], string[], string[], string[]]; tail: string }
type ScenarioSpec = { id: string; name: string }
const scenarios: ScenarioSpec[] = [...FORMULA_SCENARIOS]

function dateDaysAgo(date: string, days: number) {
  const result = new Date(`${date}T00:00:00.000Z`)
  result.setUTCDate(result.getUTCDate() - days)
  return result.toISOString().slice(0, 10)
}
function normalCdf(value: number) {
  const absolute = Math.abs(value) / Math.sqrt(2)
  const t = 1 / (1 + 0.3275911 * absolute)
  const polynomial = (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t
  const erf = 1 - polynomial * Math.exp(-absolute * absolute)
  return value >= 0 ? (1 + erf) / 2 : (1 - erf) / 2
}
function metricFor(scenario: ScenarioSpec, rows: EvaluatedDraw[], tests: number): BacktestScenarioMetric {
  const n = rows.length
  const hits = [0, 0, 0, 0], expected = [0, 0, 0, 0], variances = [0, 0, 0, 0]
  let fullHits = 0, expectedFullHits = 0
  rows.forEach((row) => {
    let fullMatch = true, fullChance = 1
    row.candidates.forEach((digits, index) => {
      const probability = digits.length / 10
      expected[index] += probability
      variances[index] += probability * (1 - probability)
      if (digits.includes(row.tail[index])) hits[index] += 1
      else fullMatch = false
      fullChance *= probability
    })
    if (fullMatch) fullHits += 1
    expectedFullHits += fullChance
  })
  const positions = hits.map((hit, index) => {
    const variance = variances[index]
    const z = n >= 50 && variance > 0 ? (hit - expected[index] - 0.5) / Math.sqrt(variance) : 0
    const pValue = n >= 50 ? Math.max(0, Math.min(1, 1 - normalCdf(z))) : 'mẫu nhỏ' as const
    return { hits: hit, rate: n ? hit / n : null, expectedRate: n ? expected[index] / n : null, pValue,
      adjustedPValue: typeof pValue === 'number' ? Math.min(1, pValue * tests) : 'mẫu nhỏ' as const }
  }) as BacktestScenarioMetric['positions']
  return { scenarioId: scenario.id, name: scenario.name, n, positions, totalHits: hits.reduce((sum, hit) => sum + hit, 0), expectedTotalHits: expected.reduce((sum, value) => sum + value, 0), fullHits, expectedFullHits }
}

function evaluate(scenario: ScenarioSpec, date: string, prior: PositionDraw[]): EvaluatedDraw['candidates'] | null {
  if (/^c[1-3]$/.test(scenario.id)) {
    const prediction = formulaPrediction(scenario.id, prior.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 10).map((draw) => draw.tail))
    return prediction && /^\d{4}$/.test(prediction) ? [...prediction].map((digit) => [digit]) as EvaluatedDraw['candidates'] : null
  }
  if (/^pp[1-6]$/.test(scenario.id)) {
    const result = legacyMethodPrediction(scenario.id as LegacyMethodId, date, prior)
    return result?.candidates ?? null
  }
  return positionRulePrediction(scenario.id, date, prior)?.candidates ?? null
}

export function calculateBacktest(sourceDraws: PositionDraw[], todayDate: string, freezeDate: string): BacktestResult {
  clearLegacyMethodMemo()
  const draws = sourceDraws.filter((draw) => /^\d{4}$/.test(draw.tail)).sort((a, b) => a.date.localeCompare(b.date))
  const evaluated = new Map<string, EvaluatedDraw[]>()
  for (const scenario of scenarios) evaluated.set(scenario.id, [])
  for (let index = 0; index < draws.length; index += 1) {
    const draw = draws[index]
    const prior = draws.slice(0, index)
    for (const scenario of scenarios) {
      const candidates = evaluate(scenario, draw.date, prior)
      if (candidates) evaluated.get(scenario.id)?.push({ date: draw.date, candidates, tail: draw.tail })
    }
  }
  const tests = scenarios.length * 4
  const cutoff30 = dateDaysAgo(todayDate, 29), cutoff90 = dateDaysAgo(todayDate, 89)
  const windows: Array<[BacktestWindow, (row: EvaluatedDraw) => boolean]> = [
    ['all', () => true], ['30', (row) => row.date >= cutoff30], ['90', (row) => row.date >= cutoff90],
    ['before-freeze', (row) => row.date < freezeDate], ['after-freeze', (row) => row.date >= freezeDate],
  ]
  const groups = Object.fromEntries(windows.map(([window, predicate]) => [window,
    scenarios.map((scenario) => metricFor(scenario, (evaluated.get(scenario.id) ?? []).filter(predicate), tests)),
  ])) as BacktestResult['groups']
  return { freezeDate, todayDate, tests, groups }
}
