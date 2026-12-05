import { getLeaderboard, initSession, saveLocalState, syncActions } from './api.js';

const tg = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
if (tg) {
  tg.ready();
  tg.expand();
}

function haptic(style = 'light') {
  try {
    tg?.HapticFeedback?.impactOccurred(style);
  } catch (_) {}
}

function hapticNotify(type = 'success') {
  try {
    tg?.HapticFeedback?.notificationOccurred(type);
  } catch (_) {}
}

class SoundFX {
  constructor() {
    this.muted = localStorage.getItem('happy_coop_muted') === '1';
    this.ctx = null;
  }

  ensureCtx() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  tone(freq, duration, type = 'sine', gainVal = 0.08, slideTo = null) {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, now + duration);
    gain.gain.setValueAtTime(gainVal, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  eggPop() {
    this.tone(520, 0.09, 'sine', 0.08, 860);
  }

  coinSell() {
    this.tone(880, 0.08, 'triangle', 0.08);
    setTimeout(() => this.tone(1320, 0.14, 'triangle', 0.08), 65);
  }

  feedPour() {
    this.tone(300, 0.1, 'triangle', 0.06, 440);
  }

  foxAlert() {
    this.tone(240, 0.14, 'sawtooth', 0.06, 170);
    setTimeout(() => this.tone(240, 0.14, 'sawtooth', 0.06, 170), 160);
  }

  upgradeBuy() {
    this.tone(440, 0.08, 'sine', 0.07, 660);
    setTimeout(() => this.tone(660, 0.12, 'sine', 0.07, 990), 80);
  }
}

const sfx = new SoundFX();

const BREEDS = {
  ryaba: {
    id: 'ryaba',
    name: 'Ряба',
    desc: 'Несёт белые яйца (базовая цена)',
    basePrice: 40,
    eggValue: 8,
    layInterval: 11,
    bodyColor: '#f59e0b',
    wingColor: '#fffbeb',
    eggColor: '#fffdf7',
  },
  khokhlatka: {
    id: 'khokhlatka',
    name: 'Хохлатка',
    desc: 'Пёстрая курица, коричневые яйца (x2.5)',
    basePrice: 140,
    eggValue: 20,
    layInterval: 10,
    bodyColor: '#92400e',
    wingColor: '#fde68a',
    eggColor: '#d97706',
  },
  golden: {
    id: 'golden',
    name: 'Золотая несушка',
    desc: 'Сияющая порода, золотые яйца (x7)',
    basePrice: 520,
    eggValue: 56,
    layInterval: 9,
    bodyColor: '#facc15',
    wingColor: '#fef08a',
    eggColor: '#fde047',
  },
};

const UPGRADES = {
  feeder: {
    name: 'Улучшить кормушку',
    desc: '+15 вместимости зерна за уровень',
    baseCost: 75,
  },
  dog: {
    name: 'Пёс Шарик (Охрана)',
    desc: 'Охраняет загон и сам прогоняет Рыжую Лису',
    baseCost: 220,
  },
  quality: {
    name: 'Качество корма',
    desc: '+20% к цене продажи всех яиц за уровень',
    baseCost: 130,
  },
  autoFeeder: {
    name: 'Авто-кормушка',
    desc: 'Автоматически наполняет кормушку, когда зерно кончается',
    baseCost: 320,
  },
};

function getChickenCost(breedId, ownedCount) {
  const b = BREEDS[breedId];
  return Math.round(b.basePrice * Math.pow(1.38, ownedCount));
}

function getUpgradeCost(key, level) {
  const base = UPGRADES[key].baseCost;
  return Math.round(base * Math.pow(1.75, level));
}

function getFeederCapacity(level) {
  return 20 + (level - 1) * 15;
}

class Particle {
  constructor(x, y, color) {
    this.x = x;
    this.y = y;
    const angle = Math.random() * Math.PI * 2;
    const speed = 35 + Math.random() * 80;
    this.vx = Math.cos(angle) * speed;
    this.vy = Math.sin(angle) * speed - 30;
    this.size = 2.5 + Math.random() * 3.5;
    this.color = color;
    this.life = 0.55 + Math.random() * 0.25;
    this.maxLife = this.life;
  }

  update(dt) {
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.vy += 190 * dt;
    this.life -= dt;
    return this.life > 0;
  }

  draw(ctx) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, this.life / this.maxLife);
    ctx.fillStyle = this.color;
    ctx.beginPath();
    ctx.arc(this.x, this.y, this.size, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

class FloatingText {
  constructor(x, y, text, color = '#fffbeb') {
    this.x = x;
    this.y = y;
    this.text = text;
    this.color = color;
    this.life = 1.05;
    this.maxLife = 1.05;
  }

  update(dt) {
    this.y -= 42 * dt;
    this.life -= dt;
    return this.life > 0;
  }

  draw(ctx) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, this.life / this.maxLife);
    ctx.font = '800 15px sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(45, 26, 13, 0.85)';
    ctx.strokeText(this.text, this.x, this.y);
    ctx.fillStyle = this.color;
    ctx.fillText(this.text, this.x, this.y);
    ctx.restore();
  }
}

class Egg {
  constructor(x, y, breedId, value) {
    this.x = x;
    this.y = y;
    this.breedId = breedId;
    this.value = value;
    this.bounce = 1;
    this.collecting = false;
    this.collected = false;
  }

  update(dt, basketPos, onArrive) {
    if (this.bounce > 0) {
      this.bounce = Math.max(0, this.bounce - dt * 3);
    }
    if (this.collecting) {
      const dx = basketPos.x - this.x;
      const dy = basketPos.y - this.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 16) {
        this.collected = true;
        onArrive(this);
        return false;
      }
      const speed = 580;
      this.x += (dx / dist) * speed * dt;
      this.y += (dy / dist) * speed * dt;
    }
    return true;
  }

  draw(ctx) {
    const b = BREEDS[this.breedId];
    const scale = 1 + Math.sin(this.bounce * Math.PI) * 0.25;
    ctx.save();
    ctx.translate(this.x, this.y - Math.sin(this.bounce * Math.PI) * 10);
    ctx.scale(scale, scale);

    if (this.breedId === 'golden') {
      ctx.shadowColor = '#fde047';
      ctx.shadowBlur = 10;
    }

    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.beginPath();
    ctx.ellipse(0, 9, 8, 3.5, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = b.eggColor;
    ctx.strokeStyle = '#7c4d2b';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(0, 0, 7.5, 10, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.beginPath();
    ctx.ellipse(-2.5, -3.5, 2, 3.5, -0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

class Chicken {
  constructor(breedId, bounds) {
    this.breedId = breedId;
    this.x = bounds.left + 30 + Math.random() * Math.max(40, bounds.width - 60);
    this.y = bounds.top + 30 + Math.random() * Math.max(40, bounds.height - 60);
    this.targetX = this.x;
    this.targetY = this.y;
    this.facing = Math.random() < 0.5 ? 1 : -1;
    this.state = 'idle'; // idle | walk | peck | eat
    this.stateTimer = 1 + Math.random() * 2;
    this.hunger = 35 + Math.random() * 45; // 0..100 (higher = fuller)
    this.layTimer = 4 + Math.random() * BREEDS[breedId].layInterval;
    this.walkPhase = Math.random() * Math.PI * 2;
  }

  update(dt, bounds, troughPos, game) {
    this.hunger = Math.max(0, this.hunger - dt * 1.4);

    if (this.hunger > 25) {
      this.layTimer -= dt;
      if (this.layTimer <= 0) {
        this.layTimer = BREEDS[this.breedId].layInterval * (0.85 + Math.random() * 0.3);
        game.spawnEgg(this.x, this.y + 10, this.breedId);
      }
    }

    // Если голодна и в кормушке есть зерно — бежит есть
    if (this.hunger < 40 && game.state.feed > 0 && this.state !== 'eat') {
      this.state = 'eat';
      this.targetX = troughPos.x + (Math.random() - 0.5) * 36;
      this.targetY = troughPos.y + 20;
    }

    const dx = this.targetX - this.x;
    const dy = this.targetY - this.y;
    const dist = Math.hypot(dx, dy);

    if (this.state === 'walk' || this.state === 'eat') {
      if (dist > 4) {
        const speed = this.state === 'eat' ? 78 : 44;
        this.x += (dx / dist) * speed * dt;
        this.y += (dy / dist) * speed * dt;
        if (Math.abs(dx) > 1) this.facing = dx > 0 ? 1 : -1;
        this.walkPhase += dt * 12;
      } else if (this.state === 'eat') {
        if (game.state.feed > 0) {
          game.consumeFeed(1);
          this.hunger = Math.min(100, this.hunger + 55);
          game.particles.push(new Particle(this.x, this.y - 6, '#facc15'));
        }
        this.state = 'peck';
        this.stateTimer = 0.9;
      } else {
        this.state = Math.random() < 0.55 ? 'peck' : 'idle';
        this.stateTimer = 1.2 + Math.random() * 1.8;
      }
    } else {
      this.stateTimer -= dt;
      if (this.stateTimer <= 0) {
        if (Math.random() < 0.72) {
          this.state = 'walk';
          this.targetX = bounds.left + 26 + Math.random() * Math.max(20, bounds.width - 52);
          this.targetY = bounds.top + 36 + Math.random() * Math.max(20, bounds.height - 62);
        } else {
          this.state = 'peck';
          this.stateTimer = 1.0 + Math.random();
        }
      }
    }
  }

  draw(ctx, time, feedAvailable) {
    const b = BREEDS[this.breedId];
    const bob = this.state === 'walk' || this.state === 'eat' ? Math.abs(Math.sin(this.walkPhase)) * 3 : 0;
    const tilt = this.state === 'peck' ? Math.sin(time * 12) * 0.28 + 0.25 : 0;

    if (this.hunger < 30 && feedAvailable <= 0) {
      ctx.save();
      ctx.font = '12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('🌾', this.x, this.y - 24 - Math.sin(time * 4) * 2);
      ctx.restore();
    }

    ctx.save();
    ctx.translate(this.x, this.y - bob);
    ctx.scale(this.facing, 1);
    ctx.rotate(tilt);

    if (this.breedId === 'golden') {
      ctx.shadowColor = '#fde047';
      ctx.shadowBlur = 12;
    }

    // Тень
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.beginPath();
    ctx.ellipse(0, 14 + bob, 13, 5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Лапки
    ctx.strokeStyle = '#ea580c';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-4, 9);
    ctx.lineTo(-4, 15);
    ctx.moveTo(4, 9);
    ctx.lineTo(4, 15);
    ctx.stroke();

    // Тело
    ctx.fillStyle = b.bodyColor;
    ctx.beginPath();
    ctx.ellipse(0, 2, 14, 11, 0, 0, Math.PI * 2);
    ctx.fill();

    // Крыло
    ctx.fillStyle = b.wingColor;
    ctx.beginPath();
    ctx.ellipse(-2, 3, 8, 5.5, -0.2, 0, Math.PI * 2);
    ctx.fill();

    // Голова
    ctx.fillStyle = b.bodyColor;
    ctx.beginPath();
    ctx.arc(10, -7, 7, 0, Math.PI * 2);
    ctx.fill();

    // Гребешок
    ctx.fillStyle = '#dc2626';
    const combSize = this.breedId === 'khokhlatka' ? 5.2 : 3.4;
    ctx.beginPath();
    ctx.arc(8, -14, combSize, 0, Math.PI * 2);
    ctx.arc(12, -13, combSize * 0.8, 0, Math.PI * 2);
    ctx.fill();

    // Клюв
    ctx.fillStyle = '#f97316';
    ctx.beginPath();
    ctx.moveTo(16, -8);
    ctx.lineTo(22, -6);
    ctx.lineTo(16, -4);
    ctx.closePath();
    ctx.fill();

    // Глаз
    ctx.fillStyle = '#111827';
    ctx.beginPath();
    ctx.arc(12, -8, 1.6, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }
}

class Fox {
  constructor(bounds) {
    const fromLeft = Math.random() < 0.5;
    this.x = fromLeft ? -30 : bounds.right + 30;
    this.y = bounds.top + 60 + Math.random() * Math.max(40, bounds.height - 120);
    this.hp = 2;
    this.fleeing = false;
    this.fleeDir = fromLeft ? -1 : 1;
    this.facing = fromLeft ? 1 : -1;
    this.phase = 0;
  }

  update(dt, targetPos, bounds, onSteal) {
    this.phase += dt * 10;
    if (this.fleeing) {
      this.x += this.fleeDir * 240 * dt;
      return this.x > -60 && this.x < bounds.right + 60;
    }

    const dx = targetPos.x - this.x;
    const dy = targetPos.y - this.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 18) {
      onSteal();
      this.fleeing = true;
      this.fleeDir = this.x < bounds.width / 2 ? -1 : 1;
      this.facing = this.fleeDir;
      return true;
    }

    const speed = 52;
    this.x += (dx / dist) * speed * dt;
    this.y += (dy / dist) * speed * dt;
    this.facing = dx > 0 ? 1 : -1;
    return true;
  }

  draw(ctx) {
    ctx.save();
    ctx.translate(this.x, this.y + Math.sin(this.phase) * 2);
    ctx.scale(this.facing, 1);

    // Хвост
    ctx.fillStyle = '#ea580c';
    ctx.beginPath();
    ctx.ellipse(-18, 2, 12, 6, -0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(-27, 0, 4, 0, Math.PI * 2);
    ctx.fill();

    // Тело
    ctx.fillStyle = '#f97316';
    ctx.beginPath();
    ctx.ellipse(0, 2, 16, 9, 0, 0, Math.PI * 2);
    ctx.fill();

    // Голова + уши
    ctx.beginPath();
    ctx.arc(14, -4, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(10, -10);
    ctx.lineTo(13, -18);
    ctx.lineTo(16, -10);
    ctx.fill();

    // Мордочка
    ctx.fillStyle = '#111827';
    ctx.beginPath();
    ctx.arc(22, -3, 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(16, -5, 1.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();

    if (!this.fleeing) {
      ctx.save();
      ctx.font = '800 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ef4444';
      ctx.fillText(`🦊 ТАПНИ! (${this.hp})`, this.x, this.y - 22);
      ctx.restore();
    }
  }
}

class Dog {
  constructor(bounds) {
    this.x = bounds.left + bounds.width * 0.5;
    this.y = bounds.top + bounds.height * 0.7;
    this.facing = 1;
    this.phase = 0;
    this.cooldown = 0;
  }

  update(dt, fox, bounds, onChaseFox) {
    this.phase += dt * 10;
    this.cooldown = Math.max(0, this.cooldown - dt);

    if (fox && !fox.fleeing) {
      const dx = fox.x - this.x;
      const dy = fox.y - this.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 22) {
        this.x += (dx / dist) * 145 * dt;
        this.y += (dy / dist) * 145 * dt;
        this.facing = dx > 0 ? 1 : -1;
      } else if (this.cooldown <= 0) {
        this.cooldown = 1.0;
        onChaseFox(fox);
      }
    } else {
      const cx = bounds.left + bounds.width * 0.5 + Math.cos(this.phase * 0.12) * 55;
      const cy = bounds.top + bounds.height * 0.75 + Math.sin(this.phase * 0.12) * 28;
      const dx = cx - this.x;
      const dy = cy - this.y;
      this.x += dx * dt * 1.5;
      this.y += dy * dt * 1.5;
      if (Math.abs(dx) > 1) this.facing = dx > 0 ? 1 : -1;
    }
  }

  draw(ctx) {
    ctx.save();
    ctx.translate(this.x, this.y + Math.abs(Math.sin(this.phase)) * -2);
    ctx.scale(this.facing, 1);

    ctx.fillStyle = '#a16207';
    ctx.beginPath();
    ctx.ellipse(0, 2, 13, 8, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.arc(11, -5, 6.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#451a03';
    ctx.beginPath();
    ctx.ellipse(8, -4, 3, 5, 0.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#111827';
    ctx.beginPath();
    ctx.arc(17, -5, 1.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

class HappyCoopGame {
  constructor() {
    this.canvas = document.getElementById('farm-canvas');
    this.ctx = this.canvas.getContext('2d');

    this.state = null;
    this.chickens = [];
    this.eggs = [];
    this.particles = [];
    this.texts = [];
    this.fox = null;
    this.dog = null;
    this.nextFoxTimer = 45 + Math.random() * 40;

    this.pendingDelta = {
      eggsByBreed: { ryaba: 0, khokhlatka: 0, golden: 0 },
      eggsSold: 0,
      coinsEarned: 0,
      foxesChased: 0,
      feedBought: 0,
    };

    this.activeTab = null;
    this.isSwiping = false;
    this.grassTufts = [];

    this.hudCoins = document.getElementById('hud-coins');
    this.hudEggs = document.getElementById('hud-eggs');
    this.hudFeed = document.getElementById('hud-feed');
    this.feedCostEl = document.getElementById('feed-cost');
    this.sellValueEl = document.getElementById('sell-value');
    this.drawer = document.getElementById('drawer');
    this.drawerTitle = document.getElementById('drawer-title');
    this.drawerBody = document.getElementById('drawer-body');
    this.toastEl = document.getElementById('toast');

    this.resize();
    window.addEventListener('resize', () => this.resize());
    this.bindUI();
    this.start();
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    this.bounds = {
      left: 24,
      right: w - 24,
      top: 105,
      bottom: h - 155,
      width: Math.max(120, w - 48),
      height: Math.max(160, h - 260),
    };
    this.troughPos = { x: w * 0.5, y: this.bounds.top + 18 };
    this.basketPos = { x: w - 58, y: this.bounds.bottom - 26 };

    if (this.grassTufts.length === 0) {
      for (let i = 0; i < 36; i++) {
        this.grassTufts.push({
          x: this.bounds.left + Math.random() * this.bounds.width,
          y: this.bounds.top + Math.random() * this.bounds.height,
          flower: Math.random() < 0.28,
        });
      }
    }
  }

  async start() {
    const init = await initSession();
    this.state = init.state;

    this.rebuildChickens();
    if (this.state.upgrades.dogLevel > 0) {
      this.dog = new Dog(this.bounds);
    }

    if (init.offlineReport && init.offlineReport.coins > 0) {
      const modal = document.getElementById('offline-modal');
      const txt = document.getElementById('offline-text');
      txt.textContent = `Новый день на ферме! Серия входов: ${init.offlineReport.streak} дн. Бонус: +${init.offlineReport.coins} 🪙!`;
      modal.classList.remove('hidden');
      document.getElementById('btn-claim-offline').onclick = () => {
        modal.classList.add('hidden');
        hapticNotify('success');
      };
    }

    this.updateHUD();
    this.lastTime = performance.now();
    requestAnimationFrame((t) => this.loop(t));

    // Авто-синхронизация каждые 15 секунд и при сворачивании/закрытии
    setInterval(() => this.flushSync(), 15000);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') this.flushSync(null, null, true);
    });
    window.addEventListener('pagehide', () => this.flushSync(null, null, true));
  }

  rebuildChickens() {
    this.chickens = [];
    for (const breedId of ['ryaba', 'khokhlatka', 'golden']) {
      const count = this.state.chickens[breedId] || 0;
      for (let i = 0; i < count; i++) {
        this.chickens.push(new Chicken(breedId, this.bounds));
      }
    }
  }

  bindUI() {
    document.getElementById('btn-feed').addEventListener('click', () => this.onRefillFeed());
    document.getElementById('btn-sell').addEventListener('click', () => this.onSellEggs());
    document.getElementById('btn-close-drawer').addEventListener('click', () => this.closeDrawer());

    const soundBtn = document.getElementById('btn-sound');
    if (soundBtn) {
      soundBtn.textContent = sfx.muted ? '🔇' : '🔊';
      soundBtn.addEventListener('click', () => {
        sfx.muted = !sfx.muted;
        localStorage.setItem('happy_coop_muted', sfx.muted ? '1' : '0');
        soundBtn.textContent = sfx.muted ? '🔇' : '🔊';
      });
    }

    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.tab;
        if (this.activeTab === tab) {
          this.closeDrawer();
        } else {
          this.openDrawer(tab);
        }
      });
    });

    // Свайпы и тапы на Canvas
    this.canvas.addEventListener('pointerdown', (e) => {
      this.isSwiping = true;
      this.handleCanvasPointer(e.clientX, e.clientY, true);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (this.isSwiping) {
        this.handleCanvasPointer(e.clientX, e.clientY, false);
      }
    });
    window.addEventListener('pointerup', () => {
      this.isSwiping = false;
    });
  }

  handleCanvasPointer(px, py, isTap) {
    if (!this.state) return;

    // Тап по Лисе
    if (isTap && this.fox && !this.fox.fleeing && Math.hypot(px - this.fox.x, py - this.fox.y) < 34) {
      this.fox.hp -= 1;
      haptic('heavy');
      for (let i = 0; i < 6; i++) this.particles.push(new Particle(this.fox.x, this.fox.y, '#f97316'));
      if (this.fox.hp <= 0) {
        this.fox.fleeing = true;
        this.fox.fleeDir = this.fox.x < window.innerWidth / 2 ? -1 : 1;
        this.fox.facing = this.fox.fleeDir;
        const bonus = 25;
        this.state.coins += bonus;
        this.state.totalEarned += bonus;
        this.pendingDelta.foxesChased += 1;
        this.pendingDelta.coinsEarned += bonus;
        this.bumpQuest('chase_fox', 1);
        this.texts.push(new FloatingText(this.fox.x, this.fox.y - 16, `Лиса прогнана! +${bonus} 🪙`, '#fde047'));
        hapticNotify('success');
        this.updateHUD();
        this.flushSync();
      }
      return;
    }

    // Тап строго по прямоугольнику кормушки (64x20)
    if (
      isTap &&
      Math.abs(px - this.troughPos.x) <= 32 &&
      Math.abs(py - this.troughPos.y) <= 10
    ) {
      this.onRefillFeed();
      return;
    }

    // Тап строго по амбару и корзине
    if (
      isTap &&
      px >= this.basketPos.x - 29 &&
      px <= this.basketPos.x + 29 &&
      py >= this.basketPos.y - 64 &&
      py <= this.basketPos.y + 16
    ) {
      this.onSellEggs();
      return;
    }

    // Сбор яиц тапом или свайпом
    for (const egg of this.eggs) {
      if (!egg.collecting && Math.hypot(px - egg.x, py - egg.y) < 34) {
        this.collectEgg(egg);
      }
    }
  }

  collectEgg(egg) {
    if (egg.collecting) return;
    egg.collecting = true;
    haptic('light');
    sfx.eggPop();
  }

  spawnEgg(x, y, breedId) {
    if (this.eggs.length >= 28) return;
    const mult = this.getPriceMultiplier();
    const val = Math.round(BREEDS[breedId].eggValue * mult);
    this.eggs.push(new Egg(x, y, breedId, val));
  }

  getPriceMultiplier() {
    const qualityBonus = 1 + (this.state.upgrades.feedQualityLevel - 1) * 0.2;
    const refBonus = 1 + (this.state.referrals?.length || 0) * 0.1;
    return qualityBonus * refBonus;
  }

  consumeFeed(amount) {
    this.state.feed = Math.max(0, this.state.feed - amount);
    if (this.state.feed === 0 && (this.state.upgrades.autoFeederLevel || 0) > 0) {
      this.onRefillFeed();
      return;
    }
    this.updateHUD();
  }

  onRefillFeed() {
    const cap = getFeederCapacity(this.state.upgrades.feederLevel);
    if (this.state.feed >= cap) {
      this.showToast('Кормушка уже полная!');
      return;
    }
    const cost = this.state.coins < 10 ? 0 : 5;
    if (this.state.coins < cost) return;

    this.state.coins -= cost;
    this.state.feed = cap;
    this.pendingDelta.feedBought += 1;
    this.bumpQuest('feed_coop', 1);
    haptic('medium');
    sfx.feedPour();
    for (let i = 0; i < 8; i++) this.particles.push(new Particle(this.troughPos.x, this.troughPos.y, '#fde047'));
    this.texts.push(
      new FloatingText(this.troughPos.x, this.troughPos.y - 10, cost === 0 ? 'Бесплатно! +Корм' : `-${cost} 🪙`, '#bef264')
    );
    this.updateHUD();
    saveLocalState(this.state);
  }

  onSellEggs() {
    if (this.state.basketEggs <= 0) {
      this.showToast('Корзина пуста!');
      return;
    }
    const earned = this.state.basketValue;
    const count = this.state.basketEggs;
    this.state.coins += earned;
    this.state.totalEarned += earned;
    this.state.basketEggs = 0;
    this.state.basketValue = 0;

    this.pendingDelta.eggsSold += count;
    this.pendingDelta.coinsEarned += earned;

    hapticNotify('success');
    sfx.coinSell();
    this.texts.push(new FloatingText(this.basketPos.x - 10, this.basketPos.y - 20, `+${earned} 🪙`, '#fde047'));
    for (let i = 0; i < 10; i++) this.particles.push(new Particle(this.basketPos.x, this.basketPos.y, '#fde047'));
    this.updateHUD();
    this.flushSync();
  }

  bumpQuest(id, amt) {
    const q = this.state?.daily?.quests?.find((item) => item.id === id);
    if (q) q.progress = Math.min(q.target, q.progress + amt);
  }

  async flushSync(extraPurchase = null, claimQuestId = null, keepalive = false) {
    if (!this.state) return;
    saveLocalState(this.state);

    const payload = {
      delta: {
        ...this.pendingDelta,
        eggsByBreed: { ...this.pendingDelta.eggsByBreed },
      },
      purchase: extraPurchase,
      claimQuestId,
    };
    this.pendingDelta = {
      eggsByBreed: { ryaba: 0, khokhlatka: 0, golden: 0 },
      eggsSold: 0,
      coinsEarned: 0,
      foxesChased: 0,
      feedBought: 0,
    };

    const res = await syncActions(payload, keepalive);
    if (res && res.ok && res.state) {
      // Сохраняем локальные изменения, накопленные за время запроса
      const extraEggs =
        (this.pendingDelta.eggsByBreed.ryaba || 0) +
        (this.pendingDelta.eggsByBreed.khokhlatka || 0) +
        (this.pendingDelta.eggsByBreed.golden || 0);
      this.state = res.state;
      this.state.basketEggs += extraEggs;
      this.updateHUD();
    } else if (!keepalive) {
      // Возвращаем дельту при временной ошибке сети
      this.pendingDelta.eggsByBreed.ryaba += payload.delta.eggsByBreed.ryaba || 0;
      this.pendingDelta.eggsByBreed.khokhlatka += payload.delta.eggsByBreed.khokhlatka || 0;
      this.pendingDelta.eggsByBreed.golden += payload.delta.eggsByBreed.golden || 0;
      this.pendingDelta.eggsSold += payload.delta.eggsSold || 0;
      this.pendingDelta.coinsEarned += payload.delta.coinsEarned || 0;
      this.pendingDelta.foxesChased += payload.delta.foxesChased || 0;
      this.pendingDelta.feedBought += payload.delta.feedBought || 0;
    }
  }

  showToast(msg) {
    this.toastEl.textContent = msg;
    this.toastEl.classList.remove('hidden');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toastEl.classList.add('hidden'), 2200);
  }

  updateHUD() {
    if (!this.state) return;
    const cap = getFeederCapacity(this.state.upgrades.feederLevel);
    this.hudCoins.textContent = Math.floor(this.state.coins);
    this.hudEggs.textContent = this.state.basketEggs;
    this.hudFeed.textContent = `${this.state.feed}/${cap}`;
    this.feedCostEl.textContent = this.state.coins < 10 ? '(Бесплатно!)' : '(5 🪙)';
    this.sellValueEl.textContent = `(${this.state.basketValue} 🪙)`;
  }

  openDrawer(tab) {
    this.activeTab = tab;
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    this.drawer.classList.remove('hidden');
    this.renderDrawer();
  }

  closeDrawer() {
    this.activeTab = null;
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    this.drawer.classList.add('hidden');
  }

  async renderDrawer() {
    if (this.activeTab === 'farm') {
      this.drawerTitle.textContent = '🐔 Магазин и Апгрейды';
      const breedCards = Object.values(BREEDS)
        .map((b) => {
          const owned = this.state.chickens[b.id] || 0;
          const cost = getChickenCost(b.id, owned);
          return `
            <div class="shop-item">
              <div class="shop-item-info">
                <div class="shop-item-title">${b.name} (есть: ${owned})</div>
                <div class="shop-item-desc">${b.desc}</div>
              </div>
              <button class="buy-btn" data-buy-chicken="${b.id}" ${this.state.coins >= cost ? '' : 'disabled'}>${cost} 🪙</button>
            </div>`;
        })
        .join('');

      const feederCost = getUpgradeCost('feeder', this.state.upgrades.feederLevel);
      const dogCost = getUpgradeCost('dog', this.state.upgrades.dogLevel);
      const qualCost = getUpgradeCost('quality', this.state.upgrades.feedQualityLevel);
      const autoFeederLevel = this.state.upgrades.autoFeederLevel || 0;
      const autoFeederCost = getUpgradeCost('autoFeeder', autoFeederLevel);

      const quests = this.state.daily?.quests || [];
      const streak = this.state.daily?.streak || 1;
      const questsHtml = quests.length
        ? `<div class="quest-card">
            <div class="shop-item-title">📋 Ежедневные задания (Серия: ${streak} дн.)</div>
            ${quests
              .map(
                (q) => `
              <div class="quest-row">
                <span>${q.title} (${q.progress}/${q.target})</span>
                <button class="buy-btn" data-claim-quest="${q.id}" ${q.claimed || q.progress < q.target ? 'disabled' : ''}>
                  ${q.claimed ? '✅' : `+${q.reward} 🪙`}
                </button>
              </div>`
              )
              .join('')}
          </div>`
        : '';

      this.drawerBody.innerHTML = `
        ${questsHtml}
        ${breedCards}
        <div class="shop-item">
          <div class="shop-item-info">
            <div class="shop-item-title">🌾 ${UPGRADES.feeder.name} (Ур.${this.state.upgrades.feederLevel})</div>
            <div class="shop-item-desc">${UPGRADES.feeder.desc}</div>
          </div>
          <button class="buy-btn" data-buy-upg="feeder" ${this.state.coins >= feederCost ? '' : 'disabled'}>${feederCost} 🪙</button>
        </div>
        <div class="shop-item">
          <div class="shop-item-info">
            <div class="shop-item-title">🤖 ${UPGRADES.autoFeeder.name}</div>
            <div class="shop-item-desc">${UPGRADES.autoFeeder.desc}</div>
          </div>
          <button class="buy-btn" data-buy-upg="autoFeeder" ${autoFeederLevel >= 1 || this.state.coins < autoFeederCost ? 'disabled' : ''}>
            ${autoFeederLevel >= 1 ? 'Куплена ✅' : `${autoFeederCost} 🪙`}
          </button>
        </div>
        <div class="shop-item">
          <div class="shop-item-info">
            <div class="shop-item-title">🐕 ${UPGRADES.dog.name} (Ур.${this.state.upgrades.dogLevel})</div>
            <div class="shop-item-desc">${UPGRADES.dog.desc}</div>
          </div>
          <button class="buy-btn" data-buy-upg="dog" ${this.state.upgrades.dogLevel >= 1 || this.state.coins < dogCost ? 'disabled' : ''}>
            ${this.state.upgrades.dogLevel >= 1 ? 'Куплен ✅' : `${dogCost} 🪙`}
          </button>
        </div>
        <div class="shop-item">
          <div class="shop-item-info">
            <div class="shop-item-title">✨ ${UPGRADES.quality.name} (Ур.${this.state.upgrades.feedQualityLevel})</div>
            <div class="shop-item-desc">${UPGRADES.quality.desc}</div>
          </div>
          <button class="buy-btn" data-buy-upg="quality" ${this.state.coins >= qualCost ? '' : 'disabled'}>${qualCost} 🪙</button>
        </div>
      `;

      this.drawerBody.querySelectorAll('[data-claim-quest]').forEach((btn) => {
        btn.addEventListener('click', () => this.claimQuest(btn.dataset.claimQuest));
      });
      this.drawerBody.querySelectorAll('[data-buy-chicken]').forEach((btn) => {
        btn.addEventListener('click', () => this.buyChicken(btn.dataset.buyChicken));
      });
      this.drawerBody.querySelectorAll('[data-buy-upg]').forEach((btn) => {
        btn.addEventListener('click', () => this.buyUpgrade(btn.dataset.buyUpg));
      });
    } else if (this.activeTab === 'leaderboard') {
      this.drawerTitle.textContent = '🏆 Топ-50 фермеров';
      this.drawerBody.innerHTML = '<div style="text-align:center;padding:12px;">Загрузка рейтинга...</div>';
      const data = await getLeaderboard();
      const rows = (data.leaderboard || [])
        .map(
          (row, idx) => `
          <div class="lb-row ${row.userId === this.state.userId ? 'me' : ''}">
            <span><strong>#${idx + 1}</strong> ${row.name} (🐔 ${row.chickensCount})</span>
            <strong>${Math.floor(row.totalEarned)} 🪙</strong>
          </div>`
        )
        .join('');
      this.drawerBody.innerHTML = rows || '<div>Пока никого нет в рейтинге</div>';
    } else if (this.activeTab === 'neighbors') {
      this.drawerTitle.textContent = '🤝 Соседи и бонусы';
      const refs = this.state.referrals || [];
      const bonusPct = refs.length * 10;
      const listHtml = refs.length
        ? refs.map((r) => `<div class="lb-row"><span>👨‍🌾 ${r.name}</span><span>+10% к цене яиц</span></div>`).join('')
        : '<div class="shop-item-desc">Вы ещё никого не пригласили.</div>';

      this.drawerBody.innerHTML = `
        <div class="shop-item">
          <div class="shop-item-info">
            <div class="shop-item-title">Текущий бонус от друзей: +${bonusPct}%</div>
            <div class="shop-item-desc">Каждый друг даёт +10% к цене всех яиц и +100 🪙</div>
          </div>
        </div>
        <button id="btn-invite-friend" class="primary-btn">📨 Пригласить друга</button>
        ${listHtml}
      `;

      document.getElementById('btn-invite-friend')?.addEventListener('click', () => {
        const botUsername = 'YourCarrotfarmbot';
        const refUrl = `https://t.me/${botUsername}?startapp=ref_${this.state.userId}`;
        const shareLink = `https://t.me/share/url?url=${encodeURIComponent(refUrl)}&text=${encodeURIComponent('Заходи в «Куриный двор»! Получи стартовый бонус 🪙')}`;
        if (tg && tg.openTelegramLink) {
          tg.openTelegramLink(shareLink);
        } else {
          navigator.clipboard?.writeText(refUrl).catch(() => {});
          this.showToast('Реферальная ссылка скопирована!');
        }
      });
    }
  }

  claimQuest(questId) {
    const q = this.state?.daily?.quests?.find((item) => item.id === questId);
    if (!q || q.claimed || q.progress < q.target) return;
    q.claimed = true;
    this.state.coins += q.reward;
    this.state.totalEarned += q.reward;
    hapticNotify('success');
    sfx.coinSell();
    this.updateHUD();
    this.renderDrawer();
    this.flushSync(null, questId);
  }

  buyChicken(breedId) {
    const owned = this.state.chickens[breedId] || 0;
    const cost = getChickenCost(breedId, owned);
    if (this.state.coins < cost) return;

    this.state.coins -= cost;
    this.state.chickens[breedId] = owned + 1;
    this.chickens.push(new Chicken(breedId, this.bounds));
    hapticNotify('success');
    sfx.upgradeBuy();
    this.updateHUD();
    this.renderDrawer();
    this.flushSync({ type: 'chicken', id: breedId });
  }

  buyUpgrade(key) {
    if (key === 'feeder') {
      const cost = getUpgradeCost('feeder', this.state.upgrades.feederLevel);
      if (this.state.coins < cost) return;
      this.state.coins -= cost;
      this.state.upgrades.feederLevel += 1;
    } else if (key === 'dog') {
      if (this.state.upgrades.dogLevel >= 1) return;
      const cost = getUpgradeCost('dog', 0);
      if (this.state.coins < cost) return;
      this.state.coins -= cost;
      this.state.upgrades.dogLevel = 1;
      this.dog = new Dog(this.bounds);
    } else if (key === 'quality') {
      const cost = getUpgradeCost('quality', this.state.upgrades.feedQualityLevel);
      if (this.state.coins < cost) return;
      this.state.coins -= cost;
      this.state.upgrades.feedQualityLevel += 1;
    } else if (key === 'autoFeeder') {
      if ((this.state.upgrades.autoFeederLevel || 0) >= 1) return;
      const cost = getUpgradeCost('autoFeeder', 0);
      if (this.state.coins < cost) return;
      this.state.coins -= cost;
      this.state.upgrades.autoFeederLevel = 1;
    }
    hapticNotify('success');
    sfx.upgradeBuy();
    this.updateHUD();
    this.renderDrawer();
    this.flushSync({ type: 'upgrade', id: key });
  }

  loop(now) {
    const dt = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;
    const timeSec = now / 1000;

    if (this.state) {
      this.update(dt);
      this.draw(timeSec);
    }
    requestAnimationFrame((t) => this.loop(t));
  }

  update(dt) {
    for (const c of this.chickens) {
      c.update(dt, this.bounds, this.troughPos, this);
    }

    if (this.dog) {
      this.dog.update(dt, this.fox, this.bounds, (fox) => {
        fox.hp = 0;
        fox.fleeing = true;
        fox.fleeDir = fox.x < window.innerWidth / 2 ? -1 : 1;
        fox.facing = fox.fleeDir;
        const bonus = 25;
        this.state.coins += bonus;
        this.state.totalEarned += bonus;
        this.pendingDelta.foxesChased += 1;
        this.pendingDelta.coinsEarned += bonus;
        this.bumpQuest('chase_fox', 1);
        for (let i = 0; i < 6; i++) this.particles.push(new Particle(fox.x, fox.y, '#f97316'));
        this.texts.push(new FloatingText(this.dog.x, this.dog.y - 18, `🐕 Гав! +${bonus} 🪙`, '#fde047'));
        hapticNotify('success');
        sfx.coinSell();
        this.updateHUD();
        this.flushSync();
      });
    }

    this.eggs = this.eggs.filter((egg) =>
      egg.update(dt, this.basketPos, (arrived) => {
        this.state.basketEggs += 1;
        this.state.basketValue += arrived.value;
        this.pendingDelta.eggsByBreed[arrived.breedId] =
          (this.pendingDelta.eggsByBreed[arrived.breedId] || 0) + 1;
        this.bumpQuest('collect_eggs', 1);
        this.particles.push(new Particle(this.basketPos.x, this.basketPos.y, BREEDS[arrived.breedId].eggColor));
        this.updateHUD();
      })
    );

    // Событие: Рыжая Лиса каждые 40-90 секунд
    if (!this.fox) {
      this.nextFoxTimer -= dt;
      if (this.nextFoxTimer <= 0 && (this.chickens.length > 0 || this.eggs.length > 0)) {
        this.fox = new Fox(this.bounds);
        this.showToast('🦊 Внимание! Рыжая Лиса крадётся в загон!');
        hapticNotify('warning');
        sfx.foxAlert();
      }
    } else {
      const target = this.eggs[0] || this.chickens[0] || this.basketPos;
      const alive = this.fox.update(dt, target, this.bounds, () => {
        const stolen = Math.min(this.state.basketEggs, Math.max(1, Math.floor(this.state.basketEggs * 0.3)));
        if (stolen > 0) {
          const avgVal = Math.round(this.state.basketValue / Math.max(1, this.state.basketEggs));
          this.state.basketEggs -= stolen;
          this.state.basketValue = Math.max(0, this.state.basketValue - stolen * avgVal);
          this.texts.push(new FloatingText(this.fox.x, this.fox.y - 14, `Лиса украла ${stolen} яиц!`, '#ef4444'));
          this.updateHUD();
        } else if (this.eggs.length > 0) {
          this.eggs.shift();
          this.texts.push(new FloatingText(this.fox.x, this.fox.y - 14, 'Лиса утащила яйцо!', '#ef4444'));
        }
      });
      if (!alive) {
        this.fox = null;
        this.nextFoxTimer = 40 + Math.random() * 50;
      }
    }

    this.particles = this.particles.filter((p) => p.update(dt));
    this.texts = this.texts.filter((t) => t.update(dt));
  }

  draw(timeSec) {
    const ctx = this.ctx;
    const w = window.innerWidth;
    const h = window.innerHeight;

    // 1. Луг
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#6ab04c');
    grad.addColorStop(1, '#4d8c37');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Трава и цветочки
    for (const g of this.grassTufts) {
      ctx.strokeStyle = 'rgba(42, 92, 28, 0.45)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(g.x, g.y);
      ctx.lineTo(g.x - 3, g.y - 6);
      ctx.moveTo(g.x, g.y);
      ctx.lineTo(g.x + 3, g.y - 5);
      ctx.stroke();
      if (g.flower) {
        ctx.fillStyle = '#fff8eb';
        ctx.beginPath();
        ctx.arc(g.x, g.y - 7, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 2. Деревянный забор по периметру загона
    this.drawFence(ctx);

    // 3. Деревянная кормушка
    this.drawTrough(ctx);

    // 4. Амбар и корзина
    this.drawBarnAndBasket(ctx);

    // 5. Яйца, курицы, пёс, лиса
    for (const egg of this.eggs) egg.draw(ctx);
    const sortedChickens = [...this.chickens].sort((a, b) => a.y - b.y);
    for (const c of sortedChickens) c.draw(ctx, timeSec, this.state.feed);
    if (this.dog) this.dog.draw(ctx);
    if (this.fox) this.fox.draw(ctx);

    // 6. Смена дня и ночи (90-секундный цикл) + свет фонаря и светлячки ночью
    const nightFactor = Math.max(0, Math.sin((timeSec / 90) * Math.PI * 2 - Math.PI / 2) * 0.42);
    if (nightFactor > 0.02) {
      ctx.fillStyle = `rgba(10, 18, 45, ${nightFactor.toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);

      // Тёплый свет фонаря у амбара
      const lanternGrad = ctx.createRadialGradient(
        this.basketPos.x,
        this.basketPos.y - 24,
        4,
        this.basketPos.x,
        this.basketPos.y - 24,
        95
      );
      lanternGrad.addColorStop(0, `rgba(253, 224, 71, ${(nightFactor * 1.1).toFixed(3)})`);
      lanternGrad.addColorStop(1, 'rgba(253, 224, 71, 0)');
      ctx.fillStyle = lanternGrad;
      ctx.beginPath();
      ctx.arc(this.basketPos.x, this.basketPos.y - 24, 95, 0, Math.PI * 2);
      ctx.fill();

      // Светлячки
      for (let i = 0; i < 6; i++) {
        const fx = this.bounds.left + ((Math.sin(timeSec * 0.7 + i * 2.1) + 1) / 2) * this.bounds.width;
        const fy = this.bounds.top + ((Math.cos(timeSec * 0.5 + i * 1.7) + 1) / 2) * this.bounds.height;
        ctx.fillStyle = `rgba(253, 224, 71, ${(0.5 + Math.sin(timeSec * 5 + i) * 0.4).toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(fx, fy, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 7. Частицы и всплывающий текст
    for (const p of this.particles) p.draw(ctx);
    for (const t of this.texts) t.draw(ctx);
  }

  drawFence(ctx) {
    const { left, right, top, bottom } = this.bounds;
    ctx.strokeStyle = '#7c4d2b';
    ctx.lineWidth = 6;
    ctx.strokeRect(left - 6, top - 6, right - left + 12, bottom - top + 12);

    ctx.fillStyle = '#9a5b32';
    for (let x = left - 6; x <= right + 6; x += 28) {
      ctx.fillRect(x - 3, top - 14, 6, 16);
      ctx.fillRect(x - 3, bottom - 2, 6, 16);
    }
    for (let y = top; y <= bottom; y += 30) {
      ctx.fillRect(left - 10, y - 4, 8, 12);
      ctx.fillRect(right + 2, y - 4, 8, 12);
    }
  }

  drawTrough(ctx) {
    const { x, y } = this.troughPos;
    const cap = getFeederCapacity(this.state.upgrades.feederLevel);
    const ratio = Math.min(1, this.state.feed / cap);

    ctx.save();
    ctx.fillStyle = '#5c3419';
    ctx.strokeStyle = '#3b1f0e';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(x - 32, y - 8, 64, 16, 5);
    ctx.fill();
    ctx.stroke();

    if (ratio > 0) {
      ctx.fillStyle = '#facc15';
      ctx.beginPath();
      ctx.roundRect(x - 28, y - 5, 56 * ratio, 10, 3);
      ctx.fill();
    }
    ctx.restore();
  }

  drawBarnAndBasket(ctx) {
    const { x, y } = this.basketPos;
    ctx.save();

    // Мини-амбар
    ctx.fillStyle = '#b91c1c';
    ctx.strokeStyle = '#450a0a';
    ctx.lineWidth = 2;
    ctx.fillRect(x - 24, y - 44, 48, 34);
    ctx.strokeRect(x - 24, y - 44, 48, 34);

    // Крыша
    ctx.fillStyle = '#7c2d12';
    ctx.beginPath();
    ctx.moveTo(x - 29, y - 44);
    ctx.lineTo(x, y - 64);
    ctx.lineTo(x + 29, y - 44);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Корзина для яиц
    ctx.fillStyle = '#d97706';
    ctx.strokeStyle = '#78350f';
    ctx.beginPath();
    ctx.ellipse(x, y + 4, 20, 12, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    if (this.state.basketEggs > 0) {
      ctx.fillStyle = '#fffdf7';
      ctx.beginPath();
      ctx.arc(x - 6, y + 1, 5, 0, Math.PI * 2);
      ctx.arc(x + 4, y + 2, 5, 0, Math.PI * 2);
      ctx.arc(x - 1, y - 3, 5, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }
}

new HappyCoopGame();
