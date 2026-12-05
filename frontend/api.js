const WORKER_URL = 'https://happy-coop-worker.sevadaivanian.workers.dev';
const LOCAL_STORAGE_KEY = 'happy_coop_local_state_v1';

function getTelegramWebApp() {
  return window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
}

function getInitData() {
  const tg = getTelegramWebApp();
  return tg && tg.initData ? tg.initData : '';
}

export function getStartParam() {
  const tg = getTelegramWebApp();
  if (tg && tg.initDataUnsafe && tg.initDataUnsafe.start_param) {
    return tg.initDataUnsafe.start_param;
  }
  const urlParam = new URLSearchParams(window.location.search).get('startapp');
  return urlParam || '';
}

export function defaultLocalState() {
  return {
    userId: 'local_farmer',
    name: 'Фермер',
    coins: 60,
    totalEarned: 60,
    basketEggs: 0,
    basketValue: 0,
    feed: 15,
    chickens: { ryaba: 1, khokhlatka: 0, golden: 0 },
    upgrades: { feederLevel: 1, dogLevel: 0, feedQualityLevel: 1 },
    referrals: [],
    lastActiveAt: Date.now(),
  };
}

export function saveLocalState(state) {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(state));
  } catch (_) {
    // ignore storage quota errors
  }
}

export function loadLocalState() {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch (_) {
    // ignore parse errors
  }
  return defaultLocalState();
}

async function request(path, options = {}) {
  const res = await fetch(`${WORKER_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'X-Telegram-Init-Data': getInitData(),
      ...(options.headers || {}),
    },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || `HTTP ${res.status}`);
  }
  return res.json();
}

export async function initSession() {
  const startParam = getStartParam();
  try {
    const data = await request('/api/init', {
      method: 'POST',
      body: JSON.stringify({ startParam }),
    });
    saveLocalState(data.state);
    return data;
  } catch (_) {
    const local = loadLocalState();
    return { state: local, offlineReport: null, offlineMode: true };
  }
}

export async function syncActions(payload) {
  try {
    const data = await request('/api/sync', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (data.state) saveLocalState(data.state);
    return data;
  } catch (_) {
    return { ok: false, offlineMode: true };
  }
}

export async function getLeaderboard() {
  try {
    return await request('/api/leaderboard', { method: 'GET' });
  } catch (_) {
    const local = loadLocalState();
    return {
      leaderboard: [
        {
          userId: local.userId,
          name: local.name || 'Вы (Офлайн)',
          chickensCount:
            (local.chickens?.ryaba || 0) +
            (local.chickens?.khokhlatka || 0) +
            (local.chickens?.golden || 0),
          totalEarned: local.totalEarned || local.coins || 0,
        },
      ],
      meRank: 1,
    };
  }
}
