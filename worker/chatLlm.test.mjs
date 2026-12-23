import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NVIDIA_FALLBACK_MODEL,
  chartAwareFallback,
  isRetryableLlmFailure,
  resolveNvidiaChatModel,
} from './chatLlm.mjs';

const jsonContext = `Querent kundali (JSON):\n${JSON.stringify({
  summary: { lagna: 'Mesha', moonSign: 'Karka', currentDasha: 'Saturn — until 2028-01-01' },
  lagna: { rashi: 'Mesha' },
})}`;

test('generic fallback reads lagna, moon, and dasha from kundali JSON', () => {
  const text = chartAwareFallback('What should I focus on this week?', jsonContext, 'en');
  assert.match(text, /Mesha lagna/);
  assert.match(text, /Moon Karka/);
  assert.match(text, /Saturn/);
  assert.doesNotMatch(text, /your lagna lagna/);
  assert.doesNotMatch(text, /your Moon sign/);
});

test('generic fallback still reads legacy Lagna lines', () => {
  const text = chartAwareFallback(
    'hello',
    'Lagna: Vrishabha\nMoon: Simha (Magha)\nCurrent dasha: Mercury',
    'en'
  );
  assert.match(text, /Vrishabha lagna/);
  assert.match(text, /Moon Simha/);
  assert.match(text, /Mercury/);
});

test('missing chart facts do not repeat the word lagna', () => {
  const text = chartAwareFallback('hello', 'No chart provided.', 'en');
  assert.equal(
    text,
    'Noted against your chart (your lagna; Moon your Moon sign; the current dasha). Ask about career, relationships, health, or remedies for a more focused reading grounded in these placements.'
  );
});

test('hung Bolt model resolves to the Lightning chat model', () => {
  assert.equal(resolveNvidiaChatModel('nvidia/nemotron-3.5-bolt-e4b'), NVIDIA_FALLBACK_MODEL);
  assert.equal(resolveNvidiaChatModel(''), NVIDIA_FALLBACK_MODEL);
  assert.equal(resolveNvidiaChatModel('nvidia/nemotron-3.5-lightning-30b-a3b'), NVIDIA_FALLBACK_MODEL);
  assert.equal(resolveNvidiaChatModel('meta/llama-3.1-8b-instruct'), 'meta/llama-3.1-8b-instruct');
});

test('timeouts, gateway errors, and empty answers are retryable', () => {
  assert.equal(isRetryableLlmFailure(new Error('The operation was aborted due to timeout')), true);
  assert.equal(isRetryableLlmFailure(new Error('LLM 524: error code: 524')), true);
  assert.equal(isRetryableLlmFailure(new Error('Empty LLM response (length)')), true);
  assert.equal(isRetryableLlmFailure(new Error('LLM 401: unauthorized')), false);
});
