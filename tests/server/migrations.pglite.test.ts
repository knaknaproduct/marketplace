// @vitest-environment node
// Все миграции supabase/migrations/*.sql применяются в PGlite (настоящий Postgres в WASM) по порядку имён,
// каждая SQL-функция проверяется напрямую, права — через has_*_privilege и реальные SET ROLE.
//
// Что подставлено вместо Supabase (и только оно; всё остальное — настоящий SQL миграций):
//   - роли service_role (bypassrls, как в Supabase), anon, authenticated — nologin;
//   - схема storage с таблицей buckets(id, name, public): на неё ссылается insert в 0001;
//   - дефолтные права Supabase: новые таблицы, последовательности и функции public сразу доступны anon и authenticated.
//     Миграции обязаны их отозвать — это и проверяет блок «права доступа».
// Ограничения PGlite: один сеанс (гонку параллельных advisory-lock'ов не проверить — проверяется лишь то, что
// pg_advisory_xact_lock проходит).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DAY, earliestSlot } from '../../server/slots';
import { isVisible } from '../../server/visibility';
import type { Product } from '../../shared/types';

const DIR = join(__dirname, '../../supabase/migrations');
const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();

let db: PGlite;
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const rows = async (sql: string, params: unknown[] = []): Promise<Row[]> => (await db.query<Row>(sql, params)).rows;
const one = async (sql: string, params: unknown[] = []): Promise<Row> => (await rows(sql, params))[0];
/** Значение единственного столбца первой строки; null, если строк нет. */
const scalar = async (sql: string, params: unknown[] = []): Promise<unknown> => {
  const r = (await rows(sql, params))[0];
  return r === undefined ? null : Object.values(r)[0];
};

let uidSeq = 0;
const nextUuid = () => `00000000-0000-4000-8000-${String(++uidSeq).padStart(12, '0')}`;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role service_role nologin bypassrls;
    create role anon nologin;
    create role authenticated nologin;
    create schema storage;
    create table storage.buckets (id text primary key, name text, public boolean);
    grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
  `);
  for (const f of files) {
    try {
      await db.exec(readFileSync(join(DIR, f), 'utf8'));
    } catch (e) {
      throw new Error(`миграция ${f} не применилась: ${e instanceof Error ? e.message : e}`);
    }
  }
}, 60_000);

afterAll(async () => {
  await db.close();
});

beforeEach(async () => {
  await db.exec(`
    truncate users, authors, sections, collections, products, favorites, events, payments, promotions,
      services, orders, promo_links, reports, broadcasts, rate_limits restart identity cascade;
    update cron_lock set locked_until = 0;
  `);
});

// ---------------------------------------------------------------- вспомогательные вставки
async function addUser(id: number, over: { source?: string | null; blocked?: boolean; createdAt?: number } = {}): Promise<number> {
  await rows('insert into users (id, name, source, bot_blocked, created_at) values ($1, $2, $3, $4, $5)', [
    id, `u${id}`, over.source ?? null, over.blocked ?? false, over.createdAt ?? 0,
  ]);
  return id;
}
async function addAuthor(id: number, trial: number | null, paid: number | null, over: { source?: string | null; createdAt?: number } = {}): Promise<number> {
  await addUser(id, { source: over.source });
  await rows('insert into authors (user_id, display_name, contact_url, trial_until, paid_until, created_at) values ($1, $2, $3, $4, $5, $6)', [
    id, `A${id}`, 'https://t.me/x', trial, paid, over.createdAt ?? 0,
  ]);
  return id;
}
async function addSection(): Promise<string> {
  const id = nextUuid();
  await rows("insert into sections (id, title) values ($1, 's')", [id]);
  return id;
}
async function addProduct(over: { id?: string; authorId?: number | null; sectionId?: string | null; status?: string; price?: number; createdAt?: number; pending?: boolean; cursor?: number } = {}): Promise<string> {
  const id = over.id ?? nextUuid();
  await rows(
    `insert into products (id, author_id, section_id, title, price, format, kind, status, created_at, discount_pending, discount_cursor)
     values ($1, $2, $3, 't', $4, 'pdf', 'own', $5, $6, $7, $8)`,
    [id, over.authorId ?? null, over.sectionId ?? null, over.price ?? 100, over.status ?? 'published', over.createdAt ?? 0, over.pending ?? false, over.cursor ?? 0],
  );
  return id;
}
async function addPayment(userId: number, kind: string, refId: string, amount: number, status: 'paid' | 'pending', paidAt: number | null = null): Promise<string> {
  const id = nextUuid();
  await rows('insert into payments (id, user_id, kind, ref_id, amount, status, paid_at) values ($1, $2, $3, $4, $5, $6, $7)', [
    id, userId, kind, refId, amount, status, paidAt,
  ]);
  return id;
}
async function addPromo(productId: string, type: string, startsAt: number | null, endsAt: number | null): Promise<string> {
  const id = nextUuid();
  await rows('insert into promotions (id, product_id, type, starts_at, ends_at) values ($1, $2, $3, $4, $5)', [id, productId, type, startsAt, endsAt]);
  return id;
}

// ---------------------------------------------------------------- миграции
describe('миграции', () => {
  it('все файлы применились по порядку, схема на месте', async () => {
    expect(files.length).toBe(14);
    expect(files[0]).toBe('0001_init.sql');
    const tables = (await rows("select tablename from pg_tables where schemaname = 'public' order by 1")).map((r) => r.tablename);
    expect(tables).toEqual([
      'authors', 'broadcasts', 'collections', 'cron_lock', 'events', 'favorites', 'orders', 'payments',
      'products', 'promo_links', 'promotions', 'rate_limits', 'reports', 'sections', 'services', 'settings', 'tariffs', 'users',
    ]);
    expect(await rows('select code, price, days, slots from tariffs order by code')).toEqual([
      { code: 'banner', price: 1500, days: 7, slots: 3 },
      { code: 'mailing', price: 1000, days: 0, slots: null },
      { code: 'sub', price: 500, days: 30, slots: null },
      { code: 'top', price: 700, days: 7, slots: 3 },
    ]);
    expect(await rows("select id, public from storage.buckets where id = 'images'")).toEqual([{ id: 'images', public: false }]);
    expect(await rows('select * from cron_lock')).toEqual([{ id: 1, locked_until: 0 }]);
    expect(await rows('select key, value from settings')).toEqual([{ key: 'site_links', value: true }]);
  });

  it('набор функций в базе совпадает с объявленными в миграциях', async () => {
    const declared = new Set<string>();
    for (const f of files) {
      for (const m of readFileSync(join(DIR, f), 'utf8').matchAll(/create\s+(?:or\s+replace\s+)?function\s+(\w+)\s*\(/gi)) declared.add(m[1]);
    }
    const inDb = (await rows("select proname from pg_proc where pronamespace = 'public'::regnamespace order by 1")).map((r) => r.proname);
    expect(inDb).toEqual([...declared].sort());
    expect(inDb).toEqual([
      'admin_summary', 'assign_promotion_window', 'author_stats', 'authors_to_expire', 'authors_to_remind', 'broadcast_count',
      'broadcast_recipients', 'extend_author_paid', 'hit_rate', 'mark_author_notices', 'promo_link_stats', 'set_discount_progress',
      'try_cron_lock', 'visible_favorites', 'visible_products',
    ]);
  });
});

// ---------------------------------------------------------------- видимость
describe('visible_products / visible_favorites', () => {
  it('совпадает с isVisible из visibility.ts на всей сетке статус × срок автора', async () => {
    const NOW = 1_000_000;
    const vals = [null, NOW - 1, NOW, NOW + 1];
    const expected: string[] = [];
    let total = 0;
    let n = 100;
    for (const status of ['draft', 'published', 'blocked'] as const) {
      const own = await addProduct({ status });
      total++;
      if (isVisible({ status, authorId: null } as Product, null, NOW)) expected.push(own);
      for (const trial of vals) {
        for (const paid of vals) {
          const a = await addAuthor(++n, trial, paid);
          const p = await addProduct({ status, authorId: a });
          total++;
          const author = { userId: a, displayName: '', avatarUrl: null, contactUrl: '', trialUntil: trial, paidUntil: paid };
          if (isVisible({ status, authorId: a } as Product, author, NOW)) expected.push(p);
        }
      }
    }
    expect(total).toBe(51);
    const got = (await rows('select id from visible_products($1)', [NOW])).map((r) => r.id).sort();
    expect(got).toEqual([...expected].sort());
    expect(got.length).toBe(8); // владелец + 7 из 16 сочетаний сроков (max > now)
  });

  it('visible_favorites: новые добавления первыми, скрытые не видны, потолок 1000', async () => {
    const NOW = 5000;
    const u = await addUser(1);
    const ok = await addAuthor(2, NOW + 10, null);
    const old = await addAuthor(3, NOW - 10, null);
    const a = await addProduct({ authorId: ok });
    const b = await addProduct({});
    const hidden = await addProduct({ authorId: old });
    const draft = await addProduct({ status: 'draft' });
    for (const [p, t] of [[a, 10], [hidden, 20], [b, 30], [draft, 40]] as const) {
      await rows('insert into favorites (user_id, product_id, created_at) values ($1, $2, $3)', [u, p, t]);
    }
    expect((await rows('select id from visible_favorites($1, $2)', [u, NOW])).map((r) => r.id)).toEqual([b, a]);
    expect(await rows('select id from visible_favorites($1, $2)', [999, NOW])).toEqual([]);
    // потолок
    await rows(`
      insert into products (id, title, price, format, kind, status, created_at)
      select ('11111111-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 't', 1, 'pdf', 'own', 'published', 0 from generate_series(1, 1005) g`);
    await rows(`insert into favorites (user_id, product_id, created_at)
      select $1, ('11111111-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 100 + g from generate_series(1, 1005) g`, [u]);
    const lim = await rows('select id from visible_favorites($1, $2)', [u, NOW]);
    expect(lim.length).toBe(1000);
    expect(lim[0].id).toBe('11111111-0000-4000-8000-000000001005');
  });
});

// ---------------------------------------------------------------- статистика автора
describe('author_stats', () => {
  it('нули для товаров без событий, фильтр since, типы событий', async () => {
    const a = await addAuthor(1, null, null);
    const b = await addAuthor(2, null, null);
    const p1 = await addProduct({ authorId: a });
    const p2 = await addProduct({ authorId: a });
    const other = await addProduct({ authorId: b });
    const ev = async (p: string, type: string, at: number) =>
      rows('insert into events (product_id, user_id, type, at) values ($1, 1, $2, $3)', [p, type, at]);
    for (const [t, at] of [['view', 99], ['view', 100], ['view', 101], ['buy_click', 102], ['share', 103], ['favorite', 104], ['favorite', 105]] as const) await ev(p1, t, at);
    await ev(other, 'view', 200);
    const get = async (author: number, since: number) =>
      Object.fromEntries((await rows('select * from author_stats($1, $2)', [author, since])).map((r) => [r.product_id, r]));
    const s = await get(a, 100);
    expect(Object.keys(s).sort()).toEqual([p1, p2].sort());
    expect(s[p1]).toMatchObject({ views: 2, buy_clicks: 1, favorites: 2, shares: 1 });
    expect(s[p2]).toMatchObject({ views: 0, buy_clicks: 0, favorites: 0, shares: 0 });
    expect((await get(a, 0))[p1].views).toBe(3);
    expect((await get(a, 1000))[p1].views).toBe(0);
    expect(await rows('select * from author_stats($1, 0)', [12345])).toEqual([]);
  });
});

// ---------------------------------------------------------------- продление подписки
describe('extend_author_paid', () => {
  it('max(now, paid, trial) + days; null без автора', async () => {
    const N = 1_000_000;
    const ext = async (u: number, d: number, now: number) => scalar('select extend_author_paid($1, $2, $3)', [u, d, now]);
    expect(await ext(404, 30, N)).toBeNull();
    const a = await addAuthor(1, N + 100 * DAY, null);
    expect(await ext(a, 10, N)).toBe(N + 110 * DAY);
    expect(await scalar('select paid_until from authors where user_id = $1', [a])).toBe(N + 110 * DAY);
    expect(await ext(a, 5, N)).toBe(N + 115 * DAY);
    const b = await addAuthor(2, N - 5 * DAY, N - 1);
    expect(await ext(b, 30, N)).toBe(N + 30 * DAY);
    const c = await addAuthor(3, null, null);
    expect(await ext(c, 1, N)).toBe(N + DAY);
  });
});

// ---------------------------------------------------------------- окна продвижения
type PType = 'top' | 'banner' | 'mailing';
const CALL = 'select * from assign_promotion_window($1, $2, $3, $4, $5, $6)';

/** Промо без окна + занятость из БД (как её видит TS-реализация) + ответ SQL-функции. */
async function assign(type: PType, section: string | null, days: number, slots: number | null, now: number, productSection: string | null) {
  const prod = await addProduct({ sectionId: productSection });
  const promo = await addPromo(prod, type, null, null);
  const occ = (
    await rows(
      `select pr.starts_at, pr.ends_at from promotions pr join products p on p.id = pr.product_id
       where pr.type = $1 and pr.starts_at is not null and pr.id <> $2 and ($1 <> 'top' or p.section_id is not distinct from $3::uuid)`,
      [type, promo, section],
    )
  ).map((r) => ({ startsAt: r.starts_at as number, endsAt: r.ends_at as number }));
  const model = earliestSlot(occ, slots, days, now);
  const res = await rows(CALL, [promo, type, section, days, slots, now]);
  return { promo, model, res };
}
/** Выдать окно и сверить с earliestSlot; возвращает startsAt. */
const win = async (type: PType, section: string | null, days: number, slots: number | null, now: number, productSection: string | null): Promise<number> => {
  const { promo, model, res } = await assign(type, section, days, slots, now, productSection);
  expect(res.length).toBe(1);
  expect(model).not.toBeNull();
  expect(res[0].out_starts).toBe(model);
  expect(res[0].out_ends).toBe(model! + days * DAY);
  expect(await one('select starts_at, ends_at from promotions where id = $1', [promo])).toEqual({ starts_at: res[0].out_starts, ends_at: res[0].out_ends });
  return res[0].out_starts as number;
};

describe('assign_promotion_window (сверка с earliestSlot)', () => {
  const N = 10_000_000;
  const D = 7;
  const span = D * DAY;

  it('слоты top: заполнение и освобождение; уже с окном → нет строки', async () => {
    const S = await addSection();
    expect(await win('top', S, D, 2, N, S)).toBe(N);
    expect(await win('top', S, D, 2, N, S)).toBe(N);
    expect(await win('top', S, D, 2, N, S)).toBe(N + span);
    const { promo, res } = await assign('top', S, D, 2, N, S);
    expect(res.length).toBe(1);
    expect(await rows(CALL, [promo, 'top', S, D, 2, N + 9 * DAY])).toEqual([]);
    expect(await scalar('select starts_at from promotions where id = $1', [promo])).toBe(res[0].out_starts);
  });

  it('top по разделам изолирован, banner глобален', async () => {
    const S1 = await addSection();
    const S2 = await addSection();
    expect(await win('top', S1, D, 1, N, S1)).toBe(N);
    expect(await win('top', S2, D, 1, N, S2)).toBe(N); // другой раздел
    expect(await win('top', null, D, 1, N, null)).toBe(N); // товары без раздела
    expect(await win('top', S1, D, 1, N, S1)).toBe(N + span);
    expect(await win('banner', null, D, 2, N, S1)).toBe(N);
    expect(await win('banner', null, D, 2, N, S2)).toBe(N); // раздел товара не важен
    expect(await win('banner', S1, D, 2, N, null)).toBe(N + span); // раздел в p_section игнорируется для banner
  });

  it('back-to-back, endsAt == now, запланированное на будущее', async () => {
    const S = await addSection();
    expect(await win('top', S, D, 1, N, S)).toBe(N);
    expect(await win('top', S, D, 1, N, S)).toBe(N + span);
    expect(await win('top', S, D, 1, N, S)).toBe(N + 2 * span);
    expect(await win('top', S, D, 1, N + 2 * DAY, S)).toBe(N + 3 * span);

    const S2 = await addSection();
    await addPromo(await addProduct({ sectionId: S2 }), 'top', N - span, N); // закончилось ровно в now
    expect(await win('top', S2, D, 1, N, S2)).toBe(N);

    const S3 = await addSection();
    await addPromo(await addProduct({ sectionId: S3 }), 'top', N + 3 * DAY, N + 10 * DAY);
    expect(await win('top', S3, 2, 1, N, S3)).toBe(N); // короткое влезает до
    const S4 = await addSection();
    await addPromo(await addProduct({ sectionId: S4 }), 'top', N + 3 * DAY, N + 10 * DAY);
    expect(await win('top', S4, D, 1, N, S4)).toBe(N + 10 * DAY); // длинное — после
  });

  it('slots=null → сразу now; days=0 → пустое окно; ошибки не оставляют следов', async () => {
    const S = await addSection();
    await addPromo(await addProduct({ sectionId: S }), 'mailing', N, N + span);
    expect(await win('mailing', null, D, null, N, S)).toBe(N);
    const r = await assign('mailing', null, 0, null, N, S);
    expect(r.res).toEqual([{ out_starts: N, out_ends: N }]);

    const prod = await addProduct({ sectionId: S });
    const promo = await addPromo(prod, 'top', null, null);
    await expect(rows(CALL, [promo, 'top', S, D, 0, N])).rejects.toThrow(/no slots/);
    await expect(rows(CALL, [nextUuid(), 'top', S, D, 2, N])).rejects.toThrow(/not found/);
    expect(await one('select starts_at, ends_at from promotions where id = $1', [promo])).toEqual({ starts_at: null, ends_at: null });
  });

  it('случайные сценарии: SQL = earliestSlot', async () => {
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
    for (let i = 0; i < 40; i++) {
      await db.exec('truncate promotions, products, sections cascade');
      const S = await addSection();
      const Sx = await addSection();
      const type = (['top', 'banner'] as const)[int(0, 1)];
      const slots = int(1, 3);
      const days = int(1, 6);
      const now = N + int(0, 5) * DAY;
      for (let k = int(0, 7); k > 0; k--) {
        const start = now + int(-8, 14) * DAY + int(0, 3) * 3600;
        const end = start + int(1, 9) * DAY;
        await addPromo(await addProduct({ sectionId: [S, Sx][int(0, 1)] }), type, start, end);
      }
      await addPromo(await addProduct({ sectionId: S }), type === 'top' ? 'banner' : 'top', now, now + 30 * DAY); // чужой тип не мешает
      await win(type, type === 'top' ? S : null, days, slots, now, S);
    }
  }, 60_000);
});

// ---------------------------------------------------------------- крон
describe('try_cron_lock', () => {
  const lock = async (now: number, ttl: number) => scalar('select try_cron_lock($1, $2)', [now, ttl]);
  const release = async (token: number) => rows('update cron_lock set locked_until = 0 where id = 1 and locked_until = $1', [token]);

  it('выдаёт токен = locked_until, пока занято — null, по истечении — новый', async () => {
    expect(await lock(1000, 600)).toBe(1600);
    expect(await lock(1001, 600)).toBeNull();
    expect(await lock(1600, 600)).toBeNull(); // граница: locked_until == now ещё занято
    expect(await lock(1601, 600)).toBe(2201);
    expect(await scalar('select locked_until from cron_lock')).toBe(2201);
  });

  it('release только по своему токену', async () => {
    const t1 = (await lock(1000, 600)) as number;
    await release(t1 + 1);
    await release(0);
    expect(await lock(1002, 600)).toBeNull();
    const t2 = (await lock(1601, 600)) as number;
    await release(t1); // устаревший токен не снимает новую аренду
    expect(await lock(1602, 600)).toBeNull();
    await release(t2);
    expect(await lock(1603, 600)).toBe(2203);
  });
});

describe('set_discount_progress (CAS)', () => {
  const run = async (u: object[]) => rows('select set_discount_progress($1::jsonb)', [JSON.stringify(u)]);
  const state = async (id: string) => one('select discount_cursor, discount_pending, price from products where id = $1', [id]);

  it('применяется только при совпадении курсора и цены', async () => {
    const p1 = await addProduct({ price: 100, pending: true });
    const p2 = await addProduct({ price: 200, pending: true, cursor: 5 });
    const p3 = await addProduct({ price: 300, pending: true });
    const p4 = await addProduct({ price: 400, pending: true });
    await run([]);
    await run([
      { product_id: p1, cursor: 50, done: false, expected_cursor: 0, expected_price: 100 },
      { product_id: p2, cursor: 60, done: false, expected_cursor: 0, expected_price: 200 },
      { product_id: p3, cursor: 70, done: false, expected_cursor: 0, expected_price: 999 },
      { product_id: p4, cursor: 0, done: true, expected_cursor: 0, expected_price: 400 },
    ]);
    expect(await state(p1)).toMatchObject({ discount_cursor: 50, discount_pending: true });
    expect(await state(p2)).toMatchObject({ discount_cursor: 5, discount_pending: true });
    expect(await state(p3)).toMatchObject({ discount_cursor: 0, discount_pending: true });
    expect(await state(p4)).toMatchObject({ discount_cursor: 0, discount_pending: false });
    await run([{ product_id: p1, cursor: 0, done: true, expected_cursor: 49, expected_price: 100 }]);
    expect(await state(p1)).toMatchObject({ discount_pending: true });
    await run([{ product_id: p1, cursor: 0, done: true, expected_cursor: 50, expected_price: 100 }]);
    expect(await state(p1)).toMatchObject({ discount_cursor: 0, discount_pending: false });
  });

  it('без expected_* запись не применяется (безопасный отказ)', async () => {
    const p = await addProduct({ price: 100, pending: true });
    await run([{ product_id: p, cursor: 9, done: false }]);
    expect(await state(p)).toMatchObject({ discount_cursor: 0, discount_pending: true });
  });
});

describe('authors_to_remind / authors_to_expire / mark_author_notices', () => {
  it('отбор, порядок, отметки (только присланные поля), сдвиг срока', async () => {
    const N = 100_000;
    const r1 = await addAuthor(1, N + 100, null);
    await addAuthor(2, null, N + 500); // слишком далеко
    const r3 = await addAuthor(3, N - 100, null);
    const r4 = await addAuthor(4, N - 100, N - 50);
    await addAuthor(5, null, null);
    const ids = async (sql: string, p: unknown[]) => (await rows(sql, p)).map((r) => r.user_id);
    const remind = () => ids('select user_id from authors_to_remind($1, $2, 100)', [N, N + 200]);
    const expire = () => ids('select user_id from authors_to_expire($1, 100)', [N]);
    expect(await remind()).toEqual([r1]);
    expect(await expire()).toEqual([r3, r4]);
    expect((await rows('select * from authors_to_expire($1, 1)', [N])).length).toBe(1);
    const mark = (m: object[]) => rows('select mark_author_notices($1::jsonb)', [JSON.stringify(m)]);
    await mark([{ user_id: r1, reminded_for: N + 1 }, { user_id: r4, expired_notified_for: N - 100 }]); // не равны сроку
    expect(await remind()).toEqual([r1]);
    expect(await expire()).toEqual([r3, r4]);
    await mark([{ user_id: r1, reminded_for: N + 100 }, { user_id: r3, expired_notified_for: N - 100 }, { user_id: r4, expired_notified_for: N - 50 }]);
    expect(await remind()).toEqual([]);
    expect(await expire()).toEqual([]);
    expect(await one('select reminded_for, expired_notified_for from authors where user_id = $1', [r1])).toEqual({ reminded_for: N + 100, expired_notified_for: null });
    await mark([{ user_id: r1, expired_notified_for: 7 }]); // reminded_for не тронут
    expect(await one('select reminded_for, expired_notified_for from authors where user_id = $1', [r1])).toEqual({ reminded_for: N + 100, expired_notified_for: 7 });
    await mark([]);
    await rows('select extend_author_paid($1, 30, $2)', [r3, N]); // продлён → срок вырос, не истёк
    expect(await expire()).toEqual([]);
  });
});

// ---------------------------------------------------------------- админка и рассылки
describe('broadcast_recipients / broadcast_count', () => {
  it('сегменты, курсор, лимит, без blocked', async () => {
    const plain = await addUser(1);
    await addUser(2, { blocked: true });
    const author = await addAuthor(3, null, null);
    const buyer = await addUser(4);
    const pending = await addUser(5);
    const both = await addAuthor(6, null, null);
    await addAuthor(7, null, null);
    await rows('update users set bot_blocked = true where id = 7');
    const prod = nextUuid();
    await addPayment(buyer, 'purchase', prod, 10, 'paid', 1);
    await addPayment(both, 'purchase', prod, 10, 'paid', 1);
    await addPayment(pending, 'purchase', prod, 10, 'pending');
    await addPayment(plain, 'subscription', 'sub', 10, 'paid', 1);
    const rec = async (seg: string, after: number, limit: number) => (await rows('select user_id from broadcast_recipients($1, $2, $3)', [seg, after, limit])).map((r) => r.user_id);
    expect(await rec('all', 0, 100)).toEqual([plain, author, buyer, pending, both]);
    expect(await rec('authors', 0, 100)).toEqual([author, both]);
    expect(await rec('buyers', 0, 100)).toEqual([buyer, both]);
    expect(await rec('all', 0, 2)).toEqual([plain, author]);
    expect(await rec('all', author, 2)).toEqual([buyer, pending]);
    expect(await rec('all', both, 10)).toEqual([]);
    expect(await rec('nope', 0, 10)).toEqual([]);
    expect([await scalar("select broadcast_count('all')"), await scalar("select broadcast_count('authors')"), await scalar("select broadcast_count('buyers')")]).toEqual([5, 2, 2]);
  });
});

describe('promo_link_stats / admin_summary', () => {
  it('promo_link_stats: пользователи, авторы, оплаченные покупки и выручка по коду', async () => {
    await rows("insert into promo_links (code, label, trial_days, created_at) values ('ads', 'L', 14, 1), ('empty', '', 0, 2)");
    const a = await addAuthor(1, null, null, { source: 'ads' });
    const b = await addUser(2, { source: 'ads' });
    await addUser(3, { source: 'ads' });
    await addUser(4, { source: 'other' });
    await addPayment(a, 'purchase', 'p1', 300, 'paid', 5);
    await addPayment(b, 'purchase', 'p1', 300, 'paid', 5);
    await addPayment(b, 'purchase', 'p2', 1000, 'pending');
    await addPayment(a, 'subscription', 'sub', 500, 'paid', 5);
    await addPayment(4, 'purchase', 'p1', 111, 'paid', 5);
    await addPayment(b, 'promotion', 'p1', 700, 'paid', 5);
    await addPayment(b, 'service', 'svc', 200, 'paid', 5);
    await addPayment(a, 'subscription', 'sub', 9000, 'pending');
    await addPayment(4, 'subscription', 'sub', 222, 'paid', 5);
    const st = Object.fromEntries((await rows('select * from promo_link_stats()')).map((r) => [r.code, r]));
    expect(st.ads).toMatchObject({ users: 3, authors: 1, purchases: 2, revenue_purchases: 600, revenue_authors: 1400 });
    expect(st.empty).toMatchObject({ users: 0, authors: 0, purchases: 0, revenue_purchases: 0, revenue_authors: 0 });
    expect(Object.keys(st).sort()).toEqual(['ads', 'empty']);
    expect(Object.keys(st.ads)).not.toContain('revenue');
  });

  it('admin_summary: выручка по видам, топ продаж, новые пользователи и авторы', async () => {
    const SINCE = 1000;
    await addUser(1, { createdAt: SINCE });
    await addUser(2, { createdAt: SINCE - 1 });
    await addAuthor(3, null, null, { createdAt: SINCE + 5 });
    await addAuthor(4, null, null, { createdAt: SINCE - 5 });
    const pay = (kind: string, ref: string, amount: number, status: 'paid' | 'pending', at: number | null) => addPayment(1, kind, ref, amount, status, at);
    await pay('purchase', 'A', 300, 'paid', SINCE);
    await pay('purchase', 'A', 300, 'paid', SINCE + 1);
    await pay('purchase', 'B', 1000, 'paid', SINCE + 2);
    await pay('purchase', 'B', 9999, 'paid', SINCE - 1); // раньше периода
    await pay('purchase', 'B', 5000, 'pending', null);
    await pay('subscription', 'sub', 500, 'paid', SINCE + 3);
    await pay('promotion', 'A', 700, 'paid', SINCE + 4);
    await pay('service', 's', 200, 'paid', SINCE + 5);
    const s = (await scalar('select admin_summary($1)', [SINCE])) as Row;
    expect(s.revenue).toEqual({ purchase: 1600, subscription: 500, promotion: 700, service: 200 });
    expect(s.sales).toEqual([{ product_id: 'B', count: 1, sum: 1000 }, { product_id: 'A', count: 2, sum: 600 }]);
    expect(s.new_users).toBe(1); // users.created_at: addAuthor создаёт users с createdAt 0
    expect(s.new_authors).toBe(1);
    expect(await scalar('select admin_summary($1)', [10 ** 9])).toEqual({ revenue: {}, sales: [], new_users: 0, new_authors: 0 });
  });

  it('admin_summary: топ-50 продаж', async () => {
    await addUser(1);
    for (let i = 1; i <= 55; i++) await addPayment(1, 'purchase', `P${i}`, i, 'paid', 10);
    const s = (await scalar('select admin_summary(0)')) as Row;
    expect(s.sales.length).toBe(50);
    expect(s.sales[0]).toEqual({ product_id: 'P55', count: 1, sum: 55 });
  });
});

describe('платёж без пользователя (оплата на сайте)', () => {
  it('не попадает в получателей рассылки, но входит в выручку', async () => {
    await addUser(1);
    await rows("insert into payments (id, user_id, kind, ref_id, amount, status, paid_at) values ($1, null, 'purchase', $2, 300, 'paid', 5)", [nextUuid(), nextUuid()]);
    expect((await rows("select user_id from broadcast_recipients('buyers', 0, 10)")).length).toBe(0);
    expect(await scalar("select broadcast_count('buyers')")).toBe(0);
    const s = (await scalar('select admin_summary(0)')) as Row;
    expect(s.revenue).toEqual({ purchase: 300 });
  });
});

describe('hit_rate', () => {
  it('окно фиксированное: max попыток, новое окно открывает снова, старые строки уходят', async () => {
    const hit = async (k: string, now: number) => scalar('select hit_rate($1, 60, 2, $2)', [k, now]);
    expect([await hit('a', 1000), await hit('a', 1001), await hit('a', 1059)]).toEqual([true, true, false]);
    expect(await hit('a', 1060)).toBe(true);
    await hit('old', 1000);
    await hit('b', 1000 + 86400 + 1);
    expect(await rows("select key from rate_limits where key = 'old'")).toEqual([]);
  });
});

// ---------------------------------------------------------------- права
describe('права доступа', () => {
  it('anon и authenticated: нет execute на функциях и привилегий на таблицах; service_role — есть', async () => {
    const fns = await rows("select oid, oid::regprocedure::text as sig from pg_proc where pronamespace = 'public'::regnamespace");
    expect(fns.length).toBe(15);
    for (const f of fns) {
      for (const role of ['anon', 'authenticated']) {
        expect(await scalar('select has_function_privilege($1, $2::oid, $3)', [role, f.oid, 'execute']), `${role} execute ${f.sig}`).toBe(false);
      }
      expect(await scalar('select has_function_privilege($1, $2::oid, $3)', ['service_role', f.oid, 'execute']), `service_role execute ${f.sig}`).toBe(true);
    }
    const tables = (await rows("select tablename from pg_tables where schemaname = 'public'")).map((r) => r.tablename as string);
    expect(tables.length).toBe(18);
    for (const t of tables) {
      for (const role of ['anon', 'authenticated']) {
        for (const priv of ['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) {
          expect(await scalar('select has_table_privilege($1, $2, $3)', [role, `public.${t}`, priv]), `${role} ${priv} ${t}`).toBe(false);
        }
      }
      for (const priv of ['select', 'insert', 'update', 'delete']) {
        expect(await scalar('select has_table_privilege($1, $2, $3)', ['service_role', `public.${t}`, priv]), `service_role ${priv} ${t}`).toBe(true);
      }
      expect(await scalar('select relrowsecurity from pg_class where oid = $1::regclass', [`public.${t}`]), `RLS ${t}`).toBe(true);
    }
    for (const role of ['anon', 'authenticated']) {
      expect(await scalar("select has_sequence_privilege($1, 'public.events_id_seq', 'usage')", [role])).toBe(false);
    }
    expect(await scalar("select has_sequence_privilege('service_role', 'public.events_id_seq', 'usage')")).toBe(true);
  });

  it('таблица из будущей миграции не открывается anon и authenticated, service_role её видит', async () => {
    await db.exec('create table future_table (id bigint generated always as identity primary key)');
    try {
      for (const role of ['anon', 'authenticated']) {
        expect(await scalar("select has_table_privilege($1, 'public.future_table', 'select')", [role])).toBe(false);
        expect(await scalar("select has_sequence_privilege($1, 'public.future_table_id_seq', 'usage')", [role])).toBe(false);
      }
      expect(await scalar("select has_table_privilege('service_role', 'public.future_table', 'select')")).toBe(true);
    } finally {
      await db.exec('drop table future_table');
    }
  });

  it('реальный SET ROLE: anon/authenticated получают отказ, service_role работает (bypassrls)', async () => {
    const prod = await addProduct({});
    try {
      await db.exec('set role anon');
      await expect(rows('select * from products')).rejects.toThrow(/permission denied/);
      await expect(rows('select * from visible_products(0)')).rejects.toThrow(/permission denied/);
      await expect(rows('select * from promo_link_stats()')).rejects.toThrow(/permission denied/);
      await expect(rows('select try_cron_lock(1, 1)')).rejects.toThrow(/permission denied/);
      await db.exec('reset role');
      await db.exec('set role authenticated');
      await expect(rows('select * from admin_summary(0)')).rejects.toThrow(/permission denied/);
      await expect(rows('select * from promo_link_stats()')).rejects.toThrow(/permission denied/);
      await db.exec('reset role');
      await db.exec('set role service_role');
      expect((await rows('select * from visible_products(0)')).length).toBe(1);
      expect(await scalar('select try_cron_lock(1, 1)')).toBe(2);
      expect((await rows('select * from promo_link_stats()')).length).toBe(0);
      expect(await scalar('select admin_summary(0)')).toMatchObject({ new_users: 0 });
      expect(await scalar('select extend_author_paid(1, 1, 1)')).toBeNull();
      await rows('select set_discount_progress($1::jsonb)', ['[]']);
      await rows("insert into events (product_id, user_id, type, at) values ($1, 1, 'view', 1)", [prod]); // права на sequence
      const promo = nextUuid();
      await rows("insert into promotions (id, product_id, type) values ($1, $2, 'banner')", [promo, prod]);
      expect((await rows(CALL, [promo, 'banner', null, 7, 3, 100])).length).toBe(1); // plpgsql + advisory lock
    } finally {
      await db.exec('reset role');
    }
  });
});
