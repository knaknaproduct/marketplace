// Прогон контракта Repo против живого Supabase и уборка своих строк.
// Запуск: npx tsx scripts/smoke-repo.ts   (SUPABASE_URL и SUPABASE_SERVICE_ROLE_KEY — в .dev.vars)
// Все строки контракта помечены случайным prefix (8 hex): uuid-ключи `${prefix}-0000-4000-8000-…`,
// user id в диапазоне userBase…userBase+999, промо-коды `${prefix}-…`, картинки `${prefix}/…`.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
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

type Q = { error: { message: string } | null };
async function del(table: string, col: string, lo: string | number, hi: string | number): Promise<void> {
  const r = (await db.from(table).delete().gte(col, lo).lte(col, hi)) as Q;
  if (r.error) console.error(`cleanup ${table}.${col}: ${r.error.message}`);
}

/** Порядок учитывает FK: restrict (promotions→products, orders→services/authors, products→authors, payments/authors→users). */
async function cleanup(): Promise<void> {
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
  await del('authors', 'user_id', userLo, userHi);
  await del('users', 'id', userLo, userHi);
  await del('promo_links', 'code', `${prefix}-`, `${prefix}-￿`);
  const rm = await db.storage.from('images').remove([`${prefix}/cover.png`]);
  if (rm.error) console.error(`cleanup storage: ${rm.error.message}`);
}

console.log(`prefix ${prefix}`);
let failed = false;
try {
  await runRepoContract(async () => new SupabaseRepo(url, key), { prefix, log: console.log });
  console.log('Контракт Repo на Supabase: все проверки OK');
} catch (e) {
  failed = true;
  console.error(e instanceof Error ? e.message : e);
} finally {
  await cleanup();
}
process.exit(failed ? 1 : 0);
