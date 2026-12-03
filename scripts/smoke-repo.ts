// Прогон контракта Repo против живого Supabase и уборка своих строк.
// ТОЛЬКО НА ТЕСТОВОМ ПРОЕКТЕ: прогон временно меняет общие строки — тариф mailing и аренду крона (cron_lock).
// Ctrl+C: контракт останавливается, уборка выполняется; ошибка уборки — код выхода 1.
// Запуск: npx tsx scripts/smoke-repo.ts   (SUPABASE_URL и SUPABASE_SERVICE_ROLE_KEY — в .dev.vars)
// Общие строки, которые прогон временно меняет, возвращаются: тариф mailing, аренда крона, настройка site_links.
// Все строки контракта помечены случайным prefix (8 hex): uuid-ключи `${prefix}-0000-4000-8000-…`,
// user id в диапазоне userBase…userBase+999, промо-коды `${prefix}-…`, картинки `${prefix}/…`.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import type { Repo } from '../server/repo';
import { SupabaseRepo } from '../server/repo.supabase';
import { runRepoContract } from '../tests/server/repo.contract';

function readDevVars(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of readFileSync(new URL('../.dev.vars', import.meta.url), 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

const vars = readDevVars();
const url = (vars.SUPABASE_URL ?? '').replace(/\/rest\/v1\/?$/, '').replace(/\/+$/, '');
const key = vars.SUPABASE_SERVICE_ROLE_KEY ?? '';
if (!url || !key) {
  console.error('Нужны SUPABASE_URL и SUPABASE_SERVICE_ROLE_KEY в .dev.vars');
  process.exit(2);
}

const prefix = randomBytes(4).toString('hex');
const uuidLo = `${prefix}-0000-4000-8000-000000000000`;
const uuidHi = `${prefix}-0000-4000-8000-999999999999`;
const userLo = 1_000_000_000_000 + parseInt(prefix, 16) * 1000;
const userHi = userLo + 999;
const db = createClient(url, key, { auth: { persistSession: false } });

/** Аренды контракта — далёкое будущее (FUT в repo.contract.ts); настоящая аренда крона сюда не попадает. */
const CONTRACT_LOCK_FROM = 4_000_000_000;

let failed = false;
let interrupted = false;

type Q = { error: { message: string } | null };
/** Шаг уборки: ошибка не мешает остальным шагам, но прогон считается неуспешным. */
async function tidy(what: string, q: PromiseLike<Q>): Promise<void> {
  let message: string | undefined;
  try {
    message = (await q).error?.message;
  } catch (e) {
    message = e instanceof Error ? e.message : String(e);
  }
  if (message === undefined) return;
  failed = true;
  console.error(`уборка ${what}: ${message}`);
}
const del = (table: string, col: string, lo: string | number, hi: string | number): Promise<void> =>
  tidy(`${table}.${col}`, db.from(table).delete().gte(col, lo).lte(col, hi));

/** Repo, который после Ctrl+C отказывает на каждом вызове: контракт быстро доходит до конца и не пишет во время уборки. */
function interruptible(repo: Repo): Repo {
  return new Proxy(repo, {
    get(target, prop) {
      const v = Reflect.get(target, prop, target) as unknown;
      if (typeof v !== 'function') return v;
      return async (...args: unknown[]) => {
        if (interrupted) throw new Error('прервано');
        return v.apply(target, args) as unknown;
      };
    },
  });
}

type TariffRow = { price: number; days: number; slots: number | null };

/** Порядок учитывает FK: restrict (promotions→products, orders→services/authors, products→authors, payments/authors→users). */
async function cleanup(mailing: TariffRow, siteLinks: unknown): Promise<void> {
  await tidy('tariffs.mailing', db.from('tariffs').update(mailing).eq('code', 'mailing'));
  await tidy('settings.site_links', db.from('settings').upsert({ key: 'site_links', value: siteLinks }));
  await tidy('cron_lock', db.from('cron_lock').update({ locked_until: 0 }).eq('id', 1).gte('locked_until', CONTRACT_LOCK_FROM));
  await del('orders', 'author_id', userLo, userHi);
  await del('promotions', 'product_id', uuidLo, uuidHi);
  await del('promotions', 'id', uuidLo, uuidHi);
  await del('events', 'product_id', uuidLo, uuidHi);
  await del('favorites', 'product_id', uuidLo, uuidHi);
  await del('favorites', 'user_id', userLo, userHi);
  await del('reports', 'product_id', uuidLo, uuidHi);
  await del('products', 'id', uuidLo, uuidHi);
  await del('collections', 'id', uuidLo, uuidHi);
  await del('services', 'id', uuidLo, uuidHi);
  await del('sections', 'id', uuidLo, uuidHi);
  await del('broadcasts', 'id', uuidLo, uuidHi);
  await del('payments', 'user_id', userLo, userHi);
  await del('payments', 'id', uuidLo, uuidHi); // платежи без пользователя (оплата на сайте)
  await del('authors', 'user_id', userLo, userHi);
  await del('users', 'id', userLo, userHi);
  // like, а не диапазон: порядок строк зависит от collation базы
  await tidy('rate_limits', db.from('rate_limits').delete().like('key', `${prefix}-%`));
  await tidy('promo_links', db.from('promo_links').delete().like('code', `${prefix}-%`));
  await tidy('storage', db.storage.from('images').remove([`${prefix}/cover.png`]));
}

console.log(`prefix ${prefix}`);
const before = await db.from('tariffs').select('price, days, slots').eq('code', 'mailing').maybeSingle();
if (before.error || !before.data) {
  console.error(`Не прочитан тариф mailing — применены ли миграции? ${before.error?.message ?? 'строки нет'}`);
  process.exit(2);
}
const beforeLinks = await db.from('settings').select('value').eq('key', 'site_links').maybeSingle();
if (beforeLinks.error) {
  console.error(`Не прочитана настройка site_links — применена ли миграция 0014? ${beforeLinks.error.message}`);
  process.exit(2);
}
// нет строки — включено (как по умолчанию в миграции)
const siteLinks: unknown = beforeLinks.data?.value ?? true;
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    if (!interrupted) console.error('Прерывание: останавливаю проверки и убираю за собой, подождите…');
    interrupted = true;
  });
}
try {
  await runRepoContract(async () => interruptible(new SupabaseRepo(url, key)), {
    prefix,
    log: (line) => {
      if (!interrupted) console.log(line);
    },
  });
  console.log('Контракт Repo на Supabase: все проверки OK');
} catch (e) {
  failed = true;
  if (!interrupted) console.error(e instanceof Error ? e.message : e);
} finally {
  await cleanup(before.data as TariffRow, siteLinks);
}
if (interrupted) console.error(failed ? 'Прогон прерван.' : 'Прерывание пришло после окончания проверок.');
process.exit(interrupted ? 130 : failed ? 1 : 0);
