import { store } from '../db/store'
import { FeatureVector, Intent, UserType, ClassifierResult, ExtractorRequest } from '../shared/models'
import { ExtractorRecord } from './registry'

async function callExtractor(extractor: ExtractorRecord, body: ExtractorRequest): Promise<number> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), extractor.timeoutMs)
  try {
    const res = await fetch(extractor.endpointUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    if (!res.ok) return 0.0
    const json = await res.json() as { value?: unknown }
    const v = json.value
    return typeof v === 'number' ? Math.max(0, Math.min(1, v)) : 0.0
  } catch {
    return 0.0 // timeout or network failure — degrade gracefully
  } finally {
    clearTimeout(timer)
  }
}

export async function computeFeatures(
  extractors: ExtractorRecord[],
  body: ExtractorRequest,
): Promise<FeatureVector> {
  const pairs = await Promise.all(
    extractors.map(e => callExtractor(e, body).then(v => [e.featureName, v] as const))
  )
  return Object.fromEntries(pairs)
}

function scoreIntents(features: FeatureVector): Record<string, number> {
  const scores: Record<string, number> = {}

  for (const intent of Object.values(Intent)) {
    const intentWeights = store.intentWeights.get(intent) ?? new Map<string, { weight: number }>()
    let score = 0
    let totalWeight = 0
    for (const [name, entry] of intentWeights) {
      score += (features[name] ?? 0) * entry.weight
      totalWeight += entry.weight
    }
    scores[intent] = totalWeight > 0 ? score / totalWeight : 0
  }
  return scores
}

export function invalidateWeightsCache(): void {
  // no-op — store is always live; kept for API compatibility with admin routes
}

function pickDominantSignal(features: FeatureVector): string {
  let max = -1
  let dominant = 'anon_browsing'
  for (const [name, value] of Object.entries(features)) {
    if (value > max) { max = value; dominant = name }
  }
  return dominant
}

function computeTtlMs(features: FeatureVector): number {
  if ((features['clinical_signal_weight'] ?? 0) > 0.5) return 15_000
  if ((features['cart_commitment'] ?? 0) > 0.5)        return 8_000
  if ((features['product_affinity'] ?? 0) > 0.3)       return 20_000
  return 45_000
}

export function classify(features: FeatureVector, _userType: UserType): ClassifierResult {
  const scores = scoreIntents(features)

  let topIntent = Intent.EXPLORING
  let topScore = -1
  for (const [intent, score] of Object.entries(scores)) {
    if (score > topScore) { topScore = score; topIntent = intent as Intent }
  }

  // no meaningful signals yet — default to EXPLORING
  if (topScore <= 0) {
    return { intent: Intent.EXPLORING, confidence: 0, dominantSignal: 'anon_browsing', contextTtlMs: 45_000, scores }
  }

  const total = Object.values(scores).reduce((a, b) => a + b, 0)
  const confidence = total > 0 ? Math.round((topScore / total) * 100) / 100 : 0

  return {
    intent: topIntent,
    confidence,
    dominantSignal: pickDominantSignal(features),
    contextTtlMs:   computeTtlMs(features),
    scores,
  }
}
