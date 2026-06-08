import { Intent } from '../shared/models'

export interface IntentWeightSeed {
  intent: Intent
  featureName: string
  weight: number
}

export const INTENT_WEIGHTS_SEED: IntentWeightSeed[] = [
  { intent: Intent.HEALTH_DRIVEN,   featureName: 'health_term_density',    weight: 0.8 },
  { intent: Intent.HEALTH_DRIVEN,   featureName: 'clinical_signal_weight', weight: 0.9 },
  { intent: Intent.HEALTH_DRIVEN,   featureName: 'session_urgency',        weight: 0.2 },

  { intent: Intent.READY_TO_BUY,    featureName: 'cart_commitment',        weight: 0.9 },
  { intent: Intent.READY_TO_BUY,    featureName: 'product_affinity',       weight: 0.7 },
  { intent: Intent.READY_TO_BUY,    featureName: 'session_urgency',        weight: 0.4 },

  { intent: Intent.RESEARCHING,     featureName: 'health_term_density',    weight: 0.6 },
  { intent: Intent.RESEARCHING,     featureName: 'product_affinity',       weight: 0.4 },
  { intent: Intent.RESEARCHING,     featureName: 'session_urgency',        weight: 0.1 },

  { intent: Intent.EXPLORING,       featureName: 'product_affinity',       weight: 0.3 },

  { intent: Intent.LOYAL_RETURNING, featureName: 'product_affinity',        weight: 0.8 },
  { intent: Intent.LOYAL_RETURNING, featureName: 'cart_commitment',         weight: 0.6 },
  { intent: Intent.LOYAL_RETURNING, featureName: 'repeat_purchase_signal',  weight: 0.9 },
]

export interface ExtractorSeed {
  featureName: string
  endpointUrl: string
  timeoutMs: number
  enabled: boolean
}

export const EXTRACTORS_SEED: ExtractorSeed[] = [
  { featureName: 'health_term_density',    endpointUrl: 'http://localhost:3002/extract/health-terms',    timeoutMs: 200, enabled: true },
  { featureName: 'cart_commitment',        endpointUrl: 'http://localhost:3002/extract/cart-commitment',  timeoutMs: 200, enabled: true },
  { featureName: 'product_affinity',       endpointUrl: 'http://localhost:3002/extract/product-affinity', timeoutMs: 200, enabled: true },
  { featureName: 'clinical_signal_weight', endpointUrl: 'http://localhost:3002/extract/clinical-signal',  timeoutMs: 200, enabled: true },
  { featureName: 'session_urgency',        endpointUrl: 'http://localhost:3002/extract/session-urgency',  timeoutMs: 200, enabled: true },
  { featureName: 'repeat_purchase_signal', endpointUrl: 'http://localhost:3002/extract/repeat-purchase',  timeoutMs: 200, enabled: true },
]
