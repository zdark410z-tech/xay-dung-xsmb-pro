import type { PositionDraw } from '@/lib/xsmb-position-rules'
import { formulaPrediction } from '@/lib/xsmb-formulas'

export const LEGACY_METHODS = [
  { id: 'pp1', name: 'Tần suất & xác suất theo vị trí', prompt: 'Mỗi vị trí chọn chữ số có tần suất cao nhất trong 10 kỳ gần nhất; hiển thị top 3 và tỷ lệ count/10.' },
  { id: 'pp2', name: 'Chu kỳ nóng, lạnh & bóng lặp', prompt: 'Chọn chữ số xuất hiện ít nhất hai lần có gap/avg cao nhất; hòa thì ưu tiên bóng lặp, sau đó gần đây hơn rồi chữ số nhỏ hơn.' },
  { id: 'pp3', name: 'Xu hướng, chẵn lẻ & lớn nhỏ', prompt: 'Kết hợp lớp chẵn/lẻ, nhỏ/lớn chiếm đa số với xu hướng tăng giảm tại từng vị trí.' },
  { id: 'pp4', name: 'Tần suất toàn bộ giải & đuôi bóng', prompt: 'Đếm chữ số theo vị trí trong toàn bộ giải của 10 kỳ; hòa thì ưu tiên tần suất bóng rồi quy tắc chung.' },
  { id: 'pp5', name: 'Trọng số các phương pháp', prompt: 'Tổng hợp phiếu của c1–c3 và pp1–pp4, trọng số theo độ chính xác ngoài mẫu của 10 kỳ gần nhất.' },
  { id: 'pp6', name: 'Tối ưu 4 lớp & cảnh báo rủi ro', prompt: 'Trung bình bốn lớp điểm chuẩn hóa: tần suất toàn giải, tần suất đuôi ĐB, phiếu trọng số, xu hướng/chu kỳ.' },
] as const

export type LegacyMethodId = (typeof LEGACY_METHODS)[number]['id']
type BaseId = 'c1' | 'c2' | 'c3' | 'pp1' | 'pp2' | 'pp3' | 'pp4'
type CandidateDetails = {
  top?: Array<Array<{ digit: string; count: number; rate: number }>>
  cycle?: Array<{ digit: string; gap: number; average: number; label: string } | null>
  disagreement?: number[]
  warning?: string
}
export type MethodResult = { prediction: string; candidates: [string[], string[], string[], string[]]; details?: CandidateDetails } | null

const memo = new Map<string, MethodResult>()
const weightedVoteMemo = new Map<string, number[][] | null>()
const digits = Array.from({ length: 10 }, (_, index) => String(index))
const methodsById = new Map(LEGACY_METHODS.map((method) => [method.id, method]))

function ordered(draws: PositionDraw[], before: string) {
  return draws.filter((draw) => draw.date < before && /^\d{4}$/.test(draw.tail)).sort((a, b) => a.date.localeCompare(b.date))
}

function countDigits(values: string[]) {
  return digits.map((digit) => values.reduce((count, value) => count + (value === digit ? 1 : 0), 0))
}

function stableOrder(counts: number[], recent: string[]) {
  return digits.map(Number).sort((a, b) => counts[b] - counts[a] || recent.indexOf(String(b)) - recent.indexOf(String(a)) || a - b)
}

function positionCounts(tails: string[], position: number) {
  return countDigits(tails.map((tail) => tail[position]))
}

function chooseTop(counts: number[], recent: string[]) {
  return stableOrder(counts, recent)[0]
}

function basePrediction(id: BaseId, target: string, draws: PositionDraw[]): MethodResult {
  const prior = ordered(draws, target)
  const latestTen = prior.slice(-10)
  if (latestTen.length < 10) return null
  const tails = latestTen.map((draw) => draw.tail)
  if (id === 'c1' || id === 'c2' || id === 'c3') {
    const prediction = formulaPrediction(id, [...tails].reverse())
    return prediction ? { prediction, candidates: [...prediction].map((d) => [d]) as MethodResult extends infer _ ? [string[], string[], string[], string[]] : never } : null
  }

  const recentTail = tails[tails.length - 1]
  const columns = Array.from({ length: 4 }, (_, position) => tails.map((tail) => tail[position]))
  const counts = columns.map((column) => countDigits(column))

  if (id === 'pp1') {
    const selected = counts.map((column, position) => chooseTop(column, columns[position]))
    return {
      prediction: selected.map(String).join(''),
      candidates: selected.map((digit) => [String(digit)]) as [string[], string[], string[], string[]],
      details: { top: counts.map((column, position) => stableOrder(column, columns[position]).slice(0, 3).map((digit) => ({ digit: String(digit), count: column[digit], rate: column[digit] / 10 }))) },
    }
  }

  if (id === 'pp2') {
    const cycle = columns.map((column) => {
      const options = digits.map(Number).map((digit) => {
        const found = column.flatMap((value, index) => Number(value) === digit ? [index] : [])
        if (found.length < 2) return null
        const gap = 9 - found[found.length - 1]
        const distances = found.slice(1).map((index, i) => index - found[i])
        const average = distances.reduce((sum, distance) => sum + distance, 0) / distances.length
        return { digit, gap, average, score: gap / average, mirror: String(digit) === recentTail[columns.indexOf(column)] || String((digit + 5) % 10) === recentTail[columns.indexOf(column)], last: found[found.length - 1] }
      }).filter((item): item is NonNullable<typeof item> => item !== null)
      if (!options.length) return { digit: String(chooseTop(positionCounts(tails, columns.indexOf(column)), column)), gap: 0, average: 0, label: 'tần suất cao nhất' }
      options.sort((a, b) => b.score - a.score || Number(b.mirror) - Number(a.mirror) || b.last - a.last || a.digit - b.digit)
      const winner = options[0]
      return { digit: String(winner.digit), gap: winner.gap, average: winner.average, label: winner.gap > 3 ? 'ngủ sâu' : winner.gap > winner.average ? 'lạnh' : 'nóng' }
    })
    const prediction = cycle.map((item) => String(item.digit)).join('')
    return { prediction, candidates: [...prediction].map((d) => [d]) as [string[], string[], string[], string[]], details: { cycle } }
  }

  if (id === 'pp3') {
    const all = tails.join('')
    const parity = countDigits([...all]).reduce((sum, count, digit) => sum + (digit % 2 === 0 ? count : 0), 0)
    const evenMajority = parity >= 20
    const small = [...all].filter((digit) => Number(digit) <= 4).length
    const smallMajority = small >= 20
    const trend = columns.map((column) => {
      let increases = 0
      let decreases = 0
      for (let index = 1; index < column.length; index += 1) {
        if (Number(column[index]) > Number(column[index - 1])) increases += 1
        if (Number(column[index]) < Number(column[index - 1])) decreases += 1
      }
      const movement = increases - decreases
      return movement >= 3 ? 3 : movement > 0 ? 1 : movement < 0 ? -1 : 0
    })
    const selected = counts.map((column, position) => {
      const allowed = digits.map(Number).filter((digit) => (digit % 2 === 0) === evenMajority && (digit <= 4) === smallMajority)
      const maxCount = Math.max(...allowed.map((digit) => column[digit]))
      return allowed.filter((digit) => column[digit] === maxCount).sort((a, b) => {
        if (trend[position] > 0) return Number(b > Number(recentTail[position])) - Number(a > Number(recentTail[position])) || b - a
        if (trend[position] < 0) return Number(a < Number(recentTail[position])) - Number(b < Number(recentTail[position])) || a - b
        return Math.abs(a - Number(recentTail[position])) - Math.abs(b - Number(recentTail[position])) || a - b
      })[0]
    })
    const prediction = selected.map(String).join('')
    return { prediction, candidates: [...prediction].map((d) => [d]) as [string[], string[], string[], string[]] }
  }

  const allCounts = Array.from({ length: 4 }, () => Array(10).fill(0) as number[])
  const lastSeen = Array.from({ length: 4 }, () => Array(10).fill(-1) as number[])
  latestTen.forEach((draw, drawIndex) => {
    draw.prizes.forEach((prize, prizeIndex) => prize.forEach((value) => {
      if (!/^\d+$/.test(value)) return
      const positions = [value.at(-1), value.length >= 2 ? value.at(-2) : undefined, value.length >= 3 && prizeIndex >= 6 ? value.at(-3) : undefined, value.length >= 4 && prizeIndex >= 5 ? value.at(-4) : undefined]
      positions.forEach((digit, position) => {
        if (digit !== undefined) { allCounts[position][Number(digit)] += 1; lastSeen[position][Number(digit)] = drawIndex }
      })
    }))
  })
  if (id === 'pp4') {
    const prediction = allCounts.map((column, position) => {
      const max = Math.max(...column)
      const tied = digits.map(Number).filter((digit) => column[digit] === max)
      tied.sort((a, b) => column[(b + 5) % 10] - column[(a + 5) % 10] || lastSeen[position][b] - lastSeen[position][a] || a - b)
      return String(tied[0])
    }).join('')
    return { prediction, candidates: [...prediction].map((d) => [d]) as [string[], string[], string[], string[]] }
  }
  return null
}

function normalized(values: number[]) {
  const total = values.reduce((sum, value) => sum + value, 0)
  return total ? values.map((value) => value / total) : values.map(() => 0.1)
}

function getBase(id: BaseId, target: string, draws: PositionDraw[]): MethodResult {
  const key = `${id}:${target}`
  if (!memo.has(key)) memo.set(key, basePrediction(id, target, draws))
  return memo.get(key) ?? null
}

function weightedVotes(target: string, draws: PositionDraw[]) {
  if (weightedVoteMemo.has(target)) return weightedVoteMemo.get(target) ?? null
  const eligible: Array<{ prediction: string; accuracy: number }> = []
  const prior = ordered(draws, target)
  for (const id of ['c1', 'c2', 'c3', 'pp1', 'pp2', 'pp3', 'pp4'] as BaseId[]) {
    let hits = 0
    let total = 0
    for (const actual of prior.slice(-10)) {
      const result = getBase(id, actual.date, draws)
      if (!result) continue
      for (let position = 0; position < 4; position += 1) {
        hits += Number(result.prediction[position] === actual.tail[position])
        total += 1
      }
    }
    if (total) eligible.push({ prediction: getBase(id, target, draws)?.prediction ?? '', accuracy: hits / total })
  }
  if (!eligible.length) {
    weightedVoteMemo.set(target, null)
    return null
  }
  const maximum = Math.max(...eligible.map((item) => item.accuracy))
  const weights = eligible.map((item) => maximum === 0 ? 1 : item.accuracy / maximum)
  const votes = Array.from({ length: 4 }, (_, position) => digits.map(Number).map((digit) => eligible.reduce((sum, item, index) => sum + (Number(item.prediction[position]) === digit ? weights[index] : 0), 0)))
  weightedVoteMemo.set(target, votes)
  return votes
}

export function legacyMethodPrediction(id: LegacyMethodId, target: string, draws: PositionDraw[]): MethodResult {
  const key = `${id}:${target}`
  if (memo.has(key)) return memo.get(key) ?? null
  if (ordered(draws, target).length < 10) { memo.set(key, null); return null }
  if (id !== 'pp5' && id !== 'pp6') {
    const result = basePrediction(id as BaseId, target, draws)
    memo.set(key, result)
    return result
  }
  const pp4 = getBase('pp4', target, draws)
  const pp1 = getBase('pp1', target, draws)
  const pp2 = getBase('pp2', target, draws)
  const pp3 = getBase('pp3', target, draws)
  const votes = weightedVotes(target, draws)
  if (!pp4 || !pp1 || !pp2 || !pp3 || !votes) { memo.set(key, null); return null }
  if (id === 'pp5') {
    const prediction = votes.map((column) => String(column.indexOf(Math.max(...column)))).join('')
    const result = { prediction, candidates: [...prediction].map((digit) => [digit]) as [string[], string[], string[], string[]] }
    memo.set(key, result)
    return result
  }
  const ten = ordered(draws, target).slice(-10)
  const tails = ten.map((draw) => draw.tail)
  const layer1Counts = Array.from({ length: 4 }, (_, position) => {
    const count = Array(10).fill(0) as number[]
    ten.forEach((draw) => draw.prizes.forEach((prize, prizeIndex) => prize.forEach((value) => {
      if (!/^\d+$/.test(value)) return
      const digit = [value.at(-1), value.length >= 2 ? value.at(-2) : undefined, value.length >= 3 && prizeIndex >= 6 ? value.at(-3) : undefined, value.length >= 4 && prizeIndex >= 5 ? value.at(-4) : undefined][position]
      if (digit !== undefined) count[Number(digit)] += 1
    })))
    return count
  })
  const layer2Counts = Array.from({ length: 4 }, (_, position) => positionCounts(tails, position))
  const layer3 = votes
  const layer4 = Array.from({ length: 4 }, (_, position) => {
    const score = Array(10).fill(0) as number[]
    for (const result of [pp2, pp3]) score[Number(result.prediction[position])] += 0.5
    return score
  })
  const layers = Array.from({ length: 4 }, (_, layer) => [layer1Counts, layer2Counts, layer3, layer4][layer].map(normalized))
  const scores = Array.from({ length: 4 }, (_, position) => digits.map(Number).map((digit) => layers.reduce((sum, current) => sum + current[position][digit] / 4, 0)))
  const prediction = scores.map((column) => String(column.indexOf(Math.max(...column)))).join('')
  const disagreement = Array.from({ length: 4 }, (_, position) => layers.reduce((sum, layer) => sum + Number(String(layer[position].indexOf(Math.max(...layer[position]))) !== prediction[position]), 0))
  const result = { prediction, candidates: [...prediction].map((digit) => [digit]) as [string[], string[], string[], string[]], details: { disagreement, warning: 'Điểm là heuristic, không phải xác suất; kết quả xổ số mang tính ngẫu nhiên' } }
  memo.set(key, result)
  return result
}

export function clearLegacyMethodMemo() {
  memo.clear()
  weightedVoteMemo.clear()
}
export function getLegacyMethodName(id: string) { return methodsById.get(id as LegacyMethodId)?.name }
