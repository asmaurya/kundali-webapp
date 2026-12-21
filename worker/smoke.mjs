/**
 * Live smoke: drives the Worker fetch handler end-to-end against the real
 * keyless Vedika sandbox (network calls to api.vedika.io, zero cost).
 *
 *   node worker/smoke.mjs
 *
 * Exits 0 only if every check passes. With no VEDIKA_API_KEY in the env
 * passed to the handler, every upstream call targets the sandbox.
 */

import worker from './index.mjs';

const BASE = 'https://kundali-webapp.test';
const BIRTH = {
  date: '1990-05-15',
  time: '10:30',
  place: 'Mumbai, India',
  lat: 19.07,
  lon: 72.87,
  tzOffsetHours: 5.5,
};

const results = [];
async function check(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS ${name}`);
  } catch (error) {
    results.push({ name, ok: false, error: String(error?.message || error) });
    console.log(`FAIL ${name}: ${String(error?.message || error)}`);
  }
}

async function post(path, body, headers = {}) {
  const session = { email: 'smoke@example.com', inviteCode: 'KUNDALI-BETA' };
  const response = await worker.fetch(
    new Request(`${BASE}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ ...session, ...body }),
    }),
    {}
  );
  return response;
}

await check('health reports sandbox vedika', async () => {
  const response = await worker.fetch(new Request(`${BASE}/api/health`), {});
  const data = await response.json();
  if (!data.ok || data.provider !== 'vedika' || data.mode !== 'sandbox') {
    throw new Error(JSON.stringify(data));
  }
});

await check('chart returns a canonical vedika chart', async () => {
  const response = await post('/api/chart', { birth: BIRTH });
  const chart = await response.json();
  if (response.status !== 200) throw new Error(`status ${response.status}`);
  if (chart.provenance?.provider !== 'vedika') throw new Error('wrong provenance');
  if (chart.houses?.length !== 12) throw new Error('expected 12 houses');
  if (chart.grahas?.length !== 9) throw new Error('expected 9 grahas');
  if (!chart.dasha?.periods?.length) throw new Error('no dasha periods');
  if (typeof chart.provenance?.costUsd !== 'number') throw new Error('no costUsd estimate');
});

await check('chat answers with conversationId and followUps', async () => {
  const response = await post('/api/chat', {
    question: 'Is this a good year to change jobs?',
    locale: 'en',
    birth: BIRTH,
  });
  const data = await response.json();
  if (response.status !== 200) throw new Error(`status ${response.status}`);
  if (!data.text) throw new Error('no answer text');
  if (!data.conversationId) throw new Error('no conversationId');
  if (!Array.isArray(data.followUps)) throw new Error('no followUps');
});

await check('chat stream emits sentence then answer events', async () => {
  const response = await post('/api/chat/stream', {
    question: 'How is my career?',
    locale: 'en',
    birth: BIRTH,
  });
  if (!/text\/event-stream/.test(response.headers.get('content-type') || '')) {
    throw new Error(`content-type ${response.headers.get('content-type')}`);
  }
  const body = await response.text();
  const events = body
    .split('\n\n')
    .map((block) => block.replace(/^data: /, ''))
    .filter(Boolean)
    .map((block) => JSON.parse(block));
  if (!events.some((e) => typeof e.sentence === 'string')) throw new Error('no sentence event');
  const answer = events.find((e) => e.answer);
  if (!answer || !answer.answer.text) throw new Error('no answer event');
});

const failed = results.filter((r) => !r.ok);
console.log(
  `\nsmoke: ${results.length - failed.length}/${results.length} checks passed` +
    (failed.length ? ' — FAILURES ABOVE' : ' — all good')
);
process.exit(failed.length ? 1 : 0);
