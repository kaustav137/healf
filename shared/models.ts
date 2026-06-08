import { z } from 'zod'

export enum UserType {
  ANONYMOUS = 'ANONYMOUS',
  REGISTERED = 'REGISTERED',
  ZONE_MEMBER = 'ZONE_MEMBER',
  CONNECTED = 'CONNECTED',
}

export enum Intent {
  HEALTH_DRIVEN = 'HEALTH_DRIVEN',
  READY_TO_BUY = 'READY_TO_BUY',
  RESEARCHING = 'RESEARCHING',
  EXPLORING = 'EXPLORING',
  LOYAL_RETURNING = 'LOYAL_RETURNING',
}

export const EventSchema = z.object({
  type: z.string().min(1),
  payload: z.record(z.unknown()).default({}),
  timestamp: z.number().int().optional(),
})

export type Event = z.infer<typeof EventSchema>

export type FeatureVector = Record<string, number>

export interface BloodMarker {
  marker: string
  value: number
  flag: 'low' | 'normal' | 'high'
  testedAt: number
}

export interface ZoneData {
  bloodPanel: BloodMarker[]
  fetchedAt: number
}

export interface ConnectedAppData {
  source: 'apple_health' | 'fitbit' | 'myfitnesspal'
  lastSync: number
  dailySteps?: number
  avgSleepHours?: number
  activeCalories?: number
}

export interface PurchaseHistoryItem {
  productId: string
  category: string
  purchasedAt: number
  repeat: boolean
}

export interface PurchaseHistory {
  items: PurchaseHistoryItem[]
  fetchedAt: number
}

export interface HealthGoal {
  concern: string
  priority: number
}

export interface StoredContext {
  zoneData: ZoneData | null
  connectedApps: ConnectedAppData[]
  purchaseHistory: PurchaseHistory | null
  healthGoals: HealthGoal[]
  fetchedAt: number
  ttlMs: number
}

export interface UserDataConsent {
  browserEvents: boolean
  purchaseHistory: boolean
  zoneResults: boolean
  connectedApps: Record<string, boolean>
  emailEngagement: boolean
}

export interface RenderingHints {
  hero: 'health_focused' | 'conversion_focused' | 'returning_user' | 'default'
  featuredCollection: string | null
  showZoneBanner: boolean
  productSort: 'health_relevance' | 'popularity' | 'bestseller' | 'personalized'
  urgencyBadge: boolean
}

export interface UserContext {
  sessionId: string
  userId: string | null
  userType: UserType
  intent: Intent
  confidence: number
  healthFocus: string[]
  productAffinities: string[]
  dominantSignal: string
  isMergedSession: boolean
  computedAt: number
  contextTtlMs: number
  extras: Record<string, unknown>
}

export interface ClassifierResult {
  intent: Intent
  confidence: number
  dominantSignal: string
  contextTtlMs: number
  scores: Record<string, number>
}

export interface ExtractorRequest {
  events: Event[]
  sessionMeta: {
    userType: UserType
    userId: string | null
    storedContext: StoredContext | null
  }
}

export interface PageResponse {
  page: string
  sessionId: string
  userContext: UserContext
  renderingHints: RenderingHints
  products: unknown[]
  contentBlocks: unknown[]
}

export interface SignalConfig {
  base: number
  halfLifeS: number
}

export const SIGNAL_WEIGHTS: Record<string, SignalConfig> = {
  clinical_result:  { base: 0.9, halfLifeS: 300 },
  product_affinity: { base: 0.8, halfLifeS: 120 },
  cluster_signal:   { base: 0.5, halfLifeS: 180 },
  anon_browsing:    { base: 0.2, halfLifeS:  60 },
}

export function effectiveWeight(signalType: string, ageSeconds: number): number {
  const cfg = SIGNAL_WEIGHTS[signalType]
  if (!cfg) return 0
  return cfg.base * Math.pow(0.5, ageSeconds / cfg.halfLifeS)
}
