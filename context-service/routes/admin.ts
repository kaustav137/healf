import { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { store } from '../../db/store'
import { upsertExtractor, setExtractorEnabled, getAllExtractors } from '../registry'

const UpdateWeightSchema = z.object({
  weight: z.number().min(0).max(1),
})

const UpsertExtractorSchema = z.object({
  featureName: z.string().min(1),
  endpointUrl: z.string().url(),
  timeoutMs:   z.number().int().min(50).max(5000).default(200),
  enabled:     z.boolean().default(true),
})

export async function adminRoutes(fastify: FastifyInstance): Promise<void> {
  fastify.get('/admin/registry', async (_req, reply) => {
    return reply.send({ extractors: getAllExtractors() })
  })

  fastify.post('/admin/registry', async (req, reply) => {
    const body = UpsertExtractorSchema.parse(req.body)
    upsertExtractor(body)
    return reply.status(201).send({ ok: true, registered: body.featureName })
  })

  fastify.patch<{ Params: { featureName: string } }>(
    '/admin/registry/:featureName',
    async (req, reply) => {
      const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body)
      const changed = setExtractorEnabled(req.params.featureName, enabled)
      if (!changed) return reply.status(404).send({ error: 'extractor not found' })
      return reply.send({ ok: true, featureName: req.params.featureName, enabled })
    }
  )

  fastify.get('/admin/weights', async (_req, reply) => {
    const weights: Array<{ intent: string; featureName: string; weight: number; updatedAt: number }> = []
    for (const [intent, featureMap] of store.intentWeights) {
      for (const [featureName, entry] of featureMap) {
        weights.push({ intent, featureName, weight: entry.weight, updatedAt: entry.updatedAt })
      }
    }
    weights.sort((a, b) => a.intent.localeCompare(b.intent) || a.featureName.localeCompare(b.featureName))
    return reply.send({ weights })
  })

  // live weight update — takes effect immediately (in-memory store is always current)
  fastify.put<{ Params: { intent: string; featureName: string } }>(
    '/admin/weights/:intent/:featureName',
    async (req, reply) => {
      const { weight } = UpdateWeightSchema.parse(req.body)
      const { intent, featureName } = req.params
      if (!store.intentWeights.has(intent)) store.intentWeights.set(intent, new Map())
      store.intentWeights.get(intent)!.set(featureName, { weight, updatedAt: Date.now() })
      return reply.send({ ok: true, intent, featureName, weight })
    }
  )
}
