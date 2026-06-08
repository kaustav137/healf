import { ExtractorRequest, StoredContext } from '../shared/models'

export function extractRepeatPurchaseSignal(req: ExtractorRequest): number {
  const storedContext = req.sessionMeta.storedContext as StoredContext | null
  const history = storedContext?.purchaseHistory

  if (!history || history.items.length === 0) return 0

  const viewedIds = new Set(
    req.events
      .filter(e => e.type === 'product_viewed')
      .map(e => String(e.payload['product_id'] ?? ''))
      .filter(Boolean)
  )

  if (viewedIds.size === 0) return 0

  const purchasedIds = new Set(history.items.map(i => i.productId))
  const overlap = [...viewedIds].filter(id => purchasedIds.has(id)).length
  return overlap / viewedIds.size
}
