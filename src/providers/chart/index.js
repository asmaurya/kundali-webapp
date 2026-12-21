/**
 * Provider façade — single import surface for the app.
 * On the vedika-only branch the chart comes from exactly one place:
 * the same-origin Worker relay -> Vedika.
 */

import { createRemoteChartProvider } from './remoteChartProvider';

export { CHART_PROVIDER_IDS } from './types';

let override = null;

/**
 * Resolve the active ChartProvider: the Vedika Worker relay.
 * There is no local engine and no remote-URL knob on this branch.
 * Tests may inject via setChartProvider.
 */
export function getChartProvider() {
  if (override) return override;
  return createRemoteChartProvider();
}

export function setChartProvider(provider) {
  override = provider;
}

export function resetChartProvider() {
  override = null;
}
