# Healf — Real-Time User Intent Classification

Take-home submission: Founding Backend Engineer

## Scope and approach

This submission implements the backend classification and personalisation pipeline in full. There is no frontend. The scope boundary is deliberate and defined as follows.

**What is in scope and fully implemented:**

- The event ingestion API that a frontend or mobile client would call to stream browser events (`POST /events/:sessionId`)
- The session model: per-session event buffer, user identity, anonymous-to-registered merge, and stored context lifecycle
- The real-time intent classification pipeline: feature extraction, weighted scoring, confidence, signal decay, and dynamic cache TTL
- The personalisation BFF contract: `GET /page/:pageType?sessionId=` returns a typed `PageResponse` containing the classified `UserContext`, five rendering hints, and typed stub fields for `products` and `contentBlocks`
- Three of the five rendering hints are fully resolved classification decisions: `hero` (4 intent-driven variants: `default`, `health_focused`, `conversion_focused`, `returning_user`), `showZoneBanner` (gated on intent AND `userType === ZONE_MEMBER` — login alone does not open it), and `urgencyBadge`. These are computed from the `intent × pageType` rule table in `personalisation-service/rules.ts`
- Two hints are named slots: `productSort` (4 options: `bestseller`, `health_relevance`, `popularity`, `personalized`) and `featuredCollection` (`health-essentials`, `bestsellers`, `guides-and-bundles`, `your-favourites`, or `null`). The values are correctly derived from intent — they are the contract the frontend reads to know which catalogue segment or CMS slot to fetch. The content behind them is not fetched here

**What is out of scope:**

- The frontend that would call these APIs and render the hints — `renderingHints` tells a frontend *what* to show; building the UI that *shows* it is a separate concern
- Actual product ranking — `products: []` is a typed stub; a real ranker would receive `UserContext` (specifically `healthFocus`, `productAffinities`, and `productSort` from `renderingHints`) and return a sorted list into this field
- The products behind `featuredCollection` named slots — `featuredCollection: 'your-favourites'` is a correctly-derived classification decision; the actual products filling that slot require a catalogue query parameterised by the user's `productAffinities` or purchase history
- CMS content — `contentBlocks: []` is a typed stub; a CMS query parameterised by `intent`, `healthFocus`, and the `featuredCollection` key would populate this field
- Real external data sources — Zone API, orders service, and wearable integrations are mocked with hardcoded responses that are precisely calibrated for the simulation scenarios

**How correctness is demonstrated without a frontend:**

The simulation (`npm run simulate`) replays three realistic user journeys with time-offset events and polls `GET /page/:pageType?sessionId=` — the same endpoint a frontend would call — at key moments. Each poll prints the full classification state: intent, confidence, dominant signal, active feature values, and the rendering hints that would drive the frontend. This makes the pipeline's behaviour directly observable at every stage without a browser.

## Quick start

```bash
npm install
npm run dev          # starts all three services concurrently
# in a separate terminal:
npm run simulate
```

## Services

| Service | Port | Purpose |
|---|---|---|
| context-service | 3001 | session state, event ingestion, intent classification |
| extractors | 3002 | feature extraction HTTP endpoints |
| personalisation-service | 3003 | BFF — what the frontend actually calls |

## Simulation scenarios

```bash
npm run simulate                        # all three scenarios
npm run simulate -- "researcher"        # run a named scenario
SIM_SPEED=1 npm run simulate            # real-time (default is 5×)
```

## Key endpoints

```
POST   /events/:sessionId               emit events (batch)
GET    /context/:sessionId              get current user context
GET    /page/:pageType?sessionId=       personalised page response

GET    /admin/registry                  list feature extractors
POST   /admin/registry                  register new extractor (live)
PATCH  /admin/registry/:name            enable / disable extractor
GET    /admin/weights                   list intent weights
PUT    /admin/weights/:intent/:feature  update weight live
```

## Live demo moves

**Change a weight and watch classification shift:**
```bash
curl -X PUT http://localhost:3001/admin/weights/READY_TO_BUY/cart_commitment \
     -H 'Content-Type: application/json' \
     -d '{"weight": 0.3}'
```

**Register a new extractor (extensibility demo):**
```bash
curl -X POST http://localhost:3001/admin/registry \
     -H 'Content-Type: application/json' \
     -d '{"featureName":"email_engagement","endpointUrl":"http://localhost:3002/extract/email-engagement","timeoutMs":200,"enabled":true}'
```

**Disable an extractor:**
```bash
curl -X PATCH http://localhost:3001/admin/registry/clinical_signal_weight \
     -H 'Content-Type: application/json' \
     -d '{"enabled": false}'
```

## What is implemented

The following are fully working and exercised by the simulation:

- **Event ingestion** — `POST /events/:sessionId` accepts batched browser events, maintains a 120-second sliding window per session, and invalidates the context cache on every write.
- **Session merge** — anonymous → registered transition on `user_login`: user type is upgraded, prior events are preserved, stored context is fetched in the background, and the cache is invalidated.
- **Stored context assembly** — on login, Zone blood panel, purchase history, and connected app data are fetched in parallel and cached for 30 minutes with stale-while-revalidate.
- **Feature extraction** — six extractors running as HTTP endpoints, called in parallel with per-extractor timeouts and 0.0 fallback on failure: `health_term_density`, `cart_commitment`, `product_affinity`, `clinical_signal_weight`, `session_urgency`, `repeat_purchase_signal`.
- **Intent classification** — weighted average scoring across five intents (HEALTH_DRIVEN, READY_TO_BUY, RESEARCHING, EXPLORING, LOYAL_RETURNING), normalised to a confidence value.
- **Dynamic TTL caching** — context cache TTL varies from 8s (active cart) to 45s (cold session) based on current signal strength.
- **Exponential signal decay** — clinical results, product signals, and browsing signals decay over time with configurable half-lives; no explicit rules needed to fade stale signals.
- **Personalisation BFF** — `GET /page/:pageType?sessionId=` is the single endpoint the frontend calls; it fetches context internally and maps `intent × pageType` to rendering hints.
- **Live admin API** — intent weights and the extractor registry can be updated at runtime with no restart; changes take effect on the next classification request.
- **Three simulation scenarios** — scripted sessions with time-offset events and personalisation polls that demonstrate the full pipeline end-to-end.

## What is stubbed

These components have real interfaces and are wired into the pipeline, but return hardcoded data instead of calling real external systems:

| Component | What it stands in for | Why stubbed |
|---|---|---|
| `MockZoneAdapter` | Healf Zone diagnostic API | Requires OAuth and real patient data |
| `MockConnectedAppsAdapter` | Apple Health / Fitbit OAuth APIs | Requires per-user tokens and platform SDKs |
| `MockPurchaseHistoryAdapter` | Internal orders service | Separate system; mock lets scenarios control history precisely |
| `products: []` in PageResponse | Product ranker / catalogue service | Out of scope; field and position in response are part of the stable contract |
| `contentBlocks: []` in PageResponse | CMS (Contentful / Sanity) | Requires a real CMS instance; `healthFocus` in UserContext is designed to be used as CMS query parameters |

## What is assumed

- **Single process, no distributed state** — sessions are in-memory; two instances of context-service would diverge. Redis is the intended fix (the session store interface is the seam).
- **No authentication** — any caller can post events for any session or call the admin API. In production, event endpoints would validate session ownership and admin endpoints would be behind internal network access or a shared secret.
- **User type inferred from ID prefix** — `member-*` → ZONE_MEMBER, `connected-*` → CONNECTED, anything else → REGISTERED. In production this comes from an auth token claim.
- **Event timestamps trusted** — if the client sends a timestamp it is used as-is. In production, server-stamped arrival time should be used for decay calculations to prevent manipulation.
- **Connected apps data not yet consumed** — `MockConnectedAppsAdapter` is wired in and typed, but no extractor currently reads wearable data. It is present as the plumbing for future extractors (e.g. `sleep_deprivation_score`).

## Architecture

See [ARCHITECTURE.md](ARCHITECTURE.md) for detailed reasoning behind every design decision, assumption, and extensibility seam.
