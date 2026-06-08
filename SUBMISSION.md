# Healf — Real-Time User Intent Classification

**Submission: Founding Backend Engineer**

---

## What this is

A real-time intent classification and personalisation backend for a health e-commerce homepage. As a user browses, events stream in — product views, search queries, cart actions, login. The pipeline classifies their intent continuously across five categories (HEALTH_DRIVEN, READY_TO_BUY, RESEARCHING, EXPLORING, LOYAL_RETURNING) and exposes a personalisation BFF contract: a single `GET /page/:pageType?sessionId=` endpoint that a frontend calls to get the classified user context and a set of rendering hints that drive what the page shows.

There is no frontend. That's a deliberate scope boundary. The backend produces the contract a frontend reads — which hero variant, which product collection slot, whether to show an urgency badge, how to sort products. Building the UI that renders those hints is a separate concern.

External data sources — Healf Zone diagnostic API, purchase history, connected health apps — are mocked with calibrated responses. The mocks implement real adapter interfaces, so swapping in live integrations is a substitution, not a redesign.

---

## Structure

Three services, one shared config, one simulation harness. Each service communicates over HTTP.

**`context-service` (port 3001) — the stateful core**

Owns session state, event ingestion, and intent classification. On each event write, it invalidates the context cache. On user login, it fans out to the Zone, purchase history, and connected apps adapters in parallel and caches the result for 30 minutes with stale-while-revalidate. Classification calls all six extractors in parallel with per-extractor timeouts (200ms each), falls back to 0.0 on failure, and applies exponential signal decay before scoring. Cache TTL varies dynamically from 8 seconds during an active cart session to 45 seconds cold — no explicit rules, just a function of current signal strength.

**`extractors` (port 3002) — stateless feature workers**

Six HTTP endpoints, each receiving the full event buffer and stored context and returning a single `0.0–1.0` scalar: `health_term_density`, `cart_commitment`, `product_affinity`, `clinical_signal_weight`, `session_urgency`, `repeat_purchase_signal`. Stateless by design — horizontally scalable, individually replaceable, testable in isolation.

**`personalisation-service` (port 3003) — the BFF**

One endpoint. Calls context-service internally, runs an `intent × pageType` rule table, and returns `UserContext + renderingHints`. Three hints are fully resolved classification decisions: `hero` (four variants: `default`, `health_focused`, `conversion_focused`, `returning_user`), `showZoneBanner` (gated on both intent AND `userType === ZONE_MEMBER` — login alone doesn't open it), and `urgencyBadge`. Two hints are named slots: `productSort` and `featuredCollection`. The values are correctly derived from intent and are the contract the frontend reads to know which catalogue segment or CMS slot to fetch. The content behind those slots is not fetched here.

**`simulation/`** — not a service, a verification harness

`scenarios.ts` defines three user journeys as time-offset event arrays. `runner.ts` replays them against the live HTTP endpoints and polls `GET /page/homepage` at key moments — the same call a frontend makes. Each poll prints the full classification state: intent, confidence, all six feature values, all five intent scores, and the rendering hints. This makes the pipeline's behaviour directly observable without a browser.

---

## Simulation scenarios

The three scenarios are designed to exercise distinct classification paths and demonstrate specific pipeline properties: cold-start behaviour, session merge, clinical signal gating, decay, and purchase history overlap.

### Scenario 1 — The Researcher

An anonymous user arrives, searches "low ferritin fatigue" and "b12 absorption", and dwells on iron supplement product pages.

**What this demonstrates:** The search intent ceiling. A user who researches health topics without clinical data will reach RESEARCHING but not HEALTH_DRIVEN. That ceiling is intentional — HEALTH_DRIVEN requires clinical weight, not just vocabulary.

**Arc:** EXPLORING (cold) → RESEARCHING (health terms fire after first product view) → RESEARCHING holds as product affinity climbs.

```
════════════════════════════════════════════════════════════════
  SCENARIO: The Researcher
  Anonymous user searches health terms and browses iron products. Starts as EXPLORING
  (cold session), shifts to RESEARCHING once health searches fire. Without clinical
  data, search intent alone reaches RESEARCHING — not HEALTH_DRIVEN.
════════════════════════════════════════════════════════════════

  t=   0s  page_landed        {"page":"homepage"}
  intent=EXPLORING         conf=  0%  user=ANONYMOUS
  hero=default               sort=bestseller
  extractors: health_term_density=0.00  cart_commitment=0.00  product_affinity=0.00  clinical_signal_weight=0.00  session_urgency=0.00  repeat_purchase_signal=0.00
  intent scores:
   HEALTH_DRIVEN    0.000
   READY_TO_BUY     0.000
   RESEARCHING      0.000
  ▶EXPLORING        0.000
   LOYAL_RETURNING  0.000
```

Cold session — all signals at zero, falls to EXPLORING default. `hero=default`, no featured collection.

```
  t=   3s  search_query       {"query":"low ferritin fatigue"}

  t=   8s  product_viewed     {"product_id":"iron-complex","dwell_ms":8000}
  intent=RESEARCHING       conf= 39%  user=ANONYMOUS
  hero=health_focused        sort=health_relevance
  health-focus: energy/fatigue
  featured-collection: guides-and-bundles
  extractors: health_term_density=1.00  cart_commitment=0.00  product_affinity=0.27  clinical_signal_weight=0.00  session_urgency=0.70  repeat_purchase_signal=0.00
  intent scores:
   HEALTH_DRIVEN    0.495
   READY_TO_BUY     0.236
  ▶RESEARCHING      0.708
   EXPLORING        0.273
   LOYAL_RETURNING  0.095
```

One health search term fires `health_term_density=1.0`. RESEARCHING (0.708) overtakes EXPLORING (0.273). Hero flips to `health_focused`, featured collection becomes `guides-and-bundles`, sort shifts to `health_relevance`. HEALTH_DRIVEN is close (0.495) but held back by zero `clinical_signal_weight`.

```
  t=  18s  product_viewed     {"product_id":"iron-bisglycinate","dwell_ms":12000}

  t=  32s  search_query       {"query":"b12 absorption fatigue supplements"}
  intent=RESEARCHING       conf= 36%  user=ANONYMOUS
  hero=health_focused        sort=health_relevance
  health-focus: energy/fatigue
  featured-collection: guides-and-bundles
  extractors: health_term_density=1.00  cart_commitment=0.00  product_affinity=0.39  clinical_signal_weight=0.00  session_urgency=0.80  repeat_purchase_signal=0.00
  intent scores:
   HEALTH_DRIVEN    0.505
   READY_TO_BUY     0.295
  ▶RESEARCHING      0.759
   EXPLORING        0.387
   LOYAL_RETURNING  0.134
```

Second health search term. `product_affinity` climbing as more products are viewed. RESEARCHING (0.759) holds. HEALTH_DRIVEN at 0.505 — still second, still no clinical data.

```
  t=  40s  product_viewed     {"product_id":"b12-methylcobalamin","dwell_ms":9000}

  t=  52s  category_browse    {"category":"energy-supplements"}
  intent=RESEARCHING       conf= 31%  user=ANONYMOUS
  hero=health_focused        sort=health_relevance
  health-focus: energy/fatigue
  featured-collection: guides-and-bundles
  extractors: health_term_density=1.00  cart_commitment=0.00  product_affinity=0.80  clinical_signal_weight=0.00  session_urgency=0.90  repeat_purchase_signal=0.00
  intent scores:
   HEALTH_DRIVEN    0.516
   READY_TO_BUY     0.459
  ▶RESEARCHING      0.917
   EXPLORING        0.798
   LOYAL_RETURNING  0.277
```

Three products viewed, category browsed. `product_affinity=0.80`, `session_urgency=0.90` (many events in a short window). RESEARCHING (0.917) is decisive. READY_TO_BUY (0.459) creeping up from affinity + urgency alone — no cart, no clinical signal.

---

### Scenario 2 — The Zone Member Merge

An anonymous user browses products and adds one to cart, then logs in as a Zone member. Their existing blood panel is 3 days old. A fresh clinical result arrives immediately after login.

**What this demonstrates:** Three things together — session merge preserving prior events, the decay model distinguishing a stale panel from a fresh result, and the zone banner's double-gate requiring both intent and user type simultaneously.

**Arc:** EXPLORING (cold) → READY_TO_BUY (cart add) → READY_TO_BUY holds after login (stale panel, double-gate not met) → HEALTH_DRIVEN (fresh clinical result, zone banner opens) → HEALTH_DRIVEN holds as decay is visible on `clinical_signal_weight`.

```
════════════════════════════════════════════════════════════════
  SCENARIO: The Zone Member Merge
  Anon browsing → cart add (READY_TO_BUY) → login reveals Zone membership (still
  READY_TO_BUY — 3-day-old blood panel too decayed to shift intent alone) → fresh
  clinical result flips to HEALTH_DRIVEN → user browses sleep → clinical signal
  time-decays visibly.
════════════════════════════════════════════════════════════════

  t=   0s  page_landed        {"page":"homepage"}
  intent=EXPLORING         conf=  0%  user=ANONYMOUS
  hero=default               sort=bestseller
  extractors: health_term_density=0.00  cart_commitment=0.00  product_affinity=0.00  clinical_signal_weight=0.00  session_urgency=0.00  repeat_purchase_signal=0.00
  intent scores:
   HEALTH_DRIVEN    0.000
   READY_TO_BUY     0.000
   RESEARCHING      0.000
  ▶EXPLORING        0.000
   LOYAL_RETURNING  0.000
```

Cold anonymous session. Default state.

```
  t=   5s  product_viewed     {"product_id":"iron-complex","dwell_ms":8000}
  t=  18s  product_viewed     {"product_id":"iron-bisglycinate","dwell_ms":12000}

  t=  30s  cart_add           {"product_id":"iron-complex"}
  intent=READY_TO_BUY      conf= 33%  user=ANONYMOUS
  hero=conversion_focused    sort=popularity
  health-focus: energy/fatigue
  [urgency badge active]
  featured-collection: bestsellers
  extractors: health_term_density=0.00  cart_commitment=0.33  product_affinity=0.39  clinical_signal_weight=0.00  session_urgency=0.80  repeat_purchase_signal=0.00
  intent scores:
   HEALTH_DRIVEN    0.084
  ▶READY_TO_BUY     0.445
   RESEARCHING      0.213
   EXPLORING        0.387
   LOYAL_RETURNING  0.221
```

Cart add fires. `cart_commitment=0.33`, `product_affinity=0.39`, `session_urgency=0.80`. READY_TO_BUY (0.445) takes over. Hero flips to `conversion_focused`, urgency badge active, featured collection `bestsellers`.

```
  t=  44s  user_login         {"user_id":"member-123"}
  → session merged, stored context refreshed
  intent=READY_TO_BUY      conf= 29%  user=ZONE_MEMBER  [merged]
  hero=conversion_focused    sort=popularity
  health-focus: energy/fatigue
  [urgency badge active]
  featured-collection: bestsellers
  extractors: health_term_density=0.00  cart_commitment=0.33  product_affinity=0.39  clinical_signal_weight=0.00  session_urgency=0.80  repeat_purchase_signal=0.50
  intent scores:
   HEALTH_DRIVEN    0.084
  ▶READY_TO_BUY     0.445
   RESEARCHING      0.213
   EXPLORING        0.387
   LOYAL_RETURNING  0.417
```

Session merges — prior events preserved, user type upgrades to ZONE_MEMBER, stored context loads. The 3-day-old blood panel is present but `clinical_signal_weight=0.00` — it has decayed to near-zero. READY_TO_BUY holds. Zone banner is still closed: `showZoneBanner` requires `HEALTH_DRIVEN AND ZONE_MEMBER`. Being a Zone member alone is not enough.

```
  t=  45s  clinical_result    {"marker":"ferritin","value":8,"flag":"low"}
  intent=HEALTH_DRIVEN     conf= 26%  user=ZONE_MEMBER  [merged]
  hero=health_focused        sort=health_relevance
  health-focus: energy/fatigue
  [zone banner active]
  featured-collection: health-essentials
  extractors: health_term_density=0.00  cart_commitment=0.33  product_affinity=0.39  clinical_signal_weight=0.90  session_urgency=0.80  repeat_purchase_signal=0.50
  intent scores:
  ▶HEALTH_DRIVEN    0.510
   READY_TO_BUY     0.445
   RESEARCHING      0.213
   EXPLORING        0.387
   LOYAL_RETURNING  0.417
```

Fresh clinical result arrives. `clinical_signal_weight` spikes to 0.90. HEALTH_DRIVEN (0.510) overtakes READY_TO_BUY (0.445). Both conditions are now met — intent is HEALTH_DRIVEN, user is ZONE_MEMBER — so the zone banner opens. Hero flips to `health_focused`, featured collection becomes `health-essentials`.

```
  t= 120s  product_viewed     {"product_id":"magnesium-sleep","dwell_ms":5000}

  t= 150s  category_browse    {"category":"sleep-supplements"}
  intent=HEALTH_DRIVEN     conf= 25%  user=ZONE_MEMBER  [merged]
  hero=health_focused        sort=health_relevance
  health-focus: energy/fatigue, sleep
  [zone banner active]
  featured-collection: health-essentials
  extractors: health_term_density=1.00  cart_commitment=0.30  product_affinity=0.76  clinical_signal_weight=0.86  session_urgency=0.90  repeat_purchase_signal=0.33
  intent scores:
  ▶HEALTH_DRIVEN    0.922
   READY_TO_BUY     0.582
   RESEARCHING      0.904
   EXPLORING        0.762
   LOYAL_RETURNING  0.474
```

~105 seconds after the clinical result. `clinical_signal_weight` has decayed from 0.90 to 0.86 — decay is visible on the raw value. Sleep browsing adds `health_term_density=1.0` and broadens `health-focus` to include sleep. HEALTH_DRIVEN (0.922) is now dominant. Zone banner stays open.

---

### Scenario 3 — The Returning Buyer

A registered user logs in immediately and navigates to products they have bought before. The purchase history contains magnesium and vitamin D3. They then add a new product (omega-3) not in their history.

**What this demonstrates:** The `repeat_purchase_signal` extractor's mechanics directly, and how two intents compete as signals shift. LOYAL_RETURNING is purchase-history-anchored; READY_TO_BUY is cart-saturated. A single new-product cart add is enough to tip the balance.

**Arc:** EXPLORING (cold, no product views yet) → LOYAL_RETURNING (purchase history overlap fires on first view) → LOYAL_RETURNING holds (both cart items in history) → READY_TO_BUY (omega-3 dilutes overlap, cart saturates).

```
════════════════════════════════════════════════════════════════
  SCENARIO: The Returning Buyer
  Registered user logs in and navigates straight to products they have bought before.
  Stored purchase history overlap (magnesium, vitamin-d3 are repeat purchases) fires
  repeat_purchase_signal → LOYAL_RETURNING from the first product view. Adding omega-3
  (new product, not in history) dilutes the overlap signal; cart_commitment saturates
  → READY_TO_BUY takes over on the final cart add.
════════════════════════════════════════════════════════════════

  t=   0s  user_login         {"user_id":"user-456"}
  → session merged, stored context refreshed
  intent=EXPLORING         conf=  0%  user=REGISTERED   [merged]
  hero=default               sort=bestseller
  extractors: health_term_density=0.00  cart_commitment=0.00  product_affinity=0.00  clinical_signal_weight=0.00  session_urgency=0.00  repeat_purchase_signal=0.00
  intent scores:
   HEALTH_DRIVEN    0.000
   READY_TO_BUY     0.000
   RESEARCHING      0.000
  ▶EXPLORING        0.000
   LOYAL_RETURNING  0.000
```

Login fires immediately. Stored context loads — purchase history is cached. But `repeat_purchase_signal` requires viewed products to compute overlap. With no product views yet, it returns 0.0. All signals at zero, falls to EXPLORING default.

```
  t=   1s  page_landed        {"page":"homepage"}

  t=   4s  product_viewed     {"product_id":"magnesium-glycinate","dwell_ms":6000}
  intent=LOYAL_RETURNING   conf= 42%  user=REGISTERED   [merged]
  hero=returning_user        sort=personalized
  health-focus: sleep
  featured-collection: your-favourites
  extractors: health_term_density=0.00  cart_commitment=0.00  product_affinity=0.22  clinical_signal_weight=0.00  session_urgency=0.70  repeat_purchase_signal=1.00
  intent scores:
   HEALTH_DRIVEN    0.074
   READY_TO_BUY     0.217
   RESEARCHING      0.144
   EXPLORING        0.220
  ▶LOYAL_RETURNING  0.468
```

First product view. Magnesium is in the purchase history — overlap = 1/1 = 1.0. `repeat_purchase_signal=1.00`. This exclusive signal tips classification to LOYAL_RETURNING (0.468) over EXPLORING (0.220). Hero flips to `returning_user`, featured collection `your-favourites`, sort `personalized`. No urgency badge.

```
  t=  10s  cart_add           {"product_id":"magnesium-glycinate"}
  t=  13s  product_viewed     {"product_id":"vitamin-d3","dwell_ms":3000}

  t=  17s  cart_add           {"product_id":"vitamin-d3"}
  intent=LOYAL_RETURNING   conf= 39%  user=REGISTERED   [merged]
  hero=returning_user        sort=personalized
  health-focus: sleep
  featured-collection: your-favourites
  extractors: health_term_density=0.00  cart_commitment=0.60  product_affinity=0.24  clinical_signal_weight=0.00  session_urgency=0.80  repeat_purchase_signal=1.00
  intent scores:
   HEALTH_DRIVEN    0.084
   READY_TO_BUY     0.514
   RESEARCHING      0.160
   EXPLORING        0.240
  ▶LOYAL_RETURNING  0.631
```

Both cart items are in purchase history. `repeat_purchase_signal=1.00` holds, `cart_commitment=0.60`. LOYAL_RETURNING (0.631) strengthens. READY_TO_BUY (0.514) is rising on cart commitment but can't yet overtake.

```
  t=  20s  product_viewed     {"product_id":"omega-3-bundle","dwell_ms":4000}

  t=  25s  cart_add           {"product_id":"omega-3-bundle"}
  intent=READY_TO_BUY      conf= 36%  user=REGISTERED   [merged]
  hero=conversion_focused    sort=popularity
  health-focus: sleep
  [urgency badge active]
  featured-collection: bestsellers
  extractors: health_term_density=0.00  cart_commitment=0.80  product_affinity=0.30  clinical_signal_weight=0.00  session_urgency=0.90  repeat_purchase_signal=0.67
  intent scores:
   HEALTH_DRIVEN    0.095
  ▶READY_TO_BUY     0.643
   RESEARCHING      0.189
   EXPLORING        0.296
   LOYAL_RETURNING  0.572
```

Omega-3 is not in purchase history. Viewed products are now {magnesium, vitamin-d3, omega-3} — overlap = 2/3 = 0.667. `repeat_purchase_signal` drops to 0.67. `cart_commitment` climbs to 0.80 (3 items). READY_TO_BUY (0.643) overtakes LOYAL_RETURNING (0.572). Hero flips to `conversion_focused`, urgency badge active, featured collection `bestsellers`.

---

## A decision I'm proud of: the extractor registry

The classifier doesn't know extractor names. It asks a runtime-configurable registry for what's currently enabled, calls them all in parallel, and handles each result independently. The registry and the intent weight table are both mutable at runtime through the admin API — no restart required.

This separation is the design principle: *what signals exist* and *how they're combined* change at different rates and for different reasons. Operational tuning (disable a noisy extractor, adjust a weight after observing a pattern) is a different kind of change from adding a new signal for a new feature. Making them independently mutable means neither requires a deployment.

In practice:

```bash
# register a new extractor — takes effect on the next classification request
curl -X POST http://localhost:3001/admin/registry \
     -H 'Content-Type: application/json' \
     -d '{"featureName":"sleep_score","endpointUrl":"http://localhost:3002/extract/sleep","timeoutMs":200,"enabled":true}'

# tune a weight without redeploying
curl -X PUT http://localhost:3001/admin/weights/READY_TO_BUY/cart_commitment \
     -H 'Content-Type: application/json' \
     -d '{"weight": 0.3}'
```

---

## A decision I'm uncertain about: the scoring formula

Intent scores are computed as a normalised weighted average — sum of (feature × weight) divided by total weight for that intent. It's simple and interpretable, but it has a mathematical property that caused a real bug during development.

EXPLORING has a single feature: `product_affinity × 0.3`. Because there's only one term, its score always equals `product_affinity` exactly — dividing by a weight sum of 0.3 cancels out. LOYAL_RETURNING shares that feature but has a weight sum of 2.3, so it always scores lower on product affinity alone. The result was that LOYAL_RETURNING was mathematically unreachable: any scenario where a user would realistically be classified as loyal was also a scenario where EXPLORING scored higher on the shared feature.

The fix was to add `repeat_purchase_signal` as a feature exclusive to LOYAL_RETURNING — a signal measuring what fraction of currently-viewed products appear in the user's purchase history. With a weight of 0.9, it gives LOYAL_RETURNING an advantage that EXPLORING has no access to. This works, and Scenario 3 demonstrates it.

But the underlying issue is unresolved: the scoring formula means that intent taxonomy and feature ownership have to be co-designed carefully. Add a new intent that shares too many features with an existing single-feature intent and you'll hit the same ceiling. The pragmatic workaround is exclusive signals. The principled fix is a different scoring model — softmax over learned embeddings would handle decision boundaries implicitly rather than requiring them to be engineered. For a v1 rules-based system at this scale this is the right trade-off. For something supporting ten or more intents where a data scientist isn't auditing every new feature addition, I'd revisit it.

---

## How this extends to production

The seams are already present. Production is substitution, not rewrite:

| Current | Production replacement |
|---|---|
| `Map<string, Session>` in memory | Redis — the session store interface is already the boundary |
| `MockZoneAdapter` | Real Zone API call behind a circuit breaker |
| `MockPurchaseHistoryAdapter` | Call to internal orders service |
| `products: []` stub in PageResponse | Product ranker receiving `UserContext.productAffinities` and `renderingHints.productSort` |
| `contentBlocks: []` stub | CMS query parameterised by `intent` and `featuredCollection` key |
| Single process | Each service containerised; extractors behind an internal load balancer |
| No auth on admin API | Internal network restriction or mTLS |
