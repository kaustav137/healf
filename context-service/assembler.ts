import { StoredContext, UserType, HealthGoal, PurchaseHistoryItem } from '../shared/models'
import { MockZoneAdapter } from './adapters/zone'
import { MockConnectedAppsAdapter } from './adapters/connected-apps'
import { MockPurchaseHistoryAdapter } from './adapters/purchase-history'

const STORED_CONTEXT_TTL_MS = 30 * 60 * 1000

const zoneAdapter = new MockZoneAdapter()
const connectedAppsAdapter = new MockConnectedAppsAdapter()
const purchaseHistoryAdapter = new MockPurchaseHistoryAdapter()

export async function assembleStoredContext(
  userId: string,
  userType: UserType,
): Promise<StoredContext> {
  const isZone      = userType === UserType.ZONE_MEMBER || userType === UserType.CONNECTED
  const isConnected = userType === UserType.CONNECTED
  const isRegistered = userType !== UserType.ANONYMOUS

  const [zoneData, connectedApps, purchaseHistory] = await Promise.all([
    isZone      ? zoneAdapter.fetch(userId)          : Promise.resolve(null),
    isConnected ? connectedAppsAdapter.fetch(userId) : Promise.resolve([]),
    isRegistered ? purchaseHistoryAdapter.fetch(userId) : Promise.resolve(null),
  ])

  const healthGoals = deriveHealthGoals(purchaseHistory?.items ?? [])

  return {
    zoneData,
    connectedApps,
    purchaseHistory,
    healthGoals,
    fetchedAt: Date.now(),
    ttlMs: STORED_CONTEXT_TTL_MS,
  }
}

function deriveHealthGoals(items: PurchaseHistoryItem[]): HealthGoal[] {
  const counts = new Map<string, number>()
  for (const item of items) {
    counts.set(item.category, (counts.get(item.category) ?? 0) + 1)
  }
  const total = items.length || 1
  return [...counts.entries()]
    .map(([concern, count]) => ({ concern, priority: count / total }))
    .sort((a, b) => b.priority - a.priority)
}
