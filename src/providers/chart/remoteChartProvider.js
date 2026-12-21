import { CHART_PROVIDER_IDS } from './types';

async function fetchWithTimeout(url, options = {}, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The Vedika Worker relay (same origin, POST /api/chart).
 * The Worker holds the Vedika key and maps the response into the
 * canonical chart. There is no other chart source on this branch.
 */
export function createRemoteChartProvider({
  baseUrl = '',
  fetchImpl = fetchWithTimeout,
  timeoutMs = 12000,
} = {}) {
  const root = String(baseUrl || '').replace(/\/$/, '');
  const chartUrl = `${root}/api/chart`;
  const healthUrl = `${root}/api/health`;

  return {
    id: CHART_PROVIDER_IDS.vedikaWorker,
    async computeNatal(birth, auth) {
      const response = await fetchImpl(
        chartUrl,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            birth,
            email: auth?.email || '',
            inviteCode: auth?.inviteCode || '',
          }),
        },
        timeoutMs
      );
      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new Error(`Chart API ${response.status}: ${detail.slice(0, 160)}`);
      }
      const chart = await response.json();
      if (!chart?.lagna || !Array.isArray(chart?.grahas)) {
        throw new Error('Chart API returned a non-canonical payload.');
      }
      return chart;
    },
    async health() {
      try {
        const response = await fetchImpl(healthUrl, {}, Math.min(timeoutMs, 8000));
        if (!response.ok) return { ok: false, detail: `status_${response.status}` };
        const data = await response.json().catch(() => ({}));
        return { ok: Boolean(data.ok), detail: data.provider || 'vedika' };
      } catch (error) {
        return { ok: false, detail: String(error.message || error) };
      }
    },
  };
}
