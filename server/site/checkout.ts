// Покупка и восстановление доступа на сайте: POST /checkout, GET /paid, POST /restore.
import type { Deps } from '../deps';
import { alertAdmins } from '../delivery';
import { UUID } from '../http';
import { restoreLetter } from '../letters';
import { claimCode, emailHash, ipHash, parseClaim, parseUserTag } from '../links';
import { looksLikeEmail } from '../mailer';
import { startPurchase } from '../routes/billing';
import { isSellable } from '../sellable';
import { isVisible } from '../visibility';
import { isStalePending } from '../payments';
import { alreadyBoughtPage, messagePage, notFoundPage, paidPage, restorePage, restoreSentPage } from './pages';

/** Продолжение работы после ответа (ctx.waitUntil воркера); без него работа идёт до ответа. */
export type WaitUntil = (p: Promise<unknown>) => void;

const FORM_MAX_BYTES = 4096;
const CHECKOUT_PER_HOUR = 20;
const RESTORE_PER_HOUR = 10;
const RESTORE_MAIL_WINDOW_SEC = 600;

const forbidden = (deps: Deps) => messagePage(deps, 403, 'Запрос отклонён', 'Откройте страницу на сайте и повторите.');
const badRequest = (deps: Deps) => messagePage(deps, 400, 'Не получилось разобрать запрос', 'Откройте страницу на сайте и повторите.');
const tooMany = (deps: Deps) => messagePage(deps, 429, 'Слишком много попыток', 'Слишком много попыток. Попробуйте через час.');

/** Форму шлёт наша страница: чужой Origin (в том числе «null») не пускаем, а без заголовка пускаем. */
const foreignOrigin = (deps: Deps, req: Request) => {
  const origin = req.headers.get('origin');
  return origin !== null && origin !== deps.siteUrl;
};

/** Тело формы не больше FORM_MAX_BYTES; null — другой тип тела или оно длиннее. */
async function readForm(req: Request): Promise<URLSearchParams | null> {
  if (!(req.headers.get('content-type') ?? '').toLowerCase().startsWith('application/x-www-form-urlencoded')) return null;
  const declared = Number(req.headers.get('content-length') ?? 0);
  if (declared > FORM_MAX_BYTES) return null;
  if (!req.body) return new URLSearchParams();
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > FORM_MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  return new URLSearchParams(new TextDecoder().decode(all));
}

/** Лимит попыток с адреса: в базе только отпечаток адреса. */
async function ipAllowed(deps: Deps, req: Request, kind: string, max: number): Promise<boolean> {
  const ip = req.headers.get('cf-connecting-ip') ?? 'unknown';
  return deps.repo.hitRate(`${kind}:${await ipHash(deps.linkSecret, ip)}`, 3600, max, deps.now());
}

/** POST /checkout (product, необязательный u) → 303 на оплату в Prodamus. */
export async function checkout(deps: Deps, req: Request): Promise<Response> {
  if (foreignOrigin(deps, req)) return forbidden(deps);
  if (!deps.salesOpen) return messagePage(deps, 403, 'Продажи откроются скоро', 'Мы ещё готовим витрину. Загляните чуть позже.');
  const form = await readForm(req);
  if (!form) return badRequest(deps);

  const raw = form.get('product') ?? '';
  const now = deps.now();
  const product = UUID.test(raw) ? await deps.repo.getProduct(raw.toLowerCase()) : null;
  const author = product?.authorId == null ? null : await deps.repo.getAuthor(product.authorId);
  if (!product || !isVisible(product, author, now) || !isSellable(product)) return notFoundPage(deps);
  if (!(await ipAllowed(deps, req, 'checkout-ip', CHECKOUT_PER_HOUR))) return tooMany(deps);

  // Метка действует, только если пользователь у нас есть: иначе платёж не привязать (внешний ключ).
  const tag = form.get('u');
  const tagged = tag ? await parseUserTag(deps.linkSecret, tag, now) : null;
  const userId = tagged !== null && (await deps.repo.getUser(tagged)) ? tagged : null;

  const r = await startPurchase(deps, userId, product, now, `/p/${product.id}`);
  if ('bought' in r) return alreadyBoughtPage(deps, await claimCode(deps.linkSecret, r.bought.id));
  return toShop(r.url);
}

const toShop = (url: string) => new Response(null, { status: 303, headers: { location: url, 'cache-control': 'no-store' } });

/** GET /paid?c=<код> — куда Prodamus возвращает покупателя. Чужой или поддельный код и не покупка — 404. */
export async function paid(deps: Deps, code: string | null): Promise<Response> {
  const id = code ? await parseClaim(deps.linkSecret, code) : null;
  const payment = id ? await deps.repo.getPayment(id) : null;
  if (!code || !payment || payment.kind !== 'purchase') return notFoundPage(deps);
  // Других состояний нет; если появятся, страница не должна обновляться бесконечно.
  if (payment.status !== 'paid' && payment.status !== 'pending') return notFoundPage(deps);
  const title = (await deps.repo.getProduct(payment.refId))?.title ?? null;
  return paidPage(deps, payment, title, code, await isStalePending(deps, payment));
}

/** POST /restore (email) → письмо со ссылками на покупки. Ответ на верный адрес всегда один и тот же. */
export async function restore(deps: Deps, req: Request, waitUntil?: WaitUntil): Promise<Response> {
  if (foreignOrigin(deps, req)) return forbidden(deps);
  const form = await readForm(req);
  if (!form) return badRequest(deps);
  const email = (form.get('email') ?? '').trim();
  if (!looksLikeEmail(email)) return restorePage(deps, { error: true, email: form.get('email') ?? '' });

  // Сначала лимит адреса: заблокированному не должен тратиться слот почты.
  if (!(await ipAllowed(deps, req, 'restore-ip', RESTORE_PER_HOUR))) return restoreSentPage(deps);
  const hash = await emailHash(deps.linkSecret, email);
  if (!(await deps.repo.hitRate(`restore-mail:${hash}`, RESTORE_MAIL_WINDOW_SEC, 1, deps.now()))) return restoreSentPage(deps);

  // Всё, что зависит от адреса, идёт после ответа: иначе время ответа выдало бы, есть ли у адреса покупки.
  // Сбой письма тоже занимает слот почты на 10 минут: так задумано, повтор не должен давать подбор.
  const work = (async () => {
    try {
      const items = await Promise.all(
        (await deps.repo.paymentsByEmail(hash)).map(async (payment) => ({
          payment,
          title: (await deps.repo.getProduct(payment.refId))?.title ?? 'Мини-продукт',
        })),
      );
      if (items.length > 0) {
        const letter = await restoreLetter(deps, items);
        await deps.mailer.send(email, letter.subject, letter.text);
      }
    } catch (e) {
      // Покупатель не узнает о сбое: ответ тот же, знают админы. Адреса в тексте нет.
      await alertAdmins(deps, `Восстановление доступа: письмо не отправлено: ${e instanceof Error ? e.message : String(e)}`);
    }
  })().catch((e) => console.error('Восстановление доступа: сбой после ответа', e instanceof Error ? e.message : e));
  if (waitUntil) waitUntil(work);
  else await work;
  return restoreSentPage(deps);
}
