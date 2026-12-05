# Куриный двор (Happy Coop) — Telegram Mini App

Полноценный MVP-проект фермы по разведению куриц:
- **Фронтенд (`frontend/`):** чистый HTML5 + CSS3 + Vanilla JS (ES6+) + Canvas 2D (процедурная векторная графика).
- **Бэкенд (`backend/`):** Cloudflare Workers (`worker.js`) + Cloudflare KV (`FARM_KV`) с проверкой подписи Telegram `initData` (`HMAC-SHA256`), офлайн-доходом, рефералами и топ-50 лидербордом.

---

## Инструкция по деплою с нуля

### Шаг 1. Создание бота в Telegram (`@BotFather`)
1. Откройте `@BotFather` в Telegram и отправьте команду `/newbot`.
2. Задайте имя и `username` бота — вы получите **токен** (например, `123456:ABC...`).
3. После публикации фронтенда на GitHub Pages вернитесь в `@BotFather`:
   * Отправьте `/setmenubutton` → выберите бота → вставьте URL вашего GitHub Pages (например `https://<username>.github.io/<repo>/`) и название кнопки (например `🐔 Играть`).
   * Дополнительно можно настроить Mini App через `/newapp` для запуска по короткой ссылке `t.me/<bot>?startapp=...` (для рефералов).

### Шаг 2. Создание Cloudflare KV и деплой Worker
**Через CLI (`wrangler`):**
1. Перейдите в папку `backend`:
   ```bash
   cd backend
   npx wrangler login
   ```
2. Создайте KV-пространство:
   ```bash
   npx wrangler kv namespace create FARM_KV
   ```
3. Скопируйте полученный `id` и вставьте его в `backend/wrangler.toml` в поле `id = "..."` внутри `[[kv_namespaces]]`.
4. Добавьте токен Telegram-бота в зашифрованные секреты воркера:
   ```bash
   npx wrangler secret put BOT_TOKEN
   ```
5. Задеплойте воркер:
   ```bash
   npx wrangler deploy
   ```
   Вы получите URL вида `https://happy-coop-worker.<account>.workers.dev`.

**Через Dashboard Cloudflare (без терминала):**
1. В панели Cloudflare перейдите в **Storage & Databases → KV** и создайте Namespace `FARM_KV`.
2. Перейдите в **Workers & Pages → Create → Create Worker**, вставьте код из `backend/worker.js` и нажмите **Deploy**.
3. В настройках воркера (**Settings → Variables and Secrets**) добавьте:
   * Secret `BOT_TOKEN` = токен от `@BotFather`.
   * Variable `DEV_MODE` = `false` (или `true` только для тестов в обычном браузере без Telegram).
4. В разделе **Bindings** привяжите KV Namespace с именем переменной **`FARM_KV`**.

### Шаг 3. Куда вставить URL воркера во фронтенде
Откройте файл `frontend/api.js` и в самой первой строке укажите URL вашего задеплоенного Cloudflare Worker:
```js
const WORKER_URL = 'https://happy-coop-worker.<ваш-аккаунт>.workers.dev';
```
*(Если нужно изменить бота для реферальных ссылок, также обновите `botUsername` в `frontend/game.js`.)*

### Шаг 4. Деплой папки `frontend` на GitHub Pages
1. Загрузите проект в свой репозиторий на GitHub (`main` ветка).
2. В настройках репозитория откройте **Settings → Pages**.
3. В пункте **Build and deployment → Source** выберите **GitHub Actions**.
4. Готовый workflow `.github/workflows/deploy-pages.yml` автоматически опубликует содержимое папки `frontend/` на `https://<ваш-логин>.github.io/<имя-репозитория>/`.
