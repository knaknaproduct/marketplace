// Отправка сообщений ботом через Bot API.

export type SendResult = 'ok' | 'blocked';
/** web_app (по умолчанию) открывает мини-приложение; url — обычная ссылка (в т.ч. tg://). */
export type Button = { text: string; url: string; kind?: 'web_app' | 'url' };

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
        ...(button && { reply_markup: { inline_keyboard: [[button.kind === 'url' ? { text: button.text, url: button.url } : { text: button.text, web_app: { url: button.url } }]] } }),
      }),
    async sendFiles(chatId, fileIds, caption) {
      const cap = [...caption].slice(0, 1024).join(''); // лимит подписи Telegram — 1024 символа
      for (let i = 0; i < fileIds.length; i += 10) {
        const chunk = fileIds.slice(i, i + 10); // sendMediaGroup принимает 2–10 элементов
        const withCaption = i === 0 ? { caption: cap } : {};
        const r =
          chunk.length === 1
            ? await call('sendDocument', { chat_id: chatId, document: chunk[0], ...withCaption })
            : await call('sendMediaGroup', {
                chat_id: chatId,
                media: chunk.map((id, j) => ({ type: 'document', media: id, ...(j === 0 && withCaption) })),
              });
        if (r === 'blocked') return 'blocked';
      }
      return 'ok';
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
