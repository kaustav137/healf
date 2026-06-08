import { FastifyInstance } from 'fastify'
import { Event, UserContext, ExtractorRequest } from '../../shared/models'
import { sessionStore } from '../session-store'
import { contextCache } from '../context-cache'
import { assembleStoredContext } from '../assembler'
import { getActiveExtractors } from '../registry'
import { computeFeatures, classify } from '../classifier'

const HEALTH_TERM_MAP: Record<string, string> = {
  ferritin: 'energy/fatigue', iron: 'energy/fatigue', b12: 'energy/fatigue',
  fatigue: 'energy/fatigue', 'low energy': 'energy/fatigue', haemoglobin: 'energy/fatigue',
  magnesium: 'sleep', sleep: 'sleep', melatonin: 'sleep', insomnia: 'sleep',
  gut: 'gut', probiotic: 'gut', ibs: 'gut', microbiome: 'gut', bloating: 'gut',
  vitamin_d: 'immunity', zinc: 'immunity', immune: 'immunity', 'vitamin c': 'immunity',
  testosterone: 'hormonal', cortisol: 'hormonal', thyroid: 'hormonal', pcos: 'hormonal',
}

function deriveHealthFocus(events: Event[]): string[] {
  const concerns = new Set<string>()
  for (const e of events) {
    const searchable = [
      String(e.payload['query'] ?? ''),
      String(e.payload['product_id'] ?? '').replace(/-/g, ' '),
      String(e.payload['category'] ?? '').replace(/-/g, ' '),
      String(e.payload['marker'] ?? ''),
    ].join(' ').toLowerCase()

    for (const [term, concern] of Object.entries(HEALTH_TERM_MAP)) {
      if (searchable.includes(term)) concerns.add(concern)
    }
  }
  return [...concerns]
}

function deriveProductAffinities(events: Event[]): string[] {
  const seen = new Set<string>()
  for (const e of events) {
    if (e.type === 'product_viewed' || e.type === 'cart_add') {
      const id = String(e.payload['product_id'] ?? '')
      if (id) seen.add(id)
    }
  }
  return [...seen].slice(0, 5)
}

export async function contextRoutes(fastify: FastifyInstance): Promise<void> {
  fastify.get<{ Params: { sessionId: string } }>(
    '/context/:sessionId',
    async (req, reply) => {
      const { sessionId } = req.params

      const cached = contextCache.get(sessionId)
      if (cached) return reply.send(cached)

      const session = sessionStore.getOrCreate(sessionId)

      // fetch stored context on first authenticated request
      if (!session.storedContext && session.userId) {
        const stored = await assembleStoredContext(session.userId, session.userType)
        sessionStore.setStoredContext(sessionId, stored)
      }

      const storedCtx = session.storedContext

      // stale-while-revalidate for stored context
      if (storedCtx && session.userId && Date.now() - storedCtx.fetchedAt > storedCtx.ttlMs) {
        assembleStoredContext(session.userId, session.userType)
          .then(fresh => sessionStore.setStoredContext(sessionId, fresh))
          .catch(() => {})
      }

      const events    = sessionStore.getEventWindow(sessionId)
      const extractors = getActiveExtractors()

      const extractorBody: ExtractorRequest = {
        events,
        sessionMeta: { userType: session.userType, userId: session.userId, storedContext: storedCtx },
      }

      const features = await computeFeatures(extractors, extractorBody)
      const result   = classify(features, session.userType)

      const context: UserContext = {
        sessionId,
        userId:            session.userId,
        userType:          session.userType,
        intent:            result.intent,
        confidence:        result.confidence,
        healthFocus:       deriveHealthFocus(events),
        productAffinities: deriveProductAffinities(events),
        dominantSignal:    result.dominantSignal,
        isMergedSession:   session.isMergedSession,
        computedAt:        Date.now(),
        contextTtlMs:      result.contextTtlMs,
        extras:            { scores: result.scores, features },
      }

      contextCache.set(sessionId, context)
      return reply.send(context)
    }
  )
}
