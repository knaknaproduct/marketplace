// Отправка писем: транзакционная почта Unisender Go одним HTTP-запросом. Только fetch, без SDK.
//
// Источники (официальная документация Unisender Go, проверено 2026-12-03):
// [A] https://godocs.unisender.ru/web-api-ref
//     - `POST https://goapi.unisender.ru/ru/transactional/api/v1/email/send.json`, тело и ответ — JSON,
//       ключ API в заголовке `X-API-KEY`;
//     - тело: `{ message: { recipients: [{ email }], subject, from_email, from_name, body: { plaintext } } }`,
//       нужен либо html, либо plaintext;
//     - успех: HTTP 200 и `{ status: "success", job_id, emails: [принятые], failed_emails: { адрес: причина } }`;
//       если отклонены все адреса, приходит ошибка (код API 204);
//     - `track_links: 0` и `track_read: 0` в `message`: без них провайдер подменяет ссылки на свои,
//       а ссылка привязки должна дойти как есть.
// [P] https://go.unisender.ru/ — цены, в коде ничего не значат.

/** Сбой отправки — исключение. Его текст уходит админам и в лог: ни адреса, ни ключа в нём быть не должно. */
export interface Mailer {
  send(to: string, subject: string, text: string): Promise<void>;
}

/** Похоже на адрес: одна «@», обе стороны непусты, без пробелов и переводов строк. Настоящая проверка — у почтового сервиса. */
export const looksLikeEmail = (e: string) => /^[^@\s]+@[^@\s]+$/.test(e);

const SEND_URL = 'https://goapi.unisender.ru/ru/transactional/api/v1/email/send.json';
const TIMEOUT_MS = 10_000;

type Reply = { status?: unknown; code?: unknown; failed_emails?: unknown };

/** Слово провайдера (статус, причина отказа) попадает в ошибку, только если оно похоже на метку, а не на эхо адреса. */
const label = (v: unknown): string | null => (typeof v === 'string' && /^[A-Za-z_]{1,40}$/.test(v) ? v : null);

export function httpMailer(cfg: { apiKey: string; from: string; fromName: string }): Mailer {
  return {
    async send(to, subject, text) {
      let res: Response;
      try {
        res = await fetch(SEND_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'X-API-KEY': cfg.apiKey },
          body: JSON.stringify({
            message: {
              recipients: [{ email: to }],
              subject,
              from_email: cfg.from,
              from_name: cfg.fromName,
              body: { plaintext: text },
              track_links: 0,
              track_read: 0,
            },
          }),
          // Зависшая почта не должна держать вебхук оплаты.
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (e) {
        // Текст сетевой ошибки не берём: только имя (TimeoutError, TypeError…).
        throw new Error(`Почта: запрос не выполнен (${label((e as Error)?.name) ?? 'ошибка'})`);
      }
      const data = await res.json().then(
        (b: unknown) => (b && typeof b === 'object' ? (b as Reply) : null),
        () => null, // тело не JSON — остаётся только код HTTP
      );
      if (!res.ok) {
        const code = typeof data?.code === 'number' ? `, код ${data.code}` : '';
        throw new Error(`Почта: HTTP ${res.status}${code}`);
      }
      if (data?.status !== 'success') {
        throw new Error(`Почта: HTTP ${res.status}, статус ${label(data?.status) ?? 'не получен'}`);
      }
      const failed = data.failed_emails;
      if (failed && typeof failed === 'object') {
        const mine = to.trim().toLowerCase();
        for (const [addr, reason] of Object.entries(failed)) {
          if (addr.trim().toLowerCase() === mine) throw new Error(`Почта: адрес отклонён (${label(reason) ?? 'причина не указана'})`);
        }
      }
    },
  };
}

/** Для dev: тема и текст в консоль, адрес не пишем. */
export function logMailer(): Mailer {
  return {
    async send(_to, subject, text) {
      console.log(`[dev mail] ${subject}\n${text}`);
    },
  };
}

/** Почта не настроена: любая отправка — исключение, админы узнают об этом из алерта. */
export function noMailer(): Mailer {
  return {
    async send() {
      throw new Error('Почта не настроена');
    },
  };
}
