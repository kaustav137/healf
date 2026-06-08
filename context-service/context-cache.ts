import { UserContext } from '../shared/models'

interface CacheEntry {
  context: UserContext
  storedAt: number
}

class ContextCache {
  private store = new Map<string, CacheEntry>()

  get(sessionId: string): UserContext | null {
    const entry = this.store.get(sessionId)
    if (!entry) return null
    const ageMs = Date.now() - entry.storedAt
    if (ageMs > entry.context.contextTtlMs) {
      this.store.delete(sessionId)
      return null
    }
    return entry.context
  }

  set(sessionId: string, context: UserContext): void {
    this.store.set(sessionId, { context, storedAt: Date.now() })
  }

  invalidate(sessionId: string): void {
    this.store.delete(sessionId)
  }

  size(): number {
    return this.store.size
  }
}

export const contextCache = new ContextCache()
