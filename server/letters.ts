// Тексты писем (простой текст, по-русски). Ссылка — вход в бота с подписанным кодом привязки платежа.
import type { Payment } from '../shared/types';
import type { Deps } from './deps';
import { botStartUrl, claimCode } from './links';

type Letter = { subject: string; text: string };

const link = async (deps: Deps, p: Payment) => botStartUrl(deps.appLink, await claimCode(deps.linkSecret, p.id));

/** В теме не бывает переводов строк: иначе название товара могло бы дописать чужие заголовки письма. */
const oneLine = (s: string) => s.replace(/[\r\n]+/g, ' ');

export async function purchaseLetter(deps: Deps, p: Payment, title: string): Promise<Letter> {
  return {
    subject: oneLine(`Ваша покупка: ${title}`),
    text: [
      `Спасибо за покупку «${title}»!`,
      '',
      'Чтобы получить файлы, откройте ссылку в Telegram:',
      await link(deps, p),
      '',
      'Ссылка работает только для одного аккаунта Telegram: первого, кто её откроет. Не пересылайте письмо.',
    ].join('\n'),
  };
}

export async function restoreLetter(deps: Deps, items: { payment: Payment; title: string }[]): Promise<Letter> {
  const blocks = await Promise.all(items.map(async (i) => `${i.title}\n${await link(deps, i.payment)}`));
  return {
    subject: 'Ваши покупки',
    text: ['Вы запросили доступ к покупкам.', '', blocks.join('\n\n'), '', 'Если вы не запрашивали письмо, просто не отвечайте на него.'].join('\n'),
  };
}
