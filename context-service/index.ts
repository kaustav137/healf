import Fastify from 'fastify'
import { eventsRoutes } from './routes/events'
import { contextRoutes } from './routes/context'
import { adminRoutes } from './routes/admin'

const PORT = 3001

async function main(): Promise<void> {
  const app = Fastify({ logger: { level: 'warn' } })

  app.setErrorHandler((error, _req, reply) => {
    if (error.name === 'ZodError') {
      return reply.status(400).send({ error: 'validation_error', issues: JSON.parse(error.message) })
    }
    reply.status(500).send({ error: 'internal_error', message: error.message })
  })

  await app.register(eventsRoutes)
  await app.register(contextRoutes)
  await app.register(adminRoutes)

  await app.listen({ port: PORT, host: '0.0.0.0' })
  console.log(`[context-service] http://localhost:${PORT}`)
}

main().catch(e => { console.error(e); process.exit(1) })
