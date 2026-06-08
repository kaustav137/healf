import { ExtractorRequest, effectiveWeight, StoredContext } from '../shared/models'

export function extractClinicalSignalWeight(req: ExtractorRequest): number {
  const { events, sessionMeta } = req
  const storedCtx = sessionMeta.storedContext as StoredContext | null

  let maxWeight = 0

  // in-session clinical events (highest priority — user just saw their results)
  for (const e of events) {
    if (e.type !== 'clinical_result') continue
    const flag   = String(e.payload['flag'] ?? 'normal')
    const ageS   = (Date.now() - (e.timestamp ?? Date.now())) / 1000
    const base   = flag !== 'normal' ? 0.9 : 0.2
    const decayed = base * Math.pow(0.5, ageS / 300)
    maxWeight = Math.max(maxWeight, decayed)
  }

  // stored Zone blood panel — older data, still meaningful
  const bloodPanel = storedCtx?.zoneData?.bloodPanel ?? []
  for (const marker of bloodPanel) {
    if (marker.flag === 'normal') continue
    const ageS    = (Date.now() - marker.testedAt) / 1000
    const decayed = effectiveWeight('clinical_result', ageS)
    maxWeight = Math.max(maxWeight, decayed)
  }

  return Math.min(maxWeight, 1)
}
