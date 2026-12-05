// Prodamus: ссылка на оплату и подпись уведомлений. Только Web Crypto.
//
// Источники (официальная документация Prodamus, проверено 2026-11):
// [W] https://help.prodamus.ru/help_documentations_pf1/payform/tekhnicheskaya-dokumentaciya/webhook-ob-oplate
//     - уведомление: POST application/x-www-form-urlencoded, заголовок `Sign`;
//     - `order_id` в уведомлении — ID заказа в системе Prodamus (его пишем как prodamus_id);
//     - `order_num` — номер заказа на стороне магазина (= то, что мы передали в ссылке как `order_id`);
//     - `sum` (строка, "1000.00"), `currency` (rub|usd|eur; в примере из доков может отсутствовать),
//       `payment_status` (success | order_canceled | order_denied), `products[i][name|price|quantity|sum]`;
//     - алгоритм подписи: все значения -> строки, сортировка ключей по алфавиту вглубь, JSON,
//       "/" экранируется, HMAC-SHA256 секретным ключом страницы; неверная подпись -> не 200.
//     - демо-платежи подписаны секретом с суффиксом demo и намеренно не проходят проверку.
// [L] https://help.prodamus.ru/help_documentations_pf1/payform/tekhnicheskaya-dokumentaciya/sozdanie-platezhnoy-ssylki
//     - параметры ссылки: `do` (link|pay), `order_id` (номер заказа в вашей системе),
//       `products[i][name|price|quantity]`, `sys`, `urlSuccess`, `urlNotification`, `signature`.
//     - `signature` ссылки помечена обязательной: paymentLink подписывает вложенные данные тем же алгоритмом.
//     - `demo_mode` (уведомление, необязательное поле) — пользовательский демо-режим формы; подпись при нём боевая.

/** Вложенные данные -> плоский bracket-query (`products[0][name]=…`), значения кодируются encodeURIComponent. */
function toQuery(v: unknown, prefix: string, out: string[]): string[] {
  if (v !== null && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) toQuery(x, prefix ? `${prefix}[${k}]` : k, out);
  } else out.push(`${encodeURIComponent(prefix)}=${encodeURIComponent(String(v))}`);
  return out;
}

/** Подписанная ссылка на оплату: подписываются вложенные данные (как в официальных примерах), затем плоский query + signature. */
export async function paymentLink(
  cfg: { shopUrl: string; secret: string },
  p: { orderId: string; title: string; price: number; urlSuccess?: string; urlReturn?: string },
): Promise<string> {
  // urlSuccess — куда вернуть покупателя после оплаты, urlReturn — куда, если он передумал; оба входят в подпись.
  const data = {
    do: 'pay',
    order_id: p.orderId,
    products: [{ name: p.title, price: String(p.price), quantity: '1' }],
    ...(p.urlSuccess && { urlSuccess: p.urlSuccess }),
    ...(p.urlReturn && { urlReturn: p.urlReturn }),
  };
  const signature = await signProdamus(data, cfg.secret);
  const query = [...toQuery(data, '', []), `signature=${signature}`].join('&');
  return `${cfg.shopUrl}${cfg.shopUrl.includes('?') ? '&' : '?'}${query}`;
}

type Nested = { [k: string]: Nested | string };

/**
 * Плоские пары `a[b][0]=v` -> вложенная структура так, как видит PHP `$_POST`
 * (подпись считается именно по ней). Пустые скобки `x[]` дописывают в конец. Побеждает последнее значение.
 */
export function parseBracketForm(params: URLSearchParams): Nested {
  const root: Nested = Object.create(null);
  for (const [name, value] of params) {
    const m = /^([^[]+)((?:\[[^\]]*\])*)$/.exec(name);
    if (!m) {
      root[name] = value;
      continue;
    }
    const path = [m[1], ...[...m[2].matchAll(/\[([^\]]*)\]/g)].map((x) => x[1])];
    let node = root;
    for (let i = 0; i < path.length; i++) {
      let key = path[i];
      if (key === '') key = String(Object.keys(node).filter((k) => /^\d+$/.test(k)).length);
      if (i === path.length - 1) {
        node[key] = value;
      } else {
        const next = node[key];
        if (typeof next === 'object') node = next;
        else node = node[key] = Object.create(null) as Nested;
      }
    }
  }
  return root;
}

/** PHP strval: true -> "1", false/null -> "". */
const strval = (v: unknown): string => (v === null || v === undefined || v === false ? '' : v === true ? '1' : String(v));

/** Строка как в PHP json_encode(JSON_UNESCAPED_UNICODE): "/" -> "\/", U+2028/2029 экранируются, юникод — как есть. */
function jsonString(s: string): string {
  let out = '"';
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (ch === '"') out += '\\"';
    else if (ch === '\\') out += '\\\\';
    else if (ch === '/') out += '\\/';
    else if (ch === '\b') out += '\\b';
    else if (ch === '\f') out += '\\f';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else if (c < 0x20 || c === 0x2028 || c === 0x2029) out += '\\u' + c.toString(16).padStart(4, '0');
    else out += ch;
  }
  return out + '"';
}

const isList = (keys: string[]) => keys.every((k, i) => k === String(i));

/** Каноническая строка для подписи: значения -> строки, ключи отсортированы вглубь, JSON с "\/". */
export function canonicalJson(v: unknown): string {
  if (v !== null && typeof v === 'object') {
    const entries = Object.entries(v as Record<string, unknown>);
    const numeric = entries.length > 0 && entries.every(([k]) => /^(0|[1-9]\d*)$/.test(k));
    entries.sort(([a], [b]) => (numeric ? Number(a) - Number(b) : a < b ? -1 : a > b ? 1 : 0));
    // PHP: массив с ключами 0..n-1 после ksort кодируется как список
    if (isList(entries.map(([k]) => k))) return '[' + entries.map(([, x]) => canonicalJson(x)).join(',') + ']';
    return '{' + entries.map(([k, x]) => jsonString(k) + ':' + canonicalJson(x)).join(',') + '}';
  }
  return jsonString(strval(v));
}

const enc = new TextEncoder();
const hmacKey = (secret: string, usage: 'sign' | 'verify') =>
  crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [usage]);

/** HMAC-SHA256 hex по каноническому JSON (для тестов и подписи ссылок). */
export async function signProdamus(fields: Record<string, unknown>, secret: string): Promise<string> {
  const mac = await crypto.subtle.sign('HMAC', await hmacKey(secret, 'sign'), enc.encode(canonicalJson(fields)));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Подпись уведомления: hex без учёта регистра, сравнение по байтам в постоянное время (subtle.verify). Пустой секрет — всегда false. */
export async function verifyProdamus(fields: Record<string, unknown>, sign: string, secret: string): Promise<boolean> {
  if (!secret || !/^[0-9a-f]{64}$/i.test(sign)) return false;
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) bytes[i] = parseInt(sign.slice(i * 2, i * 2 + 2), 16);
  return crypto.subtle.verify('HMAC', await hmacKey(secret, 'verify'), bytes, enc.encode(canonicalJson(fields)));
}
