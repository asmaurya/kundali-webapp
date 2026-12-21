import { DEFAULT_UNIT_COSTS, USAGE_KINDS, VEDIKA_ESTIMATE_USD } from './types';

const STORAGE_KEY = 'kundali.usage.v1';
const WALLET_KEY = 'kundali.wallet.v1';

/** The starting wallet: $5.00 USD of estimated Vedika spend. */
export const STARTING_BALANCE_USD = 5;

const DEFAULT_WALLET = {
  balance: STARTING_BALANCE_USD,
  lowBalanceThreshold: 1,
  currency: 'USD',
};

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore quota */
  }
}

function createId() {
  return `u_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** Published Vedika per-request estimates (USD) by usage kind. */
function estimatedUsdFor(kind) {
  if (kind === USAGE_KINDS.chartCompute) {
    // one chart = kundli ($0.01) + dasha ($0.01)
    return VEDIKA_ESTIMATE_USD.kundli + VEDIKA_ESTIMATE_USD.dasha;
  }
  return VEDIKA_ESTIMATE_USD.query;
}

/**
 * Local UsageMeter + Wallet facade.
 * Later: swap persistence to Workers KV / Postgres; keep the same methods.
 */
export function createUsageMeter({
  costs = DEFAULT_UNIT_COSTS,
  storage = typeof localStorage !== 'undefined' ? localStorage : null,
} = {}) {
  const loadEvents = () => {
    if (!storage) return [];
    return readJson(STORAGE_KEY, []);
  };
  const saveEvents = (events) => {
    if (!storage) return;
    writeJson(STORAGE_KEY, events.slice(-200));
  };
  const loadWallet = () => {
    if (!storage) return { ...DEFAULT_WALLET };
    return { ...DEFAULT_WALLET, ...readJson(WALLET_KEY, {}) };
  };
  const saveWallet = (wallet) => {
    if (!storage) return;
    writeJson(WALLET_KEY, wallet);
  };

  return {
    record(kind, { units = 1, costUsd = null, estimated = false, meta = {} } = {}) {
      // costUsd is the ACTUAL charge Vedika reported for the call
      // (billing.charged / metadata.cost.costUsd). When the wallet must
      // estimate (no billing block, or a sandbox call that charged 0) it
      // spends the published per-request estimate instead.
      const unitCost = costs[kind] ?? 1;
      const estimatedCost = estimated ? estimatedUsdFor(kind) : unitCost * units;
      const actual = costUsd != null ? Number(costUsd) : null;
      const useEstimate = actual == null || actual === 0;
      const cost = useEstimate ? estimatedCost : actual;
      const event = {
        id: createId(),
        kind,
        units,
        cost,
        costUsd: actual,
        estimated: useEstimate,
        at: new Date().toISOString(),
        meta,
      };
      const events = loadEvents();
      events.push(event);
      saveEvents(events);

      const wallet = loadWallet();
      wallet.balance = Math.max(0, Number(wallet.balance) - cost);
      saveWallet(wallet);
      return { event, wallet: this.snapshot() };
    },

    recordChart(meta = {}) {
      return this.record(USAGE_KINDS.chartCompute, {
        units: 1,
        costUsd: meta.costUsd ?? null,
        estimated: true,
        meta,
      });
    },

    recordLlm(usage = {}, meta = {}) {
      // Vedika reports the real per-answer cost; use it when it is a real
      // charge. Zero / missing -> spend the published query estimate.
      if (usage.costUsd != null && Number(usage.costUsd) > 0) {
        return this.record(USAGE_KINDS.llmFlash, {
          units: 1,
          costUsd: Number(usage.costUsd),
          meta: { ...meta, actualCost: true },
        });
      }
      return this.record(USAGE_KINDS.llmFlash, {
        units: 1,
        costUsd: usage.costUsd ?? null,
        estimated: true,
        meta,
      });
    },

    snapshot() {
      const wallet = loadWallet();
      const recent = loadEvents().slice(-20).reverse();
      return {
        balance: wallet.balance,
        lowBalanceThreshold: wallet.lowBalanceThreshold,
        currency: wallet.currency,
        isLow: wallet.balance <= wallet.lowBalanceThreshold,
        recent,
      };
    },

    /** Dev / preview top-up until PaymentGateway is live. */
    credit(amount) {
      const wallet = loadWallet();
      wallet.balance = Number(wallet.balance) + Number(amount || 0);
      saveWallet(wallet);
      return this.snapshot();
    },

    resetDemo() {
      if (!storage) return;
      storage.removeItem(STORAGE_KEY);
      writeJson(WALLET_KEY, { ...DEFAULT_WALLET });
    },
  };
}

let singleton = null;

export function getUsageMeter() {
  if (!singleton) singleton = createUsageMeter();
  return singleton;
}

export function setUsageMeter(meter) {
  singleton = meter;
}
