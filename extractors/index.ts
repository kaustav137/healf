import Fastify from 'fastify'
import { z } from 'zod'
import { EventSchema, ExtractorRequest } from '../shared/models'
import { extractHealthTermDensity } from './health-terms'
import { extractCartCommitment } from './cart-commitment'
import { extractProductAffinity } from './product-affinity'
import { extractClinicalSignalWeight } from './clinical-signal'
import { extractSessionUrgency } from './session-urgency'
import { extractRepeatPurchaseSignal } from './repeat-purchase'

const PORT = 3002

type Handler = (req: ExtractorRequest) => number

const HANDLERS: Record<string, Handler> = {
  'health-terms':      extractHealthTermDensity,
  'cart-commitment':   extractCartCommitment,
  'product-affinity':  extractProductAffinity,
  'clinical-signal':   extractClinicalSignalWeight,
  'session-urgency':   extractSessionUrgency,
  'repeat-purchase':   extractRepeatPurchaseSignal,
}

const RequestSchema = z.object({
  events: z.array(EventSchema),
  sessionMeta: z.object({
    userType: z.string(),
    userId:   z.string().nullable(),
    storedContext: z.unknown().nullable(),
  }),
})

async function main(): Promise<void> {
  const app = Fastify({ logger: false })

  app.post<{ Params: { name: string } }>(
    '/extract/:name',
    async (req, reply) => {
      const handler = HANDLERS[req.params.name]
      if (!handler) {
        return reply.status(404).send({ error: `unknown extractor: ${req.params.name}` })
      }
      const body = RequestSchema.parse(req.body) as ExtractorRequest
      const value = handler(body)
      return reply.send({ value })
    }
  )

  app.get('/health', async (_req, reply) =>
    reply.send({ ok: true, extractors: Object.keys(HANDLERS) })
  )

  await app.listen({ port: PORT, host: '0.0.0.0' })
  console.log(`[extractors] http://localhost:${PORT}`)
}

main().catch(e => { console.error(e); process.exit(1) })
