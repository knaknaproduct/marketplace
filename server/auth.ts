// Проверка initData Telegram Mini App. Только Web Crypto: Worker работает без nodejs_compat.
import type { User } from '../shared/types';

export interface TgUser {
  id: number;
  first_name: string;
  username?: string;
}

/** Контекст запроса, который получают маршруты. */
export type Ctx = { user: User; isAdmin: boolean; now: number; startParam?: string };

const enc = new TextEncoder();

export async function hmac(key: BufferSource, data: string): Promise<Uint8Array<ArrayBuffer>> {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(data)));
}

function fromHex(h: string): Uint8Array | null {
  if (!/^(?:[0-9a-f]{2})+$/i.test(h)) return null;
  return Uint8Array.from(h.match(/../g)!, (b) => parseInt(b, 16));
}

export function equal(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

/**
 * Проверяет подпись initData и срок давности.
 * Возвращает пользователя (+ start_param) или null; никогда не бросает исключений.
 */
export async function verifyInitData(
  initData: string,
  botToken: string,
  nowSec: number,
  maxAgeSec = 86400,
): Promise<(TgUser & { startParam?: string }) | null> {
  if (!botToken) return null; // пустой токен — подпись подделывает кто угодно
  try {
    const params = new URLSearchParams(initData);
    const hash = params.get('hash');
    if (!hash) return null;
    params.delete('hash');

    const dataCheck = [...params.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${k}=${v}`)
      .join('\n');
    const secret = await hmac(enc.encode('WebAppData'), botToken);
    const expected = await hmac(secret, dataCheck);
    const given = fromHex(hash);
    if (!given || !equal(given, expected)) return null;

    const authDate = Number(params.get('auth_date'));
    if (!Number.isFinite(authDate) || nowSec - authDate > maxAgeSec) return null;

    const user = JSON.parse(params.get('user') ?? 'null');
    if (!user || typeof user.id !== 'number' || typeof user.first_name !== 'string') return null;
    const out: TgUser & { startParam?: string } = { id: user.id, first_name: user.first_name };
    if (typeof user.username === 'string') out.username = user.username;
    const sp = params.get('start_param');
    if (sp) out.startParam = sp;
    return out;
  } catch {
    return null;
  }
}
