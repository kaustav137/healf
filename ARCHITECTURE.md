# Architecture

## System overview

Three independent HTTP services wired together:

```
Browser / simulation
       │
       ├─▶ POST /events/:sessionId (batch)           ← send browser events
       │         │
       │   context-service :3001
       │         │──── parallel HTTP ──▶ extractors :3002
       │         │◀─── feature values ──
       │
       └─▶ GET /page/:pageType?sessionId=            ← request a personalised page
                 │
         personalisation-service :3003
         (BFF — Backend for Frontend:
          a dedicated backend that assembles
          data from internal services and
          returns exactly what the frontend needs)
                 │
                 │ GET /context/:sessionId (internal)
                 ▼
           context-service :3001
                 │──── parallel HTTP ──▶ extractors :3002
                 │◀─── feature values ──
                 ▼
           UserContext { intent, confidence, ... }
                 │
         applyRules(intent × pageType)
                 │
                 ▼
         PageResponse { userContext, renderingHints, products[], contentBlocks[] }
                 │
                 ▼
          Browser / simulation
```

The simulation calls `GET /page/:pageType?sessionId=` — not context-service directly. Every poll in the simulation exercises the full chain: personalisation-service → context-service → extractors → back up. This is the same call the real frontend would make.

Available page types: `homepage`, `search`, `product`. Any unrecognised page type falls back to `DEFAULT_HINTS`.

**Why three services instead of one?**

Each service has a different scaling profile and a different reason to change:

- **context-service** is read-heavy and stateful. Every page load hits it. It owns session state, the classification cache, and the weight table. Isolating it means the team responsible for classification accuracy can deploy independently of the BFF.
- **extractors** are CPU-bound and stateless. Each extractor is a pure function. They can be scaled horizontally, replaced with an ML scoring endpoint, or added to without touching the context-service codebase. Running them behind HTTP means a new extractor can be written in any language.
- **personalisation-service** is the BFF — it knows about page surfaces and rendering rules. It can be owned by the frontend team. The rendering decisions (what layout to show, what to sort by) are policy, not core classification logic, and they change on a different cadence.

Keeping the context-service internal (not directly called by the frontend) is deliberate. The frontend contract is the `PageResponse` shape — not the raw `UserContext`. This means internal context fields can be refactored freely without breaking frontend integrations.

---

## Intent classification pipeline

On every `GET /context/:sessionId`:

1. **Cache check** — return immediately if `UserContext` is fresh (TTL set by last classification).
2. **Session lookup** — `getOrCreate()` ensures the session always exists, even on first contact.
3. **Stored context** — fetch once per authenticated session: Zone blood panel, purchase history, connected apps. Cached 30 min, stale-while-revalidate.
4. **Event window** — last 120 seconds of raw events, filtered in `session-store.ts`.
5. **Feature extraction** — `Promise.all` across all active extractors with per-extractor timeout and 0.0 fallback on failure.
6. **Classification** — weighted average score per intent, normalised to confidence.
7. **TTL computation** — shorter when high-value signals are active.
8. **Cache write** — `UserContext` stored with computed TTL.

**Why re-classify on every request instead of using a push model?**

A push model (classify when events arrive, push result to a store) would require the events endpoint to complete classification before returning — adding 200ms+ to every event POST. Or it would require a message queue and a separate worker. The pull model chosen here is simpler: classification happens lazily when the context is actually needed (a page load). The dynamic TTL controls how stale the result can get between page loads without an explicit cache invalidation.

**Why a 120-second event window?**

The window needs to be long enough to capture a meaningful browsing arc (view → compare → cart → checkout can span 2–3 minutes) but short enough that old signals don't suppress new ones. At 120s, a clinical result from early in the session remains in the window for the full browse. Beyond that, the exponential decay model in the clinical signal extractor handles fading. If the product has sessions that commonly span longer (e.g. wish-list building over 10 minutes), this constant should be tunable per session type.

---

## Signal model

Each signal type carries a base weight and a half-life. Effective weight decays exponentially:

```
effectiveWeight = base × 0.5^(ageSeconds / halfLifeS)
```

| Signal | Base | Half-life | Reasoning |
|---|---|---|---|
| `clinical_result` | 0.9 | 300s | A blood test result is the strongest health signal available. It stays relevant for ~5 minutes — long enough to shape the whole session after login, short enough that a user who browses something unrelated for 10 minutes should have their intent re-evaluated. |
| `product_affinity` | 0.8 | 120s | Product views are strong signals but they go stale fast. A product viewed 2 minutes ago is much less relevant than one viewed 10 seconds ago. |
| `cluster_signal` | 0.5 | 180s | Placeholder for future cohort/cluster signals (e.g. "users like this tend to buy X"). Mid-strength, medium decay. Not currently wired to any extractor. |
| `anon_browsing` | 0.2 | 60s | Anonymous browsing is a weak, rapidly-decaying signal. It informs EXPLORING classification but should yield immediately when stronger signals appear. |

**Why exponential decay and not a threshold or a sliding window?**

Thresholds are binary — a signal is either relevant or not. A sliding window drops signals suddenly when they leave the boundary. Exponential decay gives a smooth, interpretable curve: a clinical result is 90% as strong at 0s, 78% at 1 minute, 50% at 5 minutes, 25% at 10 minutes. This matches the intuition that "the user just saw their ferritin result" is urgent, while "the user saw their ferritin result 20 minutes ago and has since browsed three unrelated categories" is much less so — with no rule explicitly encoding that.

---

## Feature extractor architecture

Extractors are HTTP endpoints on a separate service. The context-service calls them in parallel with `Promise.all`. A slow or failed extractor returns 0.0 — the classifier degrades gracefully.

**Why HTTP instead of direct function calls?**

Direct function calls would be simpler and faster, but would couple the extractor logic tightly to the context-service process. HTTP gives four real benefits:

1. **Independent deployment** — extractors can be rewritten in Python (for sklearn/numpy compatibility), deployed as Lambda functions, or replaced with a real-time ML scoring endpoint, without touching context-service.
2. **Per-extractor circuit breaking** — the 200ms timeout per extractor means a slow third-party enrichment endpoint can't block classification. The classifier just scores without that feature.
3. **Hot registration** — new extractors can be registered via `POST /admin/registry` without restarting context-service. The registry is the seam.
4. **Observability** — each extractor call is a discrete HTTP request that can be traced, timed, and monitored independently.

**Why 200ms timeout?**

A p99 page load budget of ~500ms leaves room for one round trip to context-service (~100ms) plus the parallel extractor fan-out. 200ms per extractor means even a slow one doesn't blow the budget. In production, extractor timeouts should be tuned per-extractor based on observed p95 latency.

**How to add a new extractor:**

1. Implement the handler: `(req: ExtractorRequest) => number` in `extractors/`.
2. Register it in the `HANDLERS` map in `extractors/index.ts`.
3. Add it to the registry: `POST /admin/registry { featureName, endpointUrl, timeoutMs, enabled }`.
4. Add intent weight rows for it: `PUT /admin/weights/:intent/:featureName`.

No other code needs to change. The classifier reads active extractors from the registry at classification time.

---

## Intent weights

Weights live in the in-memory store (`db/store.ts`), seeded from `config/weights.ts` on startup. They can be updated live via admin endpoint — changes take effect on the next classification request.

**Why seed from code rather than a database?**

The original design used SQLite for persistence, but native compilation of `better-sqlite3` failed in the target environment (Windows, missing SDK). The in-memory seed approach was chosen as the replacement because:

- The seed values are the authoritative definition of the model — they belong in version control, not in a database that can drift.
- Runtime weight updates via the admin API are for iteration and experimentation, not primary storage. In production, a weight change would be: update `config/weights.ts`, commit, deploy. The admin API is a convenience for live tuning without a deploy cycle.
- SQLite (or Postgres) would be the correct choice for production if audit logging of weight changes is required.

**What the weights mean and why these values:**

Each weight controls how much a feature contributes to an intent's score. The score for an intent is the weighted average of all its feature values:

```
score(intent) = Σ(feature_value × weight) / Σ(weights)
```

Dividing by total weight normalises across intents with different numbers of features, so an intent with 3 features isn't automatically favoured over one with 1.

Key design choices in the seed values:

- `HEALTH_DRIVEN` weights `clinical_signal_weight` at 0.9 — the highest single weight in the table. Clinical data is the most reliable signal Healf has (it comes from actual blood tests). `health_term_density` at 0.8 because active health searches are the next-best proxy when no clinical data is available.
- `READY_TO_BUY` weights `cart_commitment` at 0.9 — a user with items in their cart is the clearest purchase signal. `session_urgency` at 0.4 because fast, focused sessions correlate with purchase intent.
- `EXPLORING` has only `product_affinity: 0.3` and no `session_urgency`. This was deliberate: removing `session_urgency` from EXPLORING prevents a fast session from being misclassified as purposeful browsing. EXPLORING is the default for passive, undirected behaviour. It should only win when the user is looking at products without any stronger signal.
- `LOYAL_RETURNING` weights `repeat_purchase_signal` at 0.9 — the highest weight in its row. This is an exclusive feature not shared with any other intent: it reads `storedContext.purchaseHistory` and returns the fraction of currently-viewed products that exist in the user's purchase history. An anonymous user or a new user with no history scores 0, so LOYAL_RETURNING never wins over EXPLORING for users without prior purchases. It is demonstrated in Scenario 3: the user views magnesium-glycinate (in their history, `repeat: true`) → `repeat_purchase_signal = 1.0` → LOYAL_RETURNING wins before any cart adds. Adding omega-3 (not in history) dilutes the signal to 0.667, and once cart_commitment saturates at 3 adds, READY_TO_BUY overtakes.

**How to update weights without a deploy:**

```bash
PUT /admin/weights/READY_TO_BUY/cart_commitment
{ "weight": 0.95 }
```

Takes effect immediately. The in-memory store is always live — no cache to flush.

---

## Session merge (anonymous → registered)

When a `user_login` event arrives:

1. Session's `userId` and `userType` are updated in-place — anonymous events are preserved.
2. `storedContext` is nulled — forces re-fetch with authenticated identity.
3. Context cache is invalidated — next request recomputes from scratch.
4. Stored context is assembled in the background (Zone data, purchase history, connected apps) and stored on the session when ready.
5. Response includes `contextInvalidated: true` so the frontend knows to re-fetch immediately rather than waiting for the TTL.

**Why preserve anonymous events?**

The pre-login browsing path is often the most signal-rich part of a session. A user who searched "low ferritin symptoms", read two product pages, and then created an account has given strong intent signals before ever logging in. Discarding those events and reclassifying from a cold start would produce a worse first-post-login classification. Merging keeps the full context.

**Why fire-and-forget for stored context assembly?**

`assembleStoredContext` calls up to three external adapters (Zone API, connected apps, order service) in parallel. In production these are real network calls. Blocking the `/events` response on them would add latency to the event ingestion path — which runs on every user interaction. The background approach means the event response is fast, and the stored context is available before the first post-login page load (which typically happens 100–500ms later). If the stored context isn't ready yet, the `GET /context` route fetches it synchronously as a fallback.

**Why null `storedContext` on merge?**

An anonymous session has no stored context. After login, the user might be a Zone member with abnormal blood markers — that data changes the classification entirely. Without nulling, the session would serve the next context request using the anonymous profile (null) even though the Zone data is now available. Nulling forces a fetch with the authenticated identity on the next context request.

**`resolveUserType` and the naming convention:**

User type is inferred from the ID prefix (`member-*` → ZONE_MEMBER, `connected-*` → CONNECTED). This is a demo convention. In production, user type would come from an auth token claim or a profile service lookup. The function is the single point to swap: replace the prefix check with a real API call and nothing else changes.

---

## Caching layers

| Layer | TTL | What it holds | Rationale |
|---|---|---|---|
| `ContextCache` | 8–45s (dynamic) | Full `UserContext` — classification result | Prevents re-running the full extractor pipeline on every page load. TTL is shortest when the session is actively changing (cart hot, clinical result fresh) and longest when idle. |
| `session.storedContext` | 30 min (stale-while-revalidate) | Zone data, purchase history, connected apps | External adapter calls are slow (in production). Stored context changes rarely within a session — Zone results don't change mid-browse; purchase history updates only on checkout. 30 min is a safe cache window. |

**Why dynamic TTL on the context cache?**

A fixed TTL would either be too long (stale results during active shopping) or too short (unnecessary re-classification during idle browsing). The dynamic TTL ties cache lifetime to signal strength:

- `cart_commitment > 0.5` → 8s. A user actively adding to cart may change intent every few seconds.
- `clinical_signal_weight > 0.5` → 15s. Fresh clinical data should be reflected quickly but doesn't change second-to-second.
- `product_affinity > 0.3` → 20s. Active product browsing warrants more frequent refresh.
- Default → 45s. An idle or cold session doesn't need frequent reclassification.

**Why stale-while-revalidate for stored context?**

Blocking a classification on a 30-minute-expired stored context fetch would add 100–500ms to a page load. Stale-while-revalidate returns the old context immediately for the current request and starts a background refresh. The next request (seconds later) will have fresh data. For Zone blood panels and purchase history — which change on timescales of days, not minutes — this tradeoff is correct.

---

## Personalisation service (BFF — Backend for Frontend)

The personalisation service is a thin BFF. It calls the context service, then maps `intent × pageType → RenderingHints` via a static rule table.

**Why a BFF instead of having the frontend call context-service directly?**

1. **Separation of concerns** — `UserContext` is a classification output: intent, confidence, features. `RenderingHints` is a rendering policy: which hero to show, whether to display the Zone banner. These are different concerns. The BFF is the translation layer between classification and presentation.
2. **Frontend shielding** — the context-service API can evolve (new fields, changed intent names) without breaking the frontend, as long as the BFF's `PageResponse` contract is stable.
3. **Future expansion** — the BFF is where product ranking and CMS integration plug in. The pattern is already in place: `products: []` and `contentBlocks: []` are explicit extension points in `PageResponse`. A ranker receives the `UserContext` and returns a sorted product list; the CMS receives it and returns relevant content blocks. Neither of those integrations require changes to context-service.

**Why a static rule table instead of dynamic rules or ML-based rendering decisions?**

The rule table (`personalisation-service/rules.ts`) is keyed by `"INTENT:pageType"`. This is intentionally simple:

- Rules are readable and auditable. A product manager can look at the table and understand exactly what a HEALTH_DRIVEN user sees on the homepage.
- Adding a new page surface is a one-line addition to the RULES object — no deploy of context-service needed.
- The table degrades to `DEFAULT_HINTS` for any unmatched combination, so new intents or page types don't produce errors — they just show the default layout until an explicit rule is added.

In production, this table would likely move to a CMS or feature-flag system so product decisions don't require code changes.

**`showZoneBanner` gating:**

Rules can declare `showZoneBanner: true`, but `applyRules()` ANDs this with `userType === ZONE_MEMBER`. This separation means:
- The rule expresses intent ("health-focused pages should offer the Zone diagnostic")
- The gate enforces eligibility ("only show it to users who are actually Zone members")
- Adding new user tiers (e.g. `ZONE_TRIAL`) only requires changing the gate condition, not the rules.

**Rendering hints — fields, values, and the stub boundary:**

`RenderingHints` has five fields. Three are fully resolved classification decisions. Two are named slots — the string is correctly derived from intent, but the content behind it lives in a downstream system that is out of scope.

| Field | Type | Resolved here | What a real frontend does with it |
|---|---|---|---|
| `hero` | string enum | Yes | Selects a hero banner component by name. Four variants are defined. |
| `productSort` | string enum | Named slot | Passes the value as a sort parameter to the product ranker or catalogue API. No actual sorting occurs — `products: []` is empty. |
| `featuredCollection` | `string \| null` | Named slot | Passes the value as a segment or CMS key to retrieve the collection's products. The string is the contract; the products behind it are not fetched here. |
| `showZoneBanner` | boolean | Yes | Conditionally renders the Zone diagnostic upsell banner. |
| `urgencyBadge` | boolean | Yes | Conditionally renders social-proof copy ("X people viewing this"). |

**`hero` variants:**

- `default` — no personalisation; shown on cold sessions (EXPLORING, confidence 0) or unmatched page types.
- `health_focused` — clinical and symptom-led messaging. Shown for `HEALTH_DRIVEN` and `RESEARCHING`. Implies copy referencing health goals, deficiency symptoms, or diagnostic context.
- `conversion_focused` — purchase-oriented framing with strong CTAs. Shown for `READY_TO_BUY`. Typically includes social proof ("bestseller", "trusted by X customers") and urgency.
- `returning_user` — welcome-back framing. Shown for `LOYAL_RETURNING`. Implies "welcome back" copy and visual prominence given to the user's previously purchased products.

**`productSort` options:**

- `bestseller` — default fallback; no personalisation applied.
- `health_relevance` — products ranked by relevance to the user's identified health concerns. A ranker would read `healthFocus` from `UserContext` to parameterise this.
- `popularity` — trending products; well-suited for `READY_TO_BUY` sessions where social proof reduces friction.
- `personalized` — ranked by affinity to this specific user's history. A ranker would read `productAffinities` and `storedContext.purchaseHistory` from `UserContext`.

**`featuredCollection` values:**

These are named slots, not product lists. The string tells the frontend which catalogue segment or CMS collection to surface. The actual products behind each slot are a catalogue or CMS concern — not computed here.

| Value | Shown for | What the slot represents |
|---|---|---|
| `null` | EXPLORING, unmatched rules | No featured collection rendered. |
| `health-essentials` | HEALTH_DRIVEN | Products curated for deficiency or clinical support. A CMS editor or product manager defines the contents. |
| `bestsellers` | READY_TO_BUY | Top-selling products; adds social proof for users already close to purchasing. Resolves via a catalogue popularity query. |
| `guides-and-bundles` | RESEARCHING | Editorial bundles designed for users still learning. A CMS slot keyed to educational content. |
| `your-favourites` | LOYAL_RETURNING | A personalised slot containing items from this user's purchase history. In production, the frontend passes the user ID or `productAffinities` to the catalogue to resolve which specific products to show. |

---

## Stored context adapters

### What they are and why they exist

Every time a user logs in, the system needs to fetch their long-term profile from sources outside the current session. This profile — blood panel results, purchase history, wearable data — is called the **stored context**. It is assembled once per authenticated session and cached for 30 minutes.

The adapters are the components that fetch each slice of this profile. They exist because the classifier needs data that cannot be derived from the current session's events alone. A user who logs in and immediately adds iron supplements to their cart looks identical (from session events) to a user who always buys iron supplements and is re-stocking. The stored context is what breaks that tie: purchase history shows repeat behaviour; a Zone blood panel showing low ferritin explains why.

Without stored context, intent classification is purely reactive — it can only respond to what the user does in the current session. With it, the system can classify correctly from the very first post-login event, because it already knows who the user is.

### How assembly works

`assembleStoredContext(userId, userType)` fires all adapter calls in parallel with `Promise.all`. Adapters that are not applicable to the user's tier return immediately with null or an empty array — they do not block the others. The full assembly resolves at the speed of the slowest applicable adapter.

This is triggered in two places:
- **On `user_login`** — fired in the background (fire-and-forget) so the event POST returns immediately. The stored context is stored on the session when ready, typically before the first post-login page load.
- **On `GET /context/:sessionId`** — if a userId is present but `storedContext` is still null (background fetch hasn't resolved yet), it is fetched synchronously here as a fallback before classification proceeds.

### The three current adapters

**Zone adapter (`context-service/adapters/zone.ts`)**

Fetches the user's blood panel from Healf's Zone diagnostic service. The blood panel is the highest-value signal in the system: abnormal markers (low ferritin, low B12) directly justify a `HEALTH_DRIVEN` classification even before any session behaviour. The Zone adapter only fires for `ZONE_MEMBER` and `CONNECTED` users — users who have actually taken a Zone blood test. For everyone else it returns null immediately.

The panel data feeds the `clinical_signal_weight` extractor. A marker flagged `low` or `high`, time-decayed by how long ago the test was taken, contributes to the clinical signal score. A 3-day-old abnormal result still meaningfully elevates `HEALTH_DRIVEN` confidence. A 30-day-old result has decayed to near zero.

The mock returns: ferritin=8 (low), B12=180 (low), vitamin_D=42 (normal), testosterone=12 (normal), all tested 3 days ago. This is calibrated to make the clinical signal extractor produce a non-trivial but decayed score from the stored panel, so the simulation can demonstrate the decay effect when a fresh in-session `clinical_result` event then fires.

**Connected apps adapter (`context-service/adapters/connected-apps.ts`)**

Fetches wearable and health app data (Apple Health, Fitbit, MyFitnessPal). Only fires for `CONNECTED` users. Returns metrics like daily steps, average sleep hours, and active calories.

This data is currently not consumed by any extractor — it is in the stored context but no feature reads from it. It is included because:
- It is structurally present and typed (`ConnectedAppData[]` in `StoredContext`) so future extractors can access it without schema changes.
- It demonstrates that the adapter layer is designed for sources beyond Healf's own data — third-party integrations plug in here.
- Planned extractors like `sleep_deprivation_score` (low avg sleep hours → recommend sleep supplements) or `activity_level_score` (high steps → recommend performance nutrition) would read from this field.

The mock returns one Apple Health record: 6,200 steps/day, 6.1h sleep, synced 1 hour ago. No simulation scenario currently exercises a `CONNECTED` user, so this adapter's data never influences classification in the demo.

**Purchase history adapter (`context-service/adapters/purchase-history.ts`)**

Fetches the user's order history from the orders service. Fires for any non-anonymous user. Returns a list of past purchases with product IDs, categories, and purchase dates.

Purchase history feeds two things:
- **`deriveHealthGoals()`** in the assembler — converts purchase categories into a priority-ranked concern list (e.g. a user who bought 2 sleep products and 1 energy product has `healthGoals = [sleep: 0.67, energy: 0.33]`). This is attached to `StoredContext` and available to any extractor via `sessionMeta.storedContext`.
- **`repeat_purchase_signal` extractor** — reads `storedContext.purchaseHistory` and computes the fraction of currently-viewed products that the user has bought before. This is the primary driver of `LOYAL_RETURNING` classification. A product the user has never bought scores 0 for this extractor regardless of session behaviour.

The mock returns 3 purchases: iron-complex (energy, 30 days ago), magnesium-glycinate (sleep, 14 days ago, repeat), vitamin-d3 (immunity, 7 days ago). The `repeat: true` on magnesium-glycinate is a field designed to support `LOYAL_RETURNING` classification — a user re-buying the same product is a stronger signal than a first-time purchase.

### Is this set exhaustive?

No. The three current adapters cover Healf's own data sources (Zone diagnostics, order history) and one third-party category (wearables). The full picture of what could enrich stored context includes:

| Potential adapter | What it provides | Intent relevance |
|---|---|---|
| Email engagement | Open/click history on health content emails | RESEARCHING, HEALTH_DRIVEN |
| Subscription status | Active supplement subscriptions | LOYAL_RETURNING |
| GP / clinician referral | Whether user was referred by a healthcare provider | HEALTH_DRIVEN |
| Onboarding quiz answers | Self-reported health goals and concerns | HEALTH_DRIVEN, RESEARCHING |
| Loyalty tier | Points balance, tier level | LOYAL_RETURNING |
| Content consumption | Which health guides or articles have been read | RESEARCHING |
| Return/refund history | Products the user returned | Reduces product_affinity for those items |

`UserDataConsent` in `shared/models.ts` already has an `emailEngagement` field — this was named explicitly to document that email history is a planned source, not an oversight.

### How to add a new adapter

The pattern is deliberately uniform. Every adapter follows the same contract:

```typescript
interface SomeAdapter {
  fetch(userId: string): Promise<SomeData | null>
}
```

To add a new one:

1. **Define the data shape** in `shared/models.ts` (e.g. `SubscriptionStatus`).
2. **Add the field** to `StoredContext` so it travels with the assembled profile.
3. **Implement the adapter** as a class in `context-service/adapters/`. The mock goes here first; the real implementation replaces it later.
4. **Wire it into `assembleStoredContext()`** — add it to the `Promise.all` call, gated on whichever user tiers should have it.
5. **Write or update an extractor** to read the new field from `sessionMeta.storedContext` and produce a feature value.
6. **Add weight rows** for the new feature via the admin API or `config/weights.ts`.

Steps 1–4 are entirely within the adapter layer. Steps 5–6 are entirely within the extractor layer. The context-service routes, classifier, and personalisation service require no changes.

### Gating by user type

The assembler gates each adapter call on `userType`:

```typescript
const isZone      = userType === ZONE_MEMBER || userType === CONNECTED
const isConnected = userType === CONNECTED
const isRegistered = userType !== ANONYMOUS
```

This is intentional. Calling the Zone API for an anonymous user would be both pointless (no userId to look up) and a privacy violation (fetching medical data without consent or identity). Each adapter only fires when the user's tier guarantees the data exists and the user has consented to its use. New adapters should follow the same pattern: define which tier(s) gate the call, and return null or `[]` immediately for all others.

---

## What else is stubbed and why

| Component | Status | Why stubbed | How to extend |
|---|---|---|---|
| `products: []` in PageResponse | Empty stub | Product ranking requires a catalogue service and a ranking algorithm — both out of scope. The field is typed as `unknown[]` to allow any shape without breaking the contract. | Pass `UserContext` to a ranking service; receive a sorted product list; populate `products`. The `healthFocus` and `productAffinities` fields in `UserContext` are the natural ranking inputs. |
| `contentBlocks: []` in PageResponse | Empty stub | CMS integration (Contentful, Sanity, etc.) requires a real CMS instance and content modelling. | Query the CMS with `intent` and `healthFocus` as filters; populate `contentBlocks`. The `healthFocus` field (e.g. `["energy/fatigue", "sleep"]`) is designed to be usable as CMS query parameters directly. |
| In-memory session store | No persistence | Sessions are lost on restart. For a demo running in a single process this is acceptable. In production, sessions would need to survive service restarts and horizontal scaling. | Replace `InMemorySessionStore` with a Redis-backed implementation. The interface (`getOrCreate`, `appendEvent`, `getEventWindow`, `mergeUser`, `setStoredContext`) is the seam — the context-service only calls these methods, never accesses the Map directly. |
| ML classifier backend | Weighted dot product | The weighted average over feature values is a linear model — interpretable, fast, and easy to tune. It is not learned from data. | The `classify()` function signature returns `ClassifierResult`. Replace the weighted dot product with a call to a real ML model (e.g. a trained XGBoost ranker or a neural session model) that receives the same `FeatureVector` and returns the same shape. Nothing else needs to change. |
| Cross-session anon persistence | Not implemented | Anonymous sessions are identified by a client-generated `sessionId`. If the user clears cookies, the session is lost. For the demo this is fine. | Persist sessions by fingerprint (device + browser hash) or by linking the anon session ID to a cookie that survives navigation. The session store is the only place this needs to change. |
| Auth on admin endpoints | None | The admin API (`/admin/registry`, `/admin/weights`) is open in the demo. Any caller can update weights or register extractors. | Add a shared secret header check or mTLS at the gateway level. The admin routes are Fastify plugins — middleware can be applied at plugin registration time without touching route logic. |

---

## Assumptions and trade-offs

**Single process, no distributed state**

All three services are independent processes on localhost. There is no shared memory, message bus, or distributed cache. This is fine for the demo and for a single-region monolith, but breaks under horizontal scaling: if two context-service instances run, their in-memory session stores diverge. The fix is a Redis session store (see above). The assumption is documented explicitly so it is not forgotten.

**Event timestamps are trusted**

Events sent by the client may include a `timestamp` field. If present, it is used as-is. This means a client could send backdated events. In production, timestamps should be validated server-side: the server stamps arrival time, and the client-provided timestamp is used only for ordering within a batch (not for decay calculations). The decay formula in the clinical signal extractor uses `Date.now() - e.timestamp` — a backdated timestamp would produce an artificially low decay, inflating the signal.

**User IDs are arbitrary strings with a naming convention**

`resolveUserType` infers `UserType` from the ID prefix. This is a demo shortcut. The contract it implies (any ID starting with `member-` is a Zone member) could not hold in a real system where user IDs are UUIDs or opaque tokens. The function is the single seam for this logic and is trivially replaceable.

**No authentication on any endpoint**

`POST /events/:sessionId` accepts any session ID from any caller. Any caller can post events for any session. In production:
- The events endpoint should validate that the caller's auth token matches the session's user (or is an anonymous session the caller owns via cookie).
- The admin endpoints should be behind internal network access or a shared secret.
- The context endpoint should validate the sessionId belongs to a session the caller has access to.

**Feature values are floats in [0, 1]**

All extractors return a float clamped to `[0, 1]`. The classifier normalises scores by total weight, so the relative magnitudes matter, not the absolute values. If an extractor returns a value outside [0, 1], the context-service clamps it: `Math.max(0, Math.min(1, v))`. This is the only validation — there is no semantic validation of what the number means.

**`health_term_density` scores demand-side signals only**

The health terms extractor deliberately excludes `product_viewed` events. A product ID like `magnesium-glycinate` contains health terms, but the user didn't choose that label — the product catalogue did. Scoring it would mean every product view of any health product would inflate the health-term signal, turning READY_TO_BUY sessions into RESEARCHING ones. Only `search_query` and `category_browse` reflect what the user is actively looking for.

**`session_urgency` requires ≥ 2 events**

With a single event, the engagement rate is `1 event / ~0s span = ∞ events/min`, capped at the maximum. This would score urgency at 1.0 for any session with a single `page_landed` event, causing READY_TO_BUY to win over EXPLORING on cold sessions (READY_TO_BUY has the highest urgency weight at 0.4). The ≥ 2 guard prevents this. The tradeoff is that a session with exactly one event always gets urgency = 0, which is correct: one event is no information about engagement rate.

**`EXPLORING` has no `session_urgency` weight**

EXPLORING is the residual intent — it wins when no stronger signal is present. Adding `session_urgency` to it would mean a fast page load with no products, searches, or cart activity would score EXPLORING highly, which would then compete with intents that have better signals. Instead, EXPLORING should only win by default (no signals) or when `product_affinity` is non-trivial but all other signals are weak. Removing the urgency weight keeps EXPLORING as a true "we don't know yet" classification.

**`classify()` returns `EXPLORING` with `confidence: 0` when all features are 0**

Rather than returning a meaningless normalised score when the total is 0, the classifier special-cases the cold session. EXPLORING with confidence 0 is the explicit signal that "this is a brand-new session with no data". Callers can check `confidence === 0` to show a generic experience rather than a personalised one.

---

## Extending the system

**Adding a new intent**

1. Add to the `Intent` enum in `shared/models.ts`.
2. Add weight rows to `INTENT_WEIGHTS_SEED` in `config/weights.ts` (or via admin API at runtime).
3. Add rendering rules to `personalisation-service/rules.ts`.
4. No changes to extractors or the classifier — `scoreIntents()` iterates all enum values automatically.

**Adding a new page surface**

1. Add a new key to `RULES` in `personalisation-service/rules.ts`: `"INTENT:newPage"`.
2. No other changes needed. Unmatched combinations fall back to `DEFAULT_HINTS`.

**Adding a new feature extractor**

1. Implement `(req: ExtractorRequest) => number` in `extractors/`.
2. Add to `HANDLERS` in `extractors/index.ts`.
3. Register via `POST /admin/registry`.
4. Add weight rows via `PUT /admin/weights/:intent/:featureName`.
5. Context-service picks it up on next classification with no restart.

**Moving from in-memory to Redis**

Replace `InMemorySessionStore` with a Redis-backed class that implements the same five methods. Replace `ContextCache` with a Redis-backed cache (or use Redis TTL natively). The rest of the codebase is unchanged.

**Moving from mock adapters to real APIs**

Each adapter is a class implementing a one-method interface (`fetch(userId)`). Replace the mock class with a real HTTP client class. Register the dependency in `assembler.ts`. No changes to the context-service routes or classifier.
