import { createWorkerAnswerProvider } from './workerAnswerProvider';

const BIRTH = {
  date: '1990-05-15',
  time: '10:30',
  place: 'Mumbai, India',
  lat: 19.07,
  lon: 72.87,
  tzOffsetHours: 5.5,
};

const REQUEST = {
  question: 'How is my career?',
  locale: 'en',
  birth: BIRTH,
  conversationId: 'conv_1',
  anonymousId: 'anon-9',
};

function jsonResponse(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => 'application/json' },
    json: async () => data,
    text: async () => JSON.stringify(data),
  };
}

function sseResponse(reads) {
  // reads: array of {value: string} (encoded to Uint8Array like a real stream),
  // Error instances (thrown from read()), or a final {done: true}.
  const encoder = new TextEncoder();
  let index = 0;
  const reader = {
    read: async () => {
      if (index >= reads.length) return { done: true, value: undefined };
      const next = reads[index];
      index += 1;
      if (next instanceof Error) throw next;
      if (next.done) return { done: true, value: undefined };
      return { done: false, value: encoder.encode(next.value) };
    },
    cancel: async () => {},
  };
  return {
    ok: true,
    status: 200,
    headers: { get: () => 'text/event-stream' },
    body: { getReader: () => reader },
  };
}

function recordingFetch(responses) {
  const calls = [];
  const impl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const next = responses.shift();
    if (!next) throw new Error(`unexpected fetch: ${url}`);
    if (next instanceof Error) throw next;
    return next;
  };
  return { impl, calls };
}

afterEach(() => {
  jest.restoreAllMocks();
});

test('ask posts the Vedika chat body and normalizes the reply', async () => {
  const { impl, calls } = recordingFetch([
    jsonResponse({
      text: 'Your career house is strong.',
      provider: 'vedika',
      used_llm: true,
      conversationId: 'conv_2',
      followUps: ['What about next year?'],
      sources: [{ text: 'BPHK 10.1' }],
      usage: { costUsd: 0.02 },
    }),
  ]);
  const provider = createWorkerAnswerProvider({ baseUrl: '', fetchImpl: impl });
  const result = await provider.ask(REQUEST);
  expect(result).toEqual({
    answer: 'Your career house is strong.',
    provider: 'vedika',
    usage: { costUsd: 0.02 },
    conversationId: 'conv_2',
    followUps: ['What about next year?'],
    sources: [{ text: 'BPHK 10.1' }],
  });
  expect(calls).toHaveLength(1);
  expect(calls[0].url).toBe('/api/chat');
  const body = JSON.parse(calls[0].init.body);
  expect(body).toEqual({
    question: 'How is my career?',
    locale: 'en',
    birth: BIRTH,
    conversationId: 'conv_1',
    anonymousId: 'anon-9',
  });
});

test('ask surfaces upstream failures instead of answering locally', async () => {
  const { impl } = recordingFetch([jsonResponse({ error: 'rate_limited' }, 429)]);
  const provider = createWorkerAnswerProvider({ baseUrl: '', fetchImpl: impl });
  await expect(provider.ask(REQUEST)).rejects.toThrow(/429/);
});

test('askStream reassembles split chunks, streams the sentence and resolves the answer event', async () => {
  const reads = [
    // One sentence event split mid-JSON across two network chunks.
    { value: 'data: {"sentence":"Your 10th house is acti' },
    { value: 've this year."}\n\ndata: {"answer":{"text":"Your 10th house is active this year.","conversationId":"c9","followUps":["And next year?"],"sources":[]}}\n\n' },
  ];
  const { impl, calls } = recordingFetch([sseResponse(reads)]);
  const provider = createWorkerAnswerProvider({ baseUrl: '', fetchImpl: impl });
  const seen = [];
  const result = await provider.askStream(REQUEST, (sentence) => seen.push(sentence));
  expect(seen).toEqual(['Your 10th house is active this year.']);
  expect(result.answer).toBe('Your 10th house is active this year.');
  expect(result.conversationId).toBe('c9');
  expect(result.followUps).toEqual(['And next year?']);
  expect(calls[0].url).toBe('/api/chat/stream');
});

test('askStream falls back to the JSON endpoint when the stream fails before the first sentence', async () => {
  const { impl, calls } = recordingFetch([
    new Error('stream open failed'),
    jsonResponse({
      text: 'Fallback answer.',
      provider: 'vedika',
      conversationId: 'c10',
      followUps: [],
      sources: [],
    }),
  ]);
  const provider = createWorkerAnswerProvider({ baseUrl: '', fetchImpl: impl });
  const seen = [];
  const result = await provider.askStream(REQUEST, (s) => seen.push(s));
  expect(calls).toHaveLength(2);
  expect(calls[0].url).toBe('/api/chat/stream');
  expect(calls[1].url).toBe('/api/chat');
  expect(result.answer).toBe('Fallback answer.');
  expect(seen).toEqual(['Fallback answer.']);
});

test('askStream mid-stream failure rejects with the partial text attached', async () => {
  const reads = [
    { value: 'data: {"sentence":"Partial answer so far"}\n\n' },
    new Error('connection dropped'),
  ];
  const { impl, calls } = recordingFetch([sseResponse(reads)]);
  const provider = createWorkerAnswerProvider({ baseUrl: '', fetchImpl: impl });
  const seen = [];
  await expect(
    provider.askStream(REQUEST, (s) => seen.push(s))
  ).rejects.toMatchObject({ partial: 'Partial answer so far' });
  expect(seen).toEqual(['Partial answer so far']);
  expect(calls).toHaveLength(1); // no silent JSON fallback after sentences arrived
});

test('askStream maps a mid-stream error event to a rejection with partial', async () => {
  const reads = [
    { value: 'data: {"sentence":"Almost there"}\n\ndata: {"error":{"code":"billing_error","message":"could not bill"}}\n\n' },
  ];
  const { impl } = recordingFetch([sseResponse(reads)]);
  const provider = createWorkerAnswerProvider({ baseUrl: '', fetchImpl: impl });
  await expect(provider.askStream(REQUEST, () => {})).rejects.toMatchObject({
    code: 'billing_error',
    partial: 'Almost there',
  });
});
