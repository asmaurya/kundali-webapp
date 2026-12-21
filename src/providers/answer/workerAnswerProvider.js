import { ANSWER_PROVIDER_IDS } from './types';

/**
 * The Vedika Worker relay — the only answer provider on this branch.
 *
 * ask()      -> POST /api/chat        (JSON)
 * askStream() -> POST /api/chat/stream (SSE: sentence events, then an answer
 *               event, or an error event). Falls back to ask() when the
 *               stream fails before the first sentence; a mid-stream failure
 *               rejects with .partial set to the text already streamed.
 *
 * The Worker holds the Vedika key and the crisis guardrail; the browser
 * never sees a provider credential.
 */

function parseProviderData(data) {
  const answer = data.text || data.answer || '';
  if (!answer) {
    throw new Error('Empty reply from answer provider');
  }
  return {
    answer,
    provider: data.provider || ANSWER_PROVIDER_IDS.vedikaWorker,
    usage: data.usage || { costUsd: null },
    conversationId: data.conversationId || null,
    followUps: Array.isArray(data.followUps) ? data.followUps : [],
    sources: Array.isArray(data.sources) ? data.sources : [],
  };
}

function requestPayload(request) {
  return {
    question: request.question,
    locale: request.locale || 'en',
    birth: request.birth || null,
    conversationId: request.conversationId || null,
    anonymousId: request.anonymousId || '',
    email: request.email || '',
    inviteCode: request.inviteCode || '',
  };
}

async function typedProviderError(response, fallbackMessage) {
  const error = new Error(fallbackMessage);
  error.code = 'provider_unavailable';
  try {
    const body = await response.json();
    if (body && typeof body === 'object') {
      if (body.detail) error.detail = String(body.detail);
      if (body.error) {
        error.code = String(body.error);
        if (body.retryAfter != null) error.retryAfter = Number(body.retryAfter) || null;
      }
    }
  } catch {
    /* non-JSON body: keep the status-based defaults */
  }
  return error;
}

export function createWorkerAnswerProvider({
  baseUrl = process.env.REACT_APP_API_BASE || '',
  fetchImpl = fetch,
} = {}) {
  const origin = String(baseUrl || '').replace(/\/$/, '');

  async function ask(request) {
    const response = await fetchImpl(`${origin}/api/chat`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(request.idempotencyKey
          ? { 'idempotency-key': request.idempotencyKey }
          : {}),
      },
      body: JSON.stringify(requestPayload(request)),
    });
    if (!response.ok) {
      throw await typedProviderError(
        response,
        `Answer provider HTTP ${response.status}`
      );
    }
    const data = await response.json();
    return parseProviderData(data);
  }

  async function askStream(request, onSentence = () => {}) {
    let response;
    try {
      response = await fetchImpl(`${origin}/api/chat/stream`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(request.idempotencyKey
            ? { 'idempotency-key': request.idempotencyKey }
            : {}),
        },
        body: JSON.stringify(requestPayload(request)),
      });
    } catch (error) {
      return fallbackToAsk(request, onSentence);
    }
    if (!response.ok) {
      // Charged/error classes (4xx, 429): surface the typed error; do NOT
      // burn a second upstream call on the JSON fallback.
      if (response.status === 400 || response.status === 401 || response.status === 403 || response.status === 429) {
        throw await typedProviderError(
          response,
          `Answer provider HTTP ${response.status}`
        );
      }
      return fallbackToAsk(request, onSentence);
    }
    const contentType = String(
      (response.headers && response.headers.get && response.headers.get('content-type')) || ''
    );
    if (!/text\/event-stream/.test(contentType)) {
      return fallbackToAsk(request, onSentence);
    }

    let partial = '';
    let sawSentence = false;
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    const handleBlock = (block) => {
      const dataLine = block
        .split('\n')
        .find((line) => line.startsWith('data: '));
      if (!dataLine) return null;
      try {
        return JSON.parse(dataLine.slice(6));
      } catch {
        return null;
      }
    };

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
          const payload = handleBlock(block);
          if (!payload) continue;
          if (typeof payload.sentence === 'string') {
            sawSentence = true;
            partial += payload.sentence;
            onSentence(payload.sentence);
          } else if (payload.answer) {
            const answer = parseProviderData(payload.answer);
            return answer;
          } else if (payload.error) {
            const error = new Error(
              payload.error.message || 'The stream ended early.'
            );
            error.code = payload.error.code || 'stream_error';
            error.partial = partial;
            throw error;
          }
        }
      }
    } catch (error) {
      if (sawSentence) {
        error.partial = error.partial != null ? error.partial : partial;
        throw error;
      }
      return fallbackToAsk(request, onSentence);
    }

    // The stream closed without an answer event.
    if (sawSentence) {
      return {
        answer: partial,
        provider: ANSWER_PROVIDER_IDS.vedikaWorker,
        usage: { costUsd: null },
        conversationId: request.conversationId || null,
        followUps: [],
        sources: [],
      };
    }
    return fallbackToAsk(request, onSentence);
  }

  async function fallbackToAsk(request, onSentence) {
    const result = await ask(request);
    onSentence(result.answer);
    return result;
  }

  return {
    id: ANSWER_PROVIDER_IDS.vedikaWorker,
    ask,
    askStream,
  };
}
