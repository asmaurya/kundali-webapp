/**
 * Vedika API client for the Worker — the single Jyotish backend on this branch.
 *
 * Modes: with env.VEDIKA_API_KEY set, calls hit production endpoints with
 * Bearer auth. Without a key, every call hits the keyless sandbox, which
 * answers fixed demo samples at zero cost. All fetch wrappers accept
 * { fetchImpl } so tests run offline against recorded fixtures.
 */

export const VEDIKA_BASE = 'https://api.vedika.io';

const CHART_TIMEOUT_MS = 30000;
const CHAT_TIMEOUT_MS = 180000;

export class VedikaError extends Error {
  constructor(message, { status = 0, code = 'provider_error', retryAfter } = {}) {
    super(message);
    this.name = 'VedikaError';
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

export function resolveMode(env = {}) {
  return String(env.VEDIKA_API_KEY || '').trim() ? 'production' : 'sandbox';
}

export function formatTzOffset(hours) {
  const sign = hours < 0 ? '-' : '+';
  const totalMinutes = Math.round(Math.abs(hours) * 60);
  const hh = String(Math.floor(totalMinutes / 60)).padStart(2, '0');
  const mm = String(totalMinutes % 60).padStart(2, '0');
  return `${sign}${hh}:${mm}`;
}

/** BirthInput (app shape) -> Vedika body fields. */
export function vedikaBirthInput(birth = {}) {
  if (!birth.date || !birth.time) {
    throw new VedikaError('Birth date and time are required.', { status: 400, code: 'bad_request' });
  }
  if (typeof birth.lat !== 'number' || typeof birth.lon !== 'number') {
    throw new VedikaError('Birth place coordinates are required.', { status: 400, code: 'bad_request' });
  }
  const tzHours = typeof birth.tzOffsetHours === 'number' ? birth.tzOffsetHours : 0;
  return {
    datetime: `${birth.date}T${birth.time}:00`,
    latitude: birth.lat,
    longitude: birth.lon,
    timezone: formatTzOffset(tzHours),
  };
}

function isSandbox(env) {
  return resolveMode(env) === 'sandbox';
}

function authHeaders(env, extra = {}) {
  const headers = { 'content-type': 'application/json', ...extra };
  if (!isSandbox(env)) {
    headers.authorization = `Bearer ${String(env.VEDIKA_API_KEY).trim()}`;
  }
  return headers;
}

async function vedikaFetch(url, init, fetchImpl) {
  let response;
  try {
    response = await fetchImpl(url, init);
  } catch (error) {
    if (error instanceof VedikaError) throw error;
    throw new VedikaError(String(error?.message || error), { code: 'network_error' });
  }
  if (!response.ok) {
    let message = `Vedika HTTP ${response.status}`;
    try {
      const body = await response.json();
      message =
        body?.error?.message || body?.error?.detail || body?.detail || message;
    } catch {
      /* keep status message */
    }
    let code = 'provider_error';
    if (response.status === 400) code = 'bad_request';
    else if (response.status === 401 || response.status === 403) code = 'unauthorized';
    else if (response.status === 429) code = 'rate_limited';
    const retryAfterRaw = Number(response.headers.get('retry-after'));
    throw new VedikaError(message, {
      status: response.status,
      code,
      retryAfter: Number.isFinite(retryAfterRaw) ? retryAfterRaw : undefined,
    });
  }
  return response;
}

async function fetchEnvelope(url, init, fetchImpl) {
  const response = await vedikaFetch(url, init, fetchImpl);
  const payload = await response.json();
  if (payload && typeof payload === 'object' && 'data' in payload) {
    return { data: payload.data, billing: payload.billing ?? null };
  }
  return { data: payload, billing: null };
}

export async function fetchKundli(env, birth, { fetchImpl = fetch, idempotencyKey } = {}) {
  const path = isSandbox(env) ? '/sandbox/kundli' : '/v2/astrology/kundli';
  return fetchEnvelope(
    `${VEDIKA_BASE}${path}`,
    {
      method: 'POST',
      headers: authHeaders(env, idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
      body: JSON.stringify(vedikaBirthInput(birth)),
      signal: AbortSignal.timeout(CHART_TIMEOUT_MS),
    },
    fetchImpl
  );
}

export async function fetchDasha(env, birth, { fetchImpl = fetch } = {}) {
  const path = isSandbox(env) ? '/sandbox/dasha' : '/v2/astrology/dasha';
  return fetchEnvelope(
    `${VEDIKA_BASE}${path}`,
    {
      method: 'POST',
      headers: authHeaders(env),
      body: JSON.stringify({ ...vedikaBirthInput(birth), depth: 3 }),
      signal: AbortSignal.timeout(CHART_TIMEOUT_MS),
    },
    fetchImpl
  );
}

export async function fetchTransits(
  env,
  { lat, lon, timezone, datetime, natalMoonSign },
  { fetchImpl = fetch } = {}
) {
  const path = isSandbox(env) ? '/sandbox/astrology/transits' : '/v2/astrology/transits';
  const body = { latitude: lat, longitude: lon, timezone };
  if (datetime) body.datetime = datetime;
  if (natalMoonSign) body.natalMoonSign = natalMoonSign;
  return fetchEnvelope(
    `${VEDIKA_BASE}${path}`,
    {
      method: 'POST',
      headers: authHeaders(env),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(CHART_TIMEOUT_MS),
    },
    fetchImpl
  );
}

export async function fetchChat(
  env,
  { question, birth, conversationId, language = 'en' },
  { fetchImpl = fetch, idempotencyKey } = {}
) {
  const path = isSandbox(env) ? '/sandbox/chat/ask' : '/api/v1/astrology/query';
  const body = { question: String(question || '').slice(0, 2000) };
  if (birth) body.birthDetails = vedikaBirthInput(birth);
  if (conversationId) body.conversationId = conversationId;
  if (language) body.language = language;
  const response = await vedikaFetch(
    `${VEDIKA_BASE}${path}`,
    {
      method: 'POST',
      headers: authHeaders(env, idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(CHAT_TIMEOUT_MS),
    },
    fetchImpl
  );
  return response.json();
}

export async function fetchChatStream(
  env,
  { question, birth, conversationId, language = 'en' },
  { fetchImpl = fetch, idempotencyKey } = {}
) {
  // The sandbox has no stream variant: callers fall back to fetchChat.
  if (isSandbox(env)) return null;
  const body = { question: String(question || '').slice(0, 2000) };
  if (birth) body.birthDetails = vedikaBirthInput(birth);
  if (conversationId) body.conversationId = conversationId;
  if (language) body.language = language;
  return vedikaFetch(
    `${VEDIKA_BASE}/api/v1/astrology/query/stream`,
    {
      method: 'POST',
      headers: authHeaders(env, idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(CHAT_TIMEOUT_MS),
    },
    fetchImpl
  );
}

/** Chat replies may arrive flat or enveloped ({success, data, …}); normalize either. */
export function normalizeChatAnswer(source = {}) {
  const raw =
    source && typeof source === 'object' && source.data && typeof source.data === 'object'
      ? source.data
      : source;
  const answer = raw.response ?? raw.answer ?? raw.text ?? '';
  return {
    answer: String(answer),
    conversationId: raw.conversationId ?? raw.metadata?.conversationId ?? null,
    followUps: raw.followUps ?? raw.followUpSuggestions ?? [],
    sources: raw.sources ?? [],
    birthChart: raw.birthChart ?? null,
    usage: raw.usage ?? raw.metadata?.usage ?? null,
  };
}

const RASHIS = [
  'Aries', 'Taurus', 'Gemini', 'Cancer', 'Leo', 'Virgo',
  'Libra', 'Scorpio', 'Sagittarius', 'Capricorn', 'Aquarius', 'Pisces',
];

function utcFromBirth(birth, tzOffsetHours) {
  const [y, m, d] = String(birth.date).split('-').map(Number);
  const [hh, mm] = String(birth.time).split(':').map(Number);
  const ms = Date.UTC(y, (m || 1) - 1, d || 1, hh || 0, mm || 0) - tzOffsetHours * 3600000;
  return new Date(ms).toISOString();
}

function mapDashaPeriod(entry) {
  return {
    lord: String(entry.planet || '').toLowerCase(),
    lordName: entry.planet || '',
    start: entry.start_date || '',
    end: entry.end_date || '',
    level: 'maha',
  };
}

/**
 * Vedika reports charges in USD (`billing.charged`, with `chargedMillicents`
 * as the integer form); pick either. Returns null when the block is absent.
 */
function chargedUsd(billing) {
  if (!billing || typeof billing !== 'object') return null;
  if (billing.charged != null) return Number(billing.charged);
  if (billing.chargedMillicents != null) return Number(billing.chargedMillicents) / 1000;
  return null;
}

/**
 * Vedika kundli + dasha data -> the app's canonical chart
 * (ARCHITECTURE §5.3 shape, provenance.provider = 'vedika').
 * `billing` carries the two upstream billing blocks so the response reports
 * the real charge (kundli + dasha) and the wallet balance after it.
 */
export function toCanonicalChart({ kundliData, dashaData, birth = {}, billing = {} }) {
  const asc = kundliData.ascendant || {};
  const planets = Array.isArray(kundliData.planets) ? kundliData.planets : [];
  const grahas = planets.map((p) => ({
    id: String(p.name || '').toLowerCase(),
    name: p.name || '',
    rashi: p.signNumber,
    rashiName: p.sign || RASHIS[(p.signNumber || 1) - 1],
    degree: Number(p.degree) || 0,
    longitude: Number(p.longitude) || 0,
    nakshatra: p.nakshatra?.id ?? 1,
    nakshatraName: p.nakshatra?.name || '',
    pada: p.nakshatra?.pada ?? 1,
    house: p.house,
    retrograde: Boolean(p.retrograde ?? p.isRetrograde),
  }));

  const lagna = {
    rashi: asc.signNumber,
    rashiName: asc.sign || RASHIS[(asc.signNumber || 1) - 1],
    degree: Number(asc.degree) || 0,
    nakshatra: asc.nakshatra?.id ?? 1,
    nakshatraName: asc.nakshatra?.name || '',
    pada: asc.nakshatra?.pada ?? 1,
  };

  const vedikaHouses = Array.isArray(kundliData.houses) ? [...kundaliHouses(kundliData.houses)] : [];
  const houses = Array.from({ length: 12 }, (_, i) => {
    const house = i + 1;
    const vedikaHouse = vedikaHouses.find((h) => Number(h.number) === house);
    const signIndex = (lagna.rashi - 1 + i) % 12;
    return {
      house,
      sign: vedikaHouse?.sign || RASHIS[signIndex],
      planets: grahas.filter((g) => g.house === house).map((g) => g.name),
    };
  });

  const periods = Array.isArray(dashaData?.maha_dasha)
    ? dashaData.maha_dasha.map(mapDashaPeriod)
    : [];
  let current =
    (Array.isArray(dashaData?.maha_dasha)
      ? dashaData.maha_dasha.find((entry) => entry.is_current)
      : null) || null;
  if (!current && dashaData?.current_dasha?.maha_dasha) {
    current = dashaData.current_dasha.maha_dasha;
  }
  const dasha = {
    system: 'vimshottari',
    current: current ? mapDashaPeriod(current) : null,
    periods,
  };

  const moon = grahas.find((g) => g.id === 'moon');
  const tzHours = typeof birth.tzOffsetHours === 'number' ? birth.tzOffsetHours : 0;
  const ayanamsa = kundliData.ayanamsa || {};

  return {
    schema_version: 1,
    ayanamsa: String(ayanamsa.name || 'lahiri').toLowerCase(),
    ayanamsa_deg: Number(ayanamsa.value) || 0,
    house_system: 'whole_sign',
    node_type: 'mean',
    birth: {
      date: birth.date || '',
      time: birth.time || '',
      place: birth.place || '',
      utc: utcFromBirth(birth, tzHours),
      lat: birth.lat,
      lon: birth.lon,
      tz: formatTzOffset(tzHours),
      tzOffsetHours: tzHours,
      place_approx: false,
      placeId: birth.placeId || null,
      source: 'vedika',
    },
    lagna,
    grahas,
    houses,
    dasha,
    summary: {
      lagna: lagna.rashiName,
      moonSign: kundliData.moonSign || moon?.rashiName || '',
      nakshatra: moon?.nakshatraName || kundliData.nakshatra || '',
      currentDasha: dasha.current
        ? `${dasha.current.lordName} — until ${dasha.current.end}`
        : '',
    },
    provenance: buildProvenance(billing),
  };
}

function buildProvenance(billing = {}) {
  const kundliCharged = chargedUsd(billing.kundli);
  const dashaCharged = chargedUsd(billing.dasha);
  const costUsd =
    kundliCharged != null || dashaCharged != null
      ? (kundliCharged ?? 0) + (dashaCharged ?? 0)
      : null;
  return {
    provider: 'vedika',
    provider_version: 'v2',
    computed_at: new Date().toISOString(),
    costUsd,
    balanceAfterUsd:
      billing.dasha?.balanceAfter ?? billing.kundli?.balanceAfter ?? null,
  };
}

function kundaliHouses(houses) {
  return houses.filter((h) => h && Number.isFinite(Number(h.number)));
}

/**
 * Vedika transits -> gochara rows for ChartSecondaryPanel.
 * When lagnaRashi (1-12) is provided, the house is computed from it — the
 * provider payload's houseFromLagna reflects the provider's own demo lagna,
 * not the querent's.
 */
export function toGocharaRows(transitsData = {}, lagnaRashi = null) {
  const planets = Array.isArray(transitsData.planets) ? transitsData.planets : [];
  return {
    rows: planets.map((p) => ({
      planet: p.name,
      sign: p.sign,
      degree: Number(p.degree) || 0,
      retrograde: Boolean(p.isRetrograde),
      house: Number.isInteger(lagnaRashi)
        ? ((Number(p.signNumber) - lagnaRashi + 12) % 12) + 1
        : p.houseFromLagna,
    })),
    calculatedFor: transitsData.calculatedFor || null,
  };
}
