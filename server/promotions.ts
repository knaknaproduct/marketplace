// Платное продвижение: слоты (freeFrom) и обработчик оплаты.
import type { Payment, Promotion } from '../shared/types';
import type { Deps } from './deps';
import { alertAdmins } from './delivery';

const DAY = 86_400;
const FAR = Number.MAX_SAFE_INTEGER;
const MSK_DATE = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', year: 'numeric' });
const formatDate = (sec: number) => MSK_DATE.format(new Date(sec * 1000));

/**
 * Ближайшее t ≥ now, с которого окно [t, t+days) помещается: в любой момент окна занято < slots.
 * Занимают только оплаченные продвижения с окном (ожидающие оплаты — нет), в том числе запланированные вперёд.
 * top считается внутри раздела товара, banner — по всем; mailing и slots=null — всегда now.
 */
export async function freeFrom(deps: Deps, type: Promotion['type'], sectionId: string | null, days: number, now: number): Promise<number> {
  if (type === 'mailing') return now;
  const slots = (await deps.repo.getTariff(type))?.slots ?? null;
  if (slots === null) return now;
  const promos = (await deps.repo.promotionsOverlapping(type, sectionId, now, FAR)).filter(
    (p): p is Promotion & { startsAt: number; endsAt: number } => p.startsAt !== null && p.endsAt !== null,
  );
  const span = Math.max(days, 1) * DAY;
  const candidates = [...new Set([now, ...promos.map((p) => p.endsAt).filter((e) => e >= now)])].sort((a, b) => a - b);
  for (const t of candidates) {
    const end = t + span;
    const inside = promos.filter((p) => p.startsAt < end && p.endsAt > t);
    // Максимум занятости достигается в t или в момент старта какого-то промо внутри окна.
    const points = [t, ...inside.map((p) => p.startsAt).filter((s) => s > t)];
    const peak = Math.max(...points.map((pt) => inside.filter((p) => p.startsAt <= pt && p.endsAt > pt).length));
    if (peak < slots) return t;
  }
  throw new Error('freeFrom: не нашлось свободного времени');
}

/** Оплата продвижения: проставляет окно (слот пересчитывается на момент оплаты), уведомляет автора/админов. */
export async function promotionHandler(deps: Deps, p: Payment): Promise<void> {
  const promo = await deps.repo.getPromotion(p.refId);
  if (!promo) throw new Error(`promotion: продвижения ${p.refId} нет (платёж ${p.id})`);
  if (promo.startsAt !== null && promo.endsAt !== null) return; // повтор: окно уже выставлено
  const product = await deps.repo.getProduct(promo.productId);
  if (!product) throw new Error(`promotion: товара ${promo.productId} нет (платёж ${p.id})`);
  const tariff = await deps.repo.getTariff(promo.type);
  if (!tariff) throw new Error(`promotion: тариф ${promo.type} не найден (платёж ${p.id})`);

  const now = deps.now();
  let startsAt = now;
  let endsAt = now;
  if (promo.type !== 'mailing') {
    startsAt = await freeFrom(deps, promo.type, product.sectionId, tariff.days, now);
    endsAt = startsAt + tariff.days * DAY;
  }
  await deps.repo.setPromotionWindow(promo.id, startsAt, endsAt);

  if (promo.type === 'mailing') {
    await alertAdmins(deps, `Оплачен пост в рассылке: «${product.title}»`);
  }
  try {
    const text =
      promo.type === 'mailing'
        ? `Оплачен пост в рассылке: «${product.title}». Админ опубликует его в ближайшее время`
        : `Продвижение «${product.title}» активно с ${formatDate(startsAt)} по ${formatDate(endsAt)}`;
    await deps.bot.sendMessage(p.userId, text);
  } catch (e) {
    console.error(`promotion: автор ${p.userId} не уведомлён`, e);
  }
}
