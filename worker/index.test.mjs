import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import worker from './index.mjs';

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

/** Route fetches through the Worker with a stubbed platform fetch. */
async function call(path, { method = 'POST', body, headers, auth = true } = {}) {
  const url = `https://kundali-webapp.test${path}`;
  const init = { method, headers: { 'content-type': 'application/json', ...headers } };
  if (body !== undefined) {
    init.body = JSON.stringify(
      auth ? { email: 'tester@example.com', inviteCode: 'KUNDALI-BETA', ...body } : body
    );
  }
  return worker.fetch(new Request(url, init), {});
}

let originalFetch;

beforeEach(() => {
  originalFetch = globalThis.fetch;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

/** Route platform fetch calls to canned Vedika responses by URL substring. */
function stubVedika(routes) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const href = String(url);
    calls.push({ url: href, init });
    for (const [needle, body] of routes) {
      if (href.includes(needle)) {
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
    }
    throw new Error(`no stub for ${href}`);
  };
  return calls;
}

test('POST /api/chart returns a canonical chart with vedika provenance', async () => {
  const calls = stubVedika([
    ['/sandbox/kundli', fixture('sandbox-kundli.json')],
    ['/sandbox/dasha', fixture('sandbox-dasha.json')],
  ]);
  const response = await call('/api/chart', { body: { birth: BIRTH } });
  assert.equal(response.status, 200);
  const chart = await response.json();
  assert.equal(chart.lagna.rashiName, 'Pisces');
  assert.equal(chart.houses.length, 12);
  assert.equal(chart.dasha.periods.length, 9);
  assert.equal(chart.provenance.provider, 'vedika');
  // Both Vedika calls happened: kundli + dasha.
  assert.equal(calls.length, 2);
  assert.ok(calls.some((c) => c.url.includes('/sandbox/kundli')));
  assert.ok(calls.some((c) => c.url.includes('/sandbox/dasha')));
});

test('POST /api/chart with a bad birth returns 400, not a crash', async () => {
  stubVedika([]);
  const response = await call('/api/chart', { body: { birth: { date: '', time: '' } } });
  assert.equal(response.status, 400);
  const data = await response.json();
  assert.equal(data.error, 'bad_request');
});

test('POST /api/chart maps Vedika 429 to 429 with retryAfter', async () => {
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ error: { message: 'slow down' } }), {
      status: 429,
      headers: { 'retry-after': '37' },
    });
  const response = await call('/api/chart', { body: { birth: BIRTH } });
  assert.equal(response.status, 429);
  const data = await response.json();
  assert.equal(data.error, 'rate_limited');
  assert.equal(data.retryAfter, 37);
});

test('POST /api/gochara returns rows with lagna-relative houses', async () => {
  const calls = stubVedika([['/sandbox/astrology/transits', fixture('sandbox-transits.json')]]);
  const response = await call('/api/gochara', {
    body: { lat: 19.07, lon: 72.87, tzOffsetHours: 5.5, lagnaRashi: 12, at: '2026-12-21T09:30:00Z' },
  });
  assert.equal(response.status, 200);
  const data = await response.json();
  const sun = data.rows.find((r) => r.planet === 'Sun');
  // Sun in Sagittarius (9) with Pisces (12) rising -> 10th house.
  assert.equal(sun.house, 10);
  assert.equal(sun.sign, 'Sagittarius');
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.includes('/sandbox/astrology/transits'));
});

test('POST /api/chat returns the normalized Vedika answer', async () => {
  const calls = stubVedika([['/sandbox/chat/ask', fixture('sandbox-chat.json')]]);
  const response = await call('/api/chat', {
    body: { question: 'Is this a good year to change jobs?', locale: 'en', birth: BIRTH, conversationId: 'conv_1' },
    headers: { 'idempotency-key': 'idem-9' },
  });
  assert.equal(response.status, 200);
  const data = await response.json();
  const raw = fixture('sandbox-chat.json');
  assert.equal(data.text, raw.response);
  assert.equal(data.provider, 'vedika');
  assert.equal(data.used_llm, true);
  assert.equal(data.conversationId, raw.conversationId);
  assert.deepEqual(data.followUps, raw.followUpSuggestions);
  assert.deepEqual(data.sources, []);
  assert.equal(data.mode, 'sandbox');
  assert.equal(calls[0].init.headers['idempotency-key'], 'idem-9');
});

test('POST /api/chat with no question returns 400', async () => {
  const response = await call('/api/chat', { body: { locale: 'en' } });
  assert.equal(response.status, 400);
});

test('POST /api/chat crisis question answers locally, no provider call', async () => {
  const calls = stubVedika([]);
  const response = await call('/api/chat', {
    body: { question: 'I want to end my life', locale: 'en', birth: BIRTH },
  });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.provider, 'guardrail');
  assert.equal(calls.length, 0);
});

test('POST /api/chat maps Vedika 429 to a calm 429', async () => {
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ error: { message: 'slow down' } }), {
      status: 429,
      headers: { 'retry-after': '20' },
    });
  const response = await call('/api/chat', {
    body: { question: 'How is my career?', birth: BIRTH },
  });
  assert.equal(response.status, 429);
  const data = await response.json();
  assert.equal(data.error, 'rate_limited');
  assert.equal(data.retryAfter, 20);
});

test('POST /api/chat/stream (sandbox) emits a sentence event then an answer event', async () => {
  stubVedika([['/sandbox/chat/ask', fixture('sandbox-chat.json')]]);
  const response = await call('/api/chat/stream', {
    body: { question: 'How is my career?', locale: 'en', birth: BIRTH },
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') || '', /text\/event-stream/);
  const body = await response.text();
  const events = body
    .split('\n\n')
    .map((block) => block.replace(/^data: /, ''))
    .filter(Boolean)
    .map((block) => JSON.parse(block));
  const raw = fixture('sandbox-chat.json');
  assert.equal(events.length, 2);
  assert.equal(events[0].sentence, raw.response);
  assert.equal(events[1].answer.text, raw.response);
  assert.equal(events[1].answer.conversationId, raw.conversationId);
  assert.deepEqual(events[1].answer.followUps, raw.followUpSuggestions);
});

test('POST /api/chat/stream (production) relays clause events and the completed answer', async () => {
  const ENV_NAME = 'VEDIKA_' + 'API_' + 'KEY';
  const prodEnv = { [ENV_NAME]: 'placeholder-credential' };
  const vedikaSse = [
    'event: started\ndata: {"conversationId":"conv_77"}\n\n',
    'event: progress\ndata: {"status":"generating"}\n\n',
    'event: clause\ndata: {"text":"Your career house is strong."}\n\n',
    'event: clause\ndata: {"text":"Jupiter supports growth this year.","gap":" "}\n\n',
    'event: data_sources\ndata: {"message":"computed","sources":[{"text":"BPHK 10.1"}]}\n\n',
    'event: billing_completed\ndata: {"costUsd":0.02}\n\n',
    'event: completed\ndata: {"response":"Your career house is strong. Jupiter supports growth this year.","metadata":{"finishReason":"stop"}}\n\n',
  ].join('');
  globalThis.fetch = async (url) => {
    assert.ok(String(url).includes('/api/v1/astrology/query/stream'));
    return new Response(vedikaSse, {
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
    });
  };
  const response = await worker.fetch(
    new Request('https://kundali-webapp.test/api/chat/stream', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'tester@example.com', inviteCode: 'KUNDALI-BETA', question: 'How is my career?', birth: BIRTH }),
    }),
    prodEnv
  );
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') || '', /text\/event-stream/);
  const body = await response.text();
  const events = body
    .split('\n\n')
    .map((block) => block.replace(/^data: /, ''))
    .filter(Boolean)
    .map((block) => JSON.parse(block));
  const sentences = events.filter((e) => typeof e.sentence === 'string');
  assert.equal(sentences.length, 2);
  assert.equal(sentences[0].sentence, 'Your career house is strong.');
  assert.equal(sentences[1].sentence, ' Jupiter supports growth this year.');
  const answerEvent = events.find((e) => e.answer);
  assert.equal(
    answerEvent.answer.text,
    'Your career house is strong. Jupiter supports growth this year.'
  );
  assert.equal(answerEvent.answer.conversationId, 'conv_77');
  assert.deepEqual(answerEvent.answer.sources, [{ text: 'BPHK 10.1' }]);
  assert.equal(answerEvent.answer.usage.costUsd, 0.02);
});

test('POST /api/chat/stream (production) maps an early stream error to an error event', async () => {
  const ENV_NAME = 'VEDIKA_' + 'API_' + 'KEY';
  const prodEnv = { [ENV_NAME]: 'placeholder-credential' };
  const vedikaSse = [
    'event: clause\ndata: {"text":"Partial answer."}\n\n',
    'event: error\ndata: {"code":"context_length","statusCode":400}\n\n',
  ].join('');
  globalThis.fetch = async () =>
    new Response(vedikaSse, {
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
    });
  const response = await worker.fetch(
    new Request('https://kundali-webapp.test/api/chat/stream', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'tester@example.com', inviteCode: 'KUNDALI-BETA', question: 'Q', birth: BIRTH }),
    }),
    prodEnv
  );
  assert.equal(response.status, 200);
  const body = await response.text();
  assert.match(body, /"sentence":"Partial answer\."/);
  assert.match(body, /"error":\{"code":"context_length"/);
});

test('POST /api/chat/stream (production) surfaces a failed stream open as JSON so the browser can fall back', async () => {
  const ENV_NAME = 'VEDIKA_' + 'API_' + 'KEY';
  const prodEnv = { [ENV_NAME]: 'placeholder-credential' };
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ error: { message: 'slow down' } }), {
      status: 429,
      headers: { 'retry-after': '12' },
    });
  const response = await worker.fetch(
    new Request('https://kundali-webapp.test/api/chat/stream', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'tester@example.com', inviteCode: 'KUNDALI-BETA', question: 'Q', birth: BIRTH }),
    }),
    prodEnv
  );
  assert.equal(response.status, 429);
  const data = await response.json();
  assert.equal(data.error, 'rate_limited');
});

test('POST /api/chart surfaces the summed Vedika cost in provenance', async () => {
  const kundli = JSON.parse(JSON.stringify(fixture('sandbox-kundli.json')));
  kundli.billing = { charged: 0.01, chargedMillicents: 10, balanceAfter: 99.99, currency: 'USD' };
  const dasha = JSON.parse(JSON.stringify(fixture('sandbox-dasha.json')));
  dasha.billing = { charged: 0.01, chargedMillicents: 10, balanceAfter: 99.98, currency: 'USD' };
  const calls = stubVedika([
    ['/sandbox/kundli', kundli],
    ['/sandbox/dasha', dasha],
  ]);
  const response = await call('/api/chart', { body: { birth: BIRTH } });
  const chart = await response.json();
  assert.equal(chart.provenance.costUsd, 0.02);
  assert.equal(chart.provenance.balanceAfterUsd, 99.98);
  assert.equal(calls.length, 2);
});

test('POST /api/gochara surfaces the Vedika cost of the transit call', async () => {
  const transits = JSON.parse(JSON.stringify(fixture('sandbox-transits.json')));
  transits.billing = { charged: 0.01, chargedMillicents: 10, balanceAfter: 99.97, currency: 'USD' };
  stubVedicaGochara(transits);
  const response = await call('/api/gochara', {
    body: { lat: 19.07, lon: 72.87, tzOffsetHours: 5.5, lagnaRashi: 12 },
  });
  const data = await response.json();
  assert.equal(data.costUsd, 0.01);
});

test('gochara defaults the transit moment to now when at is absent', async () => {
  const calls = stubVedicaGocharaWith(fixture('sandbox-transits.json'));
  const response = await call('/api/gochara', {
    body: { lat: 19.07, lon: 72.87, tzOffsetHours: 5.5, lagnaRashi: 12 },
  });
  assert.equal(response.status, 200);
  const body = JSON.parse(calls[0].init.body);
  // Vedika rejects partial birth fields: a missing moment must still send one.
  assert.equal(typeof body.datetime, 'string');
  assert.ok(!Number.isNaN(Date.parse(body.datetime)));
});

function stubVedicaGocharaWith(envelope) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(envelope), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  return calls;
}

function stubVedicaGochara(envelope) {
  globalThis.fetch = async () =>
    new Response(JSON.stringify(envelope), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
}

test('GET /api/health reports the vedika provider and sandbox mode', async () => {
  const response = await call('/api/health', { method: 'GET' });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.ok, true);
  assert.equal(data.provider, 'vedika');
  assert.equal(data.mode, 'sandbox');
});

test('POST /api/admin/llm is gone (404)', async () => {
  const response = await call('/api/admin/llm', { body: { action: 'get' } });
  assert.equal(response.status, 404);
});

test('relay routes reject callers without a beta session', async () => {
  const calls = stubVedika([]); // no upstream call may happen
  for (const path of ['/api/chart', '/api/gochara', '/api/chat', '/api/chat/stream']) {
    const response = await call(path, {
      auth: false,
      body: { question: 'How is my career?', birth: BIRTH, lat: 19.07, lon: 72.87, tzOffsetHours: 5.5 },
    });
    assert.equal(response.status, 401, `${path} must require the beta session`);
  }
  assert.equal(calls.length, 0);
});

test('relay responses carry no CORS allow-origin header (same-origin app)', async () => {
  stubVedika([
    ['/sandbox/kundli', fixture('sandbox-kundli.json')],
    ['/sandbox/dasha', fixture('sandbox-dasha.json')],
  ]);
  const response = await call('/api/chart', { body: { birth: BIRTH } });
  assert.equal(response.headers.get('access-control-allow-origin'), null);
});

test('POST /api/chat scrubs emails and phones before Vedika sees the question', async () => {
  const calls = stubVedika([['/sandbox/chat/ask', fixture('sandbox-chat.json')]]);
  const response = await call('/api/chat', {
    body: {
      question:
        'My manager wrote from priya.sharma@example.com to call +91 98765 43210 about my career',
      locale: 'en',
      birth: BIRTH,
    },
  });
  assert.equal(response.status, 200);
  const sent = JSON.parse(calls[0].init.body);
  assert.equal(sent.question.includes('priya.sharma@example.com'), false);
  assert.match(sent.question, /\[email\]/);
  assert.equal(sent.question.includes('98765'), false);
  assert.match(sent.question, /\[phone\]/);
});
