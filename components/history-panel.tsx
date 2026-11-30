import { Fragment, useState } from 'react'
import { BarChart3, ChevronDown } from 'lucide-react'
import type { BacktestResult, BacktestWindow } from '@/lib/xsmb-backtest'
import type { Scenario, XsmbDraw } from '@/lib/xsmb-types'

type Props = {
  draws: XsmbDraw[]
  scenarios: Scenario[]
  loading: boolean
  syncing: boolean
  syncedAt: string | null
  syncError: string | null
  loadError?: string
  backtest?: BacktestResult
  backtestLoading: boolean
  backtestError?: string
  onSync: () => void
}

function formatDate(date: string) {
  const [year, month, day] = date.split('-')
  return year && month && day ? `${day}/${month}/${year}` : date
}

function getVietnamDateKey() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day}`
}

function dateDaysAgo(date: string, days: number) {
  const cutoff = new Date(`${date}T00:00:00.000Z`)
  cutoff.setUTCDate(cutoff.getUTCDate() - days)
  return cutoff.toISOString().slice(0, 10)
}

function accuracy(scenarioId: string, draws: XsmbDraw[], days: number, today: string) {
  const cutoff = dateDaysAgo(today, days)
  const comparable = draws.filter(
    (draw) => draw.date >= cutoff && /^\d{4}$/.test(draw.tail) && /^\d{4}$/.test(draw.predictions[scenarioId] ?? ''),
  )
  const positionHits = [0, 0, 0, 0]
  for (const draw of comparable) {
    const prediction = draw.predictions[scenarioId]
    for (let position = 0; position < 4; position += 1) {
      if (prediction[position] === draw.tail[position]) positionHits[position] += 1
    }
  }
  const hit = positionHits.reduce((sum, count) => sum + count, 0)
  const sampleCount = comparable.length
  const total = sampleCount * 4
  const formatPercent = (value: number) => value.toFixed(1).replace('.', ',')
  return {
    hit,
    total,
    sampleCount,
    percent: total ? formatPercent((hit / total) * 100) : '—',
    positionHits,
    positionPercents: positionHits.map((count) => sampleCount ? formatPercent((count / sampleCount) * 100) : '—'),
  }
}

function providerLabel(provider: Scenario['provider']) {
  return provider === 'formula' ? 'Code thuần' : 'AI cũ'
}

const BACKTEST_WINDOWS: Array<{ value: BacktestWindow; label: string }> = [
  { value: 'all', label: 'Tất cả' },
  { value: '90', label: '90 ngày gần nhất' },
  { value: '30', label: '30 ngày gần nhất' },
  { value: 'before-freeze', label: 'Trước 27/11' },
  { value: 'after-freeze', label: 'Từ 27/11 (ngoài mẫu)' },
]

const POSITION_LABELS = ['Nghìn', 'Trăm', 'Chục', 'Đơn vị']

function formatPercent(value: number | null) {
  return value === null ? '—' : `${(value * 100).toFixed(1).replace('.', ',')}%`
}

function automaticBacktestComment(backtest: BacktestResult | undefined) {
  if (!backtest) return 'Đang chờ dữ liệu backtest để tạo nhận xét bằng quy tắc code.'
  const observations = backtest.groups.all.flatMap((scenario) => scenario.positions.map((position, index) => ({ scenario, position, index })))
  const best = observations.filter(({ scenario, position }) => scenario.n > 0 && position.rate !== null && position.expectedRate !== null && position.rate > position.expectedRate)
    .sort((left, right) => ((right.position.rate ?? 0) - (right.position.expectedRate ?? 0)) - ((left.position.rate ?? 0) - (left.position.expectedRate ?? 0)))[0]
  if (!best) return 'Chưa có vị trí vượt mức ngẫu nhiên kỳ vọng trong dữ liệu đã kiểm chứng. Lịch sử không dự đoán được kết quả tiếp theo.'
  const rate = formatPercent(best.position.rate)
  const expected = formatPercent(best.position.expectedRate)
  return `${best.scenario.name} có tỷ lệ ${POSITION_LABELS[best.index]} ${rate}, so với mức ngẫu nhiên kỳ vọng ${expected} trên ${best.scenario.n} kỳ. Đây chỉ là mô tả dữ liệu quá khứ, không phải dự báo.`
}

const FINAL_SUMMARY_IDS = new Set(['c1', 'c2', 'c3', 'pp1', 'pp2', 'pp3', 'pp4', 'pp5', 'pp6', 'kb7', 'kb8', 'kb9', 'kb10'])

function summarizePredictions(predictions: Record<string, string>, predictionMeta: XsmbDraw['predictionMeta']) {
  const values = Object.entries(predictions).filter(([id, value]) => FINAL_SUMMARY_IDS.has(id) && predictionMeta[id]?.modelId !== 'backfill' && /^\d{4}$/.test(value)).map(([, value]) => value)
  if (!values.length) return null

  const digits = Array.from({ length: 4 }, (_, index) => {
    const counts = new Map<string, number>()
    for (const value of values) counts.set(value[index], (counts.get(value[index]) ?? 0) + 1)
    return [...counts.entries()].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))[0]
  })
  const prediction = digits.map(([digit]) => digit).join('')
  const supportedPositions = digits.reduce((total, [, count]) => total + count, 0)
  return { prediction, agreement: Math.round((supportedPositions / (values.length * 4)) * 100), count: values.length }
}

export function HistoryPanel({
  draws,
  scenarios,
  loading,
  syncing,
  syncedAt,
  syncError,
  loadError,
  backtest,
  backtestLoading,
  backtestError,
  onSync,
}: Props) {
  const [backtestWindow, setBacktestWindow] = useState<BacktestWindow>('all')
  const actualDraws = draws.filter((draw) => /^\d{4}$/.test(draw.tail))
  const today = getVietnamDateKey()
  const status = loadError
    ? loadError
    : syncError
      ? `Chưa đồng bộ được dữ liệu mới; đang hiển thị bản đã lưu (${syncError})`
      : syncedAt
        ? `Cập nhật lúc ${new Date(syncedAt).toLocaleTimeString('vi-VN')} · ${draws[0] ? formatDate(draws[0].date) : 'chưa có kết quả mới'}`
        : 'Đang tải dữ liệu lịch sử'

  return (
    <section className="content" aria-labelledby="history-title">
      <div className="hero-line">
        <div>
          <p className="eyebrow">TỔNG QUAN HIỆU SUẤT</p>
          <h2 id="history-title">Lịch sử & đối chiếu</h2>
          <p className="section-intro">Dự đoán được lưu theo ngày; kết quả tự đối chiếu và phần tổng hợp cuối dùng đa số từng chữ số khi có dữ liệu.</p>
          <p className="section-intro">Dữ liệu &quot;tính lại từ lịch sử&quot; dùng cùng công thức nhưng chỉ dùng kỳ quay trước ngày đó; không phải dự đoán đã lưu trước giờ quay. Kiểm chứng thật tính từ 27/11.</p>
        </div>
        <div className="history-actions">
          <span className={`live ${syncError || loadError ? 'sync-error' : ''}`} role="status">
            <i aria-hidden="true" /> {status}
          </span>
          <button className="sync-button" onClick={onSync} disabled={syncing}>
            {syncing ? 'Đang đồng bộ…' : 'Đồng bộ ngay'}
          </button>
        </div>
      </div>

      {scenarios.length > 0 && (
        <div className="summary-grid" aria-label="Hiệu suất theo kịch bản">
          {scenarios.filter((scenario) => !/^kb(?:[7-9]|1[0-3])$/.test(scenario.id)).map((scenario) => {
            const color = scenario.provider === 'formula'
              ? scenario.id === 'c2' ? 'green' : scenario.id === 'c3' ? 'blue' : 'red'
              : 'purple'

            return (
              <article className={`stat-card ${color}`} key={scenario.id}>
                <div className="stat-head">
                  <span>{scenario.name}</span>
                  <BarChart3 aria-hidden="true" size={16} />
                </div>
                <div className="accuracy-window-list">
                  {[30, 90].map((days) => {
                    const stat = accuracy(scenario.id, draws, days, today)
                    return (
                      <section className="accuracy-window" key={`${scenario.id}-${days}`} aria-label={`${days} ngày gần nhất`}>
                        <div className="accuracy-window-heading">
                          <b>{days} ngày</b>
                          <strong>{stat.percent}{stat.total ? '%' : ''}</strong>
                        </div>
                        <p>
                          Trúng {stat.hit}/{stat.total} chữ số = {stat.percent}{stat.total ? '%' : ''} · ngẫu nhiên kỳ vọng 10%/chữ số · n = {stat.sampleCount} kỳ
                        </p>
                        <small className="accuracy-breakdown">
                          {stat.positionHits.map((hits, index) => `Vị trí ${index + 1}: ${hits}/${stat.sampleCount}${stat.sampleCount ? ` (${stat.positionPercents[index]}%)` : ''}`).join(' · ')}
                        </small>
                        {stat.sampleCount < 30 && (
                          <small className="accuracy-small-sample">mẫu quá nhỏ, chưa kết luận được</small>
                        )}
                      </section>
                    )
                  })}
                </div>
              </article>
            )
          })}
        </div>
      )}

      <section className="backtest-panel" aria-labelledby="backtest-title">
        <div className="backtest-heading">
          <div>
            <p className="eyebrow">KIỂM CHỨNG NGOÀI MẪU</p>
            <h3 id="backtest-title">Kiểm chứng trung thực (backtest)</h3>
          </div>
          <label>
            <span className="sr-only">Nhóm kỳ backtest</span>
            <select value={backtestWindow} onChange={(event) => setBacktestWindow(event.target.value as BacktestWindow)}>
              {BACKTEST_WINDOWS.map((window) => <option key={window.value} value={window.value}>{window.label}</option>)}
            </select>
          </label>
        </div>
        <aside className="ai-commentary" aria-label="Nhận xét tự động bằng code">
          <div className="ai-commentary-heading"><strong>Nhận xét tự động (code)</strong><small>{formatDate(today)} · không gọi AI</small></div>
          <p>{automaticBacktestComment(backtest)}</p>
        </aside>
        <p className="backtest-note">Mỗi vị trí có một chữ số chính (mức ngẫu nhiên kỳ vọng 10%). kb11/kb12/kb13 là đối chứng. p-value được hiệu chỉnh Bonferroni trên {backtest?.tests ?? 'tổng số kịch bản × 4 vị trí'} phép thử. Kết quả xổ số mang tính ngẫu nhiên. Mốc ngoài mẫu: {backtest?.freezeDate ?? '2026-11-27'}.</p>
        {backtestLoading && <p className="empty-state" role="status">Đang tính backtest từ lịch sử…</p>}
        {backtestError && <p className="empty-state" role="alert">{backtestError}</p>}
        {backtest && (
          <div className="backtest-table-wrap">
            <table className="backtest-table">
              <thead>
                <tr>
                  <th scope="col">Kịch bản</th>
                  {POSITION_LABELS.map((label) => <th scope="col" key={label}>{label}</th>)}
                  <th scope="col">Tổng / đủ 4</th>
                </tr>
              </thead>
              <tbody>
                {backtest.groups[backtestWindow].map((scenario) => (
                  <Fragment key={scenario.scenarioId}>
                    <tr>
                      <th scope="row">{scenario.name}<small>n = {scenario.n}</small></th>
                      {scenario.positions.map((position, index) => (
                        <td key={`${scenario.scenarioId}-${POSITION_LABELS[index]}`}>
                          {scenario.n
                            ? <>{position.hits}/{scenario.n} ({formatPercent(position.rate)}) · ngẫu nhiên {formatPercent(position.expectedRate)}</>
                            : '—'}
                        </td>
                      ))}
                      <td>{scenario.n
                        ? <>{scenario.totalHits}/{scenario.n * 4} đúng · kỳ vọng {scenario.expectedTotalHits.toFixed(1)}<small>{scenario.fullHits}/{scenario.n} ngày đủ 4 · kỳ vọng {scenario.expectedFullHits.toFixed(2)}</small></>
                        : '—'}</td>
                    </tr>
                    <tr className="backtest-comment-row" key={`${scenario.scenarioId}-notes`}>
                      <td colSpan={6}>
                        {scenario.positions.map((position, index) => {
                          const adjusted = typeof position.adjustedPValue === 'number' ? position.adjustedPValue : null
                          const conclusion = scenario.n >= 100 && adjusted !== null && adjusted < 0.05 ? 'khác ngẫu nhiên sau hiệu chỉnh' : 'chưa khác ngẫu nhiên'
                          const smallSample = scenario.n < 100 ? ' · mẫu nhỏ, chưa kết luận' : ''
                          const rawP = typeof position.pValue === 'number' ? position.pValue.toFixed(4) : 'mẫu nhỏ'
                          const correctedP = adjusted === null ? 'mẫu nhỏ' : adjusted.toFixed(4)
                          return <span key={`${scenario.scenarioId}-comment-${index}`}>{POSITION_LABELS[index]}: {position.hits}/{scenario.n} ({formatPercent(position.rate)}) · ngẫu nhiên {formatPercent(position.expectedRate)} · p={rawP}, p hiệu chỉnh={correctedP} · {conclusion}{smallSample}{index < 3 ? ' | ' : ''}</span>
                        })}
                      </td>
                    </tr>
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="section-label">
        <span>KẾT QUẢ & DỰ ĐOÁN</span>
        <b>HIỂN THỊ CHI TIẾT <ChevronDown aria-hidden="true" size={15} /></b>
      </div>

      {loading && draws.length === 0 && <p className="empty-state" role="status">Đang tải lịch sử…</p>}
      {!loading && draws.length === 0 && (
        <p className="empty-state" role="status">
          {loadError ?? 'Chưa có dữ liệu. Hãy đồng bộ kết quả hoặc tạo dự đoán cho ngày hôm nay.'}
        </p>
      )}

      {draws.map((draw) => {
        const hasResult = /^\d{4}$/.test(draw.tail)
        const finalSummary = summarizePredictions(draw.predictions, draw.predictionMeta)
        return (
          <article className="draw-card" key={draw.date}>
            <div className="draw-header">
              <div>
                <strong>{formatDate(draw.date)}</strong>
                {draw.day && <span>{draw.day}</span>}
                {!hasResult && <span className="waiting-badge">CHỜ KẾT QUẢ</span>}
              </div>
              <div className="special">
                {hasResult ? (
                  <>
                    GIẢI ĐẶC BIỆT <b>{draw.special}</b><em>Đuôi {draw.tail}</em>
                  </>
                ) : (
                  <span className="target-date-label">Ngày dự đoán</span>
                )}
              </div>
            </div>

            {hasResult && draw.prizes.length > 0 && (
              <div className="prizes">
                {draw.prizes.map((prize, index) => (
                  <div className="prize-row" key={`${draw.date}-${index}`}>
                    <label>Giải {index === 0 ? 'ĐB' : index}</label>
                    <div>
                      {prize.map((number, numberIndex) => (
                        <span key={`${number}-${numberIndex}`} className={index === 0 ? 'big-number' : ''}>
                          {number}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="comparison" aria-label={`Dự đoán ngày ${formatDate(draw.date)}`}>
              {scenarios.filter((scenario) => {
                const metadata = draw.predictionMeta[scenario.id]
                const isLegacyAi = metadata ? metadata.provider !== 'formula' : scenario.provider !== 'formula'
                return !isLegacyAi || Boolean(draw.predictions[scenario.id])
              }).map((scenario) => {
                const metadata = draw.predictionMeta[scenario.id]
                const scenarioName = metadata?.name ?? scenario.name
                const provider = metadata?.provider ?? scenario.provider
                const prediction = draw.predictions[scenario.id] ?? ''
                const digits = prediction || '----'
                const matches = hasResult && prediction
                  ? [...prediction].filter((digit, index) => digit === draw.tail[index]).length
                  : null

                return (
                  <div className="comparison-row" key={`${draw.date}-${scenario.id}`}>
                    <b>
                      {scenarioName}
                      <small>{providerLabel(provider)}</small>
                      {metadata?.modelId === 'backfill' && <small className="backfill-label">tính lại từ lịch sử</small>}
                    </b>
                    <div aria-label={`${scenarioName}: ${prediction || 'chưa có dự đoán'}`}>
                      {[...digits].map((digit, index) => {
                        const matched = hasResult && Boolean(prediction) && digit === draw.tail[index]
                        return (
                          <i className={matched ? 'match' : ''} key={`${scenario.id}-${index}`}>
                            {prediction ? digit : '—'}
                          </i>
                        )
                      })}
                    </div>
                    <small>{matches === null ? 'Chưa có' : `${matches}/4 khớp`}</small>
                  </div>
                )
              })}
              {scenarios.length === 0 && <p className="no-scenarios">Chưa có kịch bản để đối chiếu.</p>}
            </div>

            {finalSummary && (
              <section className="final-summary" aria-label={`Tổng hợp dự đoán ngày ${formatDate(draw.date)}`}>
                <div className="final-summary-number">
                  <span>TỔNG HỢP CUỐI</span>
                  <strong aria-label={`Số tổng hợp ${finalSummary.prediction}`}>
                    {[...finalSummary.prediction].map((digit, index) => <i key={`${draw.date}-summary-${index}`}>{digit}</i>)}
                  </strong>
                </div>
                <div className="final-summary-agreement">
                  <span>Đồng thuận {finalSummary.count} dự đoán</span>
                  <b>{finalSummary.agreement}%</b>
                </div>
                {hasResult && (
                  <p>Đối chiếu kết quả: {[...finalSummary.prediction].filter((digit, index) => digit === draw.tail[index]).length}/4 chữ số khớp</p>
                )}
                <small>Tổng hợp theo đa số từng vị trí; đây không phải xác suất trúng.</small>
              </section>
            )}

          </article>
        )
      })}

      <p className="disclaimer">
        Dữ liệu tham khảo từ minhngoc.net. Xổ số mang tính ngẫu nhiên; các dự đoán chỉ phục vụ nghiên cứu, không đảm bảo kết quả.
        {actualDraws.length > 0 && ` Đang lưu ${actualDraws.length} ngày có kết quả.`}
      </p>
    </section>
  )
}
