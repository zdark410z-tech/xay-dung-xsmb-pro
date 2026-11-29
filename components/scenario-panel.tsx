'use client'

import type { Scenario } from '@/lib/xsmb-types'

type Props = { scenarios: Scenario[]; loading: boolean; loadError?: string }
const methodDescriptions: Record<string, string> = {
  pp1: 'Mỗi vị trí chọn chữ số xuất hiện nhiều nhất trong 10 đuôi gần nhất; hiển thị top 3 và tỷ lệ count/10.',
  pp2: 'Chọn chữ số đã xuất hiện ít nhất 2 lần có gap/avg lớn nhất. Hòa ưu tiên chữ số hoặc bóng khớp kỳ mới nhất; nếu không đủ mẫu lặp, dùng tần suất cao nhất. Phân loại nóng, lạnh, ngủ sâu.',
  pp3: 'Tìm lớp chẵn/lẻ và nhỏ/lớn chiếm đa số trong 40 chữ số; chọn số thuộc cả hai lớp theo tần suất vị trí và xu hướng gần nhất.',
  pp4: 'Đếm chữ số hàng đơn vị, chục, trăm, nghìn trong toàn bộ giải của 10 kỳ; hòa theo tần suất bóng rồi ưu tiên chữ số nhỏ.',
  pp5: 'Tổng hợp phiếu c1–c3 và pp1–pp4, trọng số bằng độ chính xác tương đối trên tối đa 10 kỳ trước đó.',
  pp6: 'Trung bình bốn lớp điểm chuẩn hóa: toàn bộ giải, đuôi ĐB, phiếu trọng số, trung bình xu hướng và chu kỳ. Điểm không phải xác suất.',
}

export function ScenarioPanel({ scenarios, loading, loadError }: Props) {
  const sorted = [...scenarios].sort((a, b) => a.sortOrder - b.sortOrder)
  return (
    <section className="content config" aria-labelledby="scenario-title">
      <div className="hero-line"><div><p className="eyebrow">CẤU HÌNH HỆ THỐNG</p><h2 id="scenario-title">Kịch bản & API</h2><p className="section-intro">Các phương pháp phân tích được tính trực tiếp bằng code; không gọi dịch vụ AI hoặc API mô hình.</p></div></div>
      <div className="config-panel">
        <div className="config-note schedule-note" role="note"><div><strong>Lịch tự động: 10:00 và 10:20 mỗi ngày, giờ Việt Nam.</strong><p>Cron đồng bộ kết quả, sau đó lưu dự đoán c1–c3, pp1–pp6 và kb7–kb13. CRON_SECRET vẫn được xác thực phía máy chủ.</p></div></div>
        <div className="scenario-section-heading"><div><h3>Quy tắc phương pháp</h3><p>Mỗi phương pháp dự đoán một chữ số chính cho từng vị trí.</p></div><span>{sorted.length} phương pháp</span></div>
        {loadError && <p className="inline-error" role="alert">{loadError}</p>}
        {loading && sorted.length === 0 && <p className="empty-state" role="status">Đang tải phương pháp…</p>}
        <div className="scenario-list">
          {sorted.map((scenario) => (
            <article className="scenario-editor" key={scenario.id}>
              <div className="scenario-editor-heading"><div className="scenario-number">{String(scenario.sortOrder + 1).padStart(2, '0')}</div><div><h4>{scenario.name}</h4><span className="provider-badge formula">Code thuần</span></div><span className="builtin-label">Mặc định</span></div>
              <p className="scenario-footnote">{methodDescriptions[scenario.id] ?? scenario.prompt}</p>
              {(scenario.id === 'pp2' || scenario.id === 'pp6') && <p className="scenario-footnote">{scenario.id === 'pp2' ? 'Quy tắc hòa chung: lần xuất hiện gần đây hơn, rồi chữ số nhỏ hơn.' : 'Điểm là heuristic, không phải xác suất; kết quả xổ số mang tính ngẫu nhiên.'}</p>}
            </article>
          ))}
        </div>
        <p className="scenario-message" role="note">Các kịch bản AI cũ đã ngừng hoạt động; dữ liệu dự đoán đã lưu vẫn được giữ trong Lịch sử và gắn nhãn “AI cũ”.</p>
      </div>
    </section>
  )
}
