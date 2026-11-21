import { verifyInitData } from '../../server/auth';
import { signInitData } from '../helpers';

const TOKEN = '123:abc';
const NOW = 1_700_000_000;
const user = { id: 42, first_name: 'Аня', username: 'anya' };

test('верная подпись → пользователь', async () => {
  const d = await signInitData(TOKEN, user, NOW - 10);
  expect(await verifyInitData(d, TOKEN, NOW)).toEqual({ id: 42, first_name: 'Аня', username: 'anya' });
});

test('пустой BOT_TOKEN → null (иначе initData подделывает кто угодно, в т.ч. админ)', async () => {
  const forged = await signInitData('', user, NOW);
  expect(await verifyInitData(forged, '', NOW)).toBeNull();
});

test('чужой токен → null', async () => {
  const d = await signInitData('other:token', user, NOW);
  expect(await verifyInitData(d, TOKEN, NOW)).toBeNull();
});

test('просрочка: 86400 с ок, 86401 с → null', async () => {
  const d = await signInitData(TOKEN, user, NOW - 86400);
  expect(await verifyInitData(d, TOKEN, NOW)).not.toBeNull();
  const old = await signInitData(TOKEN, user, NOW - 86401);
  expect(await verifyInitData(old, TOKEN, NOW)).toBeNull();
});

test('мусор → null, без исключений', async () => {
  for (const g of ['', 'hash=zz', 'a=b&hash=00', 'user=%E0%A4%A&hash=1']) {
    expect(await verifyInitData(g, TOKEN, NOW)).toBeNull();
  }
});

test('подмена данных при верном хэше → null', async () => {
  const d = await signInitData(TOKEN, user, NOW);
  const p = new URLSearchParams(d);
  p.set('user', JSON.stringify({ ...user, id: 1 }));
  expect(await verifyInitData(p.toString(), TOKEN, NOW)).toBeNull();
});

test('start_param → startParam', async () => {
  const d = await signInitData(TOKEN, user, NOW, { start_param: 'r_reels1' });
  expect(await verifyInitData(d, TOKEN, NOW)).toMatchObject({ id: 42, startParam: 'r_reels1' });
});
