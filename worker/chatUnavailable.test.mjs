import test from 'node:test';
import assert from 'node:assert/strict';
import worker from './index.js';

test('chat does not return a canned reading when the model is unavailable', async () => {
  const response = await worker.fetch(
    new Request('https://kundali.test/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        question: 'What does my chart say about partnership?',
        locale: 'en',
        chartContext: 'Querent kundali (JSON): null',
      }),
    }),
    {}
  );
  const payload = await response.json();
  assert.equal(response.status, 502);
  assert.equal(payload.used_llm, false);
  assert.equal(payload.provider, 'unavailable');
  assert.match(payload.text, /could not finish this reading/i);
  assert.doesNotMatch(payload.text, /your Moon sign|7th-house themes|Noted against your chart/);
});
