/**
 * AnswerProvider contract — the Vedika Worker relay.
 *
 * @typedef {object} AnswerRequest
 * @property {string} question          Anonymised question text
 * @property {string} [locale]          'en' | 'hi'
 * @property {object} [birth]           Stored BirthInput (date/time/place/lat/lon/tz) —
 *                                      Vedika computes the chart itself; no chart
 *                                      JSON is sent.
 * @property {string} [conversationId]  Vedika multi-turn conversation id
 * @property {string} [anonymousId]     Opaque session/request id (no PII)
 *
 * @typedef {object} AnswerResult
 * @property {string} answer
 * @property {string} [provider]
 * @property {object} [usage]           cost reporting for metering
 * @property {string} [conversationId]
 * @property {string[]} [followUps]
 * @property {Array} [sources]
 */

export const ANSWER_PROVIDER_IDS = {
  vedikaWorker: 'vedika-worker',
};
