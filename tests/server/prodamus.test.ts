import fixture from '../fixtures/prodamus-webhook.json';
import { canonicalJson, parseBracketForm, paymentLink, signProdamus, verifyProdamus } from '../../server/prodamus';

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

const cfg = { shopUrl: 'https://shop.payform.ru/', secret: 'link_secret' };

test('paymentLink: order_id, цена, URL-кодированное название', async () => {
  const url = await paymentLink(cfg, { orderId: 'abc-123', title: 'Шаблон & кейс 100%', price: 490 });
  expect(url.startsWith('https://shop.payform.ru/?')).toBe(true);
  const q = new URL(url).searchParams;
  expect(q.get('do')).toBe('pay');
  expect(q.get('order_id')).toBe('abc-123');
  expect(q.get('products[0][name]')).toBe('Шаблон & кейс 100%');
  expect(q.get('products[0][price]')).toBe('490');
  expect(q.get('products[0][quantity]')).toBe('1');
  expect(url).toContain(encodeURIComponent('Шаблон & кейс 100%'));
  expect(await paymentLink({ ...cfg, shopUrl: 'https://s.ru/?a=1' }, { orderId: 'o', title: 't', price: 1 })).toContain('?a=1&do=pay');
});

test('paymentLink: signature = подпись вложенных данных из query; меняется с ценой', async () => {
  const sigOf = async (price: number) => {
    const q = new URL(await paymentLink(cfg, { orderId: 'o/1', title: 'A/B', price })).searchParams;
    const signature = q.get('signature')!;
    q.delete('signature');
    return { signature, nested: parseBracketForm(q) };
  };
  const a = await sigOf(490);
  expect(a.signature).toBe(await signProdamus(a.nested, cfg.secret));
  expect(await verifyProdamus(a.nested, a.signature, cfg.secret)).toBe(true);
  const b = await sigOf(491);
  expect(b.signature).not.toBe(a.signature);
});

test('paymentLink с urlSuccess и urlReturn: подпись сходится по данным вместе с ними, без них полей нет', async () => {
  const urlSuccess = 'https://polka.test/paid?c=c_abc';
  const urlReturn = 'https://polka.test/p/1';
  const q = new URL(await paymentLink(cfg, { orderId: 'o/1', title: 'A/B', price: 490, urlSuccess, urlReturn })).searchParams;
  expect(q.get('urlSuccess')).toBe(urlSuccess);
  expect(q.get('urlReturn')).toBe(urlReturn);
  const signature = q.get('signature')!;
  q.delete('signature');
  expect(signature).toBe(
    await signProdamus({ do: 'pay', order_id: 'o/1', products: [{ name: 'A/B', price: '490', quantity: '1' }], urlSuccess, urlReturn }, cfg.secret),
  );
  expect(await verifyProdamus(parseBracketForm(q), signature, cfg.secret)).toBe(true);
  // подмена адреса возврата ломает подпись
  q.set('urlSuccess', 'https://evil.test/');
  expect(await verifyProdamus(parseBracketForm(q), signature, cfg.secret)).toBe(false);
  const plain = new URL(await paymentLink(cfg, { orderId: 'o', title: 't', price: 1 })).searchParams;
  expect(plain.has('urlSuccess')).toBe(false);
  expect(plain.has('urlReturn')).toBe(false);
});

test('"/" и юникод в значениях: экранирование зафиксировано независимо посчитанной подписью', async () => {
  const f = { url: 'https://a.ru/b', name: 'Ёж/кот', products: [{ name: 'x/y' }] };
  expect(canonicalJson(f)).toBe('{"name":"Ёж\\/кот","products":[{"name":"x\\/y"}],"url":"https:\\/\\/a.ru\\/b"}');
  // посчитано node:crypto: HMAC-SHA256('k', canonical)
  expect(await signProdamus(f, 'k')).toBe('e0fa2fe89bb555e7d1b2d2860a8ec5895ab8b3140a9d11ea4b9151387f1854a0');
});
