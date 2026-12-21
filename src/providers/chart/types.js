/**
 * ChartProvider contract (provider-neutral).
 *
 * Implementations must return the canonical chart shape used by the app
 * (see docs/ARCHITECTURE.md §5.3). On this branch the only implementation is
 * the same-origin Worker relay that forwards to Vedika.
 *
 * @typedef {object} BirthInput
 * @property {string} date
 * @property {string} time
 * @property {string} place
 * @property {number} [lat]
 * @property {number} [lon]
 * @property {number} [tzOffsetHours]
 *
 * @typedef {object} ChartProvider
 * @property {string} id
 * @property {(birth: BirthInput) => Promise<object>|object} computeNatal
 * @property {() => Promise<{ok:boolean,detail?:string}>} [health]
 */

export const CHART_PROVIDER_IDS = {
  vedikaWorker: 'vedika-worker',
};
