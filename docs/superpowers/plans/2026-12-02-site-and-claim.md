# Сайт, привязка покупок и приложение без оплаты — план этапа 1

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** мини-продукт покупают на нашем сайте, файлы приходят в бот, а в приложении и боте нет цен и оплаты.

**Architecture:** тот же Worker по имени хоста отдаёт либо сайт (HTML собирает сервер), либо мини-приложение; `/api/*` общий. Платёж создаётся без пользователя и привязывается к Telegram подписанной ссылкой `/start c_…` либо сразу, если человек пришёл из приложения с подписанной меткой. Почта, настройки и лимиты запросов закрыты интерфейсами `Mailer` и `Repo`.

**Tech Stack:** прежний (TypeScript 5, Workers, Supabase, React 18, Vitest, PGlite). Новых зависимостей нет.

**Spec:** `docs/superpowers/specs/2026-12-02-agents-and-site-design.md` (разделы 5–8, 11–13). Этап 2 (агенты, две плитки на главной, `/agents/*`, `/cancel`, `/api/pay/subscription`) и этап 3 (оплата авторов) сюда не входят.

## Global Constraints

- Весь интерфейс, письма и сообщения бота — на русском.
- Ответы API покупателя, экраны приложения и сообщения бота не содержат цен и ссылок на оплату. Адрес сайта — только в кнопке «Подробнее на сайте»; при выключателе его нет нигде.
- Бот ссылок на сайт не присылает.
- Почту и телефон в базу и логи не пишем: только HMAC-отпечаток; в логах — маска, как сейчас.
- Ссылка привязки: `c_` + 32 hex + 22 символа base64url = 56 символов (лимит Telegram 64). Метка пользователя живёт 3600 секунд.
- HTML страницы сайта со стилями — не больше 14 КБ в gzip, без JavaScript.
- Деньги за товары авторов (`kind='external'`) через нас не проходят: сайт только даёт ссылку автора и `DISCLAIMER`.
- Только Web Crypto, без `node:crypto` в `server/` и `worker/`. Время — unix-секунды, деньги — целые рубли.
- Новые таблицы и функции: RLS, `grant` только `service_role`, `revoke ... from public, anon, authenticated` на функции.
- После каждой задачи: `npm run typecheck` и `npm test` проходят.

## Review Focus

1. Кнопка «Купить» — это форма, после которой идёт переход на Prodamus. Строгий CSP `form-action` блокирует такой переход в Chrome, и кнопка «не работает» (тест в Task 6).
2. Уведомление об оплате и нажатие `/start` приходят одновременно: файлы должны уйти ровно один раз, а не ноль и не два (Task 3).
3. Покупатель ввёл почту с другим регистром или пробелом, а в `/restore` — иначе: покупки всё равно находятся (Task 2). В уведомлении почты нет вовсе: оплата применяется, письма нет, ошибки нет (Task 4).
4. Название товара автора содержит `<script>` или кавычки: на сайте это текст (Task 5).
5. Товар скрыли или сменили цену, пока страница была открыта: скрытый нельзя купить, цена берётся из базы в момент нажатия (Task 6).

## Файлы

| Файл | Ответственность |
|---|---|
| `supabase/migrations/0014_site_payments.sql` | Платёж без пользователя, отпечаток почты, настройки, лимиты |
| `server/links.ts` | Подписанные коды и отпечатки. Чистые функции |
| `server/claim.ts` | Привязка платежа к пользователю и выдача |
| `server/mailer.ts` | `Mailer`: отправка через HTTP и запись в лог для dev |
| `server/letters.ts` | Тексты писем |
| `server/site/html.ts` | Экранирование, каркас страницы, стили, заголовки ответа |
| `server/site/pages.ts` | Главная, товар, оплачено, восстановление, документы, 404 |
| `server/site/handler.ts` | Маршруты сайта |
| `server/site/checkout.ts` | Создание платежа и переход к Prodamus |
| `server/site/legal.ts` | Черновики оферты и политики |
| `worker/index.ts`, `dev/devApi.ts` | Выбор сайта или приложения по хосту |

---

### Task 0: Публикация на Cloudflare

**Снято владельцем 2026-12-03:** работа без VPN не требуется. Шаги 1–2 выполнены, шаги 3–4 не нужны, Task 1 можно начинать.

- [x] **Step 1:** владелец выполняет `npx wrangler login`.
- [x] **Step 2:** `npm run deploy`. Ожидается адрес `https://marketplace.<поддомен>.workers.dev`; `/api/health` содержит `"repo":"none"` — базы ещё нет, это нормально.
- [ ] **Step 3:** владелец открывает адрес в обычном браузере **без VPN**: мобильный интернет минимум трёх операторов и домашний интернет. Открылось — виден текст ошибки загрузки данных. Не открылось — белый экран или бесконечная загрузка.
- [ ] **Step 4:** результат записать в раздел 4 спецификации. Если не открылось хотя бы у одного оператора — остановиться и вернуть владельцу вопрос о хостинге.

---

### Task 1: База и репозиторий

**Files:**
- Create: `supabase/migrations/0014_site_payments.sql`
- Modify: `shared/types.ts`, `server/repo.ts`, `server/repo.memory.ts`, `server/repo.supabase.ts`, `scripts/smoke-repo.ts`, `docs/launch.md` (0013 → 0014)
- Test: `tests/server/repo.contract.ts`, `tests/server/migrations.pglite.test.ts`

**Interfaces — Produces:**

```ts
// shared/types.ts: в Payment меняется одно поле
userId: number | null; // null — оплачено на сайте, ещё не привязано

// server/repo.ts
markPaid(id: string, prodamusId: string, now: number, emailHash?: string | null): Promise<Payment | null>;
/** Атомарно: user_id ставится, только если он null. null — платежа нет. */
claimPayment(id: string, userId: number): Promise<{ result: 'claimed' | 'own' | 'taken'; payment: Payment } | null>;
/** Принудительная перепривязка админом; delivered_at сбрасывается. */
reassignPayment(id: string, userId: number): Promise<Payment | null>;
/** Оплаченные покупки по отпечатку почты, новые первыми, не больше 20. */
paymentsByEmail(emailHash: string): Promise<Payment[]>;
/** Оплачены не позже paidBefore и без пользователя, старые первыми, не больше 100. */
unclaimedPayments(paidBefore: number): Promise<Payment[]>;
getSiteLinks(): Promise<boolean>;
setSiteLinks(on: boolean): Promise<void>;
/** true — можно; считает попытку. Окно фиксированное, начинается с первой попытки. */
hitRate(key: string, windowSec: number, max: number, now: number): Promise<boolean>;
```

Миграция: `payments.user_id drop not null`; `payments.email_hash text`; частичные индексы по `email_hash` и по `paid_at where user_id is null and status = 'paid'`; `settings(key text primary key, value jsonb not null)` со строкой `('site_links', 'true')`; `rate_limits(key text primary key, window_start bigint not null, count integer not null)`; функция `hit_rate(p_key text, p_window integer, p_max integer, p_now bigint) returns boolean` одним `insert … on conflict do update`, она же удаляет строки старше суток от `p_now`.

- [ ] **Step 1: падающие тесты контракта** (шаги в `runRepoContract`; `mkPayment` начинает принимать `userId: null`):

```ts
await step('claimPayment: первый забирает, свой повтор — own, чужой — taken', async () => {
  const a = await mkUser(); const b = await mkUser();
  const p = await mkPayment({ userId: null });
  assert.equal((await repo.claimPayment(p.id, a))?.result, 'claimed');
  assert.equal((await repo.claimPayment(p.id, a))?.result, 'own');
  const taken = await repo.claimPayment(p.id, b);
  assert.deepEqual([taken?.result, taken?.payment.userId], ['taken', a]);
  assert.equal(await repo.claimPayment(uid(), a), null);
});
await step('claimPayment: из двух одновременных привязок успешна одна', async () => {
  const a = await mkUser(); const b = await mkUser();
  const p = await mkPayment({ userId: null });
  const r = await Promise.all([repo.claimPayment(p.id, a), repo.claimPayment(p.id, b)]);
  assert.deepEqual(r.map((x) => x?.result).sort(), ['claimed', 'taken']);
});
await step('paymentsByEmail / unclaimedPayments / reassignPayment', async () => {
  const hash = `${prefix}-mail`; const u = await mkUser();
  const p = await mkPayment({ userId: null });
  await repo.markPaid(p.id, `${prefix}-mail-1`, FUT, hash);
  assert.deepEqual((await repo.paymentsByEmail(hash)).map((x) => x.id), [p.id]);
  assert.ok((await repo.unclaimedPayments(FUT)).some((x) => x.id === p.id));
  assert.ok(!(await repo.unclaimedPayments(FUT - 1)).some((x) => x.id === p.id));
  await repo.setDelivered(p.id, FUT);
  const r = await repo.reassignPayment(p.id, u);
  assert.deepEqual([r?.userId, r?.deliveredAt], [u, null]);
  assert.ok(!(await repo.unclaimedPayments(FUT)).some((x) => x.id === p.id));
});
await step('hitRate: max попыток в окне, новое окно открывает снова', async () => {
  const k = `${prefix}-rate`;
  assert.deepEqual([await repo.hitRate(k, 60, 2, FUT), await repo.hitRate(k, 60, 2, FUT + 1), await repo.hitRate(k, 60, 2, FUT + 59)], [true, true, false]);
  assert.equal(await repo.hitRate(k, 60, 2, FUT + 60), true);
});
await step('siteLinks: переключается (с восстановлением)', async () => {
  const orig = await repo.getSiteLinks();
  try {
    await repo.setSiteLinks(false);
    assert.equal(await repo.getSiteLinks(), false);
  } finally {
    await repo.setSiteLinks(orig);
  }
});
```

- [ ] **Step 2:** в `migrations.pglite.test.ts`: 14 файлов, 18 таблиц (новые `rate_limits`, `settings`), 15 функций (новая `hit_rate`), `settings` содержит `site_links = true`; новый тест: при оплаченном платеже без пользователя `broadcast_recipients('buyers', 0, 10)` пуст, а сумма входит в выручку `admin_summary(0)`.
- [ ] **Step 3:** `npx vitest run tests/server/migrations.pglite.test.ts tests/server/repo.memory.contract.test.ts` → FAIL.
- [ ] **Step 4:** миграция, типы, `MemoryRepo`, `SupabaseRepo`. `claimPayment` в Supabase — `update … .eq('id').is('user_id', null).select()`, при пустом ответе чтение строки.
- [ ] **Step 5:** `scripts/smoke-repo.ts`: уборка платежей ещё и по диапазону `id`, `rate_limits` по `like '${prefix}-%'`, значение `site_links` сохраняется до прогона и возвращается в `cleanup`.
- [ ] **Step 6:** `npm run typecheck && npm test` → PASS.
- [ ] **Step 7:** `git commit -m "feat: платёж без пользователя, привязка, настройки и лимиты запросов"`

---

### Task 2: Подписанные ссылки

**Files:** Create `server/links.ts`; Test `tests/server/links.test.ts`

**Interfaces — Produces:**

```ts
export function claimCode(secret: string, paymentId: string): Promise<string>;            // 'c_' + 54 символа
export function parseClaim(secret: string, code: string): Promise<string | null>;         // → id платежа
export function userTag(secret: string, userId: number, now: number): Promise<string>;    // '<id>.<срок>.<подпись>', срок now + 3600
export function parseUserTag(secret: string, tag: string, now: number): Promise<number | null>;
export function emailHash(secret: string, email: string): Promise<string>;                // trim + lowercase
export function ipHash(secret: string, ip: string): Promise<string>;
export function botStartUrl(appLink: string, code: string): string;                       // https://t.me/<бот>?start=<code>
```

Подпись — первые 16 байт HMAC-SHA256 в base64url. Подписываемые строки начинаются с назначения (`claim:`, `user:`, `email:`, `ip:`), чтобы код одного вида не подошёл к другому. Сравнение за постоянное время. Пустой `secret` — исключение.

- [ ] **Step 1: падающие тесты**

```ts
const S = 'secret'; const ID = '0f8fad5b-d9cb-469f-a165-70867728950e'; const NOW = 1_800_000_000;
test('код привязки: 56 символов, алфавит Telegram, туда и обратно', async () => {
  const c = await claimCode(S, ID);
  expect(c).toMatch(/^c_[A-Za-z0-9_-]{54}$/);
  expect(await parseClaim(S, c)).toBe(ID);
});
test('подделка, чужой секрет, мусор → null', async () => {
  const c = await claimCode(S, ID);
  expect(await parseClaim('other', c)).toBeNull();
  expect(await parseClaim(S, 'c_' + '0'.repeat(32) + c.slice(34))).toBeNull();
  for (const bad of ['', 'c_', 'r_code', c + 'x', c.slice(0, -1)]) expect(await parseClaim(S, bad)).toBeNull();
});
test('метка пользователя: живёт час, не подделывается', async () => {
  const t = await userTag(S, 42, NOW);
  expect(await parseUserTag(S, t, NOW + 3600)).toBe(42);
  expect(await parseUserTag(S, t, NOW + 3601)).toBeNull();
  expect(await parseUserTag('other', t, NOW)).toBeNull();
  expect(await parseUserTag(S, t.replace(/^[^.]+/, '43'), NOW)).toBeNull();
});
test('отпечаток почты не зависит от регистра и пробелов', async () => {
  expect(await emailHash(S, ' Anna@Mail.RU ')).toBe(await emailHash(S, 'anna@mail.ru'));
  expect(await emailHash(S, 'anna@mail.ru')).not.toContain('anna');
});
test('ссылка на бота берёт его имя из appLink', () => {
  expect(botStartUrl('https://t.me/polka_bot/app', 'c_x')).toBe('https://t.me/polka_bot?start=c_x');
});
test('пустой секрет — ошибка', async () => {
  await expect(claimCode('', ID)).rejects.toThrow();
});
```

- [ ] **Step 2:** `npx vitest run tests/server/links.test.ts` → FAIL (нет модуля).
- [ ] **Step 3:** реализация.
- [ ] **Step 4:** тот же запуск → PASS.
- [ ] **Step 5:** `git commit -m "feat: подписанные ссылки привязки и метки пользователя"`

---

### Task 3: Привязка и выдача в боте

**Files:**
- Create: `server/claim.ts`
- Modify: `server/deps.ts`, `server/payments.ts`, `server/promotions.ts`, `server/services.ts`, `server/delivery.ts`, `server/routes/webhooks.ts`, `worker/index.ts`, `dev/devApi.ts`, `.dev.vars.example`, `tests/server/market-setup.ts`
- Test: `tests/server/claim.test.ts`

**Interfaces**
- Consumes: `Repo.claimPayment`, `parseClaim`.
- Produces:

```ts
// Deps
siteUrl: string | null;   // env SITE_URL, без «/» на конце; null — сайта нет
linkSecret: string;       // env LINK_SECRET
salesOpen: boolean;       // env SITE_SALES === '1'
// server/payments.ts
export type BoundPayment = Payment & { userId: number };
export type PaymentHandler = (deps: Deps, p: BoundPayment) => Promise<void>;
export function runHandler(deps: Deps, p: BoundPayment): Promise<void>; // обработчик + алерт админам, не бросает
// server/claim.ts
export function claim(deps: Deps, userId: number, code: string): Promise<void>; // всё общение с человеком — внутри
```

Правило «ровно один раз»: `applyPaid` после `markPaid` вызывает обработчик, только если в возвращённой строке есть пользователь. `claim` вызывает его, только если `claimPayment` вернул `claimed` и платёж уже `paid`. Обе операции меняют одну строку, поэтому срабатывает ровно одна ветка.

| Случай | Что делает бот |
|---|---|
| Привязан, ещё не оплачен | `Ждём подтверждения оплаты. Файлы придут сюда, обычно это занимает пару минут.` |
| Уже ваш и оплачен | отправляет файлы ещё раз |
| Привязан к другому аккаунту | `Эта покупка уже привязана к другому аккаунту Telegram. Напишите в поддержку, мы поможем.` |
| Код неверный | `Ссылка не подошла. Откройте её ещё раз из письма о покупке.` |

- [ ] **Step 1: падающие тесты** через `/api/bot/webhook` и `/api/pay/webhook`. В каждом — товар с файлом `f1` и платёж `id` без пользователя; помощники файла: `start(userId, code)`, `pay(id)`, `files()`, `texts(userId)`.

```ts
test('оплата → /start: файлы один раз', async () => {
  await pay(id); await start(7, code);
  expect(files().map((f) => f.chatId)).toEqual([7]);
});
test('/start → оплата: «Ждём подтверждения», потом файлы один раз', async () => {
  await start(7, code);
  expect(texts(7)).toEqual(['Ждём подтверждения оплаты. Файлы придут сюда, обычно это занимает пару минут.']);
  await pay(id);
  expect(files()).toHaveLength(1);
});
test('оплата и /start одновременно: файлы один раз', async () => {
  await Promise.all([pay(id), start(7, code)]);
  expect(files()).toHaveLength(1);
});
test('повтор своим — файлы ещё раз, чужим — отказ', async () => {
  await pay(id); await start(7, code); await start(7, code); await start(8, code);
  expect(files().map((f) => f.chatId)).toEqual([7, 7]);
  expect(texts(8)).toEqual(['Эта покупка уже привязана к другому аккаунту Telegram. Напишите в поддержку, мы поможем.']);
});
test('поддельный код: платёж не тронут', async () => {
  await pay(id); await start(7, code.slice(0, -1) + (code.endsWith('A') ? 'B' : 'A'));
  expect((await repo.getPayment(id))?.userId).toBeNull();
  expect(texts(7)).toEqual(['Ссылка не подошла. Откройте её ещё раз из письма о покупке.']);
});
test('оплата без пользователя применяется без обращения к боту', async () => {
  await pay(id);
  expect((await repo.getPayment(id))?.status).toBe('paid');
  expect(bot.calls).toEqual([]);
});
```

- [ ] **Step 2:** `npx vitest run tests/server/claim.test.ts` → FAIL.
- [ ] **Step 3:** реализация. В `handleMessage` код `c_…` обрабатывается после `ensureUser` и `setBotBlocked(false)`, **вместо** приветствия. Досылка прежних невыданных покупок после него не запускается, чтобы файлы не ушли дважды.
- [ ] **Step 4:** env `SITE_URL`, `LINK_SECRET`, `SITE_SALES` в `Env` Worker'а и `.dev.vars.example`. Если `SITE_URL` задан, а `LINK_SECRET` пуст, сайт считается выключенным (`siteUrl: null`) с `console.error`.
- [ ] **Step 5:** `npm run typecheck && npm test` → PASS.
- [ ] **Step 6:** `git commit -m "feat: привязка покупки к Telegram по ссылке"`

---

### Task 4: Письма

**Files:**
- Create: `server/mailer.ts`, `server/letters.ts`
- Modify: `server/deps.ts` (`mailer: Mailer`), `server/payments.ts`, `server/routes/webhooks.ts`, `worker/index.ts`, `dev/devApi.ts`, `tests/helpers.ts` (`FakeMailer` с полями `sent` и `fail`)
- Test: `tests/server/mail.test.ts`

**Interfaces — Produces:**

```ts
export interface Mailer { send(to: string, subject: string, text: string): Promise<void> }  // сбой — исключение
export function httpMailer(cfg: { apiKey: string; from: string; fromName: string }): Mailer;
export function logMailer(): Mailer;   // dev: тема и текст в консоль, без адреса
export function noMailer(): Mailer;    // всегда исключение «Почта не настроена»
export function purchaseLetter(deps: Deps, p: Payment, title: string): Promise<{ subject: string; text: string }>;
export function restoreLetter(deps: Deps, items: { payment: Payment; title: string }[]): Promise<{ subject: string; text: string }>;
// payments.ts
applyPaid(deps, paymentId, prodamusId, now, emailHash?: string | null): Promise<'applied' | 'duplicate' | 'unknown'>;
```

- [ ] **Step 1:** выбрать сервис. Первый кандидат — Unisender Go (русский сервис, отправка одним HTTP-запросом). По официальной документации сверить адрес, заголовок ключа и тело запроса, записать источник и дату в комментарий `mailer.ts`, как сделано в `prodamus.ts`. Цену сообщить владельцу до регистрации.
- [ ] **Step 2: падающие тесты** (товар «Бюджет за 1 вечер», платёж `id` без пользователя, почта `anna@mail.ru`):

```ts
test('после оплаты уходит письмо со ссылкой привязки', async () => {
  await pay(id, { customer_email: 'anna@mail.ru' });
  expect(mailer.sent).toHaveLength(1);
  expect(mailer.sent[0]).toMatchObject({ to: 'anna@mail.ru', subject: 'Ваша покупка: Бюджет за 1 вечер' });
  expect(mailer.sent[0].text).toContain(botStartUrl(deps.appLink, await claimCode(deps.linkSecret, id)));
});
test('повтор уведомления второго письма не шлёт', async () => {
  await pay(id, { customer_email: 'anna@mail.ru' }); await pay(id, { customer_email: 'anna@mail.ru' });
  expect(mailer.sent).toHaveLength(1);
});
test('почты в уведомлении нет: оплата применена, письма и алерта нет', async () => {
  await pay(id, { customer_email: '' });
  expect((await repo.getPayment(id))?.status).toBe('paid');
  expect([mailer.sent, adminTexts()]).toEqual([[], []]);
});
test('письмо не ушло: оплата не откатывается, админу сообщение без почты', async () => {
  mailer.fail = true; await pay(id, { customer_email: 'anna@mail.ru' });
  expect((await repo.getPayment(id))?.status).toBe('paid');
  expect(adminTexts()[0]).toContain(id);
  expect(adminTexts()[0]).not.toContain('anna@');
});
test('сумма не совпала: не применено, админ узнаёт', async () => {
  await pay(id, { sum: '1.00' });
  expect((await repo.getPayment(id))?.status).toBe('pending');
  expect(adminTexts()[0]).toContain('sum mismatch');
});
```

- [ ] **Step 3:** `npx vitest run tests/server/mail.test.ts` → FAIL.
- [ ] **Step 4:** реализация. Письмо — только при результате `applied` и `kind === 'purchase'`. `lost()` кроме лога шлёт `alertAdmins` с тем же замаскированным текстом: покупатель теперь может быть неизвестен, и без сообщения потерю никто не заметит.
- [ ] **Step 5:** `npm run typecheck && npm test` → PASS.
- [ ] **Step 6:** `git commit -m "feat: письмо с доступом после оплаты"`

---

### Task 5: Страницы сайта

**Files:**
- Create: `server/site/html.ts`, `server/site/pages.ts`, `server/site/legal.ts`, `server/site/handler.ts`
- Modify: `worker/index.ts`, `wrangler.jsonc` (`"run_worker_first": true`, иначе `/` на домене сайта отдаст приложение), `dev/devApi.ts`, `server/deps.ts` (`sellerInfo: string`, env `SELLER_INFO`)
- Test: `tests/server/site.test.ts`, `tests/worker/host.test.ts`

**Interfaces — Produces:**

```ts
// html.ts
export class Html { constructor(readonly value: string) {} }
export function html(parts: TemplateStringsArray, ...values: unknown[]): Html; // строки экранируются, Html — нет, массивы склеиваются
export function page(deps: Deps, o: { title: string; description?: string; image?: string; body: Html; status?: number; refresh?: number; private?: boolean }): Response;
// handler.ts
export function makeSiteHandler(deps: Deps): (req: Request) => Promise<Response>;
// worker/index.ts
export function isSiteHost(url: URL, siteUrl: string | null): boolean;
```

Маршруты задачи (GET): `/`, `/p/<id>`, `/terms`, `/privacy`, остальное — 404 со ссылкой на главную.

- **Главная:** 12 новинок и до 6 подборок по 6 товаров; разделы ведут на `/?section=<id>&page=<n>`, по 20 товаров. Карточка: обложка `/api/img/…` (`loading="lazy"`), название, цена, старая цена. Раздела агентов ещё нет.
- **Товар:** видимость через `isVisible`, невидимый — 404. Свой товар — форма `POST /checkout` с кнопкой «Купить за 490 ₽»; пока `salesOpen` ложно — «Скоро в продаже». Товар автора — ссылка `buyUrl` «Купить у автора» (`rel="noopener nofollow"`) и `DISCLAIMER`.
- **Метка `?u=`:** верная — «Доступ получит Telegram: <имя>» и ссылка «Это не я» на ту же страницу без `u`; неверная или просроченная — обычная страница.
- **Заголовки:** `content-type: text/html; charset=utf-8`, `x-content-type-options: nosniff`, `referrer-policy: no-referrer`, CSP `default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'self' <origin Prodamus>`. Страницы с меткой или кодом — `cache-control: no-store` и `noindex`, остальные — `public, max-age=60`.
- **Open Graph** на странице товара: название, краткое описание, обложка.
- **`legal.ts`:** черновики с пометкой для юриста в коде, продавец — из `sellerInfo`. Продажи открывает только `SITE_SALES=1`: владелец включает его после проверки текстов.

- [ ] **Step 1: падающие тесты**

```ts
test('название с разметкой экранируется', async () => {           // title: <script>alert(1)</script>"'
  const t = await text(`/p/${evil}`);
  expect(t).not.toContain('<script>');
  expect(t).toContain('&lt;script&gt;alert(1)&lt;/script&gt;&quot;&#39;');
});
test('главная при 1000 товаров укладывается в 14 КБ', async () => {
  expect(gzipSync(await text('/')).length).toBeLessThanOrEqual(14 * 1024);
});
```

И по одному тесту на каждую строку:

| Вход | Ожидание |
|---|---|
| свой товар за 490 | 200, есть `Купить за 490 ₽` и `action="/checkout"`, нет `<script` |
| `salesOpen: false` | есть `Скоро в продаже`, нет `action="/checkout"` |
| товар автора | есть его `buyUrl` и `DISCLAIMER`, нет `action="/checkout"` |
| черновик; заблокированный; автор с истёкшим сроком; не-uuid | 404 |
| `?u=` верная метка пользователя «Анна» | `Доступ получит Telegram: Анна`, `cache-control: no-store` |
| `?u=` через 3601 с | 200, имени нет |
| `isSiteHost`: `polka.test` при `siteUrl` `https://polka.test` | `true` |
| `isSiteHost`: `app.polka.test`, `x.workers.dev`, `siteUrl: null` | `false` |
| `/api/health` на домене сайта | JSON, а не HTML |

- [ ] **Step 2:** `npx vitest run tests/server/site.test.ts tests/worker/host.test.ts` → FAIL.
- [ ] **Step 3:** реализация. В dev сайт открывается на `http://site.localhost:5173`; `devApi` задаёт `siteUrl`, `linkSecret: 'dev'`, `salesOpen: true`, `logMailer()`.
- [ ] **Step 4:** `npm run typecheck && npm test` → PASS.
- [ ] **Step 5:** открыть в браузере главную, товар и 404 на ширине 375 и 1280, в светлой и тёмной теме: нет горизонтальной прокрутки, текст читается, стиль совпадает с приложением.
- [ ] **Step 6:** `git commit -m "feat: сайт — витрина и страница товара"`

---

### Task 6: Покупка и восстановление на сайте

**Files:**
- Create: `server/site/checkout.ts`
- Modify: `server/site/handler.ts`, `server/site/pages.ts`, `server/prodamus.ts`, `server/routes/billing.ts`
- Test: `tests/server/checkout.test.ts`, `tests/server/prodamus.test.ts`

**Interfaces**
- Consumes: `claimCode`, `parseClaim`, `parseUserTag`, `emailHash`, `ipHash`, `Repo.hitRate`, `Repo.paymentsByEmail`, `restoreLetter`.
- Produces:

```ts
// prodamus.ts: новые необязательные поля, входят в подпись
paymentLink(cfg, p: { orderId: string; title: string; price: number; urlSuccess?: string; urlReturn?: string }): Promise<string>;
// billing.ts
createPayment(deps: Deps, userId: number | null, kind: Payment['kind'], refId: string, amount: number, title: string, returnPath?: string): Promise<{ payment: Payment; url: string }>;
```

При заданном `siteUrl` ссылка получает `urlSuccess = <siteUrl>/paid?c=<код>` и `urlReturn = <siteUrl><returnPath>`.

- **`POST /checkout`** (`product`, необязательный `u`) → 303 на Prodamus. Проверки товара — как в нынешнем `buy`. С верной меткой платёж создаётся с пользователем, свежий `pending` используется повторно, а уже купленный товар даёт страницу «Уже куплено» с кнопкой бота. Не больше 20 платежей в час с одного адреса (`ipHash` от `cf-connecting-ip`).
- **`GET /paid?c=`**: оплачен — «Оплата прошла» и кнопка «Открыть в Telegram»; ещё нет — «Ждём подтверждения», та же кнопка и `refresh` 5 секунд. Если платёж уже с пользователем — «Файлы придут в чат с ботом».
- **`GET /restore`, `POST /restore`** (`email`): ответ всегда «Если такая покупка есть, письмо придёт в течение нескольких минут». Лимиты: 1 письмо на почту за 10 минут, 10 попыток в час с адреса; при превышении ответ тот же. Сбой почты — алерт админам, ответ тот же.

- [ ] **Step 1: падающие тесты**

```ts
test('CSP страницы товара разрешает переход формы на Prodamus', async () => {
  expect((await get(`/p/${id}`)).headers.get('content-security-policy')).toContain("form-action 'self' https://shop.payform.ru");
});
test('покупка с меткой: после оплаты файлы приходят без /start', async () => {
  const p = await buy({ product: id, u: await userTag('ls', 7, NOW) });
  expect(p.userId).toBe(7);
  await pay(p.id);
  expect(files().map((f) => f.chatId)).toEqual([7]);
});
test('/restore одинаков для известной и неизвестной почты', async () => {
  expect(await text(await restore('anna@mail.ru'))).toBe(await text(await restore('nobody@mail.ru')));
  expect(mailer.sent.map((m) => m.to)).toEqual(['anna@mail.ru']);
});
```

И по одному тесту на каждую строку:

| Вход | Ожидание |
|---|---|
| `/checkout` без метки | 303 на `https://shop.payform.ru/…`, платёж `pending`, `userId: null`, в ссылке `urlSuccess` с верным кодом |
| просроченная метка | 303, `userId: null` |
| метка пользователя, который уже купил | 200 «Уже куплено», нового платежа нет |
| товар скрыли после открытия страницы | 404, платежа нет |
| цену сменили с 490 на 790 после открытия | `amount: 790` |
| товар автора | 404, платежа нет |
| `salesOpen: false` | 403, платежа нет |
| `Origin: https://evil.test` | 403, платежа нет |
| 21-я попытка за час с одного адреса | 429, платежа нет |
| `/paid` до оплаты и после | «Ждём подтверждения» с `refresh`, затем «Оплата прошла» без него |
| `/paid` с поддельным кодом | 404 |
| `/restore` второй раз на ту же почту через 5 минут | ответ прежний, второго письма нет |
| `paymentLink` с `urlSuccess` | подпись сходится с `signProdamus` по данным вместе с `urlSuccess` и `urlReturn` |

- [ ] **Step 2:** `npx vitest run tests/server/checkout.test.ts tests/server/prodamus.test.ts` → FAIL.
- [ ] **Step 3:** реализация.
- [ ] **Step 4:** `npm run typecheck && npm test` → PASS.
- [ ] **Step 5:** пройти в браузере на `site.localhost:5173`: товар → «Купить» → адрес Prodamus из dev; `/paid` в обоих состояниях; `/restore`.
- [ ] **Step 6:** `git commit -m "feat: покупка на сайте и восстановление доступа"`

---

### Task 7: Приложение покупателя без цен и оплаты

**Files:**
- Modify: `server/routes/catalog.ts`, `server/handler.ts`, `server/routes/billing.ts` (удалить `buy`), `server/routes/admin.ts`, `src/components/ProductCard.tsx`, `src/screens/{Home,Catalog,Product}.tsx`, `src/screens/admin/Summary.tsx`, `src/screens/author/Stats.tsx`
- Test: `tests/server/no-sales.test.ts`, `tests/server/{catalog,purchase,payments}.test.ts`, `tests/src/{product,catalog,components,admin}.test.tsx`

**Interfaces — Produces:**

```ts
export type ProductCard = Pick<Product, 'id' | 'title' | 'coverUrl' | 'format' | 'kind'> & { badge: 'own' | 'top' | null; author: string | null };
// ProductPage: вместо Product — Omit<Product, 'price' | 'oldPrice' | 'buyUrl'>, новое поле:
siteUrl: string | null;
// GET /api/admin/site-links → { on: boolean; siteUrl: string | null }; PUT { on: boolean } → то же
```

`siteUrl` = `<SITE_URL>/p/<id>?u=<метка>`; `null`, если сайта нет, выключатель выключен, товар куплен или не виден в каталоге. `toPublicProduct` остаётся для автора и админа.

- [ ] **Step 1: падающие тесты.** В `no-sales.test.ts` товар с ценой 49137, старой ценой 59137, `buyUrl` `https://pay.author/x`; `siteUrl` `https://polka.test`.

```ts
test.each(['/home', '/products', `/products/${id}`, '/favorites', '/purchases', '/me'])('%s без цен и ссылок на оплату', async (path) => {
  expect(await body(path)).not.toMatch(/49137|59137|pay\.author|payform|"price"|"oldPrice"|"buyUrl"/);
});
test('метка в siteUrl принадлежит тому, кто спросил', async () => {
  const { siteUrl } = await json(`/products/${id}`, 7);
  expect(await parseUserTag('ls', new URL(siteUrl).searchParams.get('u')!, NOW)).toBe(7);
});
```

| Вход | Ожидание |
|---|---|
| выключатель выключен, все пути из списка выше | нет `polka.test` |
| товар куплен | `siteUrl: null` |
| `POST /products/:id/buy` | 404 |
| `PUT /admin/site-links` не админом | 403, значение прежнее |
| экран товара, `siteUrl` есть | кнопка «Подробнее на сайте» вызывает `tg.openLink(siteUrl)` и пишет событие `buy_click` |
| экран товара, `siteUrl: null` | кнопки нет |
| экран товара, куплено | «Получить файлы» |
| главная, каталог, товар | на экране нет `₽` и «Купить» |

- [ ] **Step 2:** `npx vitest run tests/server/no-sales.test.ts tests/src/product.test.tsx` → FAIL.
- [ ] **Step 3:** сервер: остаются сортировки `default` и `new`, параметры `minPrice` и `maxPrice` не читаются. Фильтр по цене в `Repo` не трогать.
- [ ] **Step 4:** клиент: убрать цены, скидки, фильтр и сортировку по цене; удалить `formatPrice` и `discountOf`, если они больше нигде не нужны. В статистике автора подпись клика — «Переходы на сайт». В сводке админки — переключатель «Ссылки на сайт» с пояснением «Выключите, если Telegram прислал предупреждение».
- [ ] **Step 5:** старые тесты покупки через `/buy` перевести на `createPayment`; проверки выдачи файлов сохранить.
- [ ] **Step 6:** `npm run typecheck && npm test` → PASS; посмотреть главную, каталог и товар в браузере на 375 px.
- [ ] **Step 7:** `git commit -m "feat: приложение без цен и оплаты, кнопка «Подробнее на сайте»"`

---

### Task 8: Автор, крон и рассылки без продаж

**Files:**
- Modify: `server/routes/{author,billing,services,admin}.ts`, `server/handler.ts`, `server/cron.ts`, `src/screens/author/{AuthorHome,Subscription,Promotions}.tsx`, `src/screens/admin/Broadcast.tsx`, `src/lib/router.ts` (убрать `'services'` из `AuthorView`)
- Delete: `src/screens/author/Services.tsx` — **только после явного разрешения владельца**; без него файл остаётся неподключённым
- Test: `tests/server/{no-sales,subscription,promotion,services,cron}.test.ts`, `tests/src/{author,admin}.test.tsx`

- [ ] **Step 1: падающие тесты**

```ts
test.each([['POST', '/author/subscription'], ['POST', '/author/promotions'], ['GET', '/author/promotions/offer'], ['POST', '/author/orders'], ['GET', '/services']])(
  '%s %s → 404', async (m, p) => { expect((await call(m, p, AUTHOR, m === 'POST' ? {} : undefined)).status).toBe(404); });
test('крон: напоминание автору без призыва оплатить', async () => {
  expect(textsTo(AUTHOR)).toEqual([`Подписка заканчивается ${formatDateMsk(until)}. После этого товары скроются из каталога, но не удалятся.`]);
});
test('крон: о скидке на избранное не пишем', async () => {       // товар с discountPending и добавивший его в избранное
  await runCron(deps);
  expect(bot.calls).toEqual([]);
});
```

| Экран | Ожидание |
|---|---|
| кабинет автора: подписка | срок и `Продление оформляет администратор площадки`; нет «Оплатить» и `₽` |
| кабинет автора: продвижение | только уже купленное; нет цен и кнопок покупки |
| кабинет автора: меню | нет пункта «Услуги» |
| админка: рассылка | `Не пишите цены и ссылки на сайт или оплату: за это Telegram может отключить бота` |

- [ ] **Step 2:** `npx vitest run tests/server/no-sales.test.ts tests/server/cron.test.ts tests/src/author.test.tsx` → FAIL.
- [ ] **Step 3:** убрать эти маршруты и функции `subscribe`, `buyPromotion`, `promotionOffer`, `orderService`, `listServices`. Обработчики оплат в `payments.ts` оставить для этапа 3, их тесты создают платежи через `createPayment`. Из `runCron` убрать шаг скидок, `discountPending` больше не ставить; колонки и методы `Repo` не трогать.
- [ ] **Step 4:** сообщение об окончании: `Подписка закончилась: товары скрыты из каталога, но не удалены.`
- [ ] **Step 5:** `npm run typecheck && npm test` → PASS.
- [ ] **Step 6:** `git commit -m "feat: кабинет автора, крон и рассылки без продаж"`

---

### Task 9: Непривязанные оплаты в админке

**Files:**
- Create: `src/screens/admin/Unclaimed.tsx`
- Modify: `server/routes/admin.ts`, `src/lib/router.ts` (`AdminView` + `'unclaimed'`), `src/screens/admin/AdminHome.tsx`
- Test: `tests/server/admin.test.ts`, `tests/src/admin.test.tsx`

**Interfaces — Produces:** `GET /api/admin/unclaimed` → `{ id: string; title: string; amount: number; paidAt: number }[]`; `POST /api/admin/payments/:id/assign` с `{ userId: number }` → `{ delivered: boolean }`.

- [ ] **Step 1: падающие тесты**

| Вход | Ожидание |
|---|---|
| оплачены 86 400 и 86 399 секунд назад, без пользователя | в списке только первый |
| привязка непривязанной покупки к 7 | `{ delivered: true }`, файлы ушли 7 |
| перепривязка выданной покупки с 7 на 8 | файлы ушли 8, `/start` от 7 получает отказ |
| пользователь не запускал бота | 400 `Пользователь ещё не запускал бота` |
| платёж не оплачен или не `purchase` | 400 |
| не админ | 403 |
| экран: «Перепривязать» | форма с id платежа и Telegram id, перед отправкой подтверждение |

- [ ] **Step 2:** `npx vitest run tests/server/admin.test.ts tests/src/admin.test.tsx` → FAIL.
- [ ] **Step 3:** реализация: `reassignPayment`, затем `deliverAndAlert`.
- [ ] **Step 4:** `npm run typecheck && npm test` → PASS.
- [ ] **Step 5:** `git commit -m "feat(admin): непривязанные оплаты и перепривязка"`

---

### Task 10: Запуск

**Files:** Modify `docs/launch.md`, `wrangler.jsonc`, `.dev.vars.example`

- [ ] **Step 1:** `launch.md`: домен и NS на Cloudflare; `routes` с `custom_domain` для `<домен>` и `app.<домен>`; адрес приложения в BotFather — `https://app.<домен>`; секреты `SITE_URL`, `LINK_SECRET`, `SELLER_INFO`, ключ почты и адрес отправителя; DNS-записи почтового сервиса; миграция 0014; тестовая покупка обоими путями; `SITE_SALES=1` — последним, после проверки текстов юристом. Отдельно написать: смена `LINK_SECRET` ломает уже отправленные ссылки и поиск по почте.
- [ ] **Step 2:** `npm run typecheck && npm test && npm run build` → без ошибок.
- [ ] **Step 3:** на тестовом проекте Supabase: миграции и `npm run smoke:repo` → «все проверки OK», строк «уборка …» нет.
- [ ] **Step 4:** с владельцем на боевом адресе, в демо-режиме Prodamus: покупка из приложения; покупка прямо с сайта; письмо пришло и ссылка работает; `/restore`; выключатель убирает кнопку. Затем удалить `PRODAMUS_ALLOW_DEMO`.
- [ ] **Step 5:** `git commit -m "docs: запуск сайта"`

---

## Покрытие спецификации

| Раздел | Задачи |
|---|---|
| 4.1, этап 0 | 0 |
| 5 — один Worker, два хоста | 5, 10 |
| 6 — страницы (без агентов и `/cancel`) | 5, 6 |
| 7 — оплата без входа, метка, крайние случаи | 1, 2, 3, 4, 6, 9 |
| 8 — приложение и бот (без экрана агента и плиток) | 7, 8 |
| 11 — `payments`, настройки, админка этапа 1 | 1, 7, 9 |
| 13 — обязательные тесты этапа 1 | 1, 2, 3, 6, 7 |
| 9, 10 — подписка и сценарист | план этапа 2 |
