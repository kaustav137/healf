import { INTENT_WEIGHTS_SEED, EXTRACTORS_SEED } from '../config/weights'

export interface WeightEntry {
  weight: number
  updatedAt: number
}

export interface ExtractorEntry {
  featureName: string
  endpointUrl: string
  timeoutMs: number
  enabled: boolean
  createdAt: number
}

class InMemoryStore {
  // intent -> featureName -> weight entry
  intentWeights: Map<string, Map<string, WeightEntry>> = new Map()
  // featureName -> extractor entry
  extractors: Map<string, ExtractorEntry> = new Map()

  constructor() {
    const now = Date.now()

    for (const s of INTENT_WEIGHTS_SEED) {
      if (!this.intentWeights.has(s.intent)) {
        this.intentWeights.set(s.intent, new Map())
      }
      this.intentWeights.get(s.intent)!.set(s.featureName, { weight: s.weight, updatedAt: now })
    }

    for (const s of EXTRACTORS_SEED) {
      this.extractors.set(s.featureName, {
        featureName: s.featureName,
        endpointUrl: s.endpointUrl,
        timeoutMs:   s.timeoutMs,
        enabled:     s.enabled,
        createdAt:   now,
      })
    }
  }
}

export const store = new InMemoryStore()
