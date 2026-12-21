# Kundali Astro Chat — Web Application

Invite-only **private beta** of the Astro Chat web app, **Vedika-only edition**. Native mobile is on hold.

Targets the FigCraft extract in [`UI_SPEC.md`](./UI_SPEC.md). Not every screen is pixel-identical; known gaps are listed in [`docs/superpowers/plans/2026-11-16-webapp-beta-prototype.md`](./docs/superpowers/plans/2026-11-16-webapp-beta-prototype.md).

## Beta behaviour

- **Invite gate:** code `KUNDALI-BETA` (override with `REACT_APP_BETA_INVITE_CODE`) + email, stored in `localStorage`.
- **First run:** Splash → Invite → Birth details → Creating chart → Chat.
- **Returning users:** open Chat directly when onboarding is complete; same invite email restores language, birth details and chart from the Worker.
- **Chart:** real Lahiri / whole-sign natal chart in **North Indian diamond** layout, computed by **Vedika** via the Worker relay (`/api/chart`) — no local ephemeris on this branch.
- **Dasha + gochara:** Vimshottari periods from `/api/chart`, current transits via `/api/gochara` (Vedika `/v2/astrology/transits`).
- **Language:** English / Hindi (Settings). Preference syncs across devices via `/api/settings` + `/api/account`.
- **Place of birth:** autocomplete via Worker `/api/places/*` (Google Places when `GOOGLE_PLACES_API_KEY` is set; otherwise OpenStreetMap Nominatim). Selected place passes lat/lon/tz into every Vedika call.
- **Answers:** `/api/chat` + `/api/chat/stream` on the Worker relay to **Vedika AI Query** — grounded, streamed sentence-by-sentence, multi-turn via `conversationId`, with `followUps` chips and `sources` under each answer. Questions are anonymised (names → relationship labels) before leaving the browser. No provider key in the browser, ever.
- **Backend:** one provider — Vedika. See [`docs/VEDIKA.md`](./docs/VEDIKA.md) for the endpoint map, sandbox vs production, billing and the privacy note.
- **Persistence:** birth details, chart, chats, family and settings survive refresh; account snapshot syncs to the Worker for cross-device recall.
- **Subscription:** local usage meter + low-balance banner are live; payment gateway is a stub until Phase C (no real charges).
- **Feedback:** Support → Send feedback (`REACT_APP_FEEDBACK_EMAIL`, default owner inbox).

## Features / routes

- Splash, invite, birth details, chart creation, chat
- Side panel: Chat, Kundali Chart, Family Members, Services, Subscription, Support, Settings
- Responsive shell (mobile drawer / desktop rail)

## Getting started

```bash
npm ci
npm start          # http://localhost:3000
node --test worker/vedika.test.mjs worker/index.test.mjs   # Worker relay tests
CI=true npm test -- --watchAll=false
CI=true npm run build
```

## Deploy / beta testing

**Primary beta host (Cloudflare Workers):** https://kundali-webapp.asmaurya-in.workers.dev

Tester checklist: [`docs/BETA_SMOKE.md`](./docs/BETA_SMOKE.md).
In-repo Worker assets config: [`wrangler.toml`](./wrangler.toml) (CRA `build/` as SPA).

Workers Builds should run `CI=true npm run build` and publish via `wrangler.toml` (Worker + `build/` assets). Cloudflare secrets:

| Secret | Purpose |
|--------|---------|
| `VEDIKA_API_KEY` | **Production Vedika access.** Unset → the relay runs in keyless sandbox mode (fixed demo samples, $0) and the chat shows a Demo-mode notice. |
| `GOOGLE_PLACES_API_KEY` | Google Places Autocomplete + Place Details + Time Zone |
| `BETA_INVITE_CODE` | Server-side invite check for sync/Places routes |

Via CLI from `webapp/`:

```bash
npx wrangler secret put VEDIKA_API_KEY
```

Optional KV namespace bound as `SETTINGS` makes account sync durable across colos; without it the Worker uses the Cache API best-effort store.

Raspberry Pi Docker deploy ([`DEPLOY.md`](./DEPLOY.md)) is **disabled** (GitHub Action no longer runs). Production/beta is Cloudflare Workers only.

This repo is the `webapp/` child of [asmaurya/kundali-proj](https://github.com/asmaurya/kundali-proj).
