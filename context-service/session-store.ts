import { Event, StoredContext, UserType } from '../shared/models'

const WINDOW_SIZE_MS = 120_000

export interface SessionState {
  sessionId: string
  userId: string | null
  userType: UserType
  isMergedSession: boolean
  events: Event[]
  storedContext: StoredContext | null
  createdAt: number
  lastSeenAt: number
}

class InMemorySessionStore {
  private sessions = new Map<string, SessionState>()

  getOrCreate(sessionId: string): SessionState {
    if (!this.sessions.has(sessionId)) {
      this.sessions.set(sessionId, {
        sessionId,
        userId: null,
        userType: UserType.ANONYMOUS,
        isMergedSession: false,
        events: [],
        storedContext: null,
        createdAt: Date.now(),
        lastSeenAt: Date.now(),
      })
    }
    return this.sessions.get(sessionId)!
  }

  get(sessionId: string): SessionState | undefined {
    return this.sessions.get(sessionId)
  }

  appendEvent(sessionId: string, event: Event): void {
    const session = this.getOrCreate(sessionId)
    const now = Date.now()
    session.events.push({ ...event, timestamp: event.timestamp ?? now })
    session.lastSeenAt = now
    const cutoff = now - WINDOW_SIZE_MS
    session.events = session.events.filter(e => (e.timestamp ?? 0) >= cutoff)
  }

  getEventWindow(sessionId: string): Event[] {
    const session = this.sessions.get(sessionId)
    if (!session) return []
    const cutoff = Date.now() - WINDOW_SIZE_MS
    return session.events.filter(e => (e.timestamp ?? 0) >= cutoff)
  }

  setStoredContext(sessionId: string, ctx: StoredContext): void {
    const session = this.getOrCreate(sessionId)
    session.storedContext = ctx
  }

  mergeUser(sessionId: string, userId: string, userType: UserType): void {
    const session = this.getOrCreate(sessionId)
    session.userId = userId
    session.userType = userType
    session.isMergedSession = true
    session.storedContext = null // force re-fetch with authenticated identity
  }

  all(): SessionState[] {
    return [...this.sessions.values()]
  }
}

export const sessionStore = new InMemorySessionStore()
