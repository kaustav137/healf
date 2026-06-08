import { ExtractorRequest } from '../shared/models'

export function extractSessionUrgency(req: ExtractorRequest): number {
  const { events } = req

  // single-event windows produce artificially high rate scores — need at least 2 events
  if (events.length < 2) return 0

  const now = Date.now()
  const timestamps = events.map(e => e.timestamp ?? now).sort((a, b) => a - b)
  const spanS = Math.max((timestamps[timestamps.length - 1] - timestamps[0]) / 1000, 1)

  // engagement rate — events per minute
  const eventsPerMin = (events.length / spanS) * 60
  const rateScore    = Math.min(eventsPerMin / 10, 1)

  // depth — distinct products viewed
  const distinctProducts = new Set(
    events
      .filter(e => e.type === 'product_viewed')
      .map(e => String(e.payload['product_id'] ?? ''))
      .filter(Boolean)
  ).size
  const depthScore = Math.min(distinctProducts / 4, 1)

  // recency — how fresh is the last event
  const lastEventAgeS = (now - (timestamps[timestamps.length - 1] ?? now)) / 1000
  const recencyScore  = Math.max(0, 1 - lastEventAgeS / 120)

  return Math.min(rateScore * 0.3 + depthScore * 0.4 + recencyScore * 0.3, 1)
}
