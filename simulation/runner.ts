import { SCENARIOS, Scenario } from './scenarios'

const CONTEXT_SERVICE  = 'http://localhost:3001'
const PERSONAL_SERVICE = 'http://localhost:3003'
const SPEED = Number(process.env.SIM_SPEED ?? 5) // default 5× faster than real time

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, Math.max(ms / SPEED, 0)))

function pad(s: string, n: number) { return s.padEnd(n) }

async function postEvents(
  sessionId: string,
  events: Array<{ type: string; payload: Record<string, unknown> }>,
): Promise<boolean> {
  const res = await fetch(`${CONTEXT_SERVICE}/events/${sessionId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ events }),
  })
  if (!res.ok) { console.error(`  ERROR events: ${res.status}`); return false }
  const data = await res.json() as { contextInvalidated?: boolean }
  return data.contextInvalidated ?? false
}

async function poll(sessionId: string): Promise<void> {
  const res = await fetch(`${PERSONAL_SERVICE}/page/homepage?sessionId=${sessionId}`)
  if (!res.ok) { console.error(`  ERROR personalisation: ${res.status}`); return }

  const data = await res.json() as {
    userContext: {
      intent: string; confidence: number; userType: string
      dominantSignal: string; healthFocus: string[]; isMergedSession: boolean
      extras: { features?: Record<string, number>; scores?: Record<string, number> }
    }
    renderingHints: {
      hero: string; productSort: string
      showZoneBanner: boolean; urgencyBadge: boolean; featuredCollection: string | null
    }
  }

  const c = data.userContext
  const h = data.renderingHints

  const intentStr = pad(c.intent, 16)
  const confStr   = `${String(Math.round(c.confidence * 100)).padStart(3)}%`
  const userStr   = pad(c.userType, 12)
  const mergedStr = c.isMergedSession ? ' [merged]' : ''

  console.log(`  intent=${intentStr}  conf=${confStr}  user=${userStr}${mergedStr}`)
  console.log(`  hero=${pad(h.hero, 20)}  sort=${h.productSort}`)
  if (c.healthFocus.length) console.log(`  health-focus: ${c.healthFocus.join(', ')}`)
  if (h.showZoneBanner)     console.log(`  [zone banner active]`)
  if (h.urgencyBadge)       console.log(`  [urgency badge active]`)
  if (h.featuredCollection) console.log(`  featured-collection: ${h.featuredCollection}`)

  const features = c.extras?.features ?? {}
  const FEATURE_ORDER = ['health_term_density', 'cart_commitment', 'product_affinity', 'clinical_signal_weight', 'session_urgency', 'repeat_purchase_signal']
  const featureStr = FEATURE_ORDER
    .map(f => `${f}=${(features[f] ?? 0).toFixed(2)}`)
    .join('  ')
  console.log(`  extractors: ${featureStr}`)

  const scores = c.extras?.scores ?? {}
  const INTENT_ORDER = ['HEALTH_DRIVEN', 'READY_TO_BUY', 'RESEARCHING', 'EXPLORING', 'LOYAL_RETURNING']
  const scoreStr = INTENT_ORDER
    .map(intent => {
      const score = scores[intent] ?? 0
      const marker = intent === c.intent ? '▶' : ' '
      return `${marker}${pad(intent, 16)} ${score.toFixed(3)}`
    })
    .join('\n  ')
  console.log(`  intent scores:\n  ${scoreStr}`)
}

async function waitForServices(): Promise<void> {
  console.log('Waiting for services...')
  for (let i = 0; i < 20; i++) {
    try {
      await fetch(`${CONTEXT_SERVICE}/admin/registry`)
      await fetch(`${PERSONAL_SERVICE}/page/homepage?sessionId=health`)
      console.log('Services ready.\n')
      return
    } catch {
      await sleep(500)
    }
  }
  throw new Error('Services did not start within 10 seconds')
}

async function runScenario(scenario: Scenario): Promise<void> {
  // unique session ID per run — prevents stale state from a previous simulation
  const runId = Date.now().toString(36).slice(-5)
  const sessionId = `${scenario.sessionId}-${runId}`

  console.log('\n' + '═'.repeat(64))
  console.log(`  SCENARIO: ${scenario.name}`)
  console.log(`  ${scenario.description}`)
  console.log('═'.repeat(64))

  const pollSet = new Set(scenario.pollAfter)
  let prevOffsetS = 0

  for (let i = 0; i < scenario.events.length; i++) {
    const { offsetS, event } = scenario.events[i]

    const delayMs = (offsetS - prevOffsetS) * 1000
    if (delayMs > 0) await sleep(delayMs)
    prevOffsetS = offsetS

    const suffix = JSON.stringify(event.payload)
    console.log(`\n  t=${String(offsetS).padStart(4)}s  ${pad(event.type, 18)} ${suffix}`)

    const merged = await postEvents(sessionId, [event])
    if (merged) console.log('  → session merged, stored context refreshed')

    if (pollSet.has(i)) {
      await sleep(80) // let extractors finish
      await poll(sessionId)
    }
  }
}

async function main(): Promise<void> {
  await waitForServices()

  console.log(`Running at ${SPEED}× speed  (set SIM_SPEED=1 for real time)\n`)

  const scenarioArg = process.argv[2]?.toLowerCase()
  const toRun = scenarioArg
    ? SCENARIOS.filter(s => s.name.toLowerCase().includes(scenarioArg))
    : SCENARIOS

  if (toRun.length === 0) {
    console.error(`No scenario matching "${process.argv[2]}"`)
    process.exit(1)
  }

  for (const scenario of toRun) {
    await runScenario(scenario)
    await sleep(3000)
  }

  console.log('\n\nDone.')
}

main().catch(e => { console.error(e); process.exit(1) })
