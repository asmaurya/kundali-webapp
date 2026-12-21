import { anonymizeText, makeAnonymousRequestId } from './anonymize';
import { createWorkerAnswerProvider } from './workerAnswerProvider';
import { ANSWER_PROVIDER_IDS } from './types';

let override = null;

export function getAnswerProvider() {
  if (override) return override;
  // Same-origin Worker relay in prod; CRA proxy or explicit base in dev.
  return createWorkerAnswerProvider({
    baseUrl: process.env.REACT_APP_API_BASE || '',
  });
}

export function setAnswerProvider(provider) {
  override = provider;
}

export function resetAnswerProvider() {
  override = null;
}

/**
 * High-level facade used by the app:
 * anonymise the question -> call the Vedika relay (streaming when onSentence
 * is given) -> return the answer + usage.
 *
 * There is no local fallback on this branch: a provider failure rethrows and
 * the chat UI shows a calm error. Names in the question are replaced with
 * relationship labels before anything leaves the browser; birth data is
 * required for computation and is sent as-is. Every user message mints a
 * fresh idempotency key so retries and stream->JSON fallbacks are not
 * double-billed by Vedika.
 */
export async function askWithPrivacy({
  question,
  locale = 'en',
  birth,
  conversationId,
  people = {},
  auth,
  onSentence,
  provider = getAnswerProvider(),
}) {
  const safeQuestion = anonymizeText(question, people);

  const request = {
    question: safeQuestion,
    locale,
    birth,
    conversationId,
    anonymousId: makeAnonymousRequestId(),
    email: auth?.email || '',
    inviteCode: auth?.inviteCode || '',
    idempotencyKey: mintIdempotencyKey(),
  };

  if (typeof onSentence === 'function') {
    return provider.askStream(request, onSentence);
  }
  return provider.ask(request);
}

function mintIdempotencyKey() {
  try {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
  } catch {
    /* fall through to the timestamp form */
  }
  return `idem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export {
  ANSWER_PROVIDER_IDS,
  anonymizeText,
  makeAnonymousRequestId,
  createWorkerAnswerProvider,
};
