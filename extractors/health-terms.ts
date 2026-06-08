import { ExtractorRequest } from '../shared/models'

const HEALTH_TERMS: string[] = [
  'ferritin', 'iron', 'b12', 'fatigue', 'tired', 'energy', 'anaemia', 'haemoglobin',
  'magnesium', 'sleep', 'melatonin', 'insomnia', 'circadian',
  'gut', 'probiotic', 'digestive', 'bloating', 'ibs', 'microbiome',
  'immune', 'vitamin c', 'zinc', 'vitamin d', 'immunity',
  'testosterone', 'oestrogen', 'hormones', 'thyroid', 'cortisol', 'pcos',
  'omega', 'collagen', 'biotin', 'inflammation', 'antioxidant', 'deficiency',
]

// Only considers search queries and category navigation — both reflect explicit user intent.
// Product IDs and labels are excluded: they are supply-side labels, not demand-side signals.
// Clinical markers are handled separately by clinical_signal_weight.
export function extractHealthTermDensity(req: ExtractorRequest): number {
  const { events } = req

  const intentEvents = events.filter(
    e => e.type === 'search_query' || e.type === 'category_browse'
  )

  if (intentEvents.length === 0) return 0

  let hits = 0
  for (const e of intentEvents) {
    const text = [
      String(e.payload['query'] ?? ''),
      String(e.payload['category'] ?? '').replace(/-/g, ' '),
    ].join(' ').toLowerCase()

    for (const term of HEALTH_TERMS) {
      if (text.includes(term)) { hits++; break }
    }
  }

  return Math.min(hits / intentEvents.length, 1)
}
