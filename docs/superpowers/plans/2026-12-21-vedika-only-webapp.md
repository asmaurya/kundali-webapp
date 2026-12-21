# Vedika-only Webapp Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Vedika the single backend for all charting, calculations and chat inference on the `vedika-only` branch of kundali-webapp, removing every other connection option (OpenAI/NVIDIA LLM, Anthropic/Claude adapter, LLM Lab, Vercel Swiss chart API, local astronomy-engine, scripted replies, fake astrologers).

**Architecture:** The existing Cloudflare Worker becomes a pure Vedika relay: `/api/chart` → Vedika kundli + dasha → canonical chart; `/api/chat` and new `/api/chat/stream` → Vedika query (JSON + SSE); `/api/gochara` → Vedika transits. No key set → keyless sandbox. The browser keeps calling the same `/api/*` routes; the pluggable ChartProvider/AnswerProvider layers collapse to the single Vedika path; all LLM provider machinery, the LLM Lab console and `chart-api/` are deleted.

**Tech Stack:** React 18 + react-scripts (CRA) + MUI (unchanged UI); Cloudflare Worker (ESM, platform `fetch` only, no new deps); CRA Jest for `src/**`; `node --test` with `.mjs` for `worker/**`.

**Spec:** `docs/superpowers/specs/2026-12-21-vedika-only-branch-design.md` — decisions, endpoints and constraints below argue from it.

## Global Constraints

- Branch `vedika-only` of `asmaurya/kundali-webapp` only; no commits to mother or android repos.
- Vedika base `https://api.vedika.io`. Production only with Worker secret `VEDIKA_API_KEY` (never in client code, CRA `.env`, or committed files). Key absent → sandbox mode.
- Production endpoints: `POST /v2/astrology/kundli`, `POST /v2/astrology/dasha` (body `depth: 3`), `POST /v2/astrology/transits`, `POST /api/v1/astrology/query`, `POST /api/v1/astrology/query/stream`. Sandbox: `POST /sandbox/kundli`, `POST /sandbox/dasha`, `POST /sandbox/astrology/transits`, `POST /sandbox/chat/ask` (no stream variant — sandbox stream falls back to one-shot JSON emitted as a single sentence event).
- Vedika body fields: `{datetime, latitude, longitude, timezone}` (timezone IANA or `+HH:MM`); transits accept `datetime` omitted = now plus `natalMoonSign`; chat accepts `{question, birthDetails, conversationId, language}`; questions ≤ 2000 chars; `Idempotency-Key` header per user message; 429 → honour `Retry-After` header.
- Chat answer normalization: `response` (fallback `text`) + `followUps` OR `followUpSuggestions` (both spellings exist) + `conversationId` + `sources`.
- Canonical chart = the shape `chart-api/lib/natal.js::computeNatalChart` returns today (schema_version 1, lagna, grahas, houses, dasha `{system, current, periods}`, summary, birth, provenance) with `provenance.provider = 'vedika'` — all chart screens consume it unchanged.
- SSE relay protocol (ours): zero or more `data: {"sentence": "…"}` events, then one `data: {"answer": {…}}`, then close. Errors before the first sentence → the browser silently falls back to `POST /api/chat`.
- The server-side crisis keyword gate in `handleChat` stays.
- No new npm dependencies anywhere. `npm test` (CRA Jest) and `npm run build` must stay green.
- Every task ends with a commit on `vedika-only`.

## Review Focus

Input classes the screens will meet that no screen's happy path covers — each pinned by a test in the owning task:

1. **Vedika 429 (sandbox limits) and 400 (bad birth fields)** must surface as calm, typed messages — not a raw JSON dump or a fake reply. Pinned in Task 2 (route tests) and Task 4 (chatStore error path).
2. **Stream dies mid-answer** — partial text is kept, `conversationId` preserved if the answer event arrived, spinner stops. Pinned in Task 4 (askStream mid-stream failure test).
3. **Old localStorage from `main`** contains conversations with removed persona ids (`rajiv`, `meera`, `vikram`) — they must render under the single assistant, never crash. Pinned in Task 5 (storage migration test).
4. **Sandbox mode is the default** and must be honest: `/api/health` reports `mode`, and the chat UI shows a one-time calm notice that answers are demo samples while no key is set. Pinned in Tasks 2 and 6.
5. **Question with a family member's name** is anonymised before it reaches Vedika (names never leave); family charts are NOT attached. Pinned in Task 4 (askWithPrivacy anonymisation test with `people`).

---

### Task 1: Vedika client module for the Worker

**Files:**
- Create: `worker/vedika.mjs`
- Create: `worker/vedika.test.mjs`
- Create: `worker/fixtures/sandbox-kundli.json`, `worker/fixtures/sandbox-dasha.json`, `worker/fixtures/sandbox-transits.json`, `worker/fixtures/sandbox-chat.json` (abridged recorded sandbox responses — captured live via curl before this task, trimmed with `jq` to the fields the mapping consumes so no SVG/interpretation bloat enters the repo)

**Interfaces (produced; Task 2 consumes all of these):**

```js
// worker/vedika.mjs — ESM, platform fetch only, every fetch wrapper takes { fetchImpl = fetch } for tests
export const VEDIKA_BASE = 'https://api.vedika.io';
export function resolveMode(env)                // 'production' if env.VEDIKA_API_KEY else 'sandbox'
export function vedikaBirthInput(birth)        // {date,time,place,lat,lon,tzOffsetHours} -> {datetime, latitude, longitude, timezone}
export async function fetchKundli(env, birth, { fetchImpl, idempotencyKey })
export async function fetchDasha(env, birth, { fetchImpl })
export async function fetchTransits(env, { lat, lon, timezone, datetime, natalMoonSign }, { fetchImpl })
export async function fetchChat(env, { question, birth, conversationId, language }, { fetchImpl, idempotencyKey })
export async function fetchChatStream(env, payload, { fetchImpl, idempotencyKey }) // production only; sandbox -> null
export function normalizeChatAnswer(raw)       // {answer, conversationId, followUps, sources, birthChart, usage}
export function toCanonicalChart({ kundliData, dashaData, birth })  // canonical chart, provenance.provider 'vedika'
export function toGocharaRows(transitsData)    // {rows: [{planet, sign, degree, retrograde, house}], calculatedFor}
export class VedikaError extends Error         // {status, code, retryAfter}
```

- [ ] **Step 1: Write failing tests in `worker/vedika.test.mjs`** — mode resolution (key present/absent); `vedikaBirthInput` builds `datetime` from date+time and `timezone` from `tzOffsetHours` (`5.5` → `'+05:30'`); each fetch wrapper hits the right URL per mode with a recording `fetchImpl` (production adds `Authorization: Bearer`, forwards `Idempotency-Key`; 429 throws `VedikaError` carrying `retryAfter` from the `Retry-After` header; non-2xx throws); `toCanonicalChart` maps the kundli + dasha fixtures to the canonical shape (lagna from `ascendant` with `rashi = signNumber`, grahas from `planets[]` with `id` slugified from `name`, `rashi = signNumber`, `degree`, `nakshatra = nakshatra.id`, `pada`, `house`, `retrograde`, houses rows, `dasha.periods` from `maha_dasha[]` with `{lord: planet.toLowerCase(), lordName: planet, start: start_date, end: end_date, level: 'maha'}`, `dasha.current` from the `is_current` entry (fallback: `current_dasha.maha_dasha`), summary, `provenance = {provider: 'vedika', provider_version: meta.version|'v2', computed_at}`); `normalizeChatAnswer` prefers `followUps`, falls back to `followUpSuggestions`, answer from `response` then `text`; `toGocharaRows` maps `planets[]` → rows with `house = houseFromLagna`.
- [ ] **Step 2: Run** `node --test worker/` — Expected: FAIL (`Cannot find module 'worker/vedika.mjs'`).
- [ ] **Step 3: Implement `worker/vedika.mjs`** — pure mapping functions + thin fetch wrappers per the Interfaces block; no CORS, no state; `AbortSignal.timeout(30000)` for chart calls, none for chat (Worker request governs).
- [ ] **Step 4: Run** `node --test worker/` — Expected: PASS.
- [ ] **Step 5: Commit** `git add worker/ && git commit -m "worker: vedika client (kundli, dasha, transits, chat) with sandbox mode"`

### Task 2: Worker routes → Vedika relay

**Files:**
- Modify: `worker/index.js` (delete LLM machinery + lab + Vercel proxy; rewrite chart/gochara/chat; add stream; update health)
- Create: `worker/index.test.mjs`
- Create: `worker/smoke.mjs` (manual live-sandbox smoke, run in Task 8)

**Interfaces:**
- Consumes: all `worker/vedika.mjs` exports.
- Produces (browser-facing, consumed by Tasks 3–5):
  - `POST /api/chart` `{date,time,place,lat,lon,tzOffsetHours,…}` → 200 canonical chart JSON (unchanged shape); errors `{error, detail}` 4xx/503.
  - `POST /api/gochara` `{lat, lon, tzOffsetHours, lagnaRashi, at}` → `{rows, calculatedFor}`.
  - `POST /api/chat` `{question, locale, birth, conversationId?, anonymousId?}` (birth = BirthInput) → `{text, provider:'vedika', used_llm:true, conversationId, followUps, sources, usage?, mode}`; crisis gate first; 400 question missing.
  - `POST /api/chat/stream` same body → SSE per the Global Constraints protocol; sandbox = one sentence + answer.
  - `GET /api/health` → `{ok:true, provider:'vedika', mode:'sandbox'|'production', detail}`.
  - Removed: `/api/admin/llm`, all OpenAI/Anthropic/env inference, `chartRemoteConfig`/`probeChartRemote`, `chartAwareFallback`, `crisisReply` stays.

- [ ] **Step 1: Write failing route tests in `worker/index.test.mjs`** — import the Worker's default fetch handler; stub `globalThis.fetch` with fixture-backed `Response`s; assert: `/api/chart` returns the canonical chart with `provenance.provider === 'vedika'` and calls Vedika twice (kundli + dasha) in both modes; `/api/gochara` returns rows with `house`; `/api/chat` returns `{text, provider:'vedika', conversationId, followUps}` and forwards `Idempotency-Key`; crisis question returns the crisis reply with no upstream call; Vedika 429 → 429 to browser with `retryAfter`; Vedika 400 → 400 with `detail`; `/api/chat/stream` in sandbox returns `text/event-stream` with one `sentence` event then one `answer` event; `/api/health` reports `{provider:'vedika', mode}`; `/api/admin/llm` → 404.
- [ ] **Step 2: Run** `node --test worker/` — Expected: FAIL (old handler still has lab routes; new stream route missing).
- [ ] **Step 3: Rewrite `worker/index.js`** — keep `json()`, `crisisReply()`, settings/account/places handlers and the router skeleton; replace chart/gochara/chat handlers with `worker/vedika.mjs` calls; add `/api/chat/stream` (production: pipe Vedika SSE, re-emit `{sentence}` then `{answer}`; sandbox: one-shot `fetchChat`, emit whole answer as one sentence); delete everything in the Review list of `Interfaces`.
- [ ] **Step 4: Run** `node --test worker/` — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -am "worker: single Vedika relay — remove OpenAI/Anthropic, LLM Lab, Vercel chart proxy"`

### Task 3: Frontend chart provider — one Vedika path

**Files:**
- Modify: `src/providers/chart/index.js`, `src/providers/chart/types.js`, `src/providers/chart/remoteChartProvider.js` (if it references removed ids)
- Delete: `src/providers/chart/localChartProvider.js`, `src/providers/chart/hybridChartProvider.js`
- Modify: `src/api.js` (`createChart` unchanged in contract; provenance now 'vedika')
- Modify: `package.json` (drop `astronomy-engine` dependency if present)

**Interfaces:**
- Consumes: Worker `/api/chart` (Task 2).
- Produces: `getChartProvider()` → the remote (Worker) provider only; `CHART_PROVIDER_IDS = { vedikaWorker: 'vedika-worker' }`; `setChartProvider`/`resetChartProvider` stay for tests; `computeNatal(birth)` → canonical chart unchanged.

- [ ] **Step 1: Grep** `grep -rn "REACT_APP_CHART_LOCAL_ONLY\|REACT_APP_CHART_API_URL\|localChartProvider\|hybridChartProvider\|astronomy-engine" src/ package.json` — list every touch point.
- [ ] **Step 2: Update tests first** — any existing test pinning local/hybrid behavior switches to the remote provider with a stubbed fetch; add the assertion that `getChartProvider().id === 'vedika-worker'` and that no env knob changes it.
- [ ] **Step 3: Collapse the provider** — delete the two files, rewrite `index.js` and `types.js`; remove the env-knob branches and the `astronomy-engine` dependency.
- [ ] **Step 4: Run** `CI=true npm test` — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -am "app: single Vedika chart provider; remove local astronomy-engine and hybrid paths"`

### Task 4: Answer path — Vedika only, streaming, anonymised

**Files:**
- Modify: `src/providers/answer/workerAnswerProvider.js`, `src/providers/answer/index.js`, `src/providers/answer/types.js`
- Delete: `src/providers/answer/localAnswerProvider.js`, `src/providers/answer/contextAssembly.js`, `src/providers/answer/contextAssembly.test.js`
- Delete: `src/scriptedReplies.js`, `src/scriptedReplies.test.js`
- Modify: `src/api.js` (askOracle shape; remove suggestChatTitle, summarizeConversation, buildLlmChartContext import)
- Keep untouched: `src/providers/answer/anonymize.js` (+ its test)

**Interfaces:**
- Consumes: Worker `/api/chat` + `/api/chat/stream` (Task 2).
- Produces (Task 5 consumes):
  - `workerAnswerProvider.ask(request)` → `{answer, provider:'vedika', usage, conversationId, followUps, sources}`; request `{question, locale, birthDetails: {datetime, latitude, longitude, timezone}, conversationId?, anonymousId}`.
  - `workerAnswerProvider.askStream(request, onSentence)` → same result; streams sentences; on any failure BEFORE the first sentence falls back to `ask()` internally; mid-stream failure throws with `.partial`.
  - `askWithPrivacy({ question, locale, birthDetails, conversationId, people })` — anonymises `question` (and nothing else: no chart context is sent), calls the provider, NO fallback provider, rethrows on error.
  - `src/api.js::askOracle({ question, locale, conversationId })` → reads birth from the active session chart's `birth` block → `{text, provider, used_llm, usage, conversationId, followUps, sources}`.

- [ ] **Step 1: Write failing tests** — `workerAnswerProvider.test.js`: ask posts the new body shape and normalizes the reply; askStream with a fake `fetchImpl` returning a stubbed `body.getReader()` over SSE chunks parses `{sentence}` events in order and resolves `{answer…}` from the final event; stream rejection before first sentence falls back to ask (one JSON call recorded); mid-stream rejection rejects with `partial` set. `answer/index`-level test via existing `anonymize.test.js` pattern: `askWithPrivacy` anonymises a question containing a family name from `people` before the provider sees it (spy provider), and provider failure rethrows (no fake answer).
- [ ] **Step 2: Run** `CI=true npm test -- --testPathPattern providers` — Expected: FAIL.
- [ ] **Step 3: Implement** — rewrite the two files, delete the four listed; strip `src/api.js` down per Interfaces (chat title becomes the local slice already in chatStore; executive summary becomes local-only in Task 5).
- [ ] **Step 4: Run** `CI=true npm test` — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -am "app: Vedika-only answer path with SSE streaming; remove local heuristic, context assembly, scripted replies"`

### Task 5: chatStore — single assistant, streaming, honest errors, storage migration

**Files:**
- Modify: `src/chatStore.js`
- Create: `src/chatStore.test.js`

**Interfaces:**
- Consumes: `askOracle` (Task 4), `buildLocalSummary` stays internal.
- Produces (Task 6 consumes): context value now `{ conversations, active, activeId, isStreaming, streamingId, openConversation, startChat, sendMessage, deleteConversation, undoDelete, dismissUndo, renameConversation, requestExecutiveSummary, clearLockedPrefix, followUpsFor(id), byAstrologer(id) }`; single `ASTROLOGERS = { vedika: {id:'vedika', name:'Astro Chat', type:'ai', …} }`; conversation shape gains `conversationId` (Vedika's) and per-bot-message `followUps`/`sources`; `handoffToHuman`, `resetToDemo`, demo conversations and the three Acharya personas are gone.

- [ ] **Step 1: Write failing tests in `src/chatStore.test.js`** with a mocked `./api` module: fresh state = one empty greeting conversation with the vedika assistant; `sendMessage` appends the user message, sets `streamingId`, feeds sentences into the bot message progressively, and on the resolved answer sets `conversationId`, stores `followUps` + `sources` on the message; `askOracle` rejection → bot message is the calm error text (no fake answer), streaming stops; conversations loaded from storage with legacy `astrologerId: 'rajiv'` render with `astrologerId: 'vedika'`; `requestExecutiveSummary` returns the local summary without calling the api module; title after first turn = trimmed first question (no title call).
- [ ] **Step 2: Run** `CI=true npm test -- --testPathPattern chatStore` — Expected: FAIL.
- [ ] **Step 3: Rewrite `src/chatStore.js`** per Interfaces — single persona object, no demo seeds, `sendMessage` calls `askOracle({question, locale, conversationId})` and streams the result into the bot message, calm error copy: "The oracle could not be reached just now. Please try again in a moment.", plus `followUpsFor(activeId)` chips.
- [ ] **Step 4: Run** `CI=true npm test` — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -am "chat: single Vedika assistant, streamed answers, legacy-storage migration, honest errors"`

### Task 6: UI removals — LLM Lab, Astrologers page, live-booking affordances

**Files:**
- Delete: `src/components/LlmLabPage.js`, `src/components/AstrologersPage.js`
- Modify: `src/App.js` (routes `/settings/llm`, `/astrologers`; imports; PAGE_TITLES), `src/components/SettingsPage.js` (LLM Lab link), `src/components/ServicesPage.js` (live-astrologer card), `src/components/ChatInterface.js` (persona groups → flat chat list; typing indicator while `isStreaming`; followUp chips via `followUpsFor`; sources line under bot messages; sandbox notice when `mode === 'sandbox'` from `/api/health`), `src/components/SidePanel.js` (astrologers entry if present), `src/App.test.js`, `src/lib/libraryStore.js` (only if `markAstrologerUsed` references removed ids — keep with 'vedika').

**Interfaces:**
- Consumes: Task 5 context value.
- Produces: no route or link mentions LLM Lab, Astrologers, live sessions or Acharyas; the chat rail lists conversations only.

- [ ] **Step 1: Grep** `grep -rni "llm\|astrologers\|acharya\|rajiv\|meera\|vikram\|live astrologer\|handoff" src/` — the removal checklist.
- [ ] **Step 2: Update `App.test.js` expectations first** (no LLM Lab / Astrologers routes render; chat page renders).
- [ ] **Step 3: Apply the removals + ChatInterface rework** per Files/Interfaces.
- [ ] **Step 4: Run** `CI=true npm test && npm run build` — Expected: PASS both.
- [ ] **Step 5: Commit** `git commit -am "ui: remove LLM Lab, fake astrologers and live-booking affordances; stream UI"`

### Task 7: Delete chart-api, rewrite config + docs

**Files:**
- Delete: `chart-api/` (whole Vercel project)
- Modify: `wrangler.toml` (drop NVIDIA/OPENAI/ANTHROPIC/CHART_API/VERCEL_CHART/MASTER_PROMPT/ADMIN_TOKEN/CF_* knobs; `[vars] WORKER_BUILD = "vedika-only"`; document `VEDIKA_API_KEY` secret), `README.md`, `DEPLOY.md`
- Delete + replace: `docs/PROVIDERS.md` → `docs/VEDIKA.md`

**Interfaces:** none (config/docs only).

- [ ] **Step 1:** `git rm -r chart-api/`
- [ ] **Step 2:** Rewrite `wrangler.toml` per Files; secrets comment lists only `VEDIKA_API_KEY`, `GOOGLE_PLACES_API_KEY`, `BETA_INVITE_CODE`, KV `SETTINGS`.
- [ ] **Step 3:** Write `docs/VEDIKA.md` — the five endpoints, sandbox vs production, billing ($0.01/call charts+dasha+transits, $0.01–0.03/query), rate limits, the privacy/training note + anonymisation, the one-birth-per-query family limitation, and how to flip sandbox→production (`wrangler secret put VEDIKA_API_KEY`). Update `README.md` + `DEPLOY.md` to match; remove every provider-switching mention.
- [ ] **Step 4:** `docker compose config` sanity if the file references chart-api (it was disabled in `cc2c455` — verify no dangling reference) and `npx wrangler deploy --dry-run` if wrangler auth allows; else static review.
- [ ] **Step 5: Commit** `git commit -am "chore: remove Vercel chart API; Vedika-only config and docs"`

### Task 8: Full verification + live smoke + push

**Files:**
- Create: `worker/smoke.mjs` if not already (Task 2)

- [ ] **Step 1:** `CI=true npm test` — Expected: PASS.
- [ ] **Step 2:** `node --test worker/` — Expected: PASS.
- [ ] **Step 3:** `npm run build` — Expected: PASS.
- [ ] **Step 4:** Live smoke against the real keyless sandbox: `node worker/smoke.mjs` drives the Worker fetch handler with `env = {}` — `/api/health` reports sandbox mode; `/api/chart` returns a canonical chart (`provenance.provider === 'vedika'`); `/api/chat` returns `{text, conversationId, followUps}`; `/api/chat/stream` emits sentence + answer events. Expected: all four pass (network calls to api.vedika.io, $0).
- [ ] **Step 5:** Banned-term sweep: `grep -rniE "anthropic|claude|openai|nvidia|nemotron|llm.?lab|swisseph|chart-api|acharya|scriptedRepl" src/ worker/ docs/ wrangler.toml README.md DEPLOY.md --exclude-dir=node_modules --exclude-dir=build` — Expected: only historical/neutral matches (git history, none in shipped code).
- [ ] **Step 6:** `git push -u origin vedika-only` — Expected: branch on GitHub.
