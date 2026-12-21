/**
 * Cloudflare Worker: SPA assets + Vedika relay (charts, dasha, gochara, chat)
 * + settings sync + Places proxy.
 *
 * Vedika (https://vedika.io) is the single Jyotish backend on this branch:
 *   POST /api/chart        -> Vedika kundli + dasha -> canonical chart
 *   POST /api/gochara      -> Vedika transits -> gochara rows
 *   POST /api/chat          -> Vedika query (JSON)
 *   POST /api/chat/stream   -> Vedika query stream (SSE)
 * With no VEDIKA_API_KEY secret the relay targets the keyless sandbox
 * (fixed demo data, zero cost). The key never leaves this Worker.
 */

import {
  resolveMode,
  vedikaBirthInput,
  fetchKundli,
  fetchDasha,
  fetchTransits,
  fetchChat,
  fetchChatStream,
  normalizeChatAnswer,
  toCanonicalChart,
  toGocharaRows,
  formatTzOffset,
  VedikaError,
} from './vedika.mjs';

const DEFAULT_INVITE = 'KUNDALI-BETA';

const CRISIS_RE =
  /suicide|kill myself|self-harm|end my life|want to die|आत्महत्या|मरना चाहता/i;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

/**
 * The relay drives a per-call-billed Vedika account: every relay route
 * requires the beta session (email + invite code), and responses carry no
 * CORS headers — the app is served from this same origin.
 */
async function requireBeta(request, env) {
  const body = await request.json().catch(() => null);
  const email = authorizeBeta(body, env);
  if (!email) return { body: null, denied: json({ error: 'unauthorized' }, 401) };
  return { body, denied: null };
}

function crisisReply(locale) {
  if (locale === 'hi') {
    return {
      text:
        'यह समय भारी लग रहा है। संकट सहायता के लिए मैं सही जगह नहीं हूँ। कृपया अभी स्थानीय आपातकालीन सेवाओं या किसी विश्वसनीय व्यक्ति से संपर्क करें। भारत में आप iCall पर 9152987821 कॉल कर सकते हैं। जब आप सुरक्षित हों, हम कुंडली पर फिर बात कर सकते हैं।',
      provider: 'guardrail',
      used_llm: false,
    };
  }
  return {
    text:
      'I hear that this feels heavy. I am not the right place for crisis support. Please contact local emergency services or a trusted person now. In India you can call iCall at 9152987821. When you are safer, we can talk about the chart again.',
    provider: 'guardrail',
    used_llm: false,
  };
}

/** Map Vedika client errors onto calm browser-facing JSON. */
function vedikaErrorResponse(error) {
  if (error instanceof VedikaError) {
    if (error.code === 'bad_request') {
      return json({ error: 'bad_request', detail: error.message }, 400);
    }
    if (error.code === 'rate_limited') {
      return json(
        { error: 'rate_limited', detail: error.message, retryAfter: error.retryAfter ?? null },
        429
      );
    }
    if (error.code === 'unauthorized') {
      return json({ error: 'provider_auth', detail: 'Vedika rejected the server key.' }, 502);
    }
    return json({ error: 'provider_unavailable', detail: error.message }, 503);
  }
  return json(
    { error: 'provider_unavailable', detail: String(error?.message || error).slice(0, 160) },
    503
  );
}

// ---------------------------------------------------------------------------
// Vedika relay routes
// ---------------------------------------------------------------------------

async function handleChart(request, env) {
  const { body, denied } = await requireBeta(request, env);
  if (denied) return denied;
  const birth = body?.birth || body;
  if (!birth || typeof birth !== 'object') {
    return json({ error: 'bad_request', detail: 'Birth details are required.' }, 400);
  }
  try {
    vedikaBirthInput(birth); // validates date/time/lat/lon -> 400 VedikaError
    const [kundli, dasha] = await Promise.all([
      fetchKundli(env, birth),
      fetchDasha(env, birth),
    ]);
    const chart = toCanonicalChart({
      kundliData: kundli.data,
      dashaData: dasha.data,
      birth,
      billing: { kundli: kundli.billing, dasha: dasha.billing },
    });
    return json(chart);
  } catch (error) {
    return vedikaErrorResponse(error);
  }
}

async function handleGochara(request, env) {
  const { body, denied } = await requireBeta(request, env);
  if (denied) return denied;
  const lat = Number(body?.lat);
  const lon = Number(body?.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return json({ error: 'bad_request', detail: 'lat and lon are required.' }, 400);
  }
  const tzOffsetHours = Number(body?.tzOffsetHours) || 0;
  const lagnaRashi = Number.isInteger(Number(body?.lagnaRashi))
    ? Number(body.lagnaRashi)
    : null;
  try {
    const transits = await fetchTransits(env, {
      lat,
      lon,
      timezone: formatTzOffset(tzOffsetHours),
      // Vedika rejects partial birth fields (lat/lon/tz without a moment):
      // omit `at` and we must still send a datetime — "now" is the default.
      datetime: body?.at || new Date().toISOString(),
      natalMoonSign: body?.natalMoonSign || undefined,
    });
    const { rows, calculatedFor } = toGocharaRows(transits.data, lagnaRashi);
    return json({
      rows,
      calculatedFor,
      costUsd: chargedUsdFrom(transits.billing),
    });
  } catch (error) {
    return vedikaErrorResponse(error);
  }
}

function chatRequestBody(body) {
  const question = String(body?.question || '').trim();
  const locale = body?.locale === 'hi' ? 'hi' : 'en';
  return { question, locale };
}

/**
 * Defense-in-depth for the browser-side anonymiser: the Worker cannot know
 * profile names, but it can strip obvious contact identifiers from any
 * question before the text reaches Vedika (which stores chats, including
 * for training).
 */
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE_RE = /(\+?\d[\d\s().-]{7,}\d)/g;

function scrubQuestion(text) {
  return String(text || '')
    .replace(EMAIL_RE, '[email]')
    .replace(PHONE_RE, '[phone]');
}

/** Vedika reports the charge in USD (billing.charged or chargedMillicents). */
function chargedUsdFrom(billing) {
  if (!billing || typeof billing !== 'object') return null;
  if (billing.charged != null) return Number(billing.charged);
  if (billing.chargedMillicents != null) return Number(billing.chargedMillicents) / 1000;
  return null;
}

async function handleChat(request, env) {
  const { body, denied } = await requireBeta(request, env);
  if (denied) return denied;
  const { question, locale } = chatRequestBody(body);
  if (!question) {
    return json({ error: 'question is required' }, 400);
  }
  if (CRISIS_RE.test(question)) {
    return json(crisisReply(locale));
  }
  try {
    const raw = await fetchChat(
      env,
      {
        question: scrubQuestion(question),
        birth: body?.birth,
        conversationId: body?.conversationId,
        language: locale,
      },
      { idempotencyKey: request.headers.get('idempotency-key') || undefined }
    );
    const answer = normalizeChatAnswer(raw);
    return json({
      text: answer.answer,
      provider: 'vedika',
      used_llm: true,
      conversationId: answer.conversationId,
      followUps: answer.followUps,
      sources: answer.sources,
      usage: {
        costUsd:
          raw?.metadata?.cost?.costUsd ??
          raw?.billing?.charged ??
          raw?.data?.metadata?.cost?.costUsd ??
          raw?.data?.billing?.charged ??
          null,
      },
      mode: resolveMode(env),
    });
  } catch (error) {
    return vedikaErrorResponse(error);
  }
}

// ---------------------------------------------------------------------------
// Chat streaming (SSE relay)
//
// Our SSE protocol to the browser: zero or more
//   data: {"sentence": "..."}            (answer pieces, appended verbatim)
// then exactly one
//   data: {"answer": {text, conversationId, followUps, sources, usage}}
// or, when the turn fails after the stream opened,
//   data: {"error": {code, message}}
// ---------------------------------------------------------------------------

function sseEvent(data) {
  return `data: ${JSON.stringify(data)}\n\n`;
}

function sseResponse(stream) {
  return new Response(stream, {
    status: 200,
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      'x-accel-buffering': 'no',
    },
  });
}

/** Parse one SSE block (event:/data: lines) into {event, data}. */
function parseSseBlock(block) {
  let event = 'message';
  const dataLines = [];
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
  }
  let data = null;
  if (dataLines.length) {
    const text = dataLines.join('\n');
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  return { event, data };
}

/**
 * Drive one Vedika SSE stream into our own SSE events on `enqueue`.
 * `state` collects the turn; returns the state (with .finished on error).
 */
async function pumpVedikaStream(upstream, enqueue) {
  const state = {
    sentences: 0,
    finalText: null,
    conversationId: null,
    followUps: [],
    sources: [],
    costUsd: null,
    finished: false,
  };
  const scanEnvelope = (data) => {
    if (!data || typeof data !== 'object') return;
    if (!state.conversationId) {
      state.conversationId = data.conversationId ?? data.metadata?.conversationId ?? null;
    }
    if (!state.followUps.length) {
      state.followUps = data.followUps ?? data.followUpSuggestions ?? [];
    }
    if (data.costUsd != null) state.costUsd = data.costUsd;
    if (Array.isArray(data.sources) && !state.sources.length) {
      state.sources = data.sources;
    }
  };

  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      for (;;) {
        const sep = buffer.indexOf('\n\n');
        if (sep === -1) break;
        const block = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        const { event, data } = parseSseBlock(block);
        scanEnvelope(data);

        if (event === 'clause' && data && typeof data === 'object' && data.text) {
          const gap = state.sentences === 0 ? '' : data.gap && data.gap !== ' ' ? data.gap : ' ';
          enqueue(sseEvent({ sentence: `${gap}${data.text}` }));
          state.sentences += 1;
        } else if (event === 'safety' && data?.metadata?.safety?.supportCard) {
          enqueue(sseEvent({ sentence: String(data.metadata.safety.supportCard) }));
          state.sentences += 1;
        } else if (event === 'completed' && data && typeof data === 'object') {
          state.finalText = String(data.response ?? '');
        } else if (event === 'data_sources' && data && typeof data === 'object') {
          if (Array.isArray(data.sources)) state.sources = data.sources;
        } else if (event === 'billing_completed' && data && typeof data === 'object') {
          state.costUsd = data.costUsd ?? data.charged ?? state.costUsd;
        } else if (event === 'billing_error') {
          enqueue(
            sseEvent({
              error: {
                code: 'billing_error',
                message: 'The answer could not be billed; please ask again.',
              },
            })
          );
          state.finished = true;
          return state;
        } else if (event === 'error') {
          enqueue(
            sseEvent({
              error: {
                code: data?.code ?? 'stream_error',
                message: data?.message ?? 'The stream ended early.',
              },
            })
          );
          state.finished = true;
          return state;
        }
      }
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      /* upstream already closed */
    }
  }
  return state;
}

async function handleChatStream(request, env) {
  const { body, denied } = await requireBeta(request, env);
  if (denied) return denied;
  const { question, locale } = chatRequestBody(body);
  if (!question) {
    return json({ error: 'question is required' }, 400);
  }
  if (CRISIS_RE.test(question)) {
    // Non-SSE JSON: the browser falls back to /api/chat, which replies the same.
    return json(crisisReply(locale));
  }
  const payload = {
    question: scrubQuestion(question),
    birth: body?.birth,
    conversationId: body?.conversationId,
    language: locale,
  };
  const idempotencyKey = request.headers.get('idempotency-key') || undefined;

  let upstream = null;
  try {
    upstream = await fetchChatStream(env, payload, { idempotencyKey });
  } catch (error) {
    // Stream failed before opening: JSON error so the browser falls back to /api/chat.
    return vedikaErrorResponse(error);
  }
  if (upstream === null) {
    // Sandbox has no stream endpoint: one-shot answer as a single sentence.
    try {
      const raw = await fetchChat(env, payload, { idempotencyKey });
      const answer = normalizeChatAnswer(raw);
      const answerEvent = {
        answer: {
          text: answer.answer,
          conversationId: answer.conversationId,
          followUps: answer.followUps,
          sources: answer.sources,
          usage: { costUsd: raw?.metadata?.cost?.costUsd ?? raw?.billing?.charged ?? null },
        },
      };
      const text = sseEvent({ sentence: answer.answer }) + sseEvent(answerEvent);
      return new Response(text, {
        status: 200,
        headers: {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-store',
        },
      });
    } catch (error) {
      return vedikaErrorResponse(error);
    }
  }

  // Production: relay Vedika's stream through our own sentence/answer events.
  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const response = sseResponse(readable);

  (async () => {
    const enqueue = async (chunk) => {
      await writer.write(new TextEncoder().encode(chunk));
    };
    try {
      const state = await pumpVedikaStream(upstream, enqueue);
      if (!state.finished) {
        const text = state.finalText != null ? state.finalText : null;
        if (text === null && state.sentences === 0) {
          await enqueue(
            sseEvent({ error: { code: 'stream_empty', message: 'No answer arrived.' } })
          );
        } else {
          await enqueue(
            sseEvent({
              answer: {
                text: text ?? '',
                conversationId: state.conversationId,
                followUps: state.followUps,
                sources: state.sources,
                usage: { costUsd: state.costUsd },
              },
            })
          );
        }
      }
    } catch (error) {
      await enqueue(
        sseEvent({
          error: {
            code: 'stream_failed',
            message: String(error?.message || error).slice(0, 160),
          },
        })
      );
    } finally {
      try {
        await writer.close();
      } catch {
        /* client went away */
      }
    }
  })();

  return response;
}

// ---------------------------------------------------------------------------
// Beta account sync (KV / Cache API) — unchanged
// ---------------------------------------------------------------------------

function expectedInvite(env) {
  return String(env.BETA_INVITE_CODE || DEFAULT_INVITE).trim().toUpperCase();
}

function authorizeBeta(body, env) {
  const email = String(body?.email || '')
    .trim()
    .toLowerCase();
  const invite = String(body?.inviteCode || '')
    .trim()
    .toUpperCase();
  if (!email.includes('@')) return null;
  if (invite !== expectedInvite(env)) return null;
  return email;
}

function accountCacheKey(email) {
  return new Request(`https://kundali-beta.internal/account/${encodeURIComponent(email)}`);
}

async function readAccountStore(env, email) {
  if (env.SETTINGS) {
    const raw = await env.SETTINGS.get(`account:${email}`, 'json');
    if (raw) return raw;
  }
  try {
    const cached = await caches.default.match(accountCacheKey(email));
    if (cached) return cached.json();
  } catch {
    // ignore
  }
  return null;
}

async function writeAccountStore(env, email, account) {
  const payload = { ...account, email, updatedAt: new Date().toISOString() };
  if (env.SETTINGS) {
    await env.SETTINGS.put(`account:${email}`, JSON.stringify(payload));
  }
  try {
    await caches.default.put(
      accountCacheKey(email),
      new Response(JSON.stringify(payload), {
        headers: {
          'content-type': 'application/json',
          'cache-control': 'max-age=31536000',
        },
      })
    );
  } catch {
    // Cache API may be unavailable in some runtimes; KV path still works.
  }
  return payload;
}

async function handleSettings(request, env) {
  const body = await request.json().catch(() => null);
  const email = authorizeBeta(body, env);
  if (!email) return json({ error: 'unauthorized' }, 401);

  const existing = (await readAccountStore(env, email)) || {};
  if (body.action === 'get') {
    return json({
      settings: existing.settings || { locale: 'en' },
      updatedAt: existing.updatedAt || null,
    });
  }
  if (body.action === 'put') {
    const locale = body.settings?.locale === 'hi' ? 'hi' : 'en';
    const settings = { locale, updatedAt: new Date().toISOString() };
    const saved = await writeAccountStore(env, email, { ...existing, settings });
    return json({ ok: true, settings: saved.settings });
  }
  return json({ error: 'action must be get or put' }, 400);
}

async function handleAccount(request, env) {
  const body = await request.json().catch(() => null);
  const email = authorizeBeta(body, env);
  if (!email) return json({ error: 'unauthorized' }, 401);

  if (body.action === 'get') {
    const account = await readAccountStore(env, email);
    return json({ account: account || null });
  }
  if (body.action === 'put') {
    if (!body.account || typeof body.account !== 'object') {
      return json({ error: 'account is required' }, 400);
    }
    const saved = await writeAccountStore(env, email, body.account);
    return json({ ok: true, account: saved });
  }
  return json({ error: 'action must be get or put' }, 400);
}

// ---------------------------------------------------------------------------
// Places proxy (Google Places, Nominatim fallback) — unchanged
// ---------------------------------------------------------------------------

function estimateTzOffsetHours(lat, lon, countryCode) {
  const cc = String(countryCode || '').toUpperCase();
  if (cc === 'IN' || cc === 'IND') return 5.5;
  if (cc === 'NP') return 5.75;
  if (cc === 'LK') return 5.5;
  if (cc === 'BD') return 6;
  if (cc === 'PK') return 5;
  if (cc === 'AE') return 4;
  if (cc === 'GB') return 0;
  const rough = Math.round((Number(lon) || 0) / 15);
  return Math.max(-12, Math.min(14, rough));
}

async function googleTimezone(env, lat, lon) {
  const key = env.GOOGLE_PLACES_API_KEY;
  if (!key) return null;
  const timestamp = Math.floor(Date.now() / 1000);
  const url = `https://maps.googleapis.com/maps/api/timezone/json?location=${lat},${lon}&timestamp=${timestamp}&key=${key}`;
  const response = await fetch(url);
  if (!response.ok) return null;
  const data = await response.json();
  if (data.status !== 'OK') return null;
  const seconds = Number(data.rawOffset || 0) + Number(data.dstOffset || 0);
  return seconds / 3600;
}

async function googleAutocomplete(env, input) {
  const key = env.GOOGLE_PLACES_API_KEY;
  if (!key) return null;
  const url = new URL('https://maps.googleapis.com/maps/api/place/autocomplete/json');
  url.searchParams.set('input', input);
  url.searchParams.set('types', '(cities)');
  url.searchParams.set('key', key);
  const response = await fetch(url.toString());
  if (!response.ok) return null;
  const data = await response.json();
  if (data.status !== 'OK' && data.status !== 'ZERO_RESULTS') return null;
  return (data.predictions || []).map((item) => ({
    placeId: item.place_id,
    description: item.description,
    provider: 'google',
  }));
}

async function googleDetails(env, placeId) {
  const key = env.GOOGLE_PLACES_API_KEY;
  if (!key) return null;
  const url = new URL('https://maps.googleapis.com/maps/api/place/details/json');
  url.searchParams.set('place_id', placeId);
  url.searchParams.set('fields', 'formatted_address,geometry,address_component,name');
  url.searchParams.set('key', key);
  const response = await fetch(url.toString());
  if (!response.ok) return null;
  const data = await response.json();
  if (data.status !== 'OK' || !data.result) return null;
  const result = data.result;
  const lat = result.geometry?.location?.lat;
  const lon = result.geometry?.location?.lng;
  const country = (result.address_components || []).find((c) =>
    (c.types || []).includes('country')
  );
  const countryCode = country?.short_name || '';
  const tzOffsetHours =
    (await googleTimezone(env, lat, lon)) ?? estimateTzOffsetHours(lat, lon, countryCode);
  return {
    placeId,
    label: result.formatted_address || result.name,
    lat,
    lon,
    countryCode,
    tzOffsetHours,
    source: 'google',
  };
}

async function nominatimAutocomplete(input) {
  const url = new URL('https://nominatim.openstreetmap.org/search');
  url.searchParams.set('q', input);
  url.searchParams.set('format', 'json');
  url.searchParams.set('addressdetails', '1');
  url.searchParams.set('limit', '6');
  const response = await fetch(url.toString(), {
    headers: {
      'user-agent': 'KundaliWebappBeta/1.0 (birth-place lookup)',
      accept: 'application/json',
    },
  });
  if (!response.ok) return [];
  const data = await response.json();
  return (data || []).map((item) => ({
    placeId: `nominatim:${item.place_id}`,
    description: item.display_name,
    provider: 'nominatim',
    lat: Number(item.lat),
    lon: Number(item.lon),
    countryCode: item.address?.country_code?.toUpperCase() || '',
  }));
}

async function nominatimDetails(placeId, hint) {
  if (hint?.lat != null && hint?.lon != null) {
    const lat = Number(hint.lat);
    const lon = Number(hint.lon);
    return {
      placeId,
      label: hint.description || hint.label,
      lat,
      lon,
      countryCode: hint.countryCode || '',
      tzOffsetHours: estimateTzOffsetHours(lat, lon, hint.countryCode),
      source: 'nominatim',
    };
  }
  const id = String(placeId || '').replace(/^nominatim:/, '');
  const searchUrl = new URL('https://nominatim.openstreetmap.org/details');
  searchUrl.searchParams.set('place_id', id);
  searchUrl.searchParams.set('format', 'json');
  const response = await fetch(searchUrl.toString(), {
    headers: {
      'user-agent': 'KundaliWebappBeta/1.0 (birth-place lookup)',
      accept: 'application/json',
    },
  });
  if (!response.ok) return null;
  const data = await response.json();
  const lat = Number(data.centroid?.coordinates?.[1] ?? data.lat);
  const lon = Number(data.centroid?.coordinates?.[0] ?? data.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const countryCode = data.country_code?.toUpperCase() || '';
  return {
    placeId,
    label: data.localname || data.names?.name || data.addresstags?.city || 'Selected place',
    lat,
    lon,
    countryCode,
    tzOffsetHours: estimateTzOffsetHours(lat, lon, countryCode),
    source: 'nominatim',
  };
}

async function handlePlacesAutocomplete(request, env) {
  const body = await request.json().catch(() => null);
  const email = authorizeBeta(body, env);
  if (!email) return json({ error: 'unauthorized' }, 401);
  const input = String(body.input || '').trim();
  if (input.length < 2) return json({ predictions: [], provider: 'none' });

  const google = await googleAutocomplete(env, input);
  if (google) {
    return json({
      predictions: google,
      provider: 'google',
      placesConfigured: true,
    });
  }

  const nominatim = await nominatimAutocomplete(input);
  return json({
    predictions: nominatim,
    provider: 'nominatim',
    placesConfigured: Boolean(env.GOOGLE_PLACES_API_KEY),
  });
}

async function handlePlacesDetails(request, env) {
  const body = await request.json().catch(() => null);
  const email = authorizeBeta(body, env);
  if (!email) return json({ error: 'unauthorized' }, 401);
  const placeId = String(body.placeId || '').trim();
  if (!placeId) return json({ error: 'placeId is required' }, 400);

  if (!placeId.startsWith('nominatim:') && env.GOOGLE_PLACES_API_KEY) {
    const place = await googleDetails(env, placeId);
    if (place) return json({ place });
  }

  const place = await nominatimDetails(placeId, body);
  if (!place) return json({ error: 'place not found' }, 404);
  return json({ place });
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS' && url.pathname.startsWith('/api/')) {
      return json({ ok: true });
    }

    if (url.pathname === '/api/health') {
      return json({
        ok: true,
        provider: 'vedika',
        mode: resolveMode(env),
        places: Boolean(env.GOOGLE_PLACES_API_KEY),
        settingsStore: Boolean(env.SETTINGS),
        service: 'kundali-webapp',
        build: env.WORKER_BUILD || null,
      });
    }

    if (url.pathname === '/api/chart' && request.method === 'POST') {
      return handleChart(request, env);
    }
    if (url.pathname === '/api/gochara' && request.method === 'POST') {
      return handleGochara(request, env);
    }
    if (url.pathname === '/api/chat' && request.method === 'POST') {
      return handleChat(request, env);
    }
    if (url.pathname === '/api/chat/stream' && request.method === 'POST') {
      return handleChatStream(request, env);
    }
    if (url.pathname === '/api/settings' && request.method === 'POST') {
      return handleSettings(request, env);
    }
    if (url.pathname === '/api/account' && request.method === 'POST') {
      return handleAccount(request, env);
    }
    if (url.pathname === '/api/places/autocomplete' && request.method === 'POST') {
      return handlePlacesAutocomplete(request, env);
    }
    if (url.pathname === '/api/places/details' && request.method === 'POST') {
      return handlePlacesDetails(request, env);
    }

    if (url.pathname.startsWith('/api/')) {
      return json({ error: 'not found' }, 404);
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response('Assets binding missing', { status: 500 });
  },
};

export { pumpVedikaStream, parseSseBlock, vedikaErrorResponse };
