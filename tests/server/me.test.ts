import { makeHandler } from '../../server/handler';
import { MemoryRepo } from '../../server/repo.memory';
import { FakeBot, FakeMailer, signInitData } from '../helpers';

const TOKEN = '123:abc';
const NOW = 1_700_000_000;
const PID = '3f2b8c1e-5d4a-4e6b-9c7d-0a1b2c3d4e5f';

function setup(adminIds: number[] = []) {
  const repo = new MemoryRepo();
  const handle = makeHandler({
    repo,
    bot: new FakeBot(),
    botToken: TOKEN,
    now: () => NOW,
    adminIds,
    prodamus: { shopUrl: '', secret: '' },
    appLink: 'https://t.me/b/a',
    botWebhookSecret: 's',
    siteUrl: null,
    linkSecret: 'ls', mailer: new FakeMailer(),
    salesOpen: true, sellerInfo: '',
  });
  const me = async (id: number, extra: Record<string, string> = {}, init?: string) =>
    handle(
      new Request('http://x/api/me', {
        headers: { 'x-init-data': init ?? (await signInitData(TOKEN, { id, first_name: 'U' + id }, NOW, extra)) },
      }),
    );
  return { repo, handle, me };
}

test('первый вход с r_reels1 → source=reels1; второй с r_other не меняет', async () => {
  const { repo, me } = setup();
  const r = await me(1, { start_param: 'r_reels1' });
  expect(r.status).toBe(200);
  expect(await r.json()).toEqual({ id: 1, name: 'U1', isAdmin: false, author: null, startProduct: null, appLink: 'https://t.me/b/a' });
  expect((await repo.getUser(1))?.source).toBe('reels1');
  await me(1, { start_param: 'r_other' });
  expect((await repo.getUser(1))?.source).toBe('reels1');
});

test('p_<uuid> → startProduct, source=null', async () => {
  const { repo, me } = setup();
  const body = await (await me(2, { start_param: `p_${PID}` })).json();
  expect(body.startProduct).toBe(PID);
  expect((await repo.getUser(2))?.source).toBeNull();
});

test('невалидный start_param игнорируется', async () => {
  const { repo, me } = setup();
  for (const [i, sp] of ['p_not-a-uuid', 'r_X', 'r_a', `r_${'a'.repeat(33)}`, 'zzz'].entries()) {
    const body = await (await me(10 + i, { start_param: sp })).json();
    expect(body.startProduct).toBeNull();
    expect((await repo.getUser(10 + i))?.source).toBeNull();
  }
});

test('isAdmin по adminIds', async () => {
  const { me } = setup([5]);
  expect((await (await me(5)).json()).isAdmin).toBe(true);
  expect((await (await me(6)).json()).isAdmin).toBe(false);
});

test('author возвращается без служебных курсоров', async () => {
  const { repo, me } = setup();
  await repo.upsertAuthor({
    userId: 7, displayName: 'Автор', avatarUrl: null, contactUrl: 'https://t.me/x',
    trialUntil: NOW + 100, paidUntil: null, remindedFor: 5, expiredNotifiedFor: 6,
  });
  const body = await (await me(7)).json();
  expect(body.author).toEqual({
    userId: 7, displayName: 'Автор', avatarUrl: null, contactUrl: 'https://t.me/x', trialUntil: NOW + 100, paidUntil: null,
  });
});

test('невалидный и просроченный initData → 401', async () => {
  const { me } = setup();
  for (const init of ['garbage', await signInitData(TOKEN, { id: 1, first_name: 'a' }, NOW - 86401), await signInitData('x:y', { id: 1, first_name: 'a' }, NOW)]) {
    const r = await me(1, {}, init);
    expect(r.status).toBe(401);
    expect(await r.json()).toEqual({ error: 'Нет авторизации' });
  }
});
