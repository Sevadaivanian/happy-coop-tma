const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Telegram-Init-Data',
};

const BREEDS = {
  ryaba: { basePrice: 40, eggValue: 8, layInterval: 11 },
  khokhlatka: { basePrice: 140, eggValue: 20, layInterval: 10 },
  golden: { basePrice: 520, eggValue: 56, layInterval: 9 },
};

const UPGRADE_BASE = {
  feeder: 75,
  dog: 220,
  quality: 130,
  autoFeeder: 320,
};

function todayKey(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

function createDailyState(dateStr, streak = 1) {
  return {
    date: dateStr,
    streak,
    quests: [
      { id: 'collect_eggs', title: 'Собери 25 яиц', target: 25, progress: 0, reward: 60, claimed: false },
      { id: 'feed_coop', title: 'Насыпь корм 3 раза', target: 3, progress: 0, reward: 45, claimed: false },
      { id: 'chase_fox', title: 'Прогони 1 лису', target: 1, progress: 0, reward: 80, claimed: false },
    ],
  };
}

function ensureDailyState(user, now) {
  const today = todayKey(now);
  if (!user.daily) {
    user.daily = createDailyState(today, 1);
    return { newDayBonus: 25 };
  }
  if (user.daily.date !== today) {
    const yesterday = todayKey(now - 86400000);
    const nextStreak = user.daily.date === yesterday ? Math.min(7, (user.daily.streak || 1) + 1) : 1;
    user.daily = createDailyState(today, nextStreak);
    const bonus = 25 * nextStreak;
    user.coins += bonus;
    user.totalEarned += bonus;
    return { newDayBonus: bonus, streak: nextStreak };
  }
  return { newDayBonus: 0 };
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
  });
}

function toHex(buffer) {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function hmacSha256(keyBytes, message) {
  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  return crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
}

async function verifyTelegramInitData(initData, botToken, devMode) {
  if (!initData) {
    return devMode ? { id: 'dev_farmer', name: 'Dev Фермер' } : null;
  }

  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  const userRaw = params.get('user');
  if (!userRaw) return null;

  if (!devMode) {
    if (!botToken || !hash) return null;
    const pairs = [];
    params.forEach((value, key) => {
      if (key !== 'hash') pairs.push(`${key}=${value}`);
    });
    pairs.sort();
    const secretKey = await hmacSha256(new TextEncoder().encode('WebAppData'), botToken);
    const calculatedHash = toHex(await hmacSha256(secretKey, pairs.join('\n')));
    if (calculatedHash !== hash) return null;
  }

  try {
    const user = JSON.parse(userRaw);
    if (!user || !user.id) return null;
    return {
      id: String(user.id),
      name: user.first_name || user.username || 'Фермер',
    };
  } catch {
    return null;
  }
}

function createInitialUser(userId, name, now) {
  return {
    userId,
    name,
    coins: 60,
    totalEarned: 60,
    basketEggs: 0,
    basketValue: 0,
    feed: 15,
    chickens: { ryaba: 1, khokhlatka: 0, golden: 0 },
    upgrades: { feederLevel: 1, dogLevel: 0, feedQualityLevel: 1, autoFeederLevel: 0 },
    referrals: [],
    referredBy: null,
    daily: createDailyState(todayKey(now), 1),
    lastActiveAt: now,
  };
}

function getChickenCost(breedId, owned) {
  return Math.round(BREEDS[breedId].basePrice * Math.pow(1.38, owned));
}

function getUpgradeCost(key, level) {
  return Math.round(UPGRADE_BASE[key] * Math.pow(1.75, level));
}

function getFeederCapacity(level) {
  return 20 + (level - 1) * 15;
}

function getPriceMult(user) {
  const qualityBonus = 1 + ((user.upgrades.feedQualityLevel || 1) - 1) * 0.2;
  const refBonus = 1 + (user.referrals?.length || 0) * 0.1;
  return qualityBonus * refBonus;
}

async function updateLeaderboard(kv, user) {
  const raw = await kv.get('leaderboard');
  let list = raw ? JSON.parse(raw) : [];

  const chickensCount =
    (user.chickens.ryaba || 0) + (user.chickens.khokhlatka || 0) + (user.chickens.golden || 0);

  const idx = list.findIndex((item) => item.userId === user.userId);
  const entry = {
    userId: user.userId,
    name: user.name,
    chickensCount,
    totalEarned: Math.floor(user.totalEarned),
  };

  if (idx >= 0) list[idx] = entry;
  else list.push(entry);

  list.sort((a, b) => b.totalEarned - a.totalEarned);
  list = list.slice(0, 50);

  await kv.put('leaderboard', JSON.stringify(list));
  return list;
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const path = url.pathname;
    const devMode = env.DEV_MODE === 'true';

    if (path === '/api/health') {
      return jsonResponse({ ok: true, service: 'happy-coop-worker' });
    }

    if (path === '/api/leaderboard' && request.method === 'GET') {
      const raw = await env.FARM_KV.get('leaderboard');
      const leaderboard = raw ? JSON.parse(raw) : [];
      return jsonResponse({ leaderboard });
    }

    const initData = request.headers.get('X-Telegram-Init-Data') || '';
    const tgUser = await verifyTelegramInitData(initData, env.BOT_TOKEN, devMode);
    if (!tgUser) {
      return jsonResponse({ error: 'Unauthorized' }, 401);
    }

    const now = Date.now();
    const userKey = `user:${tgUser.id}`;

    if (path === '/api/init' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const rawUser = await env.FARM_KV.get(userKey);
      let user;
      let offlineReport = null;

      if (!rawUser) {
        user = createInitialUser(tgUser.id, tgUser.name, now);

        const startParam = String(body.startParam || '');
        if (startParam.startsWith('ref_')) {
          const inviterId = startParam.replace('ref_', '').trim();
          if (inviterId && inviterId !== tgUser.id) {
            const inviterRaw = await env.FARM_KV.get(`user:${inviterId}`);
            if (inviterRaw) {
              const inviter = JSON.parse(inviterRaw);
              inviter.referrals = inviter.referrals || [];
              if (!inviter.referrals.some((r) => r.userId === tgUser.id)) {
                inviter.referrals.push({ userId: tgUser.id, name: tgUser.name });
                inviter.coins += 100;
                inviter.totalEarned += 100;
                await env.FARM_KV.put(`user:${inviterId}`, JSON.stringify(inviter));
                await updateLeaderboard(env.FARM_KV, inviter);
              }
              user.referredBy = inviterId;
              user.coins += 100;
              user.totalEarned += 100;
            }
          }
        }
      } else {
        user = JSON.parse(rawUser);
        user.name = tgUser.name;
        user.upgrades = { feederLevel: 1, dogLevel: 0, feedQualityLevel: 1, autoFeederLevel: 0, ...user.upgrades };
        const dayInfo = ensureDailyState(user, now);

        // Расчёт офлайн-прогресса (до 3 часов) если есть корм или куплена Авто-кормушка
        const elapsedSec = Math.min(10800, Math.max(0, Math.floor((now - (user.lastActiveAt || now)) / 1000)));
        const hasAutoFeeder = (user.upgrades.autoFeederLevel || 0) > 0;
        if (elapsedSec >= 60 && (user.feed > 0 || hasAutoFeeder)) {
          const mult = getPriceMult(user);
          let offlineEggs = 0;
          let offlineCoins = 0;

          for (const [breedId, count] of Object.entries(user.chickens)) {
            if (!count || !BREEDS[breedId]) continue;
            const produced = Math.floor((elapsedSec / (BREEDS[breedId].layInterval * 2.2)) * count);
            offlineEggs += produced;
            offlineCoins += Math.round(produced * BREEDS[breedId].eggValue * mult);
          }

          if (hasAutoFeeder) {
            user.feed = getFeederCapacity(user.upgrades.feederLevel);
          } else {
            const feedUsed = Math.min(user.feed, Math.max(1, Math.floor(elapsedSec / 180)));
            user.feed = Math.max(0, user.feed - feedUsed);
          }

          if (offlineEggs > 0 || dayInfo.newDayBonus > 0) {
            user.coins += offlineCoins;
            user.totalEarned += offlineCoins;
            offlineReport = {
              minutes: Math.floor(elapsedSec / 60),
              eggs: offlineEggs,
              coins: offlineCoins + (dayInfo.newDayBonus || 0),
              streak: user.daily.streak,
            };
          }
        }
      }

      user.lastActiveAt = now;
      await env.FARM_KV.put(userKey, JSON.stringify(user));
      await updateLeaderboard(env.FARM_KV, user);

      return jsonResponse({ state: user, offlineReport });
    }

    if (path === '/api/sync' && request.method === 'POST') {
      const body = await request.json().catch(() => null);
      const rawUser = await env.FARM_KV.get(userKey);
      if (!rawUser || !body) {
        return jsonResponse({ error: 'User not initialized' }, 400);
      }

      const user = JSON.parse(rawUser);
      user.upgrades = { feederLevel: 1, dogLevel: 0, feedQualityLevel: 1, autoFeederLevel: 0, ...user.upgrades };
      ensureDailyState(user, now);

      const delta = body.delta || {};
      const elapsedSec = Math.max(1, (now - (user.lastActiveAt || now)) / 1000);
      const totalChickens =
        (user.chickens.ryaba || 0) + (user.chickens.khokhlatka || 0) + (user.chickens.golden || 0);

      const foxes = Math.min(5, Math.max(0, Math.floor(delta.foxesChased || 0)));
      const feedBought = Math.min(10, Math.max(0, Math.floor(delta.feedBought || 0)));

      // Пополнение кормушки
      for (let i = 0; i < feedBought; i++) {
        const cost = user.coins < 10 ? 0 : 5;
        if (user.coins >= cost) {
          user.coins -= cost;
          user.feed = getFeederCapacity(user.upgrades.feederLevel);
        }
      }

      // Прогон лисы
      if (foxes > 0) {
        const foxBonus = foxes * 25;
        user.coins += foxBonus;
        user.totalEarned += foxBonus;
      }

      // Точный учёт собранных яиц по породам (с античит-лимитом)
      const byBreed = delta.eggsByBreed || {};
      const mult = getPriceMult(user);
      let collectedCount = 0;
      let collectedValue = 0;

      for (const breedId of ['ryaba', 'khokhlatka', 'golden']) {
        const owned = user.chickens[breedId] || 0;
        const maxForBreed = Math.max(5, Math.ceil((elapsedSec / 6) * owned + 8));
        const count = Math.min(maxForBreed, Math.max(0, Math.floor(byBreed[breedId] || 0)));
        collectedCount += count;
        collectedValue += Math.round(count * BREEDS[breedId].eggValue * mult);
      }

      user.basketEggs += collectedCount;
      user.basketValue += collectedValue;

      // Продажа яиц
      const sold = Math.min(user.basketEggs, Math.max(0, Math.floor(delta.eggsSold || 0)));
      if (sold > 0 && user.basketEggs > 0) {
        const ratio = sold / user.basketEggs;
        const earned = Math.round(user.basketValue * ratio);
        user.basketEggs -= sold;
        user.basketValue = Math.max(0, user.basketValue - earned);
        user.coins += earned;
        user.totalEarned += earned;
      }

      // Обновление прогресса ежедневных квестов
      for (const q of user.daily.quests) {
        if (q.id === 'collect_eggs') q.progress = Math.min(q.target, q.progress + collectedCount);
        if (q.id === 'feed_coop') q.progress = Math.min(q.target, q.progress + feedBought);
        if (q.id === 'chase_fox') q.progress = Math.min(q.target, q.progress + foxes);
      }

      // Забор награды за квест
      if (body.claimQuestId) {
        const q = user.daily.quests.find((item) => item.id === body.claimQuestId);
        if (q && !q.claimed && q.progress >= q.target) {
          q.claimed = true;
          user.coins += q.reward;
          user.totalEarned += q.reward;
        }
      }

      // Покупки
      const purchase = body.purchase;
      if (purchase && purchase.type === 'chicken' && BREEDS[purchase.id]) {
        const owned = user.chickens[purchase.id] || 0;
        const cost = getChickenCost(purchase.id, owned);
        if (user.coins < cost) return jsonResponse({ error: 'Not enough coins' }, 400);
        user.coins -= cost;
        user.chickens[purchase.id] = owned + 1;
      } else if (purchase && purchase.type === 'upgrade') {
        if (purchase.id === 'feeder') {
          const cost = getUpgradeCost('feeder', user.upgrades.feederLevel);
          if (user.coins < cost) return jsonResponse({ error: 'Not enough coins' }, 400);
          user.coins -= cost;
          user.upgrades.feederLevel += 1;
        } else if (purchase.id === 'dog' && user.upgrades.dogLevel === 0) {
          const cost = getUpgradeCost('dog', 0);
          if (user.coins < cost) return jsonResponse({ error: 'Not enough coins' }, 400);
          user.coins -= cost;
          user.upgrades.dogLevel = 1;
        } else if (purchase.id === 'quality') {
          const cost = getUpgradeCost('quality', user.upgrades.feedQualityLevel);
          if (user.coins < cost) return jsonResponse({ error: 'Not enough coins' }, 400);
          user.coins -= cost;
          user.upgrades.feedQualityLevel += 1;
        } else if (purchase.id === 'autoFeeder' && user.upgrades.autoFeederLevel === 0) {
          const cost = getUpgradeCost('autoFeeder', 0);
          if (user.coins < cost) return jsonResponse({ error: 'Not enough coins' }, 400);
          user.coins -= cost;
          user.upgrades.autoFeederLevel = 1;
        }
      }

      user.lastActiveAt = now;
      await env.FARM_KV.put(userKey, JSON.stringify(user));
      await updateLeaderboard(env.FARM_KV, user);

      return jsonResponse({ ok: true, state: user });
    }

    return jsonResponse({ error: 'Not found' }, 404);
  },
};
