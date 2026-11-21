# Запуск маркетплейса — чек-лист владельца

Идём по порядку. Все секреты вводим только командой `wrangler secret put` — в файлы и в чат их не вставляем.
Команды выполняем в папке проекта `marketplace`.

## 0. Подготовка

1. Установите зависимости: `npm install`.
   - Если npm пишет, что скрипты некоторых пакетов заблокированы, выполните `npm approve-scripts` (или аналог в вашей версии npm), одобрите пакеты и повторите `npm install`.
2. Проверьте, что всё собирается: `npm test && npm run build` — должно завершиться без ошибок.

## 1. Supabase (база данных)

1. Создайте проект на supabase.com (бесплатного тарифа достаточно).
2. `SUPABASE_URL` — это **голый адрес проекта**: `https://xxxx.supabase.co` — **без** `/rest/v1/` на конце (Project Settings → API → Project URL).
3. Ключ `service_role` (Project Settings → API) — секретный. Он нужен только как секрет Воркера; в приложение, репозиторий и чаты его не кладём.
4. Примените **все** миграции из папки `supabase/migrations` по порядку: `0001` → `0002` → … → `0011`.
   - Через SQL Editor: открываете каждый файл по очереди, копируете, нажимаете Run. Пропускать и менять порядок нельзя.
   - Или через CLI: `supabase link` и `supabase db push`.
5. Для проверки на **тестовом** проекте (не на боевом!) создайте второй пустой проект Supabase, примените в нём те же миграции, впишите его `SUPABASE_URL` и `SUPABASE_SERVICE_ROLE_KEY` в локальный файл `.dev.vars` и выполните `npm run smoke:repo`. Прогон создаёт и убирает свои строки, но запускать его против боевой базы нельзя. Делаем это до запуска.

## 2. Бот в BotFather

1. `/newbot` — создайте бота, сохраните токен (это `BOT_TOKEN`, секрет).
2. `/newapp` (или Bot Settings → Configure Mini App) — создайте Mini App, ссылку укажете после деплоя (шаг 4). Короткое имя приложения войдёт в `APP_LINK` вида `https://t.me/<бот>/<приложение>`.
3. Кнопка меню: Bot Settings → Menu Button → укажите адрес приложения (`https://<worker>.workers.dev`).
4. Придумайте длинную случайную строку — это `BOT_WEBHOOK_SECRET`.
5. После деплоя (шаг 4) подключите вебхук, подставив значения (токен в командах не публикуйте):

```
curl "https://api.telegram.org/bot<BOT_TOKEN>/setWebhook" \
  --data-urlencode "url=https://<worker>.workers.dev/api/bot/webhook" \
  --data-urlencode "secret_token=<BOT_WEBHOOK_SECRET>"
```

## 3. Prodamus (оплата)

1. В личном кабинете Prodamus создайте магазин; адрес платёжной формы — это `PRODAMUS_SHOP_URL`, секретный ключ — `PRODAMUS_SECRET`.
2. В настройках платёжной формы (payform) задайте **URL для уведомлений** (вебхук):
   `https://<worker>.workers.dev/api/pay/webhook`
3. Для самой первой тестовой покупки в Воркере временно нужен демо-режим: включите его командой `npx wrangler secret put PRODAMUS_ALLOW_DEMO` (значение `1`). **Только на время тестовой покупки — потом его обязательно удалить** (`npx wrangler secret delete PRODAMUS_ALLOW_DEMO`) и проверить, что после удаления демо-оплата перестала проходить.

## 4. Cloudflare Workers

1. Войдите: `npx wrangler login`.
2. Задайте секреты (каждая команда спросит значение):

```
npx wrangler secret put BOT_TOKEN
npx wrangler secret put BOT_WEBHOOK_SECRET
npx wrangler secret put SUPABASE_URL
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
npx wrangler secret put PRODAMUS_SHOP_URL
npx wrangler secret put PRODAMUS_SECRET
npx wrangler secret put ADMIN_IDS
npx wrangler secret put CRON_SECRET
npx wrangler secret put APP_LINK
```

   - `ADMIN_IDS` — ваш Telegram id (несколько — через запятую).
   - `CRON_SECRET` — любая длинная случайная строка.
   - `APP_LINK` — `https://t.me/<бот>/<приложение>`.
3. Крон: в `wrangler.jsonc` должен быть **один** триггер `*/10 * * * *`. Второй добавлять не нужно.
4. Деплой: `npm run deploy`.
5. Проверка: `curl https://<worker>.workers.dev/api/health` должен ответить `{"ok":true,"repo":"supabase"}`. Если там `"repo":"none"` — не заданы `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY`, все остальные запросы будут отвечать 500 «База не настроена». `ALLOW_MEMORY_REPO` в проде не ставить (только для локальной разработки через `.dev.vars`).
6. Вернитесь к шагам 2.5 (вебхук бота) и 3.2 (вебхук Prodamus), если ещё не сделали.

## 5. Свои продукты (сид)

Скрипт создаёт **черновики** ваших готовых продуктов из папки «Обучение ИИ мини продукты» (папку он только читает). Название, описание, цена — из `Описание — 12 блоков.md`; обложка — «Макап обложки.png» или первая страница PDF. Продукты без описания (Капсула, Мил-преп, Ревность старшего) пропускаются.

1. Получите свой `initData` безопасно:
   - откройте приложение в **Telegram Desktop** → правый клик в окне приложения → «Inspect» (включите режим отладки: Настройки → Advanced → Experimental → Enable webview inspecting), в консоли выполните `Telegram.WebApp.initData` и скопируйте значение;
   - никому не отправляйте и не коммитьте — это ваш вход админа; живёт сутки.
2. Сначала проверка без сети: `npx tsx scripts/seed-own-products.ts --dry-run`.
3. Запуск (initData — только через переменную окружения, не аргументом):

```
SEED_INIT_DATA='<вставьте initData>' npx tsx scripts/seed-own-products.ts --api https://<worker>.workers.dev
```

   Повторный запуск безопасен: продукты с уже существующим названием пропускаются.
4. Файлы комплектов: отправьте каждый `… — комплект.zip` вашему боту — в ответ он пришлёт `file_id` (работает только для админов).
5. Откройте приложение → Админка → свой товар → вставьте `file_id` (по одному в строке) → нажмите **«Опубликовать»**. Без файлов публикация невозможна.

## 6. Тестовая покупка и проверка

1. Откройте приложение в Telegram, пройдитесь по каталогу.
2. «Поделиться» открывает карточку товара.
3. Автор по промо-ссылке получает пробный период и может опубликовать товар.
4. Оплатите свой продукт (с `PRODAMUS_ALLOW_DEMO=1`, если нужен демо-режим) — бот пришлёт файлы.
5. Удалите `PRODAMUS_ALLOW_DEMO` (см. 3.3) и убедитесь, что демо-оплата больше не проходит; повторный деплой не нужен — секреты применяются сразу.

## Перед выходом в бой — коротко

- [ ] Миграции 0001–0011 применены на боевом проекте
- [ ] `npm run smoke:repo` пройден на ТЕСТОВОМ проекте
- [ ] Вебхук бота (`secret_token`) и вебхук Prodamus заданы
- [ ] `/api/health` отвечает `{"ok":true,"repo":"supabase"}`
- [ ] `PRODAMUS_ALLOW_DEMO` удалён
- [ ] Один крон `*/10 * * * *`
