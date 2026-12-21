# Kundali Astro Chat — Web Application (Vedika-only branch)

Invite-only **private beta** of the Astro Chat web app. **This branch (`vedika-only`) makes
Vedika (https://vedika.io) the single backend for all Jyotish charting, calculations and
chat inference**, and removes every other provider path. It was built as a test
integration and is deployed on a **separate preview Worker** (see Deploy below) — `main`
is untouched.

> **Reading order for a new contributor / agent:**
> 1. this README (architecture, endpoints, how to run/test/deploy, what changed)
> 2. [`docs/VEDIKA.md`](./docs/VEDIKA.md) — the Vedika contract map (endpoints, payloads, billing, privacy)
> 3. [`docs/superpowers/specs/2026-12-21-vedika-only-branch-design.md`](./docs/superpowers/specs/2026-12-21-vedika-only-branch-design.md) — the approved design
> 4. [`docs/superpowers/plans/2026-12-21-vedika-only-webapp.md`](./docs/superpowers/plans/2026-12-21-vedika-only-webapp.md) — task-by-task implementation plan
> 5. `.superpowers/sdd/2026-12-21-vedika-only-webapp/progress.md` — the execution ledger (rulings, deferred minors, review findings; local-only, gitignored — exists in the working clone at `~/Documents/CodingProjects/kundali-proj/webapp`)
> 6. [`UI_SPEC.md`](./UI_SPEC.md) — the FigCraft design extract the UI targets

---

## 1. What this branch is (and is not)

**Goal:** one provider — Vedika — for charts, dasha, transits and chat answers, behind a
thin same-origin Cloudflare Worker relay. No key ever reaches the browser. Without a key
the app runs in the **keyless sandbox** (fixed demo data, $0).

**Done on this branch (commit history over `origin/main` at `2048809`):**

| Area | What changed |
|---|---|
| **Worker rewritten as a Vedika relay** | `worker/index.mjs` + new `worker/vedika.mjs`: `/api/chart` → Vedika kundli + dasha → the app's canonical chart; `/api/gochara` → Vedika transits; `/api/chat` → Vedika AI Query JSON; **new** `/api/chat/stream` → Vedika SSE piped through our own sentence/answer events; `/api/health` reports `{provider:'vedika', mode:'sandbox'\|'production', build:'vedika-only'}` |
| **Removed** | OpenAI/NVIDIA/Anthropic (Claude) LLM machinery, the LLM Lab (page `/settings/llm`, route, `/api/admin/llm`, its Worker-secret writer via the Cloudflare API, all client lab functions), the Vercel Swiss-Ephemeris `chart-api/` project, the local astronomy-engine chart engine (`src/lib/chartEngine.js` is now only `RASHIS`/`NAKSHATRAS` tables), local-heuristic answer fallback, context-assembly and LLM prompt builders (`contextAssembly.js`, `*ForPrompt`), scripted replies (`scriptedReplies.js`), the fake Acharya personas + Astrologers page + live-booking affordances, demo seeded conversations |
| **Frontend chart path** | `src/providers/chart/*` collapsed to one provider (`vedika-worker` → Worker `/api/chart`); no env knobs; `astronomy-engine` dependency removed |
| **Frontend answer path** | `src/providers/answer/*`: `workerAnswerProvider.js` gets `ask()` + `askStream()` (SSE parser with fallbacks); `askWithPrivacy()` anonymises the question, sends birth details + Vedika `conversationId`, mints a per-message `Idempotency-Key`, forwards the beta session; **no fake fallback** — a provider failure throws and the chat shows a calm error |
| **chatStore rewrite** | Single assistant (`ASSISTANT` / `ASTROLOGERS = {vedika: ASSISTANT}`); streaming into the bot bubble; stores `conversationId`, `followUps`, `sources`; legacy stored conversations with removed persona ids (`rajiv`, `meera`, `vikram`, `astro-chat`) migrate to `vedika` and persist back; local title (first-question slice); local-only executive summary; `resetChats()` |
| **Chat UI** | Typing dots while streaming, follow-up chips from Vedika's `followUps`, "Based on:" sources line, honest demo-mode notice when `/api/health` reports `mode:'sandbox'`, DashaPanel's `{forceNew, lockedPrefix, title}` location state now actually seeds the question (was dead code) |
| **Security hardening** | Relay routes (`/api/chart`, `/api/gochara`, `/api/chat`, `/api/chat/stream`) require the beta session (`email` + invite code, `authorizeBeta`); all CORS headers removed (same-origin app); Worker scrubs emails/phones from question text server-side before Vedika sees it (names are anonymised browser-side); the crisis keyword gate runs before any provider call |
| **Billing / wallet** | The local usage meter now spends **Vedika's actual charges** where present and a **published-price estimate** otherwise: chart = $0.02 (kundli $0.01 + dasha $0.01), chat answer = $0.02 (query midpoint $0.01–$0.03), gochara $0.01 surfaced on the response; starting wallet **$5.00 USD**, low-balance banner under $1.00; events carry `{cost, costUsd, estimated}`; Subscription page shows `$5.00 / $5.00` + `$0.02 (est.)` events |
| **Docs/config** | `wrangler.toml` cleaned (only `WORKER_BUILD="vedika-only"` var + secret docs: `VEDIKA_API_KEY`, `GOOGLE_PLACES_API_KEY`, `BETA_INVITE_CODE`); `docs/PROVIDERS.md` replaced by `docs/VEDIKA.md`; README + BETA_SMOKE updated |

**Explicitly not changed (kept from `main`):** UI/design system, screens (Splash, Invite,
Birth details, Creating chart, Chat, Kundali chart, Family, Memory, Services, Reports,
Remedies, Subscription, Support, Settings), `/api/settings` + `/api/account` sync (KV /
Cache API), `/api/places/*` (Google Places with Nominatim fallback), localStorage
persistence (`betaSession.js`), remediation/report capture (`libraryStore.js`),
memory (`memoryStore.js`), i18n (en/hi), two-language plumbing, invite gate.

---

## 2. Architecture

```
Browser (React CRA SPA, same origin)
   │  fetch /api/*
   ▼
Cloudflare Worker (worker/index.mjs  — no framework, platform fetch only)
   ├─ /api/chart      ──► Vedika POST /v2/astrology/kundli  +  POST /v2/astrology/dasha (depth 3)
   │                       (sandbox: /sandbox/kundli, /sandbox/dasha)
   │                       → toCanonicalChart() → the app's canonical chart (ARCHITECTURE §5.3)
   ├─ /api/gochara    ──► Vedika POST /v2/astrology/transits (datetime defaults to now; house from request lagnaRashi)
   ├─ /api/chat       ──► Vedika POST /api/v1/astrology/query      (sandbox: /sandbox/chat/ask)
   ├─ /api/chat/stream──► Vedika POST /api/v1/astrology/query/stream (SSE relay; sandbox: one-shot)
   ├─ /api/health     → {ok, provider:'vedika', mode, places, settingsStore, service, build}
   ├─ /api/settings, /api/account   (beta sync — unchanged from main)
   └─ /api/places/*                  (Google Places / Nominatim — unchanged from main)
   │
   ▼
Vedika API  https://api.vedika.io   (Bearer VEDIKA_API_KEY — Worker secret only)
```

### 2.1 Modes (the one switch)

| | Production | Sandbox (default — what the preview runs today) |
|---|---|---|
| Activation | Worker secret `VEDIKA_API_KEY` set | no secret |
| Upstream paths | `/v2/astrology/*`, `/api/v1/astrology/query[/stream]` | `/sandbox/kundli`, `/sandbox/dasha`, `/sandbox/astrology/transits`, `/sandbox/chat/ask` |
| Data | computed for the real birth details | fixed demo samples (inputs ignored) |
| Cost | kundli/dasha/transits $0.01 each; chat $0.01–0.03 | $0 (billing `charged: 0`) |
| UI | normal | **"Demo mode" notice** in chat + local wallet still deducts the per-request estimate |

`resolveMode(env)` in `worker/vedika.mjs` is the single source of truth. Chat **stream**
does not exist in the sandbox — the Worker answers one-shot (one `sentence` event + the
`answer` event); the client handles both shapes transparently.

### 2.2 The browser-side providers (single path each)

```
src/api.js  createChart(birth)            → getChartProvider().computeNatal(birth, {email, inviteCode})   [Provider → /api/chart]
src/api.js  askOracle({question, locale, conversationId, people, onSentence})
                                           → askWithPrivacy(...)                                            [AnswerProvider → /api/chat[/stream]]
src/providers/chart/index.js   one provider: vedika-worker (remoteChartProvider.js)
src/providers/answer/index.js  askWithPrivacy = anonymize(question) → mint Idempotency-Key → add auth → provider.ask|askStream
src/providers/answer/workerAnswerProvider.js  ask() + askStream() with SSE parsing, typed errors, fallbacks
src/providers/billing/usageMeter.js           USD estimation wallet (localStorage kundali.wallet.v1 / kundali.usage.v1)
```

`setChartProvider` / `setAnswerProvider` / `setUsageMeter` remain as the test seams.

### 2.3 Answer flow (what goes where)

1. **Browser** (`askWithPrivacy`): `anonymizeText(question, people)` replaces the self/family
   profile names with relationship labels (emails/phones too); mints a `crypto.randomUUID()`
   Idempotency-Key; attaches `{email, inviteCode}`; sends `{question, locale, birth, conversationId, anonymousId, email, inviteCode}`.
   **No chart JSON is sent** — Vedika computes from the birth details itself.
2. **Worker** `/api/chat` (or `/api/chat/stream`): `requireBeta` → 400 on missing question →
   crisis keyword gate (`CRISIS_RE`) → `scrubQuestion` (emails/phones → `[email]`/`[phone]`) →
   `fetchChat` / `fetchChatStream` with `Idempotency-Key` forwarded.
3. **Vedika** returns flat or `{success,data}` envelopes; `normalizeChatAnswer` accepts
   `response|answer|text`, `followUps|followUpSuggestions`, `conversationId`, `sources`.
4. **Worker → browser**: `{text, provider:'vedika', used_llm:true, conversationId, followUps, sources, usage:{costUsd}, mode}`;
   stream: `data: {"sentence": "..."}…` then `data: {"answer": {…}}` or `data: {"error": {code, message}}`.
5. **chatStore**: appends the user message, streams sentences into the bot message, on
   resolve stores `conversationId` on the conversation and `followUps`/`sources` on the
   message; on error shows a calm note mapped by `error.code` (`bad_request` → check birth
   details, `rate_limited` → wait a moment, else unreachable). Mid-stream failure keeps the
   partial text + note.

### 2.4 Error mapping (`vedikaErrorResponse` in `worker/index.mjs`)

| Vedika | Worker → browser | Client behavior |
|---|---|---|
| 400 | `400 {error:'bad_request', detail}` | "check birth details" note |
| 429 | `429 {error:'rate_limited', retryAfter}` | "oracle is busy, wait a moment" note; **no** second fallback call |
| 401/403 | `502 {error:'provider_auth'}` (no key details) | generic note |
| 5xx/network | `503 {error:'provider_unavailable'}` | generic note; stream falls back to JSON `/api/chat` |
| Stream open fails 4xx/429 | JSON error response | client sees non-SSE → throws typed error (only 5xx/network fall back to JSON) |
| Stream fails mid-answer | `data: {"error": …}` | partial kept + note (`error.partial`) |

### 2.5 Billing model (as implemented)

- **Vedika's billing block is the source of truth**: `{charged (USD), chargedMillicents, balanceAfter, currency}`
  on kundli, dasha, transits; chat answers report `metadata.cost.costUsd` / stream `billing_completed`.
- **Chart response** carries `provenance.costUsd` (kundli + dasha summed) and `provenance.balanceAfterUsd`.
  **Gochara** carries `costUsd`. **Chat** carries `usage.costUsd`.
- **Local wallet** (`usageMeter.js`): starting **$5.00 USD** (`STARTING_BALANCE_USD`), low-balance under $1.00.
  Each request records an event `{kind, cost, costUsd (actual or null), estimated}`:
  - actual Vedika charge `> 0` wins;
  - otherwise the **published-price estimate** is deducted: chart `$0.02` (`VEDIKA_ESTIMATE_USD.kundli + .dasha`),
    answer `$0.02` (`VEDIKA_ESTIMATE_USD.query`), gochara `$0.01` (surfaced; not separately metered client-side — known minor).
  - sandbox (`charged: 0`) therefore still drains the preview wallet at estimate rates ($5 ÷ $0.02 ≈ 250 requests).
- Wallet is **local to the browser** (localStorage); Subscription page shows `$X.XX / $5.00`, top-up preview credits $5,
  reset → $5.00; low-balance banner reads "$X.XX of estimated Vedika spend left".
- Phase C (real payment gateway, server-side wallet) is untouched and still stubbed (`paymentGateway.js`).

### 2.6 Security / privacy posture (current, honest)

- **Key**: `VEDIKA_API_KEY` exists only as a Worker secret; never in `src/`, `.env`, or client bundles; sandbox sends no auth header; no logging of env; error mapping masks auth failures.
- **Relay auth**: all four relay routes require the beta session (`email` + invite code via `authorizeBeta`); unknown/invalid → `401 {"error":"unauthorized"}` before any upstream call. **No CORS headers** on any API response (same-origin app only).
- **Anonymisation trust boundary (stated in `docs/VEDIKA.md`)**: profile-name anonymisation runs in the **browser**; the Worker adds a server-side email/phone scrub but cannot know family names. Any other name typed into a question (e.g. "my manager Priya Sharma") reaches Vedika, which stores chats including for training — documented, not silently assumed.
- **Crisis gate**: `CRISIS_RE` keyword check runs in the Worker before any Vedika call on both chat routes; returns the scripted helpline reply.
- **β caveat you inherit from `main`**: `/api/account` (cross-device sync — birth details, chart, conversations) authenticates with email + the **public invite code** (`KUNDALI-BETA` default, also in the client bundle). Pre-existing, carried over unchanged, **not fixed on this branch**; needs a per-session token design before widening the beta. Recorded as a security-review ruling.
- localStorage holds birth details, chart, conversations (pre-existing beta trade-off; unchanged).
- The old `/api/admin/llm` route (which could write Worker secrets via the Cloudflare API) and `putWorkerSecret` are **fully gone** (404-tested).

---

## 3. Running it

### 3.1 Local

```bash
cd webapp
npm ci
npm start                                                     # CRA dev server on :3000
                                                              # NOTE: /api/* needs the Worker; the supported local-dev path is `wrangler dev` below
npx wrangler dev --port 8787                                  # serves the Worker + ./build (run `npm run build` first) at http://localhost:8787, sandbox mode, keyless
```

`npm start` alone serves only the SPA; API calls (`/api/chat` etc.) need a Worker. The
supported dev loop is `CI=true npm run build && npx wrangler dev` (same-origin, sandbox,
no login required). `wrangler dev` state lands in `.wrangler/` (gitignored).

### 3.2 Tests & build (all green at `HEAD`)

```bash
node --test worker/vedika.test.mjs worker/index.test.mjs      # 41/41 — offline, fixture-backed (no network)
CI=true npx react-scripts test --watchAll=false               # 84/84 across 12 suites
CI=true npm run build                                         # production build
node worker/smoke.mjs                                         # 4 live checks against the real keyless sandbox
```

- Worker tests: `node --test` (Node ≥ 18; this machine has v22). **Pass explicit file names** — `node --test worker/` does not discover `.test.mjs` files on Node 22 the same way and silently under-runs.
- Test fixture charts: `src/lib/__fixtures__/vedikaChart.json` (canonical chart generated once from the recorded sandbox payloads via `toCanonicalChart`) — used by chartViews/App/onboarding tests instead of the deleted local engine.
- `src/setupTests.js` raises the Jest timeout to 15 s (a 60-test jsdom integration suite occasionally trips the 5 s default under load — pre-existing flake, recorded).
- Worker fixtures: `worker/fixtures/sandbox-{kundli,dasha,transits,chat}.json` — abridged real sandbox recordings (with their `billing` blocks). Tests never hit the network.

### 3.3 Deploy — preview Worker (no merge to main)

The preview is a **separate Cloudflare Worker** in the same account — the production
`kundali-webapp.asmaurya-in.workers.dev` (old `main` build) is untouched.

```bash
npx wrangler whoami                                            # must be logged in (asmaurya.in@gmail.com)
CI=true npm run build
npx wrangler deploy --name kundali-webapp-vedika-preview       # → https://kundali-webapp-vedika-preview.asmaurya-in.workers.dev
```

- **Live preview (sandbox, $0):** https://kundali-webapp-vedika-preview.asmaurya-in.workers.dev
  (invite code `KUNDALI-BETA`; no Vedika key needed).
- **Go production on the preview:** `npx wrangler secret put VEDIKA_API_KEY --name kundali-webapp-vedika-preview`
  (key from https://vedika.io/dashboard, `vk_live_…`, plans from $12/mo). Same Worker then reports `"mode":"production"`.
- **Verify a deploy:** `curl https://kundali-webapp-vedika-preview.asmaurya-in.workers.dev/api/health`
  → old build answers `llm:true, llmProvider:"nvidia", chartRemoteDetail:"swiss-ephemeris", build:"chat-continue-limits-settings"`;
  **vedika-only answers `{"ok":true,"provider":"vedika","mode":"sandbox"|"production","build":"vedika-only"}`.**
  After any deploy Cloudflare takes ~1 minute to propagate (calls in that window can hit the previous version or a transient 1042).
- **Cleanup:** `npx wrangler delete --name kundali-webapp-vedika-preview`.
- **Secrets on the old production worker** (`NVIDIA_API_KEY`, `OPENAI_API_KEY`) become dead config once this branch is deployed there — safe to delete when you merge.

### 3.4 To make this the real production later

1. Optional: run one live paid-key check per the caveat in `docs/VEDIKA.md` (production JSON/stream shapes are normalized defensively — flat **and** `{success,data}` envelopes — but never yet hit with a paid key; the relay falls back gracefully).
2. Merge `vedika-only` → `main` (your Workers Builds pipeline deploys the existing URL), or keep using the preview worker.
3. Set `VEDIKA_API_KEY` secret on that worker; check `/api/health` → `"mode":"production"`.
4. Delete the dead LLM secrets; optionally the old Vercel `kundali-chart-api` project (no longer referenced by any branch code).

---

## 4. Where things live (map)

| Path | Responsibility |
|---|---|
| `worker/index.mjs` | Cloudflare Worker: router + relay handlers (`handleChart`, `handleGochara`, `handleChat`, `handleChatStream`), SSE pump (`pumpVedikaStream`), `requireBeta`, `scrubQuestion`, `crisisReply`, `vedikaErrorResponse`, account/settings/places handlers (unchanged), health |
| `worker/vedika.mjs` | Vedika client: URLs per mode, `vedikaBirthInput`, `fetchKundli/fetchDasha/fetchTransits/fetchChat/fetchChatStream`, `normalizeChatAnswer` (flat/enveloped), `toCanonicalChart`, `toGocharaRows`, `VedikaError`, `chargedUsd` |
| `worker/smoke.mjs` | Live keyless-sandbox smoke: health, chart (asserts `provenance.costUsd`), chat, stream (with beta session auth) |
| `worker/fixtures/*.json` | Abridged recorded sandbox responses (incl. `billing`) |
| `worker/index.test.mjs`, `worker/vedika.test.mjs` | 41 worker tests (routes: auth gate, CORS absence, scrub, error maps, stream relay; client: mappings, modes, billing) |
| `src/api.js` | Browser API façade: `createChart` (passes session auth + meters `provenance.costUsd`), `askOracle` (birth + session + people + onSentence), health, account/settings/places helpers |
| `src/providers/chart/*` | Single chart provider: `vedika-worker` → `/api/chart` (`remoteChartProvider.js`), `types.js` (`CHART_PROVIDER_IDS.vedikaWorker`) |
| `src/providers/answer/*` | `askWithPrivacy` (`index.js`), `workerAnswerProvider.js` (`ask`/`askStream`/SSE parser), `anonymize.js` (kept as-is), `types.js` |
| `src/providers/billing/*` | `usageMeter.js` ($5 USD wallet, estimate/actual logic), `types.js` (`USAGE_KINDS`, `VEDIKA_ESTIMATE_USD`), `paymentGateway.js` (stub) |
| `src/chatStore.js` | Single-assistant chat state: streaming send, `conversationId`, followUps/sources, migration, local title/summary, `resetChats` |
| `src/components/ChatInterface.js` | Conversation UI: typing dots, followUp chips, sources line, demo-mode notice, dasha seed state consumption |
| `src/components/ChartSecondaryPanel.js` | Gochara panel (`fetchSwissGochara` → `/api/gochara` with session auth) |
| `src/components/SubscriptionPage.js` | USD wallet UI (`$X.XX / $5.00`), estimate/actual event lines, top-up/reset preview |
| `src/components/LowBalanceBanner.js` | "$X.XX of estimated Vedika spend left" banner under $1.00 |
| `src/lib/chartEngine.js` | Reference tables only (`RASHIS`, `NAKSHATRAS`) — no ephemeris code |
| `src/lib/chartViews.js` | Derived views (chandra/navamsa/chalit/graha-sthiti/shadbala/gochara), dasha panel builders — consumes the canonical chart unchanged |
| `src/lib/__fixtures__/vedikaChart.json` | Canonical chart fixture for UI tests |
| `docs/VEDIKA.md` | Vedika contract: endpoint table, modes, errors, privacy/trust boundary, billing, limitations, go-live caveat |
| `docs/superpowers/specs/2026-12-21-vedika-only-branch-design.md` | Approved design |
| `docs/superpowers/plans/2026-12-21-vedika-only-webapp.md` | Implementation plan (tasks 1–8) |
| `.superpowers/sdd/2026-12-21-vedika-only-webapp/progress.md` | Local execution ledger: every ruling, deferred minor, review finding (gitignored — not in the repo) |

---

## 5. Known limitations & deferred items (carry these forward)

- **Production Vedika shapes unverified with a paid key** — the relay normalizes flat and
  enveloped chat payloads and captures stream `clause/completed/billing_completed/data_sources/error`
  events per Vedika's docs, but no paid call was ever made. First go-live: send one question,
  confirm the answer renders (caveat in `docs/VEDIKA.md`).
- **Family charts are not sent with questions** — Vedika query takes one birth per question;
  family questions are grounded in the querent's chart only (documented in `docs/VEDIKA.md`).
  The composer chips still insert `@Name` into the question text.
- **Gochara's $0.01 estimate is not separately metered client-side** (chart's $0.02 covers kundli + dasha only).
- **Deferred minors (from reviews)**: `retryAfter` defaults to 0 when the header is absent (not surfaced in copy); a stream closing with clauses but no `completed` event emits an empty answer event (client keeps partial + note); stale "Swiss Ephemeris" comments in `chartViews.js`; unused `astrologers` i18n key; `chatStore.initialState()` re-reads localStorage each render and `deleteConversation` calls `setActiveId` twice; `docs/VEDIKA.md` says the demo-mode notice is "one-time" but it shows per chat mount (implementation is the more honest one).
- **Pre-existing, unchanged**: `/api/account` email+public-invite gate (medium security finding, needs session tokens); birth data in localStorage; the no-op attach-file button; first-name-only anonymisation coverage; crisis keyword list is narrow (paraphrases pass); CRA suite timeout flake (mitigated by 15 s timeout).
- **The wallet is browser-local** — clearing site data resets to $5.00; a real server-backed wallet is Phase C.

## 6. Beta behaviour & screens (unchanged product facts from `main`)

- **Invite gate:** code `KUNDALI-BETA` (override with `REACT_APP_BETA_INVITE_CODE`) + email, stored in `localStorage` (`src/betaSession.js`). The Worker's relay + sync routes check it (`BETA_INVITE_CODE` secret overrides server-side).
- **First run:** Splash → Invite → Birth details → Creating chart → Chat. **Returning users:** open Chat directly; same invite email restores language, birth details and chart via `/api/account`.
- **Language:** English / Hindi (Settings) — synced via `/api/settings` + `/api/account`; Vedika `locale: 'hi'` plumbing exists end-to-end (untested against the paid API).
- **Place of birth:** autocomplete via Worker `/api/places/*` (Google Places with `GOOGLE_PLACES_API_KEY`; OpenStreetMap Nominatim fallback). Selected place passes lat/lon/tz into every Vedika call.
- **Persistence:** birth details, chart, chats, family and settings survive refresh (localStorage); account snapshot syncs to the Worker for cross-device recall (`SETTINGS` KV if bound, else Cache API best-effort).
- **Subscription:** local usage meter + low-balance banner are live (USD estimate wallet, §2.5); payment gateway is a stub until Phase C (no real charges).
- **Feedback:** Support → Send feedback (`REACT_APP_FEEDBACK_EMAIL`, default owner inbox). **Support FAQ** says live astrologers are not part of this branch.
- **Screens/routes:** Splash, Invite, Birth details, Creating chart, Chat, Kundali Chart (+ dasha, gochara, derived views), Family Members, Memory, Services (Remedies / Counseling / Reports), Reports, Remedies, Subscription, Support, Settings. Side panel: Chat, Memory, Kundali Chart, Family, Services, Subscription, Support, Settings. Responsive shell (mobile drawer / desktop rail). Design target: [`UI_SPEC.md`](./UI_SPEC.md).
- **Tester checklist:** [`docs/BETA_SMOKE.md`](./docs/BETA_SMOKE.md) (update it as features land).
- **Deploy note:** Raspberry Pi Docker deploy ([`DEPLOY.md`](./DEPLOY.md)) stays disabled; production/beta is Cloudflare Workers only. `wrangler.toml` holds `[assets]` (CRA `build/`), `[vars] WORKER_BUILD="vedika-only"`, and secret docs (`VEDIKA_API_KEY`, `GOOGLE_PLACES_API_KEY`, `BETA_INVITE_CODE`).

## 7. Ideas for what to build next (from the approved direction)

1. **Per-session tokens for `/api/account` + relay routes** (replace the email + public invite-code gate) — the open security finding.
2. **Paid-key verification pass** + tighten the production SSE parser to the observed event shapes; surface `balanceAfterUsd` from chat/transit responses in the UI.
3. **More Vedika endpoints on the same seam** (panchang, guna-milan compatibility, vimshottari via `/v2/astrology/*`, daily horoscope) — add `fetchX` in `worker/vedika.mjs` + a route in `worker/index.mjs` + fixture/test; no client provider changes needed.
4. **Meter gochara** (record the transits `costUsd`/estimate via a small `recordTransit` in the usage meter).
5. **Merge path**: run the production-shape check, merge `vedika-only` → `main`, set `VEDIKA_API_KEY`, delete dead LLM secrets + the old Vercel chart project; keep this README's architecture notes as the reference.

## 8. Repo facts

- This repo is the `webapp/` child of [asmaurya/kundali-proj](https://github.com/asmaurya/kundali-proj); the mother repo also has `android/` (Flutter, untouched by this branch — its `DevDirectProvider` dev-flavour stub was left as-is per the owner's "child repo only" choice).
- Branch: `vedika-only` off `main` at `2048809`; preview Worker `kundali-webapp-vedika-preview`; production Worker URL (old build) https://kundali-webapp.asmaurya-in.workers.dev.
- Invite code default: `KUNDALI-BETA` (override `BETA_INVITE_CODE` secret / `REACT_APP_BETA_INVITE_CODE`).
- Commit history tells the story task by task (worker → chart provider → answer path → chatStore/UI → removals → docs → review fixes → security fixes → billing → wallet UI).
