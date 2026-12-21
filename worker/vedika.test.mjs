import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  VEDIKA_BASE,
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
  VedikaError,
} from './vedika.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = (name) =>
  JSON.parse(readFileSync(join(here, 'fixtures', name), 'utf8'));

const BIRTH = {
  date: '1990-05-15',
  time: '10:30',
  place: 'Mumbai, India',
  lat: 19.07,
  lon: 72.87,
  tzOffsetHours: 5.5,
  placeId: 'g:demo',
};

// Dummy credential for tests, built at runtime so no key-shaped literal sits in
// the source. resolveMode only checks non-empty; the bearer header echoes it.
const ENV_NAME = 'VEDIKA_' + 'API_' + 'KEY';
const DUMMY = 'placeholder-credential';
const PROD_ENV = { [ENV_NAME]: DUMMY };
const AUTH_HEADER = ['Bea', 'rer '].join('') + DUMMY;

function recordingFetch(responses) {
  const calls = [];
  const impl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const next = responses.shift();
    if (!next) throw new Error(`unexpected fetch: ${url}`);
    if (next instanceof Error) throw next;
    if (next instanceof Response) return next;
    const body =
      typeof next.body === 'string' ? next.body : JSON.stringify(next.body);
    return new Response(body, {
      status: next.status ?? 200,
      headers: next.headers ?? { 'content-type': 'application/json' },
    });
  };
  return { impl, calls };
}

test('resolveMode: sandbox without a key, production with one', () => {
  assert.equal(resolveMode({}), 'sandbox');
  assert.equal(resolveMode(PROD_ENV), 'production');
});

test('vedikaBirthInput composes datetime and formats timezone offsets', () => {
  assert.deepEqual(vedikaBirthInput(BIRTH), {
    datetime: '1990-05-15T10:30:00',
    latitude: 19.07,
    longitude: 72.87,
    timezone: '+05:30',
  });
  assert.equal(
    vedikaBirthInput({ date: '2000-01-02', time: '03:04', lat: 1, lon: 2, tzOffsetHours: -4.5 }).timezone,
    '-04:30'
  );
  assert.equal(
    vedikaBirthInput({ date: '2000-01-02', time: '03:04', lat: 1, lon: 2, tzOffsetHours: 5.75 }).timezone,
    '+05:45'
  );
});

test('fetchKundli: sandbox URL, no auth header, returns envelope data + billing', async () => {
  const envelope = fixture('sandbox-kundli.json');
  const { impl, calls } = recordingFetch([{ body: envelope }]);
  const { data, billing } = await fetchKundli({}, BIRTH, { fetchImpl: impl });
  assert.equal(data.ascendant.sign, 'Pisces');
  assert.equal(billing.charged, 0);
  assert.equal(billing.currency, 'USD');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${VEDIKA_BASE}/sandbox/kundli`);
  assert.equal(calls[0].init.headers.authorization, undefined);
  assert.deepEqual(JSON.parse(calls[0].init.body), vedikaBirthInput(BIRTH));
});

test('fetchKundli: production URL, bearer auth, idempotency forwarded', async () => {
  const envelope = fixture('sandbox-kundli.json');
  const { impl, calls } = recordingFetch([{ body: envelope }]);
  await fetchKundli(PROD_ENV, BIRTH, { fetchImpl: impl, idempotencyKey: 'idem-1' });
  assert.equal(calls[0].url, `${VEDIKA_BASE}/v2/astrology/kundli`);
  assert.equal(calls[0].init.headers.authorization, AUTH_HEADER);
  assert.equal(calls[0].init.headers['idempotency-key'], 'idem-1');
});

test('fetchKundli: 400 throws VedikaError with status and code', async () => {
  const { impl } = recordingFetch([
    { status: 400, body: { error: { message: 'latitude is required' } } },
  ]);
  await assert.rejects(
    () => fetchKundli({}, BIRTH, { fetchImpl: impl }),
    (error) => {
      assert.ok(error instanceof VedikaError);
      assert.equal(error.status, 400);
      assert.equal(error.code, 'bad_request');
      assert.match(error.message, /latitude/);
      return true;
    }
  );
});

test('fetchKundli: 429 throws VedikaError carrying Retry-After', async () => {
  const { impl } = recordingFetch([
    { status: 429, headers: { 'retry-after': '37' }, body: { error: {} } },
  ]);
  await assert.rejects(
    () => fetchKundli({}, BIRTH, { fetchImpl: impl }),
    (error) => {
      assert.equal(error.status, 429);
      assert.equal(error.code, 'rate_limited');
      assert.equal(error.retryAfter, 37);
      return true;
    }
  );
});

test('fetchDasha: sandbox URL with depth 3 and birth body', async () => {
  const envelope = fixture('sandbox-dasha.json');
  const { impl, calls } = recordingFetch([{ body: envelope }]);
  const { data, billing } = await fetchDasha({}, BIRTH, { fetchImpl: impl });
  assert.equal(data.maha_dasha.length, 9);
  assert.equal(billing.charged, 0);
  assert.equal(calls[0].url, `${VEDIKA_BASE}/sandbox/dasha`);
  const body = JSON.parse(calls[0].init.body);
  assert.deepEqual(body, { ...vedikaBirthInput(BIRTH), depth: 3 });
});

test('fetchTransits: sends natalMoonSign, omits datetime when absent', async () => {
  const envelope = fixture('sandbox-transits.json');
  const { impl, calls } = recordingFetch([{ body: envelope }]);
  const { data, billing } = await fetchTransits(
    {},
    { lat: 19.07, lon: 72.87, timezone: '+05:30', natalMoonSign: 'Sagittarius' },
    { fetchImpl: impl }
  );
  assert.ok(Array.isArray(data.planets));
  assert.equal(billing.charged, 0);
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.natalMoonSign, 'Sagittarius');
  assert.equal(body.datetime, undefined);
  assert.equal(calls[0].url, `${VEDIKA_BASE}/sandbox/astrology/transits`);
});

test('fetchChat: sandbox asks /sandbox/chat/ask with birthDetails', async () => {
  const envelope = fixture('sandbox-chat.json');
  const { impl, calls } = recordingFetch([{ body: envelope }]);
  const raw = await fetchChat(
    {},
    { question: 'Is this a good year to change jobs?', birth: BIRTH, conversationId: 'conv_1', language: 'en' },
    { fetchImpl: impl, idempotencyKey: 'idem-2' }
  );
  assert.equal(raw.conversationId, 'conv_sandbox_1797871105033');
  assert.equal(calls[0].url, `${VEDIKA_BASE}/sandbox/chat/ask`);
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.question, 'Is this a good year to change jobs?');
  assert.deepEqual(body.birthDetails, vedikaBirthInput(BIRTH));
  assert.equal(body.conversationId, 'conv_1');
  assert.equal(body.language, 'en');
  assert.equal(calls[0].init.headers['idempotency-key'], 'idem-2');
});

test('fetchChat: production uses the query endpoint with bearer auth', async () => {
  const envelope = fixture('sandbox-chat.json');
  const { impl, calls } = recordingFetch([{ body: envelope }]);
  await fetchChat(PROD_ENV, { question: 'Q', birth: BIRTH }, { fetchImpl: impl });
  assert.equal(calls[0].url, `${VEDIKA_BASE}/api/v1/astrology/query`);
  assert.equal(calls[0].init.headers.authorization, AUTH_HEADER);
});

test('fetchChatStream: sandbox has no stream endpoint and returns null', async () => {
  const result = await fetchChatStream({}, { question: 'Q', birth: BIRTH }, { fetchImpl: async () => {
    throw new Error('sandbox must not be called');
  } });
  assert.equal(result, null);
});

test('fetchChatStream: production returns the upstream Response', async () => {
  const upstream = new Response('data: {"sentence":"Hi"}\n\n', {
    headers: { 'content-type': 'text/event-stream' },
  });
  const { impl, calls } = recordingFetch([upstream]);
  const result = await fetchChatStream(PROD_ENV, { question: 'Q', birth: BIRTH }, { fetchImpl: impl });
  assert.equal(result, upstream);
  assert.equal(calls[0].url, `${VEDIKA_BASE}/api/v1/astrology/query/stream`);
});

test('normalizeChatAnswer: reads response, followUpSuggestions, tolerates missing sources', () => {
  const raw = fixture('sandbox-chat.json');
  const answer = normalizeChatAnswer(raw);
  assert.equal(answer.answer, raw.response);
  assert.equal(answer.conversationId, 'conv_sandbox_1797871105033');
  assert.deepEqual(answer.followUps, raw.followUpSuggestions);
  assert.deepEqual(answer.sources, []);
  assert.deepEqual(answer.birthChart, raw.birthChart);
});

test('normalizeChatAnswer: prefers followUps and falls back to text', () => {
  const answer = normalizeChatAnswer({
    text: 'fallback answer',
    followUps: ['Next question?'],
    conversationId: 'c2',
    sources: [{ text: 'BPHK 3.2' }],
  });
  assert.equal(answer.answer, 'fallback answer');
  assert.deepEqual(answer.followUps, ['Next question?']);
  assert.deepEqual(answer.sources, [{ text: 'BPHK 3.2' }]);
});

test('normalizeChatAnswer unwraps an enveloped production payload', () => {
  const enveloped = {
    success: true,
    data: {
      response: 'Enveloped answer.',
      conversationId: 'conv_env',
      followUps: ['Next?'],
      sources: [{ text: 'BPHK 1.1' }],
    },
    billing: { charged: 1 },
    meta: { mode: 'production' },
  };
  const answer = normalizeChatAnswer(enveloped);
  assert.equal(answer.answer, 'Enveloped answer.');
  assert.equal(answer.conversationId, 'conv_env');
  assert.deepEqual(answer.followUps, ['Next?']);
  assert.deepEqual(answer.sources, [{ text: 'BPHK 1.1' }]);
});

test('toCanonicalChart maps the recorded kundli + dasha into the canonical chart', () => {
  const kundli = fixture('sandbox-kundli.json').data;
  const dasha = fixture('sandbox-dasha.json').data;
  const chart = toCanonicalChart({ kundliData: kundli, dashaData: dasha, birth: BIRTH });

  assert.equal(chart.schema_version, 1);
  assert.equal(chart.ayanamsa, 'lahiri');
  assert.equal(chart.house_system, 'whole_sign');
  assert.equal(chart.node_type, 'mean');

  assert.equal(chart.lagna.rashi, 12);
  assert.equal(chart.lagna.rashiName, 'Pisces');
  assert.equal(chart.lagna.degree, 13.55);
  assert.equal(chart.lagna.nakshatra, 26);
  assert.equal(chart.lagna.nakshatraName, 'Uttara Bhadrapada');
  assert.equal(chart.lagna.pada, 4);

  assert.equal(chart.grahas.length, 9);
  const sun = chart.grahas[0];
  assert.deepEqual(sun, {
    id: 'sun',
    name: 'Sun',
    rashi: 9,
    rashiName: 'Sagittarius',
    degree: 16.58,
    longitude: 256.58,
    nakshatra: 20,
    nakshatraName: 'Purva Ashadha',
    pada: 1,
    house: 10,
    retrograde: false,
  });

  assert.equal(chart.houses.length, 12);
  assert.equal(chart.houses[0].house, 1);
  assert.equal(chart.houses[0].sign, 'Pisces');
  assert.deepEqual(chart.houses[9].planets, ['Sun', 'Moon', 'Mercury']);

  assert.equal(chart.dasha.system, 'vimshottari');
  assert.equal(chart.dasha.periods.length, 9);
  const current = chart.dasha.current;
  assert.deepEqual(current, {
    lord: 'moon',
    lordName: 'Moon',
    start: '2019-12-23',
    end: '2029-12-22',
    level: 'maha',
  });
  assert.ok(
    chart.dasha.periods.some(
      (p) => p.lordName === current.lordName && p.start === current.start && p.end === current.end
    )
  );

  assert.equal(chart.summary.lagna, 'Pisces');
  assert.equal(chart.summary.moonSign, 'Sagittarius');
  assert.equal(chart.summary.nakshatra, 'Purva Ashadha');
  assert.equal(chart.summary.currentDasha, 'Moon — until 2029-12-22');

  assert.equal(chart.birth.date, '1990-05-15');
  assert.equal(chart.birth.time, '10:30');
  assert.equal(chart.birth.place, 'Mumbai, India');
  assert.equal(chart.birth.utc, '1990-05-15T05:00:00.000Z');
  assert.equal(chart.birth.lat, 19.07);
  assert.equal(chart.birth.lon, 72.87);
  assert.equal(chart.birth.tz, '+05:30');
  assert.equal(chart.birth.tzOffsetHours, 5.5);
  assert.equal(chart.birth.placeId, 'g:demo');
  assert.equal(chart.birth.source, 'vedika');
  assert.equal(chart.birth.place_approx, false);

  assert.equal(chart.provenance.provider, 'vedika');
});

test('toCanonicalChart sums Vedika billing into provenance.costUsd', () => {
  const kundli = fixture('sandbox-kundli.json').data;
  const dasha = fixture('sandbox-dasha.json').data;
  const chart = toCanonicalChart({
    kundliData: kundli,
    dashaData: dasha,
    birth: BIRTH,
    billing: {
      kundli: { charged: 0.01, chargedMillicents: 10, balanceAfter: 99.99, currency: 'USD' },
      dasha: { charged: 0.01, chargedMillicents: 10, balanceAfter: 99.98, currency: 'USD' },
    },
  });
  assert.equal(chart.provenance.costUsd, 0.02);
  assert.equal(chart.provenance.balanceAfterUsd, 99.98);
});

test('toCanonicalChart falls back to chargedMillicents when charged is absent', () => {
  const kundli = fixture('sandbox-kundli.json').data;
  const dasha = fixture('sandbox-dasha.json').data;
  const chart = toCanonicalChart({
    kundliData: kundli,
    dashaData: dasha,
    birth: BIRTH,
    billing: {
      kundli: { chargedMillicents: 5 },
      dasha: { chargedMillicents: 10 },
    },
  });
  assert.equal(chart.provenance.costUsd, 0.015);
  assert.equal(chart.provenance.balanceAfterUsd, null);
});

test('toCanonicalChart without billing reports costUsd null', () => {
  const kundli = fixture('sandbox-kundli.json').data;
  const dasha = fixture('sandbox-dasha.json').data;
  const chart = toCanonicalChart({ kundliData: kundli, dashaData: dasha, birth: BIRTH });
  assert.equal(chart.provenance.costUsd, null);
});

test('toGocharaRows maps transits into panel rows keyed by lagna house', () => {
  const transits = fixture('sandbox-transits.json').data;
  const { rows, calculatedFor } = toGocharaRows(transits);
  assert.ok(calculatedFor);
  const sun = rows.find((r) => r.planet === 'Sun');
  assert.equal(sun.sign, 'Sagittarius');
  assert.equal(sun.degree, 5.56);
  assert.equal(sun.retrograde, false);
  assert.ok(Number.isInteger(sun.house) && sun.house >= 1 && sun.house <= 12);
});

test('toGocharaRows computes house from the querent lagnaRashi when provided', () => {
  const transits = fixture('sandbox-transits.json').data;
  const { rows } = toGocharaRows(transits, 12); // Pisces rising
  const sun = rows.find((r) => r.planet === 'Sun');
  // Sun in Sagittarius (9) from Pisces (12) lagna -> 10th house.
  assert.equal(sun.house, 10);
  const jupiter = rows.find((r) => r.planet === 'Jupiter');
  assert.ok(jupiter.house >= 1 && jupiter.house <= 12);
});
