import { and, eq, inArray } from 'drizzle-orm'
import { db } from '@/lib/db'
import { xsmbScenarios } from '@/lib/db/schema'
import { FORMULA_SCENARIOS } from '@/lib/xsmb-position-rules'

const RETIRED_AI_SCENARIOS = [
  'analysis-frequency-position', 'analysis-number-cycles', 'analysis-trend-parity',
  'analysis-all-prizes', 'analysis-weighted-methods', 'analysis-four-layer-optimization',
]

export async function ensureDefaultAnalysisScenarios() {
  await db
    .update(xsmbScenarios)
    .set({ isActive: false, updatedAt: new Date() })
    .where(and(eq(xsmbScenarios.userId, 'shared'), inArray(xsmbScenarios.id, RETIRED_AI_SCENARIOS)))

  await db
    .insert(xsmbScenarios)
    .values(FORMULA_SCENARIOS.map((scenario, index) => ({
      ...scenario,
      userId: 'shared',
      provider: 'formula' as const,
      modelId: null,
      sortOrder: index,
      isBuiltin: true,
      isActive: true,
    })))
    .onConflictDoNothing()

  for (const [sortOrder, scenario] of FORMULA_SCENARIOS.entries()) {
    await db.update(xsmbScenarios)
      .set({ provider: 'formula', modelId: null, name: scenario.name, prompt: scenario.prompt, sortOrder, isBuiltin: true, isActive: true, updatedAt: new Date() })
      .where(and(eq(xsmbScenarios.userId, 'shared'), eq(xsmbScenarios.id, scenario.id)))
  }
}
