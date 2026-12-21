# Vedika — the single Jyotish backend on this branch

Every chart, calculation and chat answer comes from **Vedika** (`https://vedika.io`)
through the Cloudflare Worker relay. There is no other provider path: no local
ephemeris, no pluggable LLM layer, no admin console, no provider-switching knobs.

## Browser-facing routes (Worker)

| Route | Vedika upstream | Returns |
|-------|-----------------|---------|
| `POST /api/chart` | `POST /v2/astrology/kundli` + `POST /v2/astrology/dasha` (depth 3) | Canonical chart (ARCHITECTURE §5.3 shape, `provenance.provider = 'vedika'`) |
| `POST /api/gochara` | `POST /v2/astrology/transits` | `{rows, calculatedFor}` — house computed from the request's `lagnaRashi` |
| `POST /api/chat` | `POST /api/v1/astrology/query` | `{text, provider:'vedika', conversationId, followUps, sources, usage, mode}` |
| `POST /api/chat/stream` | `POST /api/v1/astrology/query/stream` (SSE) | Our SSE: `data: {"sentence": …}`* then one `data: {"answer": …}` (or `data: {"error": …}`) |
| `GET /api/health` | — | `{ok, provider:'vedika', mode: 'sandbox'\|'production', …}` |

`/api/settings`, `/api/account` (KV / Cache API) and `/api/places/*` (Google Places,
Nominatim fallback) are unchanged beta infrastructure.

The browser client (`src/api.js` → providers) never sees a Vedika credential; the key
lives only in the Worker. Chat requests are anonymised first (names → relationship
labels, `src/providers/answer/anonymize.js`) and carry the stored birth details —
Vedika computes the chart itself, so no chart JSON is sent.

## Modes

| | Production | Sandbox (default) |
|---|---|---|
| Activate | `wrangler secret put VEDIKA_API_KEY` | no secret set |
| Endpoints | `/v2/astrology/*`, `/api/v1/astrology/query[/stream]` | `/sandbox/*` (kundli, dasha, `astrology/transits`, `chat/ask`) |
| Data | computed for the real birth details | fixed demo samples (input ignored) |
| Cost | kundli/dasha/transits $0.01 per call; queries $0.01–0.03 | $0 |
| Limits | per plan | 10/min · 50/hr · 100/day per caller |

The chat UI shows a one-time "Demo mode" notice while the relay reports
`mode === 'sandbox'` — the app never presents sandbox samples as a real reading.
Sandbox mode has no stream endpoint: `/api/chat/stream` answers one-shot (a single
sentence event plus the answer event).

**Billing:** every Vedika response carries a `billing` block (`charged` USD,
`chargedMillicents`, `balanceAfter`). The relay surfaces it: charts report
`provenance.costUsd` (kundli + dasha summed) and `provenance.balanceAfterUsd`,
gochara reports `costUsd`, and chat answers report `usage.costUsd` (from
`metadata.cost.costUsd` or the stream's `billing_completed` event).

**The local wallet starts at $5.00 USD** and deducts an estimate for every request:

- Charts: kundli $0.01 + dasha $0.01 = **$0.02** per chart (gochara $0.01).
- Chat: **$0.02** per answer (Vedika's published $0.01–$0.03 midpoint).
- When Vedika reports a real charge (`charged > 0`, production), that **actual**
  USD amount is deducted instead of the estimate. Sandbox calls report `charged: 0`,
  so they spend the **estimate** — the preview wallet drains realistically
  ($5.00 ÷ $0.02 = ~250 charts, ~250 answers, or ~125 mixed rounds) without you
  being billed.
- Each usage event carries `{cost, costUsd (actual, null if none), estimated}` so
  you can tell an estimate from a real charge. Wallet shows `$X.XX` (USD); the
  low-balance banner appears under $1.00. The wallet is local to the browser
  (Phase C moves it server-side with a real payment gateway).

**Before first production use:** the production JSON/stream chat shapes are taken
from Vedika's published examples and recorded sandbox fixtures; the relay normalizes
both flat and `{success, data}`-enveloped replies defensively. On your first go-live,
send one live question with your key and confirm the answer renders before rolling
the URL out.

## Errors

The Worker maps Vedika failures to calm JSON the UI can show:

- 400 → `{error: 'bad_request', detail}` (fix the birth details)
- 429 → `{error: 'rate_limited', retryAfter}` (honour it)
- 401/403 → `{error: 'provider_auth'}` (server key problem — no key details leak)
- network/5xx → `{error: 'provider_unavailable'}`

A chat stream that fails before its first sentence falls back to the JSON endpoint;
one that dies mid-answer keeps the partial text and surfaces a calm note. The
server-side crisis keyword gate (helpline reply) runs before any provider call.

## Privacy note

Vedika stores chats — questions, answers and the birth details sent with them —
including for future training (see vedika.io/security). That is why the anonymisation
layer stays in front of every question. Birth date, time and place are required for
computation and are sent as-is.

**Trust boundary, stated plainly:** profile-name anonymisation runs in the **browser**
(the Worker cannot know your family's names). The Worker adds a server-side scrub of
email addresses and phone numbers as defense-in-depth, but any other name you type
into a question ("my manager Priya Sharma…") does reach Vedika — don't put names into
a question you don't want stored. The relay routes require the beta session and send
no CORS headers, so third-party websites cannot drive your Vedika wallet.

## Known limitation

The Vedika query takes **one birth per question**. Family members' charts are not
attached to a question; answers about family are grounded in the querent's chart only.
Each family member's own chart page still works (computed independently via
`/api/chart`).
