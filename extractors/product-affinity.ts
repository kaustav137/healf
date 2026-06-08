import { ExtractorRequest } from '../shared/models'

export function extractProductAffinity(req: ExtractorRequest): number {
  const { events } = req

  const views   = events.filter(e => e.type === 'product_viewed')
  const browses = events.filter(e => e.type === 'category_browse')

  if (views.length === 0 && browses.length === 0) return 0

  // category concentration
  const catCounts = new Map<string, number>()
  for (const e of browses) {
    const cat = String(e.payload['category'] ?? 'unknown')
    catCounts.set(cat, (catCounts.get(cat) ?? 0) + 1)
  }
  const topCat   = Math.max(...[...catCounts.values()], 0)
  const totalCat = [...catCounts.values()].reduce((a, b) => a + b, 0)
  const concentrationScore = totalCat > 0 ? topCat / totalCat : 0

  // dwell time
  let totalDwell = 0
  for (const e of views) {
    totalDwell += Number(e.payload['dwell_ms'] ?? 0)
  }
  const avgDwell = views.length > 0 ? totalDwell / views.length : 0
  const dwellScore = Math.min(avgDwell / 15_000, 1) // saturates at 15s avg dwell

  // engagement depth
  const depthScore = Math.min((views.length + browses.length) / 5, 1)

  return Math.min(dwellScore * 0.4 + concentrationScore * 0.3 + depthScore * 0.3, 1)
}
