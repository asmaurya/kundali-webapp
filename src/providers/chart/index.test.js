import { getChartProvider, resetChartProvider, setChartProvider } from './index';

const BIRTH = {
  date: '1990-05-15',
  time: '10:30',
  place: 'Mumbai, India',
  lat: 19.07,
  lon: 72.87,
  tzOffsetHours: 5.5,
};

const FIXTURE_CHART = {
  lagna: { rashi: 12, rashiName: 'Pisces' },
  grahas: [],
  houses: [],
  provenance: { provider: 'vedika' },
};

afterEach(() => {
  resetChartProvider();
  delete process.env.REACT_APP_CHART_LOCAL_ONLY;
  delete process.env.REACT_APP_CHART_API_URL;
});

test('the one chart provider is the Vedika Worker relay', () => {
  expect(getChartProvider().id).toBe('vedika-worker');
});

test('no env knob swaps the chart provider away from Vedika', () => {
  process.env.REACT_APP_CHART_LOCAL_ONLY = '1';
  process.env.REACT_APP_CHART_API_URL = 'https://elsewhere.example';
  expect(getChartProvider().id).toBe('vedika-worker');
});

test('computeNatal posts the birth and the beta session to the same-origin /api/chart', async () => {
  const calls = [];
  const provider = getChartProvider();
  const originalFetch = global.fetch;
  global.fetch = jest.fn(async (url, init) => {
    calls.push({ url: String(url), init });
    return {
      ok: true,
      json: async () => FIXTURE_CHART,
      text: async () => JSON.stringify(FIXTURE_CHART),
    };
  });
  try {
    const chart = await provider.computeNatal(BIRTH, {
      email: 'abhishek@example.com',
      inviteCode: 'KUNDALI-BETA',
    });
    expect(chart.provenance.provider).toBe('vedika');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('/api/chart');
    expect(JSON.parse(calls[0].init.body)).toEqual({
      birth: BIRTH,
      email: 'abhishek@example.com',
      inviteCode: 'KUNDALI-BETA',
    });
  } finally {
    global.fetch = originalFetch;
  }
});

test('computeNatal surfaces upstream errors instead of computing locally', async () => {
  const provider = getChartProvider();
  const originalFetch = global.fetch;
  global.fetch = jest.fn(async () => ({
    ok: false,
    status: 503,
    text: async () => JSON.stringify({ error: 'provider_unavailable' }),
  }));
  try {
    await expect(provider.computeNatal(BIRTH)).rejects.toThrow(/503/);
  } finally {
    global.fetch = originalFetch;
  }
});

test('health reports the vedika provider and mode from the Worker', async () => {
  const originalFetch = global.fetch;
  global.fetch = jest.fn(async () => ({
    ok: true,
    json: async () => ({ ok: true, provider: 'vedika', mode: 'sandbox' }),
  }));
  try {
    const health = await getChartProvider().health();
    expect(health).toEqual({ ok: true, detail: 'vedika' });
  } finally {
    global.fetch = originalFetch;
  }
});

test('setChartProvider still lets tests inject a provider', () => {
  const stub = { id: 'test-stub', computeNatal: async () => FIXTURE_CHART };
  setChartProvider(stub);
  expect(getChartProvider()).toBe(stub);
});
