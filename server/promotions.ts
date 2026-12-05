// Платное продвижение: слоты (freeFrom) и обработчик оплаты.
import type { Promotion } from '../shared/types';
import type { Deps } from './deps';
import type { BoundPayment } from './payments';
import { alertAdmins } from './delivery';
import { formatDateMsk } from './dates';
import { earliestSlot } from './slots';

const FAR = Number.MAX_SAFE_INTEGER;

// freeFrom ждёт этапа 3 (оплата продвижения автором на сайте); в приложении не используется.
/**
 * Оценка: ближайшее t ≥ now, с которого окно [t, t+days) помещается (занято < slots). Для GET offer;
 * реальное окно выдаёт атомарно repo.assignPromotionWindow. Занимают только промо с окном, в т.ч. запланированные вперёд.
 * top — внутри раздела товара, banner — по всем; mailing и slots=null — now. slots<1 — бросает.
 */
export async function freeFrom(deps: Deps, type: Promotion['type'], sectionId: string | null, days: number, now: number): Promise<number> {
  if (type === 'mailing') return now;
  const slots = (await deps.repo.getTariff(type))?.slots ?? null;
  if (slots === null) return now;
  const promos = (await deps.repo.promotionsOverlapping(type, sectionId, now, FAR)).filter(
    (p): p is Promotion & { startsAt: number; endsAt: number } => p.startsAt !== null && p.endsAt !== null,
  );
  const t = earliestSlot(promos, slots, days, now);
  if (t === null) throw new Error(`freeFrom: нет мест для ${type}`);
  return t;
}

/** Оплата продвижения: проставляет окно (слот пересчитывается на момент оплаты), уведомляет автора/админов. */
export async function promotionHandler(deps: Deps, p: BoundPayment): Promise<void> {
  const promo = await deps.repo.getPromotion(p.refId);
  if (!promo) throw new Error(`promotion: продвижения ${p.refId} нет (платёж ${p.id})`);
  if (promo.startsAt !== null && promo.endsAt !== null) return; // повтор: окно уже выставлено
  const product = await deps.repo.getProduct(promo.productId);
  if (!product) throw new Error(`promotion: товара ${promo.productId} нет (платёж ${p.id})`);
  const tariff = await deps.repo.getTariff(promo.type);
  if (!tariff) throw new Error(`promotion: тариф ${promo.type} не найден (платёж ${p.id})`);

  const now = deps.now();
  const isMailing = promo.type === 'mailing';
  // Окно выдаётся атомарно в БД (параллельные оплаты не получают одно место); mailing — без слотов, now..now.
  const win = await deps.repo.assignPromotionWindow(
    promo.id, promo.type, product.sectionId, isMailing ? 0 : tariff.days, isMailing ? null : tariff.slots, now,
  );
  if (!win) return; // параллельная/повторная обработка уже выдала окно
  const { startsAt, endsAt } = win;

  if (promo.type === 'mailing') {
    await alertAdmins(deps, `Оплачен пост в рассылке: «${product.title}»`);
  }
  try {
    const text =
      promo.type === 'mailing'
        ? `Оплачен пост в рассылке: «${product.title}». Админ опубликует его в ближайшее время`
        : `Продвижение «${product.title}» активно с ${formatDateMsk(startsAt)} по ${formatDateMsk(endsAt)}`;
    await deps.bot.sendMessage(p.userId, text);
  } catch (e) {
    console.error(`promotion: автор ${p.userId} не уведомлён`, e);
  }
}
