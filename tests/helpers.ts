import type { Bot, Button } from '../server/bot';
import type { Mailer } from '../server/mailer';

/** Подписывает initData так же, как Telegram (Web Crypto). */
export async function signInitData(
  token: string,
  user: { id: number; first_name: string; username?: string },
  authDate: number,
  extra: Record<string, string> = {},
): Promise<string> {
  const params: Record<string, string> = { auth_date: String(authDate), user: JSON.stringify(user), ...extra };
  const check = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join('\n');
  const enc = new TextEncoder();
  const hmac = async (key: BufferSource, data: string) =>
    crypto.subtle.sign(
      'HMAC',
      await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']),
      enc.encode(data),
    );
  const secret = await hmac(enc.encode('WebAppData'), token);
  const hash = [...new Uint8Array(await hmac(secret, check))].map((b) => b.toString(16).padStart(2, '0')).join('');
  return new URLSearchParams({ ...params, hash }).toString();
}

export type BotCall =
  | { kind: 'message'; chatId: number; text: string; button?: Button }
  | { kind: 'files'; chatId: number; fileIds: string[]; caption: string };

/** Бот-рекордер для тестов. */
export class FakeBot implements Bot {
  calls: BotCall[] = [];
  result: 'ok' | 'blocked' = 'ok';
  async sendMessage(chatId: number, text: string, button?: Button) {
    this.calls.push({ kind: 'message', chatId, text, button });
    return this.result;
  }
  async sendFiles(chatId: number, fileIds: string[], caption: string) {
    this.calls.push({ kind: 'files', chatId, fileIds, caption });
    return this.result;
  }
}

/** Почтовик-рекордер для тестов; fail — следующие отправки бросают исключение (без адреса в тексте). */
export class FakeMailer implements Mailer {
  sent: { to: string; subject: string; text: string }[] = [];
  fail = false;
  async send(to: string, subject: string, text: string) {
    if (this.fail) throw new Error('Почта: HTTP 500');
    this.sent.push({ to, subject, text });
  }
}
