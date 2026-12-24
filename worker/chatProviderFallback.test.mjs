import test from 'node:test';
import assert from 'node:assert/strict';
import worker from './index.js';

function labStore(lab) {
  return {
    async get(key) {
      if (key === 'llm:lab') return lab;
      return null;
    },
    async put() {},
  };
}

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

test('chat falls back to NVIDIA when the saved lab provider rejects its key', async () => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push(String(url));
    if (String(url).includes('anthropic.com')) {
      return jsonResponse(401, {
        type: 'error',
        error: { type: 'authentication_error', message: 'invalid x-api-key' },
      });
    }
    if (String(url).includes('nvidia.com')) {
      return jsonResponse(200, {
        choices: [{ message: { content: 'Namaste. I am ready to read this chart.' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 12, completion_tokens: 8 },
      });
    }
    throw new Error(`unexpected fetch ${url} ${init?.method || ''}`);
  };

  try {
    const response = await worker.fetch(
      new Request('https://kundali.test/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          question: 'hello, are you ready',
          locale: 'en',
          chartContext: 'Lagna: Tula\nMoon: Karka\nCurrent dasha: Rahu',
        }),
      }),
      {
        SETTINGS: labStore({
          provider: 'claude',
          model: 'claude-sonnet-5-6',
          maxTokens: 512,
        }),
        ANTHROPIC_API_KEY: 'invalid-claude-key',
        NVIDIA_API_KEY: 'nvidia-key',
        OPENAI_BASE_URL: 'https://integrate.api.nvidia.com/v1',
        OPENAI_MODEL: 'nvidia/nemotron-3.5-lightning-30b-a3b',
      }
    );
    const payload = await response.json();
    assert.equal(response.status, 200);
    assert.equal(payload.used_llm, true);
    assert.equal(payload.provider, 'nvidia');
    assert.match(payload.text, /ready to read this chart/);
    assert.equal(calls.some((url) => url.includes('anthropic.com')), true);
    assert.equal(calls.some((url) => url.includes('nvidia.com')), true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('chat falls back to NVIDIA when the saved lab provider has no key', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes('nvidia.com')) {
      return jsonResponse(200, {
        choices: [{ message: { content: 'The chart is ready for this question.' }, finish_reason: 'stop' }],
      });
    }
    throw new Error(`unexpected fetch ${url}`);
  };

  try {
    const response = await worker.fetch(
      new Request('https://kundali.test/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          question: 'hello',
          locale: 'en',
          chartContext: 'Lagna: Tula\nMoon: Karka',
        }),
      }),
      {
        SETTINGS: labStore({ provider: 'claude', model: 'claude-sonnet-5-6', maxTokens: 256 }),
        NVIDIA_API_KEY: 'nvidia-key',
        OPENAI_BASE_URL: 'https://integrate.api.nvidia.com/v1',
        OPENAI_MODEL: 'nvidia/nemotron-3.5-lightning-30b-a3b',
      }
    );
    const payload = await response.json();
    assert.equal(response.status, 200);
    assert.equal(payload.provider, 'nvidia');
    assert.equal(payload.used_llm, true);
    assert.match(payload.text, /chart is ready/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
