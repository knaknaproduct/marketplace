import fixture from '../fixtures/prodamus-webhook.json';
import { canonicalJson, parseBracketForm, paymentLink, verifyProdamus } from '../../server/prodamus';

const { data, sign, secret } = fixture;

test('фикстура (данные из доков + независимо посчитанная подпись) проходит', async () => {
  expect(await verifyProdamus(data, sign, secret)).toBe(true);
  expect(canonicalJson(data)).toBe(fixture.canonical);
});

test('изменённое поле → false; чужой секрет → false; пустая подпись/секрет → false', async () => {
  expect(await verifyProdamus({ ...data, sum: '1.00' }, sign, secret)).toBe(false);
  expect(await verifyProdamus({ ...data, products: [{ ...data.products[0], price: '1.00' }] }, sign, secret)).toBe(false);
  expect(await verifyProdamus(data, sign, secret + 'x')).toBe(false);
  expect(await verifyProdamus(data, '', secret)).toBe(false);
  expect(await verifyProdamus(data, 'zz' + sign.slice(2), secret)).toBe(false);
  expect(await verifyProdamus(data, sign.slice(0, 62), secret)).toBe(false);
  expect(await verifyProdamus(data, sign, '')).toBe(false);
});

test('подпись в верхнем регистре → true', async () => {
  expect(await verifyProdamus(data, sign.toUpperCase(), secret)).toBe(true);
});

test('порядок ключей и типы значений не важны (всё приводится к строкам)', async () => {
  const { order_id: _o, ...rest } = data;
  const reordered: Record<string, unknown> = { ...rest, order_id: 1 };
  expect(await verifyProdamus(reordered, sign, secret)).toBe(true);
});

test('каноническая строка: ключи вглубь, "/" экранируется, юникод как есть, как в PHP json_encode', () => {
  expect(canonicalJson({ b: 'Ё/x', a: { z: 1, y: ['q"\\', null, true, false] } })).toBe(
    '{"a":{"y":["q\\"\\\\","","1",""],"z":"1"},"b":"Ё\\/x"}',
  );
  expect(canonicalJson({ a: 'x\ny\u0001 ' })).toBe('{"a":"x\\ny\\u0001\\u2028"}');
});

test('parseBracketForm строит вложенную структуру как PHP $_POST', () => {
  const p = parseBracketForm(
    new URLSearchParams('products[0][name]=A&products[0][price]=1.00&products[1][name]=B&x[]=1&x[]=2&order_num=o'),
  );
  // структура как у PHP: списки — это массивы с ключами 0..n-1, что и канонизируется в JSON-массивы
  expect(canonicalJson(p)).toBe('{"order_num":"o","products":[{"name":"A","price":"1.00"},{"name":"B"}],"x":["1","2"]}');
  expect(parseBracketForm(new URLSearchParams('__proto__[polluted]=1'))).not.toHaveProperty('polluted');
  expect(({} as Record<string, unknown>).polluted).toBeUndefined();
});

test('paymentLink содержит order_id, цену и URL-кодированное название', () => {
  const url = paymentLink('https://shop.payform.ru/', { orderId: 'abc-123', title: 'Шаблон & кейс 100%', price: 490 });
  expect(url.startsWith('https://shop.payform.ru/?')).toBe(true);
  const q = new URL(url).searchParams;
  expect(q.get('do')).toBe('pay');
  expect(q.get('order_id')).toBe('abc-123');
  expect(q.get('products[0][name]')).toBe('Шаблон & кейс 100%');
  expect(q.get('products[0][price]')).toBe('490');
  expect(q.get('products[0][quantity]')).toBe('1');
  expect(url).toContain(encodeURIComponent('Шаблон & кейс 100%'));
  expect(paymentLink('https://s.ru/?a=1', { orderId: 'o', title: 't', price: 1 })).toContain('?a=1&do=pay');
});
