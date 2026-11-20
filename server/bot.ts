// Отправка сообщений ботом через Bot API.

export type SendResult = 'ok' | 'blocked';
export type Button = { text: string; url: string };

export interface Bot {
  sendMessage(chatId: number, text: string, button?: Button): Promise<SendResult>;
  sendFiles(chatId: number, fileIds: string[], caption: string): Promise<SendResult>;
}

/**
 * 403 (бот заблокирован) и 400 «chat not found» (человек не запускал бота) → 'blocked';
 * прочие ошибки — исключение.
 */
export function telegramBot(token: string): Bot {
  async function call(method: string, payload: unknown): Promise<SendResult> {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (res.ok) return 'ok';
    const err = (await res.json().catch(() => null)) as { description?: string } | null;
    if (res.status === 403 || (res.status === 400 && /chat not found/i.test(err?.description ?? ''))) return 'blocked';
    throw new Error(`Telegram ${res.status}: ${err?.description ?? ''}`);
  }

  return {
    sendMessage: (chatId, text, button) =>
      call('sendMessage', {
        chat_id: chatId,
        text,
        ...(button && { reply_markup: { inline_keyboard: [[{ text: button.text, web_app: { url: button.url } }]] } }),
      }),
    async sendFiles(chatId, fileIds, caption) {
      if (fileIds.length === 0) return 'ok';
      if (fileIds.length === 1) return call('sendDocument', { chat_id: chatId, document: fileIds[0], caption });
      return call('sendMediaGroup', {
        chat_id: chatId,
        media: fileIds.map((id, i) => ({ type: 'document', media: id, ...(i === 0 && { caption }) })),
      });
    },
  };
}

/** Имя бота для ссылки t.me/<бот>?startapp; узнаём один раз через getMe. null — не получилось (спросим в следующий раз). */
export function botUsername(botToken: string): () => Promise<string | null> {
  let cached: Promise<string | null> | null = null;
  return () =>
    (cached ??= fetch(`https://api.telegram.org/bot${botToken}/getMe`)
      .then((r) => r.json() as Promise<{ result?: { username?: string } }>)
      .then((j) => j.result?.username ?? null)
      .then((u) => {
        if (!u) cached = null;
        return u;
      })
      .catch(() => {
        cached = null;
        return null;
      }));
}
