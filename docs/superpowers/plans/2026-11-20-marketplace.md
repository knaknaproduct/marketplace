# Маркетплейс мини-продуктов — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Telegram Mini App — каталог цифровых мини-продуктов: продажа своих продуктов с выдачей файлов ботом, платное размещение и продвижение авторов, ручные услуги, админка.

**Architecture:** Один Cloudflare Worker: статика React-приложения (Workers Static Assets) + `fetch` для `/api/*` + `scheduled` для крона. Вся логика — в `server/` на web-стандартных `Request/Response` (как в habit-tracker), хранилище за интерфейсом `Repo` (память для тестов и dev, Supabase в проде). Клиент обращается только к нашему API; файлы покупок отдаёт бот.

**Tech Stack:** TypeScript 5, React 18, Vite 6, Vitest 3 (+ Testing Library), Wrangler 4, @supabase/supabase-js 2, Telegram Bot API, Prodamus.

**Spec:** `marketplace/docs/superpowers/specs/2026-11-20-marketplace-design.md`

**Образец кода:** `habit-tracker/` (соседняя папка) — `server/http.ts`, `server/auth.ts`, `server/bot.ts`, `dev/devApi.ts`, `src/lib/telegram.ts`, `src/lib/api.ts`, `tests/build-secrets.test.ts`, `supabase/migrations/0003_grants.sql`. Брать оттуда и адаптировать, а не писать заново.

## Global Constraints

- Весь интерфейс, ошибки API, сообщения бота — на русском.
- Владелец принимает деньги только за: свои продукты (`kind='own'`), подписку автора, продвижение, услуги. Для `kind='external'` API **никогда** не создаёт платёж — только отдаёт `buyUrl` автора.
- Сноска на каждой карточке `external`: «Площадка не несёт ответственности за товары авторов. Покупка и оплата — напрямую у автора.»
- Клиент не знает адрес Supabase и не содержит его ключей; `SUPABASE_*`, `BOT_TOKEN`, `PRODAMUS_SECRET` — только секреты Worker'а. Тест `build-secrets` проверяет, что их нет в `dist/`.
- Каждый `/api/*` (кроме `/api/health`, `/api/img/*`, `/api/pay/webhook`, `/api/bot/webhook`, `/api/cron`) требует валидный `initData` в заголовке `x-init-data`, срок жизни 24 ч.
- Роль «админ» — только по `ADMIN_IDS` (tg_id через запятую) из окружения; роль «автор» — только из базы.
- Ссылки авторов (`buyUrl`, `contactUrl`): только `https://…` (включая `https://t.me/…`), длина ≤ 500.
- Картинки: `image/jpeg|png|webp`, ≤ 2 МБ, обложка 1 шт., превью ≤ 3 шт.
- Cloudflare Free: ≤ 50 подзапросов (fetch к Telegram/Supabase) на один вызов Worker'а → все отправки крона суммарно ≤ 25 сообщений за запуск.
- Деньги — целые рубли (`number`), время — unix-секунды (`number`).
- Товар виден в каталоге ⇔ `status='published'` И (`authorId=null` (владелец) ИЛИ у автора `max(trialUntil, paidUntil) > now`). Видимость вычисляется в запросе; отдельный статус «скрыт» не хранится.
- Адрес на старте — `*.workers.dev` (решение исполнителя вместо `*.pages.dev`: один Worker даёт и статику, и cron). Свой домен — позже, без изменений кода.

## Review Focus

1. **Повторный вебхук Prodamus** (Prodamus ретраит) → платёж засчитывается один раз, файлы не дублируются, подписка не продлевается дважды. Тест в Task 7.
2. **Покупатель не запускал бота** → файлы не ушли (`blocked`), платёж оплачен, в «Покупках» кнопка «Получить файлы»; после `/start` бот досылает. Тест в Task 8.
3. **Подписка автора истекла** → его товары пропадают из каталога, поиска, «Похожих», подборок, избранного, а `/products/:id` отдаёт 404 всем, кроме самого автора. Тест в Task 4.
4. **Автор правит чужой товар / подставляет `kind='own'`, `authorId`, `fileIds`, снимает `blocked`** → 404/400 или поле игнорируется. Тест в Task 6.
5. **Все слоты топа раздела заняты** → предложение показывает ближайшую свободную дату; оплата после того, как слот заняли, стартует продвижение с ближайшего свободного времени. Тест в Task 10.

---

## Структура файлов

```
marketplace/
  package.json, tsconfig.json, vite.config.ts, wrangler.jsonc, index.html, .dev.vars.example
  worker/index.ts            — вход Worker: /api/* → handler, иначе ASSETS; scheduled → runCron
  server/
    http.ts                  — HttpError, json, body, str, routeOf, UUID (из habit-tracker)
    auth.ts                  — verifyInitData (Web Crypto)
    deps.ts                  — тип Deps
    handler.ts               — makeHandler: аутентификация, роли, раскладка по routes/*
    repo.ts / repo.memory.ts / repo.supabase.ts — интерфейс хранилища и две реализации
    visibility.ts            — activeUntil, isVisible
    routes/catalog.ts        — главная, список, карточка, поиск, похожие
    routes/me.ts             — профиль, избранное, события, жалобы, покупки
    routes/author.ts         — кабинет автора, товары, картинки, статистика
    routes/billing.ts        — создание платежей всех видов
    routes/admin.ts          — админка
    routes/webhooks.ts       — вебхуки Prodamus и бота
    prodamus.ts              — ссылка на оплату, проверка подписи
    payments.ts              — применение оплаченного платежа (единая точка побочных эффектов)
    bot.ts                   — Telegram: sendMessage, sendFiles, getMe
    cron.ts                  — напоминания, скидки, рассылки
  shared/types.ts            — доменные типы клиента и сервера
  src/                       — React-клиент (Task 13–16)
  dev/devApi.ts              — Vite-плагин: /api → handler с MemoryRepo
  supabase/migrations/       — 0001_init.sql, 0002_grants.sql
  scripts/                   — smoke-repo.ts, seed-own-products.ts
  tests/                     — зеркалит server/ и src/
```

---

### Task 1: Каркас проекта и Worker

**Files:**
- Create: `package.json`, `tsconfig.json`, `vite.config.ts`, `wrangler.jsonc`, `index.html`, `.gitignore`, `.dev.vars.example`, `worker/index.ts`, `server/http.ts`, `server/deps.ts`, `server/handler.ts`, `dev/devApi.ts`, `src/main.tsx`, `src/App.tsx`, `tests/setup.ts`, `tests/server/health.test.ts`, `tests/build-secrets.test.ts`

**Interfaces:**
- Produces: `makeHandler(deps: Deps): (req: Request) => Promise<Response>`; `Deps = { repo: Repo; bot: Bot; botToken: string; now: () => number; adminIds: number[]; prodamus: { shopUrl: string; secret: string }; appLink: string; botWebhookSecret: string; cronSecret?: string }` (`Repo` — Task 2, `Bot` — Task 3; до них — пустые интерфейсы). `appLink` — `https://t.me/<бот>/<app>`.

- [ ] **Step 1:** `git init` в `marketplace/`; `package.json` с зависимостями из Tech Stack (версии как в habit-tracker, плюс `wrangler@^4`, `@cloudflare/workers-types`, `tsx`); скрипты `dev`, `build` (`tsc --noEmit && vite build`), `test` (`vitest run`), `deploy` (`npm run build && wrangler deploy`).
- [ ] **Step 2:** `wrangler.jsonc`: `main: "worker/index.ts"`, `compatibility_date: "2026-11-01"`, `assets: { directory: "dist", binding: "ASSETS", not_found_handling: "single-page-application", run_worker_first: ["/api/*"] }`, `triggers.crons: ["*/10 * * * *"]`.
- [ ] **Step 3: Тест** `health.test.ts`: `GET /api/health` → 200 `{ ok: true }` без `x-init-data`; `GET /api/me` без `x-init-data` → 401 `{ error: 'Нет авторизации' }`.
- [ ] **Step 4:** `npx vitest run tests/server/health.test.ts` → FAIL.
- [ ] **Step 5:** Реализовать `makeHandler` (health + 401), `worker/index.ts` (`fetch`: `/api/*` → handler, иначе `env.ASSETS.fetch(req)`; `scheduled` — заглушка до Task 11), `dev/devApi.ts` по образцу habit-tracker (handler с `MemoryRepo` и ботом, пишущим в консоль).
- [ ] **Step 6:** Перенести `tests/build-secrets.test.ts` (ищет `SUPABASE`, `service_role`, `BOT_TOKEN`, `PRODAMUS` в `dist/`).
- [ ] **Step 7:** `npm test && npm run build` → PASS.
- [ ] **Step 8:** Commit `chore: каркас Worker + Vite`.

### Task 2: Схема БД, доменные типы, репозиторий, видимость

**Files:**
- Create: `supabase/migrations/0001_init.sql`, `supabase/migrations/0002_grants.sql`, `shared/types.ts`, `server/repo.ts`, `server/repo.memory.ts`, `server/repo.supabase.ts`, `server/visibility.ts`, `tests/server/visibility.test.ts`

**Interfaces:**
- Produces (`shared/types.ts`):
  - `Format = 'pdf'|'table'|'course'|'audio'|'bundle'`; `ProductKind = 'own'|'external'`; `ProductStatus = 'draft'|'published'|'blocked'`.
  - `Product = { id: string; authorId: number|null; sectionId: string|null; title: string; summary: string; description: string; coverUrl: string|null; previewUrls: string[]; price: number; oldPrice: number|null; format: Format; kind: ProductKind; buyUrl: string|null; status: ProductStatus; createdAt: number }`; серверный `ProductRow = Product & { fileIds: string[]; discountPending: boolean }` — эти поля клиенту не отдаются.
  - `User = { id: number; name: string; username: string|null; source: string|null; botBlocked: boolean; createdAt: number }`.
  - `AuthorProfile = { userId: number; displayName: string; avatarUrl: string|null; contactUrl: string; trialUntil: number|null; paidUntil: number|null }` (серверный `AuthorRow` добавляет `remindedFor: number|null; expiredNotifiedFor: number|null`).
  - `Section = { id; title; emoji; sort }`, `Collection = { id; title; description; sort; productIds: string[] }`.
  - `Tariff = { code: 'sub'|'top'|'banner'|'mailing'; title; price; days; slots: number|null }` (топ — слотов на раздел, баннер — всего).
  - `Payment = { id: string; userId: number; kind: 'purchase'|'subscription'|'promotion'|'service'; refId: string; amount: number; status: 'pending'|'paid'; prodamusId: string|null; paidAt: number|null; deliveredAt: number|null }`. Покупки = платежи `kind='purchase'`, отдельной таблицы нет.
  - `Promotion = { id; productId; type: 'top'|'banner'|'mailing'; startsAt: number|null; endsAt: number|null; paymentId: string|null }`.
  - `Service = { id; title; description; price; active: boolean }`; `Order = { id; authorId: number; serviceId; comment; status: 'pending_payment'|'paid'|'in_work'|'done'; result: string|null; createdAt }`.
  - `PromoLink = { code; label; trialDays; createdAt }`; `Report = { id; productId; userId; reason; status: 'open'|'hidden'|'rejected'; createdAt }`; `EventType = 'view'|'buy_click'|'share'|'favorite'`; `Broadcast = { id; text; segment: 'all'|'buyers'|'authors'; cursor: number; status: 'running'|'done' }`.
- Produces (`visibility.ts`): `activeUntil(a: AuthorProfile): number` (0, если оба null); `isVisible(p: Product, author: AuthorProfile|null, now: number): boolean`.
- Produces (`repo.ts`): интерфейс `Repo`. Методы добавляют задачи, которые их используют, — одновременно в `repo.memory.ts` и `repo.supabase.ts`. Здесь: `ensureUser(u: { id; name; username: string|null; source: string|null }): Promise<User>` (существующему `source` не меняет), `getUser(id)`, `setBotBlocked(id, blocked: boolean)`, `getAuthor(userId): Promise<AuthorRow|null>`, `upsertAuthor(a)`. Supabase фильтрует видимость тем же правилом, что `isVisible`: `status='published' and (author_id is null or greatest(coalesce(trial_until,0), coalesce(paid_until,0)) > :now)`.

- [ ] **Step 1:** `0001_init.sql`: таблицы `users, authors, sections, collections (product_ids uuid[]), products (file_ids text[], discount_pending bool), favorites (pk user_id+product_id), events, tariffs (pk code), payments (prodamus_id unique), promotions, services, orders, promo_links (pk code), reports, broadcasts`; индексы `products(section_id, status)`, `events(product_id, type, at)`, `payments(user_id, kind)`; RLS включён на всех таблицах без политик. Сид `tariffs`: `sub` 500 ₽/30 дн; `top` 700 ₽/7 дн/3 слота; `banner` 1500 ₽/7 дн/3 слота; `mailing` 1000 ₽ (заглушки — владелец меняет в админке). Storage-бакет `images` (приватный).
- [ ] **Step 2:** `0002_grants.sql` по образцу habit-tracker `0003_grants.sql`: явные `grant` для `service_role` на все таблицы и последовательности.
- [ ] **Step 3: Тест** `visibility.test.ts`: товар владельца при `published` виден всегда; автор с `trialUntil=now+1` — виден; `paidUntil=now-1, trialUntil=null` — нет; `paidUntil=now` — нет (строго больше); `draft`/`blocked` — никогда.
- [ ] **Step 4:** Run → FAIL; реализовать `visibility.ts`; Run → PASS.
- [ ] **Step 5:** Реализовать методы Repo этой задачи в обеих реализациях.
- [ ] **Step 6:** Commit `feat: схема БД, типы, правило видимости`.

### Task 3: Авторизация Telegram, пользователи, бот

**Files:**
- Create: `server/auth.ts`, `server/bot.ts`, `server/routes/me.ts`, `tests/server/auth.test.ts`, `tests/server/me.test.ts`
- Modify: `server/handler.ts`

**Interfaces:**
- Produces:
  - `verifyInitData(initData: string, botToken: string, nowSec: number, maxAgeSec = 86400): Promise<(TgUser & { startParam?: string }) | null>`; `TgUser = { id: number; first_name: string; username?: string }`.
  - `interface Bot { sendMessage(chatId: number, text: string, button?: { text: string; url: string }): Promise<'ok'|'blocked'>; sendFiles(chatId: number, fileIds: string[], caption: string): Promise<'ok'|'blocked'> }`; `telegramBot(token: string): Bot`; `botUsername(token)` — из habit-tracker.
  - Контекст запроса: `Ctx = { user: User; isAdmin: boolean; now: number; startParam?: string }`.
  - `GET /api/me` → `Me = { id: number; name: string; isAdmin: boolean; author: AuthorProfile|null; startProduct: string|null }`.

- [ ] **Step 1: Тест** `auth.test.ts`: кейсы из habit-tracker (верная подпись, чужой токен, просрочка 86401 с, мусор) + `start_param='r_reels1'` → `startParam`. Подпись в тесте — через Web Crypto.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Переписать `verifyInitData` на `crypto.subtle` (HMAC-SHA256, сравнение постоянного времени). Run → PASS.
- [ ] **Step 4: Тест** `me.test.ts`: первый вход с `startParam='r_reels1'` → `source='reels1'`; второй вход с `r_other` source не меняет; `p_<uuid>` → `startProduct='<uuid>'`, `source=null`; id в `adminIds` → `isAdmin:true`, иначе `false`.
- [ ] **Step 5:** Run → FAIL. **Step 6:** Реализовать middleware в `handler.ts` (`x-init-data` → `verifyInitData` → `repo.ensureUser` → `Ctx`), `GET /api/me`, `bot.ts` по образцу habit-tracker (`sendFiles` — `sendMediaGroup`, `type:'document'`, подпись на первом; при одном файле — `sendDocument`; 403 или 400 «chat not found» → `'blocked'`). Run → PASS.
- [ ] **Step 7:** Commit `feat: вход через Telegram и источник промо-ссылки`.

### Task 4: Каталог (чтение)

**Files:**
- Create: `server/routes/catalog.ts`, `tests/server/catalog.test.ts`
- Modify: `server/repo*.ts`, `server/handler.ts`

**Interfaces:**
- Produces:
  - `ProductCard = Pick<Product,'id'|'title'|'coverUrl'|'price'|'oldPrice'|'format'|'kind'> & { badge: 'own'|'top'|null }`.
  - `GET /api/home` → `{ banners: ProductCard[]; sections: Section[]; collections: (Collection & { products: ProductCard[] })[]; fresh: ProductCard[] }` (`fresh` — 10 новых).
  - `GET /api/products?section=&q=&format=&minPrice=&maxPrice=&sort=default|price_asc|price_desc|new&offset=` → `{ items: ProductCard[]; next: number|null }`, страница 20.
  - `GET /api/products/:id` → `ProductPage = Product & { author: { name: string; contactUrl: string }|null; isFavorite: boolean; purchased: boolean; similar: ProductCard[]; disclaimer: string|null }` (без `fileIds`); пишет событие `view`.
  - Repo: `listVisibleProducts(f: { sectionId?; q?; format?; minPrice?; maxPrice? }, now): Promise<ProductRow[]>`, `getProduct(id): Promise<ProductRow|null>`, `listSections()`, `listCollections()`, `activePromotions(now): Promise<Promotion[]>`, `addEvent(productId, userId, type, at)`.

- [ ] **Step 1: Тест** `catalog.test.ts` (сид: 2 товара владельца, 2 активного автора, 1 истёкшего, 1 черновик; активный топ у одного товара автора):
  - `sort=default` в разделе: `top` → товары владельца → остальные по новизне;
  - **Review Focus 3**: истёкший автор и черновик отсутствуют в `/home`, `/products`, `similar`, коллекциях; `/products/:id` истёкшего → 404 чужому, 200 самому автору;
  - `q='бюджет'` — без учёта регистра по `title` и `summary`;
  - `similar` ≤ 6, без самого товара, сначала товары владельца того же раздела, затем остальные того же раздела;
  - `disclaimer` — текст из Global Constraints у `external`, `null` у `own`; в JSON нет `fileIds` и `discountPending`;
  - `banners` = активные промо `banner` (в т.ч. созданные админом без платежа); промо с `endsAt ≤ now` не учитываются.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Реализовать. Сортировка «по умолчанию» и `similar` — в `catalog.ts` поверх отфильтрованного списка (одно правило для обеих реализаций Repo).
- [ ] **Step 4:** Run → PASS. **Step 5:** Commit `feat: каталог, поиск, карточка, похожие`.

### Task 5: Избранное, события, жалобы

**Files:**
- Modify: `server/routes/me.ts`, `server/repo*.ts`
- Test: `tests/server/favorites.test.ts`, `tests/server/reports.test.ts`

**Interfaces:**
- Produces: `GET /api/favorites` → `ProductCard[]` (только видимые); `PUT|DELETE /api/favorites/:id` → 204 (PUT пишет событие `favorite`); `POST /api/events { productId, type: 'buy_click'|'share' }` → 204; `POST /api/reports { productId, reason (3–500) }` → 201 + бот каждому из `adminIds`: «Жалоба на «<title>»: <reason>».
- Repo: `setFavorite(userId, productId, on)`, `listFavorites(userId)`, `favoritersOf(productId): Promise<number[]>`, `addReport`, `listReports(status)`, `setReportStatus(id, status)`.

- [ ] **Step 1: Тесты:** повторный PUT идемпотентен; избранный товар истёкшего автора не возвращается; `type='view'` в `/events` → 400; жалоба на несуществующий товар → 404; жалоба уходит каждому админу (фейковый `Bot` собирает вызовы).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Реализовать. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: избранное, события, жалобы`.

### Task 6: Кабинет автора

**Files:**
- Create: `server/routes/author.ts`, `tests/server/author.test.ts`
- Modify: `server/repo*.ts`, `server/handler.ts`

**Interfaces:**
- Produces:
  - `POST /api/author { displayName (2–60), contactUrl }` → `AuthorProfile`. При первом создании `trialUntil = now + trialDays*86400`, если `user.source` — существующая промо-ссылка с `trialDays>0`; иначе `null`. Повторный вызов меняет только `displayName/contactUrl`.
  - `GET /api/author/products` → `Product[]` (свои, все статусы); `POST /api/author/products` → `Product`; `PATCH /api/author/products/:id` → `Product`; `DELETE /api/author/products/:id` → 204.
  - Поля ввода: `title (3–120), summary (10–300), description (≤5000), sectionId, price (0–100000), oldPrice (> price | null), format, buyUrl, coverUrl, previewUrls (≤3), status: 'draft'|'published'`. Сервер всегда ставит `kind='external'`, `authorId=ctx.user.id`; остальные поля тела игнорируются.
  - При `PATCH`, уменьшающем `price` у `published`, — `discountPending=true` (рассылает крон, Task 11).
  - `POST /api/author/images?type=cover|preview` (тело — байты картинки; доступно автору и админу) → `{ url }`; Storage `images/<userId>/<uuid>.<ext>`; `url = /api/img/<path>`; `GET /api/img/*` без авторизации отдаёт байты с `cache-control: public, max-age=31536000, immutable`.
  - `GET /api/author/stats?days=7|30` → `{ productId; views; buyClicks; favorites; shares }[]`.
- Repo: `createProduct(row)`, `updateProduct(authorId: number|null, id, patch): Promise<ProductRow|null>` (null, если не его), `deleteProduct(authorId, id)`, `listAuthorProducts(authorId)`, `stats(authorId, since)`, `putImage(path, bytes, type)`, `getImage(path)`.

- [ ] **Step 1: Тесты** (**Review Focus 4**): чужой товар в PATCH/DELETE → 404; тело с `kind:'own'`, `authorId`, `fileIds` → сохранено `external`, свой `authorId`, без `fileIds`; `status:'blocked'` → 400; заблокированный товар: PATCH `status:'published'` → 400; `buyUrl='javascript:…'` и `http://…` → 400, `https://t.me/x` → OK; не-автор на `/api/author/products` → 403; промо-ссылка `trialDays=30` → `trialUntil=now+2592000`, повторный `POST /api/author` пробный не продлевает; снижение цены ставит `discountPending`, повышение — нет; картинка 2 МБ+1 байт → 413, `image/gif` → 415; статистика считает только события за период и только по своим товарам.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Реализовать. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: кабинет автора`.

### Task 7: Prodamus и журнал платежей

**Files:**
- Create: `server/prodamus.ts`, `server/payments.ts`, `server/routes/billing.ts`, `server/routes/webhooks.ts`, `tests/fixtures/prodamus-webhook.json`, `tests/server/prodamus.test.ts`, `tests/server/payments.test.ts`

**Interfaces:**
- Produces:
  - `paymentLink(shopUrl: string, p: { orderId: string; title: string; price: number }): string`.
  - `verifyProdamus(fields: Record<string, unknown>, sign: string, secret: string): Promise<boolean>`.
  - `createPayment(deps: Deps, userId: number, kind: Payment['kind'], refId: string, amount: number, title: string): Promise<{ payment: Payment; url: string }>` — используют Task 8–11.
  - `applyPaid(deps: Deps, paymentId: string, prodamusId: string, now: number): Promise<'applied'|'duplicate'|'unknown'>` — единственное место побочных эффектов: атомарный переход `pending→paid` (`repo.markPaid`), затем вызов обработчика вида из реестра `handlers: Record<Payment['kind'], (deps, p: Payment) => Promise<void>>` (заполняют Task 8–11).
  - `POST /api/pay/webhook` (form-urlencoded, заголовок `Sign`): неверная подпись → 400; `payment_status ≠ 'success'` → 200 без изменений; иначе `applyPaid` → 200 `success` (и для `duplicate`, и для `unknown` — с `console.error` у `unknown`, чтобы Prodamus не ретраил бесконечно).
- Repo: `createPayment(p)`, `markPaid(id, prodamusId, now): Promise<Payment|null>` (null, если уже не `pending`; в Supabase — `update … where id=:id and status='pending' returning *`), `getPayment(id)`.

- [ ] **Step 1:** Сверить с документацией Prodamus: параметры ссылки платёжной формы (`order_id`, `products[0][name|price|quantity]`, `do`, `urlSuccess`, `sys`), поля уведомления (`order_id` vs `order_num`, `payment_status`, id платежа Prodamus), алгоритм подписи (рекурсивная сортировка ключей, значения — строки, JSON, HMAC-SHA256 секретным ключом, сравнение без учёта регистра hex). Пример данных и подписи из документации — в `tests/fixtures/prodamus-webhook.json`; если готового примера нет — посчитать по их эталонному PHP-коду и записать в фикстуре, как получено.
- [ ] **Step 2: Тесты** `prodamus.test.ts`: фикстура проходит; изменённое поле → false; подпись в верхнем регистре → true; `paymentLink` содержит `order_id`, цену и URL-кодированное название.
- [ ] **Step 3: Тесты** `payments.test.ts` (**Review Focus 1**): два одинаковых вебхука → `applied`, затем `duplicate`; обработчик вида вызван ровно один раз; неверная подпись → 400, платёж `pending`; неизвестный `order_id` → 200, ничего не меняется; `payment_status='order_canceled'` → 200, без изменений.
- [ ] **Step 4:** Run → FAIL. **Step 5:** Реализовать. **Step 6:** Run → PASS.
- [ ] **Step 7:** Commit `feat: Prodamus — ссылка, подпись, идемпотентные платежи`.

### Task 8: Покупка своих продуктов, выдача файлов, вебхук бота

**Files:**
- Modify: `server/routes/billing.ts`, `server/routes/me.ts`, `server/routes/webhooks.ts`, `server/payments.ts`, `server/repo*.ts`
- Test: `tests/server/purchase.test.ts`, `tests/server/botWebhook.test.ts`

**Interfaces:**
- Produces:
  - `POST /api/products/:id/buy` → `{ url }`; `external` → 400 «Этот товар покупается у автора»; невидимый → 404; уже оплачен → 409 «Уже куплено».
  - `handlers.purchase`: `bot.sendFiles(userId, fileIds, 'Спасибо за покупку «<title>»! Ваши файлы:')`; `ok` → `setDelivered(paymentId, now)`; `blocked` → `deliveredAt` остаётся `null`.
  - `GET /api/purchases` → `{ product: ProductCard; paidAt: number; delivered: boolean }[]` (купленное видно, даже если товар потом скрыт); `POST /api/purchases/:productId/resend` → `{ delivered: boolean }`.
  - `POST /api/bot/webhook` (заголовок `X-Telegram-Bot-Api-Secret-Token` = `botWebhookSecret`, иначе 401): `/start [payload]` → `setBotBlocked(id,false)`, сообщение с кнопкой «Открыть каталог» (`appLink?startapp=<payload>`), досылка всех невыданных покупок; документ от админа → ответ «file_id: <id>».
- Repo: `paidPurchase(userId, productId): Promise<Payment|null>`, `listPurchases(userId)`, `undeliveredPurchases(userId)`, `setDelivered(paymentId, at)`.

- [ ] **Step 1: Тесты** (**Review Focus 2**): оплата → `sendFiles` с `fileIds` товара, `delivered:true`; бот вернул `blocked` → `delivered:false`; затем `/start` → файлы отправлены, `delivered:true`; `buy` у `external` → 400; повторная покупка → 409; `resend` без оплаты → 404; вебхук бота с неверным секретом → 401; документ от не-админа → без ответа.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Реализовать. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: покупка своих продуктов и выдача ботом`.

### Task 9: Подписка автора

**Files:**
- Modify: `server/routes/billing.ts`, `server/routes/author.ts`, `server/payments.ts`
- Test: `tests/server/subscription.test.ts`

**Interfaces:**
- Produces: `POST /api/author/subscription` → `{ url }` (цена и дни из `tariffs.sub`; `refId` = userId); `handlers.subscription`: `paidUntil = max(now, activeUntil(author)) + days*86400`, бот автору «Подписка активна до <дд.мм.гггг>».

- [ ] **Step 1: Тесты:** оплата при `paidUntil=now+5д` → `now+35д`; при истёкшей → `now+30д`; при `trialUntil=now+10д, paidUntil=null` → `now+40д`; после оплаты товары истёкшего автора снова в `/api/products` (статус товаров не менялся); не-автор → 403.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Реализовать. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: подписка автора`.

Примечание: на старте — разовая оплата 30 дней + напоминания (Task 11). Автосписание через «подписки» Prodamus — после запуска, если владелец его подключит: каждое списание придёт тем же вебхуком, понадобится только сопоставить подписку Prodamus с автором.

### Task 10: Продвижение

**Files:**
- Modify: `server/routes/billing.ts`, `server/routes/author.ts`, `server/payments.ts`, `server/repo*.ts`
- Test: `tests/server/promotion.test.ts`

**Interfaces:**
- Produces:
  - `freeFrom(deps, type: Promotion['type'], sectionId: string|null, now): Promise<number>` — ближайшее время, когда занято < `slots` (топ — в разделе товара, баннер — всего, `mailing` — `now`).
  - `GET /api/author/promotions/offer?productId=` → `{ type; title; price; days; freeFrom }[]`.
  - `POST /api/author/promotions { productId, type }` → `{ url }`; товар свой и видимый, иначе 400; создаёт `Promotion` с `startsAt=endsAt=null`.
  - `handlers.promotion`: `startsAt = freeFrom(на момент оплаты)`, `endsAt = startsAt + days*86400`; для `mailing` — бот админам «Оплачен пост в рассылке: «<title>»», `startsAt=endsAt=now`.
  - `GET /api/author/promotions` → продвижения автора с окнами.
- Repo: `createPromotion`, `setPromotionWindow(id, startsAt, endsAt)`, `promotionsOverlapping(type, sectionId|null, from, to): Promise<Promotion[]>`.

- [ ] **Step 1: Тесты** (**Review Focus 5**): 3 активных топа в разделе → `freeFrom` = минимальный `endsAt`; слот заняли между созданием и оплатой → `startsAt` сдвинут; продвижение чужого или невидимого товара → 400; активный топ поднимает товар в `/api/products`; после `endsAt` бейдж `top` пропадает.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Реализовать. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: платное продвижение со слотами`.

### Task 11: Услуги, промо-ссылки, админ-API, крон

**Files:**
- Create: `server/routes/admin.ts`, `server/cron.ts`, `supabase/migrations/0003_cron_marks.sql` (если колонки отметок не вошли в 0001), `tests/server/services.test.ts`, `tests/server/admin.test.ts`, `tests/server/cron.test.ts`
- Modify: `server/routes/author.ts`, `server/routes/billing.ts`, `server/payments.ts`, `server/repo*.ts`, `worker/index.ts`

**Interfaces:**
- Produces (услуги): `GET /api/services` → активные; `POST /api/author/orders { serviceId, comment (≤2000) }` → `{ url }` (заказ `pending_payment` + платёж; неактивная услуга → 400); `handlers.service` → `status='paid'`, бот админам «Новый заказ: <услуга> от <имя>\n<comment>» с кнопкой `https://t.me/<username>` (без username — `tg://user?id=<id>`); `GET /api/author/orders`.
- Produces (админ; любой `/api/admin/*` не-админу → 403):
  - CRUD `sections`, `collections`, `services`; `PATCH /api/admin/tariffs/:code { price?, days?, slots? }`.
  - `POST /api/admin/promo-links { code ([a-z0-9_]{2,32}), label, trialDays }` (дубль → 409); `GET /api/admin/promo-links` → `PromoLink & { link; users; authors; purchases; revenue }` (`link = appLink + '?startapp=r_' + code`; счётчики — по `users.source`).
  - `POST /api/admin/products`, `PATCH /api/admin/products/:id` — свои товары (`authorId=null`, `kind='own'`, `fileIds` разрешены); `POST /api/admin/products/:id/block|unblock`.
  - `GET /api/admin/reports?status=open`; `POST /api/admin/reports/:id { action: 'hide'|'reject' }` (`hide` → товар `blocked`, все открытые жалобы на него → `hidden`).
  - `POST /api/admin/promotions { productId, type, days }` — без платежа.
  - `GET /api/admin/orders`; `PATCH /api/admin/orders/:id { status, result? }` (`done` требует `result`, бот автору «Ваш заказ «<услуга>» готов: <result>»).
  - `GET /api/admin/summary?days=30` → `{ revenue: Record<Payment['kind'], number>; ownSales: { productId; title; count; sum }[]; newUsers; newAuthors }`.
  - `GET /api/admin/broadcasts/count?segment=` → `{ count }`; `POST /api/admin/broadcasts { text (1–4000), segment }` → `Broadcast`.
- Produces (крон): `runCron(deps): Promise<{ reminded: number; expired: number; discounts: number; broadcast: number }>`; вызов из `scheduled` и из `POST /api/cron` (заголовок `x-cron-secret`). Общий бюджет — 25 сообщений за запуск, в порядке: напоминания → истечения → скидки → рассылки.
  - Напоминание: авторам с `activeUntil ∈ (now, now+3д]` и `remindedFor ≠ activeUntil` → «Подписка заканчивается <дата>. Продлите в кабинете автора» (кнопка в приложение); `remindedFor = activeUntil`.
  - Истечение: `0 < activeUntil ≤ now` и `expiredNotifiedFor ≠ activeUntil` → «Подписка закончилась: товары скрыты из каталога, но не удалены. Продлите — и они вернутся»; `expiredNotifiedFor = activeUntil`.
  - Скидки: товары с `discountPending` и видимые → всем из `favoritersOf` «Скидка на «<title>» из вашего избранного: <price> ₽ вместо <oldPrice> ₽»; затем `discountPending=false` (если бюджет кончился посреди списка — флаг не снимается, остаток в следующий запуск, отправленным повторно не шлём: курсор `discount_cursor` по user_id на товаре).
  - Рассылки: по `cursor` (последний обработанный `user.id`), пропуская `botBlocked`; `blocked` при отправке → `setBotBlocked(id, true)`; конец списка → `status='done'`.

- [ ] **Step 1: Тесты** `services.test.ts`: заказ → оплата → сообщение админу с комментарием и ссылкой; `done` без `result` → 400; `done` → сообщение автору.
- [ ] **Step 2: Тесты** `admin.test.ts`: не-админ на каждый префикс → 403; `hide` блокирует товар и он пропадает из каталога; статистика промо-ссылки считает пользователей, авторов, оплаченные покупки и выручку по `source`; свой товар с `fileIds` — `fileIds` не видны в `/api/products/:id`; дубль `code` → 409.
- [ ] **Step 3: Тесты** `cron.test.ts`: напоминание уходит один раз при двух запусках подряд и снова после продления в следующем периоде; истечение — одно сообщение; скидка уходит каждому добавившему ровно один раз, даже если растянулась на два запуска; рассылка 60 получателям завершается за 3 запуска; заблокировавший бота помечается и больше не получает; за запуск ≤ 25 отправок суммарно.
- [ ] **Step 4:** Run → FAIL. **Step 5:** Реализовать; подключить `runCron` в `scheduled`. **Step 6:** Run → PASS.
- [ ] **Step 7:** Commit `feat: услуги, промо-ссылки, админ-API, крон`.

### Task 12: Supabase-репозиторий на живой базе

**Files:**
- Create: `tests/server/repo.contract.ts`, `scripts/smoke-repo.ts`
- Modify: `server/repo.supabase.ts`, тесты сервера (используют `runRepoContract` для `MemoryRepo`)

**Interfaces:**
- Produces: `runRepoContract(makeRepo: () => Promise<Repo>, opts: { prefix: string }): Promise<void>` — проверки каждого метода Repo из Task 2–11 (включая видимость, `markPaid` идемпотентность, `promotionsOverlapping`).

- [ ] **Step 1:** Вынести контрактные проверки в `repo.contract.ts`; `npm test` прогоняет их для `MemoryRepo` → PASS.
- [ ] **Step 2:** Владелец создаёт бесплатный проект Supabase и кладёт `SUPABASE_URL` (без `/rest/v1/`) и ключ `service_role` в `.dev.vars` (шаг владельца, инструкция в чате); исполнитель применяет миграции.
- [ ] **Step 3:** `npx tsx scripts/smoke-repo.ts` (тот же контракт против `SupabaseRepo`, уборка строк по `prefix`) → все проверки OK; исправить расхождения в `repo.supabase.ts`.
- [ ] **Step 4:** Commit `test: контракт Repo на Supabase`.

### Task 13: Клиент — макеты, каркас, навигация

**Files:**
- Create: `docs/mockups/*.html`, `src/lib/telegram.ts`, `src/lib/api.ts`, `src/lib/router.ts`, `src/components/TabBar.tsx`, `src/components/ProductCard.tsx`, `src/styles.css`
- Modify: `src/App.tsx`
- Test: `tests/src/api.test.ts`, `tests/src/router.test.ts`

**Interfaces:**
- Produces: `api<T>(path: string, init?: RequestInit): Promise<T>` (добавляет `x-init-data`, ошибки → `ApiError { status: number; message: string }`); `useRoute(): { route: Route; go(r: Route): void; back(): void }`, `Route = { tab: 'home'|'catalog'|'favorites'|'purchases'|'profile'; screen?: { name: 'product'; id: string } | { name: 'section'; id: string } | { name: 'author' } | { name: 'admin' } }`; кнопка «Назад» Telegram связана с `back()`; `startProduct` из `/api/me` открывает карточку.

- [ ] **Step 1:** 2–3 HTML-макета главной и карточки товара в разных стилях в `docs/mockups/`; показать владельцу и получить выбор. **Дальше — только после ответа владельца.**
- [ ] **Step 2: Тесты:** `api` шлёт `x-init-data` и превращает `{ error }` в `ApiError`; роутер: `startProduct='x'` → карточка `x`; `back()` с экрана → вкладка; на вкладке без экрана кнопка «Назад» скрыта.
- [ ] **Step 3:** Run → FAIL. **Step 4:** Реализовать (`telegram.ts` и тема из `themeParams` — по образцу habit-tracker; стили — по выбранному макету). **Step 5:** Run → PASS.
- [ ] **Step 6:** Commit `feat(ui): каркас клиента и навигация`.

### Task 14: Клиент — экраны покупателя

**Files:**
- Create: `src/screens/Home.tsx`, `Catalog.tsx`, `Product.tsx`, `Favorites.tsx`, `Purchases.tsx`, `Profile.tsx`, `src/components/ReportDialog.tsx`
- Test: `tests/src/product.test.tsx`, `tests/src/purchases.test.tsx`

**Interfaces:**
- Consumes: API Task 4, 5, 8; `api`, `useRoute`.

- [ ] **Step 1: Тесты** `product.test.tsx`: `own` — «Купить за 990 ₽» вызывает `POST /buy` и `WebApp.openLink(url)`; `own` + `purchased` — «Получить файлы» (`resend`); `external` — «Купить у автора» шлёт `buy_click` и открывает `buyUrl` (`openTelegramLink` для `https://t.me/…`, иначе `openLink`), видны `disclaimer` и «Пожаловаться»; «Поделиться» шлёт `share` и открывает `https://t.me/share/url?url=<appLink?startapp=p_id>`; `oldPrice` зачёркнута.
- [ ] **Step 2: Тест** `purchases.test.tsx`: недоставленная покупка → «Получить файлы» и подсказка «Если файлы не пришли — откройте чат с ботом и нажмите «Запустить»».
- [ ] **Step 3:** Run → FAIL.
- [ ] **Step 4:** Реализовать по макету: главная (поиск, баннеры, разделы, подборки, новинки), каталог/раздел (фильтры формат и цена, сортировка, подгрузка по `next`), избранное, покупки, профиль (правила площадки с отказом от ответственности, «Стать автором», «Админка» при `isAdmin`).
- [ ] **Step 5:** Run → PASS. **Step 6:** Commit `feat(ui): экраны покупателя`.

### Task 15: Клиент — кабинет автора

**Files:**
- Create: `src/screens/author/AuthorHome.tsx`, `ProductForm.tsx`, `Stats.tsx`, `Subscription.tsx`, `Promotions.tsx`, `Services.tsx`
- Test: `tests/src/author.test.tsx`

**Interfaces:**
- Consumes: API Task 6, 9, 10, 11 (услуги и заказы).

- [ ] **Step 1: Тесты:** форма не отправляется с пустым названием и с `buyUrl` не на `https://` (ошибка у поля); обложка уходит в `/api/author/images?type=cover`, показывается превью; статус подписки: «Пробный период до …» / «Активна до …» / «Закончилась — товары скрыты из каталога» с кнопкой оплаты; продвижение при `freeFrom > now` показывает «Свободно с <дата>».
- [ ] **Step 2:** Run → FAIL. **Step 3:** Реализовать. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(ui): кабинет автора`.

### Task 16: Клиент — админка

**Files:**
- Create: `src/screens/admin/AdminHome.tsx`, `CatalogAdmin.tsx` (разделы, подборки, свои товары, `fileIds`), `Reports.tsx`, `Tariffs.tsx`, `PromoLinks.tsx`, `Orders.tsx`, `Broadcast.tsx`, `Summary.tsx`
- Test: `tests/src/admin.test.tsx`

**Interfaces:**
- Consumes: API Task 11.

- [ ] **Step 1: Тесты:** создание промо-ссылки показывает готовую ссылку и «Скопировать»; «Скрыть» по жалобе убирает её из открытых; «Выполнен» по заказу без результата неактивна; рассылка просит подтверждение с числом получателей (`/broadcasts/count`).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Реализовать. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(ui): админка`.

### Task 17: Свои продукты и запуск

**Files:**
- Create: `scripts/seed-own-products.ts`, `docs/launch.md`

**Interfaces:**
- Consumes: `POST /api/admin/products`, `POST /api/author/images` (для админа), `POST /api/admin/promotions`.

- [ ] **Step 1:** `seed-own-products.ts --api <url>`: для готовых продуктов из `~/Desktop/Обучение ИИ мини продукты` («Засыпает без меня», «Бюджет за 1 вечер», «Сколько стоит свобода», «40 минут в неделю», «15 минут, пока спит») — `title`, `summary` и `description` из блоков «Дескриптор», «Заголовок», «Решение», «Что внутри» файла `Описание — 12 блоков.md` (если файла нет — из `Интервью и скелет.md`/вручную, вывести предупреждение), обложка (`Макап обложки.png` или первая страница PDF → PNG), цена из описания; `fileIds` пустые (заполняются через админку). Папку продуктов только читать.
- [ ] **Step 2:** `docs/launch.md` — чек-лист владельца: BotFather (бот, Mini App, кнопка меню, `setWebhook` с `secret_token`), Supabase (проект, миграции), Cloudflare (`wrangler login`; `wrangler secret put` для `BOT_TOKEN, BOT_WEBHOOK_SECRET, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, PRODAMUS_SHOP_URL, PRODAMUS_SECRET, ADMIN_IDS, CRON_SECRET, APP_LINK`), Prodamus (URL уведомлений `https://<worker>.workers.dev/api/pay/webhook`), загрузка файлов комплектов боту → `file_id` → в товар через админку, тестовая покупка.
- [ ] **Step 3:** `npm test && npm run build` → PASS; `npm run deploy`; `curl https://<worker>.workers.dev/api/health` → `{"ok":true}`.
- [ ] **Step 4:** Проверка в Telegram вместе с владельцем: открыть приложение; «Поделиться» открывает карточку; автор по промо-ссылке получает пробный период и публикует товар; тестовая оплата своего продукта → файлы пришли ботом.
- [ ] **Step 5:** Commit `chore: сид своих продуктов и чек-лист запуска`.

---

## Покрытие спецификации

| Требование | Задачи |
|---|---|
| Каталог, разделы/подборки владельца, поиск, фильтры, порядок выдачи | 4, 11, 14, 16 |
| Карточка, «Похожие» со своими первыми, бейдж, сноска | 4, 14 |
| Покупка своих, выдача ботом, «Покупки», повторная выдача | 7, 8, 14 |
| Товар автора — ссылка автора, без платежа через владельца | 4, 8, 14 |
| Избранное и уведомление о скидке | 5, 6, 11, 14 |
| Поделиться (deep link) | 13, 14 |
| Кабинет автора, статистика | 6, 15 |
| Подписка, напоминание за 3 дня, скрытие без удаления | 2, 9, 11, 15 |
| Продвижение: топ, баннер, рассылка, лимит слотов | 10, 11, 15 |
| Промо-ссылки, пробный период, учёт источника | 3, 6, 11, 16 |
| Услуги вручную | 11, 15, 16 |
| Жалобы и блокировка | 5, 11, 16 |
| Админка, рассылка, сводка | 11, 16 |
| Безопасность: initData, роли, подпись вебхуков, ссылки, картинки, секреты | 1, 3, 6, 7, 8 |
| Доступность в РФ: клиент только к нашему API, прокси картинок, файлы ботом | 1, 6, 8 |
| Макеты до вёрстки | 13 |
