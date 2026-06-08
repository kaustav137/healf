import { ExtractorRequest } from '../shared/models'

export function extractCartCommitment(req: ExtractorRequest): number {
  const { events } = req

  const adds    = events.filter(e => e.type === 'cart_add').length
  const removes = events.filter(e => e.type === 'cart_remove').length
  const views   = events.filter(e => e.type === 'product_viewed').length

  if (adds === 0) return 0

  const net         = Math.max(0, adds - removes)
  const commitScore = Math.min(net / 3, 1)                           // saturates at 3 net adds
  const viewRatio   = views > 0 ? net / (views + net) : 1            // how committed vs browsing

  return Math.min(commitScore * 0.6 + viewRatio * 0.4, 1)
}
