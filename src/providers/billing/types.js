/**
 * Billing / wallet contracts — stub now, wire Razorpay (or Stripe) later without UI churn.
 *
 * Timing (product):
 * - Phase B (now): UsageMeter records every chart + LLM call locally (and later to API).
 * - Phase C: Wallet + PaymentGateway deduct / top-up; LowBalanceBanner goes live on real balance.
 *
 * Implement charging only after AnswerProvider is real and you have a signed-in account model.
 * Building the gateway before metering is premature; metering before the gateway is cheap insurance.
 */

export const USAGE_KINDS = {
  chartCompute: 'chart_compute',
  llmFlash: 'llm_flash',
  llmPro: 'llm_pro',
  humanReport: 'human_report',
};

/**
 * USD estimates per request, from Vedika's published pricing:
 * kundli / dasha / transits $0.01 each; AI query $0.01–0.03 (0.02 midpoint).
 * Used ONLY when a response carries no billing block (sandbox samples report
 * charged 0 — but an estimate is still spent on the local preview wallet).
 */
export const VEDIKA_ESTIMATE_USD = {
  kundli: 0.01,
  dasha: 0.01,
  transits: 0.01,
  query: 0.02,
};

/** Rough unit costs for local metering previews (legacy fallback units). */
export const DEFAULT_UNIT_COSTS = {
  [USAGE_KINDS.chartCompute]: 1,
  [USAGE_KINDS.llmFlash]: 5,
  [USAGE_KINDS.llmPro]: 25,
  [USAGE_KINDS.humanReport]: 500,
};

/**
 * @typedef {object} UsageEvent
 * @property {string} id
 * @property {string} kind
 * @property {number} units
 * @property {number} cost
 * @property {string} at
 * @property {object} [meta]
 *
 * @typedef {object} WalletSnapshot
 * @property {number} balance
 * @property {number} lowBalanceThreshold
 * @property {boolean} isLow
 * @property {UsageEvent[]} recent
 */
