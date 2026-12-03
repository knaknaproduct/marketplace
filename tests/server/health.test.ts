import { FakeBot, FakeMailer } from '../helpers';
import { makeHandler } from '../../server/handler';
import { MemoryRepo } from '../../server/repo.memory';

const deps = {
  repo: new MemoryRepo(),
  bot: new FakeBot(),
  botToken: 't',
  now: () => 0,
  adminIds: [],
  prodamus: { shopUrl: '', secret: '' },
  appLink: 'https://t.me/b/a',
  botWebhookSecret: 's',
  siteUrl: null,
  linkSecret: 'ls', mailer: new FakeMailer(),
  salesOpen: true, sellerInfo: '',
};
const handle = makeHandler(deps);

test('GET /api/health без x-init-data → 200 { ok: true }', async () => {
  const res = await handle(new Request('http://x/api/health'));
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true, repo: 'memory' });
});

test('health показывает тип базы из deps.repoKind', async () => {
  const h = makeHandler({ ...deps, repoKind: 'supabase' });
  expect(await (await h(new Request('http://x/api/health'))).json()).toEqual({ ok: true, repo: 'supabase' });
});

test('GET /api/me без x-init-data → 401', async () => {
  const res = await handle(new Request('http://x/api/me'));
  expect(res.status).toBe(401);
  expect(await res.json()).toEqual({ error: 'Нет авторизации' });
});

// /api/cron публичен для initData, но закрыт x-cron-secret (см. cron.test.ts).
test('публичные пути не требуют авторизации', async () => {
  for (const p of ['img/a', 'pay/webhook', 'bot/webhook']) {
    const res = await handle(new Request(`http://x/api/${p}`));
    expect(res.status).not.toBe(401);
  }
});
