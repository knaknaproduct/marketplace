import { botStartUrl, claimCode, emailHash, ipHash, parseClaim, parseUserTag, userTag } from '../../server/links';

const S = 'secret';
const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const NOW = 1_800_000_000;

test('код привязки: 56 символов, алфавит Telegram, туда и обратно', async () => {
  const c = await claimCode(S, ID);
  expect(c).toMatch(/^c_[A-Za-z0-9_-]{54}$/);
  expect(c).toHaveLength(56);
  expect(await parseClaim(S, c)).toBe(ID);
});

test('подделка, чужой секрет, мусор → null', async () => {
  const c = await claimCode(S, ID);
  expect(await parseClaim('other', c)).toBeNull();
  expect(await parseClaim(S, 'c_' + '0'.repeat(32) + c.slice(34))).toBeNull();
  for (const bad of ['', 'c_', 'r_code', c + 'x', c.slice(0, -1)]) expect(await parseClaim(S, bad)).toBeNull();
});

test('код привязки: только каноничная запись (верхний регистр id отвергается)', async () => {
  const c = await claimCode(S, ID);
  expect(await parseClaim(S, 'c_' + c.slice(2, 34).toUpperCase() + c.slice(34))).toBeNull();
});

test('код привязки: подпись принимается лишь в той записи, что выдана подписью', async () => {
  const c = await claimCode(S, ID);
  // последний символ base64url несёт только 4 значащих бита: соседние значения дали бы вторую запись той же подписи
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const last = alphabet.indexOf(c.slice(-1));
  const twin = alphabet[last ^ 1];
  expect(await parseClaim(S, c.slice(0, -1) + twin)).toBeNull();
});

test('код привязки: чужой вид подписи не подходит, неканоничный id платежа — ошибка', async () => {
  await expect(claimCode(S, ID.toUpperCase())).rejects.toThrow();
  await expect(claimCode(S, 'not-a-uuid')).rejects.toThrow();
  const t = await userTag(S, 42, NOW);
  expect(await parseClaim(S, t)).toBeNull();
});

test('метка пользователя: живёт час, не подделывается', async () => {
  const t = await userTag(S, 42, NOW);
  expect(await parseUserTag(S, t, NOW + 3600)).toBe(42);
  expect(await parseUserTag(S, t, NOW + 3601)).toBeNull();
  expect(await parseUserTag('other', t, NOW)).toBeNull();
  expect(await parseUserTag(S, t.replace(/^[^.]+/, '43'), NOW)).toBeNull();
});

test('метка пользователя: срок подделать нельзя, формат строгий', async () => {
  const t = await userTag(S, 42, NOW);
  const [id, exp, sig] = t.split('.');
  expect(exp).toBe(String(NOW + 3600));
  expect(await parseUserTag(S, `${id}.${NOW + 999_999}.${sig}`, NOW)).toBeNull();
  for (const bad of ['', '42', '42.1', `${id}.${exp}`, `${t}.x`, `0${id}.${exp}.${sig}`, `${id}.0${exp}.${sig}`, `+${id}.${exp}.${sig}`])
    expect(await parseUserTag(S, bad, NOW)).toBeNull();
  expect(await parseUserTag(S, t.slice(0, -1) + (t.endsWith('A') ? 'B' : 'A'), NOW)).toBeNull();
});

test('метка пользователя: id только положительное целое', async () => {
  for (const bad of [0, -1, 1.5, NaN, Number.MAX_SAFE_INTEGER + 1]) await expect(userTag(S, bad, NOW)).rejects.toThrow();
  expect(await parseUserTag(S, await userTag(S, Number.MAX_SAFE_INTEGER, NOW), NOW)).toBe(Number.MAX_SAFE_INTEGER);
});

test('отпечаток почты не зависит от регистра и пробелов', async () => {
  expect(await emailHash(S, ' Anna@Mail.RU ')).toBe(await emailHash(S, 'anna@mail.ru'));
  expect(await emailHash(S, 'anna@mail.ru')).not.toContain('anna');
});

test('отпечатки разных видов и секретов не совпадают', async () => {
  const e = await emailHash(S, 'a');
  expect(await ipHash(S, 'a')).not.toBe(e);
  expect(await emailHash('other', 'a')).not.toBe(e);
  expect(await ipHash(S, '1.2.3.4')).toBe(await ipHash(S, '1.2.3.4'));
});

test('ссылка на бота берёт его имя из appLink', () => {
  expect(botStartUrl('https://t.me/polka_bot/app', 'c_x')).toBe('https://t.me/polka_bot?start=c_x');
  expect(() => botStartUrl('', 'c_x')).toThrow();
  expect(() => botStartUrl('https://example.com/polka_bot', 'c_x')).toThrow();
});

test('пустой секрет — ошибка', async () => {
  await expect(claimCode('', ID)).rejects.toThrow();
  await expect(parseClaim('', 'c_x')).rejects.toThrow();
  await expect(userTag('', 1, NOW)).rejects.toThrow();
  await expect(emailHash('', 'a')).rejects.toThrow();
});
