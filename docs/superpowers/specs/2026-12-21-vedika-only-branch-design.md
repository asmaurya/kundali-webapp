# Vedika-only branch — design (approved 2026-12-21)

## Intent

A `vedika-only` branch of kundali-webapp where **Vedika (https://vedika.io) is the single
backend for all Jyotish charting, calculations and chat inference**, and every other
connection option — the OpenAI/NVIDIA-compatible LLM layer, the Anthropic (Claude) adapter,
the LLM Lab console, the Vercel Swiss-Ephemeris chart API, the local astronomy-engine
fallback, keyword-scripted fake replies, and the fake human astrologers — is removed.

The user's words: "this api will do the calculations and chats related to jyothis in the
app… a branch which will only have the vedica backend for all charting and calculations
and inference. Remove claude or any other connection option from that branch."

## Decisions locked with the owner

1. **Target:** the webapp child repo (`asmaurya/kundali-webapp`), branch `vedika-only`.
2. **Branch scope:** child repo only. The mother repo (`kundali-proj`) and the android
   child repo are NOT touched — `CLAUDE.md` (mother) and `DevDirectProvider` (android)
   stay for a later cleanup, per the owner's explicit choice.
3. **Removal depth:** all of it — every mock, scripted reply, pluggable provider path,
   and admin console for choosing LLMs goes. Vedika is the one and only path.

## Approach (as picked in conversation)

**A — a thin same-origin relay holding the key** (over B — nginx pass-through, and over
direct browser calls, which Vedika forbids for production keys).

Adjustment made after re-recon: the branch is cut from the webapp's own `main`, which is
far ahead of the mother-repo submodule pin. Current `main` already ships a server — the
**Cloudflare Worker** — plus a Vercel Swiss-Ephemeris chart API (`chart-api/`) and an
OpenAI/NVIDIA/Anthropic-compatible LLM layer with an LLM Lab admin console. The relay is
therefore **the existing Worker, rewritten as a pure Vedika forwarder**, not a new Node
service. Same architecture the owner picked (browser → same-origin server → Vedika; key
only server-side; sandbox when no key), one fewer moving part. The original stale-snapshot
design items that current `main` already solves better are dropped: bundled `cities.json`
(the Worker already proxies Google Places + Nominatim for birth-place autocomplete) and a
new `chartStore` (betaSession already persists chart + chats in localStorage).

## Goals

1. `/api/chart` (Worker) → Vedika kundli + dasha → the app's canonical chart
   (ARCHITECTURE §5.3 shape, `provenance.provider = 'vedika'`) — all chart screens
   (North Indian chart, degree table, secondary views, DashaPanel) keep working.
2. `/api/chat` and new `/api/chat/stream` (Worker) → Vedika
   `/api/v1/astrology/query[/stream]` with `conversationId` multi-turn, `followUps` and
   `sources`; answers stream sentence-by-sentence.
3. `/api/gochara` (Worker) → Vedika `/v2/astrology/transits` → existing gochara rows.
4. **Sandbox default:** with no `VEDIKA_API_KEY` the Worker targets the keyless sandbox
   (fixed demo data, $0, rate-limited 10/min · 50/hr · 100/day); one secret flips to
   production. The health endpoint reports the active mode.
5. Remove: `callAnthropic`/`callOpenAiCompatible` + provider inference, LLM Lab
   (route, page, `/api/admin/llm`, Worker-secret writer), `chart-api/` (Vercel),
   local/hybrid chart providers, scripted replies, fake Acharya personas + handoff,
   demo conversations.

## Non-goals (this branch)

Accounts/auth changes, the Phase B guardrail pipeline, Hindi (locale plumbing stays as
is — Vedika accepts `hi`), android/mother changes, Vedika's other ~1,140 endpoints
(more can ride the same Worker seam later), payment work.

## Anti-goals

Any second answer or chart path. Any key in browser code. Business logic growing in the
Worker beyond forwarding + canonical mapping. Silent pretending: in sandbox mode the app
must not present demo data as a real reading.

## Constraints

- Vedika production key only as a Worker secret (`VEDIKA_API_KEY`), never in CRA `.env`,
  client code, or committed files.
- Production: `POST /v2/astrology/kundli`, `/v2/astrology/dasha` (depth 3),
  `/v2/astrology/transits`, `/api/v1/astrology/query` (+ `/stream` SSE).
  Sandbox: `POST /sandbox/kundli`, `/sandbox/dasha`, `/sandbox/astrology/transits`,
  `/sandbox/chat/ask`. Envelope `{success, data, billing, meta}`; chat answer fields are
  `response` + `conversationId` + `followUps`/`followUpSuggestions` (both spellings seen —
  normalize).
- Questions ≤ 2000 chars; `Idempotency-Key` header per user message; 429 → honour
  `Retry-After`.
- The chat crisis keyword gate stays server-side.
- UI (UI_SPEC.md) unchanged in look and feel.

## Privacy note (new with Vedika)

Vedika stores chats (questions, answers, birth details) including for future training.
The existing anonymisation layer (names → relationship labels) is therefore KEPT and now
applies to the question text sent to Vedika. Birth date/time/place are required for
computation and are sent — same as the old LLM path sent full chart context.

## Known limitation (documented, not hidden)

Vedika query takes ONE birth per question. Family members' charts are not sent with a
question; family questions are answered against the querent's chart only. The family
chart feature itself keeps working (each member's chart is computed independently).
