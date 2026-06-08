import { Event } from '../shared/models'

export interface ScenarioEvent {
  offsetS: number
  event: Omit<Event, 'timestamp'>
}

export interface Scenario {
  name: string
  description: string
  sessionId: string
  events: ScenarioEvent[]
  // indices of events after which to poll the personalisation service
  pollAfter: number[]
}

export const SCENARIOS: Scenario[] = [
  {
    name: 'The Researcher',
    description:
      'Anonymous user searches health terms and browses iron products. ' +
      'Starts as EXPLORING (cold session), shifts to RESEARCHING once health searches fire. ' +
      'Without clinical data, search intent alone reaches RESEARCHING — not HEALTH_DRIVEN.',
    sessionId: 'sim-researcher',
    events: [
      { offsetS: 0,  event: { type: 'page_landed',     payload: { page: 'homepage' } } },
      { offsetS: 3,  event: { type: 'search_query',    payload: { query: 'low ferritin fatigue' } } },
      { offsetS: 8,  event: { type: 'product_viewed',  payload: { product_id: 'iron-complex', dwell_ms: 8000 } } },
      { offsetS: 18, event: { type: 'product_viewed',  payload: { product_id: 'iron-bisglycinate', dwell_ms: 12000 } } },
      { offsetS: 32, event: { type: 'search_query',    payload: { query: 'b12 absorption fatigue supplements' } } },
      { offsetS: 40, event: { type: 'product_viewed',  payload: { product_id: 'b12-methylcobalamin', dwell_ms: 9000 } } },
      { offsetS: 52, event: { type: 'category_browse', payload: { category: 'energy-supplements' } } },
    ],
    pollAfter: [0, 2, 4, 6],
  },

  {
    name: 'The Zone Member Merge',
    description:
      'Anon browsing → cart add (READY_TO_BUY) → login reveals Zone membership (still READY_TO_BUY — ' +
      '3-day-old blood panel too decayed to shift intent alone) → fresh clinical result flips to HEALTH_DRIVEN ' +
      '→ user browses sleep → clinical signal time-decays visibly.',
    sessionId: 'sim-zone-merge',
    events: [
      { offsetS: 0,   event: { type: 'page_landed',     payload: { page: 'homepage' } } },
      { offsetS: 5,   event: { type: 'product_viewed',  payload: { product_id: 'iron-complex', dwell_ms: 8000 } } },
      { offsetS: 18,  event: { type: 'product_viewed',  payload: { product_id: 'iron-bisglycinate', dwell_ms: 12000 } } },
      { offsetS: 30,  event: { type: 'cart_add',        payload: { product_id: 'iron-complex' } } },
      { offsetS: 44,  event: { type: 'user_login',      payload: { user_id: 'member-123' } } },
      { offsetS: 45,  event: { type: 'clinical_result', payload: { marker: 'ferritin', value: 8, flag: 'low' } } },
      { offsetS: 120, event: { type: 'product_viewed',  payload: { product_id: 'magnesium-sleep', dwell_ms: 5000 } } },
      { offsetS: 150, event: { type: 'category_browse', payload: { category: 'sleep-supplements' } } },
    ],
    pollAfter: [0, 3, 4, 5, 7],
  },

  {
    name: 'The Returning Buyer',
    description:
      'Registered user logs in and navigates straight to products they have bought before. ' +
      'Stored purchase history overlap (magnesium, vitamin-d3 are repeat purchases) fires ' +
      'repeat_purchase_signal → LOYAL_RETURNING from the first product view. ' +
      'Adding omega-3 (new product, not in history) dilutes the overlap signal; ' +
      'cart_commitment saturates → READY_TO_BUY takes over on the final cart add.',
    sessionId: 'sim-returning',
    events: [
      { offsetS: 0,  event: { type: 'user_login',     payload: { user_id: 'user-456' } } },
      { offsetS: 1,  event: { type: 'page_landed',    payload: { page: 'homepage' } } },
      { offsetS: 4,  event: { type: 'product_viewed', payload: { product_id: 'magnesium-glycinate', dwell_ms: 6000 } } },
      { offsetS: 10, event: { type: 'cart_add',       payload: { product_id: 'magnesium-glycinate' } } },
      { offsetS: 13, event: { type: 'product_viewed', payload: { product_id: 'vitamin-d3', dwell_ms: 3000 } } },
      { offsetS: 17, event: { type: 'cart_add',       payload: { product_id: 'vitamin-d3' } } },
      { offsetS: 20, event: { type: 'product_viewed', payload: { product_id: 'omega-3-bundle', dwell_ms: 4000 } } },
      { offsetS: 25, event: { type: 'cart_add',       payload: { product_id: 'omega-3-bundle' } } },
    ],
    pollAfter: [0, 2, 5, 7],
  },
]
