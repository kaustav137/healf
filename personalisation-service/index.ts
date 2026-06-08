import Fastify from 'fastify'
import { UserContext, PageResponse } from '../shared/models'
import { applyRules } from './rules'

const PORT = 3003
const CONTEXT_SERVICE = 'http://localhost:3001'

async function fetchContext(sessionId: string): Promise<UserContext> {
  const res = await fetch(`${CONTEXT_SERVICE}/context/${sessionId}`)
  if (!res.ok) throw new Error(`Context service returned ${res.status}`)
  return res.json() as Promise<UserContext>
}

async function main(): Promise<void> {
  const app = Fastify({ logger: false })

  app.get<{
    Params: { pageType: string }
    Querystring: { sessionId?: string }
  }>(
    '/page/:pageType',
    async (req, reply) => {
      const { pageType } = req.params
      const { sessionId } = req.query

      if (!sessionId) {
        return reply.status(400).send({ error: 'sessionId query param required' })
      }

      const context = await fetchContext(sessionId)
      const renderingHints = applyRules(context.intent, context.userType, pageType)

      const response: PageResponse = {
        page:         pageType,
        sessionId,
        userContext:  context,
        renderingHints,
        products:     [],       // STUB: real ranker / product catalogue plugs in here
        contentBlocks: [],      // STUB: CMS integration plugs in here
      }

      return reply.send(response)
    }
  )

  await app.listen({ port: PORT, host: '0.0.0.0' })
  console.log(`[personalisation] http://localhost:${PORT}`)
}

main().catch(e => { console.error(e); process.exit(1) })
