import { and, asc, eq } from 'drizzle-orm'
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { ensureDefaultAnalysisScenarios } from '@/lib/db/seed'
import { xsmbScenarios } from '@/lib/db/schema'
import { isSameOriginRequest } from '@/lib/request-security'
import type { Scenario } from '@/lib/xsmb-types'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
const USER_SCOPE = 'shared'
type ScenarioBody = { id?: unknown }
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value) }
async function readBody(request: NextRequest): Promise<ScenarioBody | null> {
  try { const body: unknown = await request.json(); return isRecord(body) ? body as ScenarioBody : null } catch { return null }
}
function toClientScenario(row: typeof xsmbScenarios.$inferSelect): Scenario {
  return { id: row.id, name: row.name, provider: row.provider, modelId: row.modelId, prompt: row.prompt, sortOrder: row.sortOrder, isBuiltin: row.isBuiltin, isActive: row.isActive }
}
export async function GET() {
  try {
    await ensureDefaultAnalysisScenarios()
    const rows = await db.select().from(xsmbScenarios).where(and(eq(xsmbScenarios.userId, USER_SCOPE), eq(xsmbScenarios.isActive, true), eq(xsmbScenarios.provider, 'formula'))).orderBy(asc(xsmbScenarios.sortOrder), asc(xsmbScenarios.createdAt))
    return NextResponse.json({ scenarios: rows.map(toClientScenario) })
  } catch { return NextResponse.json({ error: 'Không thể tải danh sách phương pháp.' }, { status: 503 }) }
}
export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) return NextResponse.json({ error: 'Yêu cầu không hợp lệ.' }, { status: 403 })
  return NextResponse.json({ error: 'Không còn hỗ trợ kịch bản gọi nhà cung cấp AI.' }, { status: 403 })
}
export async function PATCH(request: NextRequest) {
  if (!isSameOriginRequest(request)) return NextResponse.json({ error: 'Yêu cầu không hợp lệ.' }, { status: 403 })
  const body = await readBody(request)
  if (typeof body?.id !== 'string') return NextResponse.json({ error: 'Thiếu mã phương pháp.' }, { status: 400 })
  return NextResponse.json({ error: 'Phương pháp mặc định chỉ đọc; không hỗ trợ cấu hình AI.' }, { status: 403 })
}
export async function DELETE(request: NextRequest) {
  if (!isSameOriginRequest(request)) return NextResponse.json({ error: 'Yêu cầu không hợp lệ.' }, { status: 403 })
  const body = await readBody(request)
  const id = typeof body?.id === 'string' ? body.id : ''
  if (!id) return NextResponse.json({ error: 'Thiếu mã kịch bản.' }, { status: 400 })
  try {
    const [scenario] = await db.select({ isBuiltin: xsmbScenarios.isBuiltin }).from(xsmbScenarios).where(and(eq(xsmbScenarios.userId, USER_SCOPE), eq(xsmbScenarios.id, id))).limit(1)
    if (!scenario || scenario.isBuiltin) return NextResponse.json({ error: 'Chỉ có thể ẩn kịch bản do bạn thêm.' }, { status: 400 })
    await db.update(xsmbScenarios).set({ isActive: false, updatedAt: new Date() }).where(and(eq(xsmbScenarios.userId, USER_SCOPE), eq(xsmbScenarios.id, id)))
    return NextResponse.json({ ok: true })
  } catch { return NextResponse.json({ error: 'Không thể ẩn kịch bản.' }, { status: 503 }) }
}
