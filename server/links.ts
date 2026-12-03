// Подписанные ссылки: код привязки платежа к Telegram и метка пользователя в ссылке на сайт.
// Только Web Crypto: Worker работает без nodejs_compat.
import { equal, hmac } from './auth';

const enc = new TextEncoder();
const USER_TAG_TTL_SEC = 3600;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CLAIM = /^c_([0-9a-f]{32})([A-Za-z0-9_-]{22})$/;
const DECIMAL = /^[1-9][0-9]*$/;

/** Подпись: первые 16 байт HMAC-SHA256 в base64url. Назначение в начале строки разводит виды ссылок. */
async function sign(secret: string, purpose: string, value: string): Promise<string> {
  if (!secret) throw new Error('Пустой секрет подписи');
  const mac = (await hmac(enc.encode(secret), `${purpose}:${value}`)).subarray(0, 16);
  return btoa(String.fromCharCode(...mac)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Сравнение за постоянное время с точной строкой подписи: вторая запись той же подписи не пройдёт. */
async function verify(secret: string, purpose: string, value: string, given: string): Promise<boolean> {
  return equal(enc.encode(await sign(secret, purpose, value)), enc.encode(given));
}

/** Код для /start: 'c_' + id платежа (32 hex) + подпись (22 символа) = 56 символов, лимит Telegram 64. */
export async function claimCode(secret: string, paymentId: string): Promise<string> {
  if (!UUID.test(paymentId)) throw new Error('Id платежа должен быть UUID в нижнем регистре');
  return `c_${paymentId.replace(/-/g, '')}${await sign(secret, 'claim', paymentId)}`;
}

/** Id платежа из кода привязки или null, если код не наш, подделан или записан неканонично. */
export async function parseClaim(secret: string, code: string): Promise<string | null> {
  const m = CLAIM.exec(code);
  if (!m) {
    if (!secret) throw new Error('Пустой секрет подписи');
    return null;
  }
  const h = m[1];
  const id = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  return (await verify(secret, 'claim', id, m[2])) ? id : null;
}

/** Метка '<id>.<срок>.<подпись>' для ссылки на сайт; живёт час, время в unix-секундах. */
export async function userTag(secret: string, userId: number, now: number): Promise<string> {
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new Error('Id пользователя должен быть положительным целым');
  const exp = now + USER_TAG_TTL_SEC;
  return `${userId}.${exp}.${await sign(secret, 'user', `${userId}.${exp}`)}`;
}

/** Id пользователя из метки или null, если метка подделана, просрочена или записана неканонично. */
export async function parseUserTag(secret: string, tag: string, now: number): Promise<number | null> {
  const p = tag.split('.');
  if (p.length !== 3 || !DECIMAL.test(p[0]) || !DECIMAL.test(p[1])) {
    if (!secret) throw new Error('Пустой секрет подписи');
    return null;
  }
  const id = Number(p[0]);
  const exp = Number(p[1]);
  if (!Number.isSafeInteger(id) || !Number.isSafeInteger(exp)) return null;
  if (!(await verify(secret, 'user', `${p[0]}.${p[1]}`, p[2]))) return null;
  return now <= exp ? id : null;
}

/** Отпечаток почты без регистра и пробелов по краям: сама почта нигде не хранится. */
export function emailHash(secret: string, email: string): Promise<string> {
  return sign(secret, 'email', email.trim().toLowerCase());
}

/** Отпечаток IP для лимитов запросов: сам адрес нигде не хранится. */
export function ipHash(secret: string, ip: string): Promise<string> {
  return sign(secret, 'ip', ip);
}

/** Ссылка https://t.me/<бот>?start=<код>; имя бота берётся из appLink вида https://t.me/<бот>/<app>. */
export function botStartUrl(appLink: string, code: string): string {
  const m = /^https:\/\/t\.me\/([A-Za-z0-9_]+)/.exec(appLink);
  if (!m) throw new Error('В appLink нет имени бота');
  return `https://t.me/${m[1]}?start=${code}`;
}
