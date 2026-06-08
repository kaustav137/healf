import { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { EventSchema, UserType } from '../../shared/models'
import { sessionStore } from '../session-store'
import { contextCache } from '../context-cache'
import { assembleStoredContext } from '../assembler'

const BatchSchema = z.object({
  events: z.array(EventSchema).min(1),
})

function resolveUserType(userId: string): UserType {
  if (userId.startsWith('connected-')) return UserType.CONNECTED
  if (userId.startsWith('member-'))    return UserType.ZONE_MEMBER
  return UserType.REGISTERED
}

export async function eventsRoutes(fastify: FastifyInstance): Promise<void> {
  fastify.post<{ Params: { sessionId: string } }>(
    '/events/:sessionId',
    async (req, reply) => {
      const { sessionId } = req.params
      const body = BatchSchema.parse(req.body)
      let contextInvalidated = false

      for (const raw of body.events) {
        const event = { ...raw, timestamp: raw.timestamp ?? Date.now() }
        sessionStore.appendEvent(sessionId, event)

        if (raw.type === 'user_login') {
          const payload = raw.payload as { user_id?: string }
          const userId   = String(payload.user_id ?? 'unknown')
          const userType = resolveUserType(userId)

          sessionStore.mergeUser(sessionId, userId, userType)
          contextCache.invalidate(sessionId)
          contextInvalidated = true

          // fetch stored context in background — available on next context request
          assembleStoredContext(userId, userType)
            .then(stored => sessionStore.setStoredContext(sessionId, stored))
            .catch(() => {})
        }
      }

      if (!contextInvalidated) {
        contextCache.invalidate(sessionId)
      }

      return reply.send({ ok: true, eventCount: body.events.length, contextInvalidated })
    }
  )
}
