import { useState } from 'react';
import type { Format, Product, Section } from '../../../shared/types';
import { api } from '../../lib/api';
import { errorText } from '../../lib/useLoad';

const FORMATS: [Format, string][] = [['pdf', 'PDF'], ['table', 'Таблица'], ['course', 'Курс'], ['audio', 'Аудио'], ['bundle', 'Набор']];
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_IMAGE = 2 * 1024 * 1024;
const MAX_PREVIEWS = 3;

/** Ссылка автора: только https://, до 500 символов. Пустая — допустима (null). */
export function linkError(v: string): string | null {
  const t = v.trim();
  if (!t) return null;
  if (!/^https:\/\//i.test(t)) return 'Ссылка должна начинаться с https://';
  if (t.length > 500) return 'Ссылка длиннее 500 символов';
  return null;
}

/** Проверка файла до загрузки. */
export function imageError(f: File): string | null {
  if (!IMAGE_TYPES.includes(f.type)) return 'Допустимы JPEG, PNG или WebP';
  if (f.size > MAX_IMAGE) return 'Файл больше 2 МБ';
  return null;
}

async function upload(f: File, type: 'cover' | 'preview', admin?: boolean): Promise<string> {
  return (await api<{ url: string }>(`/api/author/images?type=${type}${admin ? '&for=admin' : ''}`, { method: 'POST', body: f, headers: { 'content-type': f.type } })).url;
}

const intOf = (s: string) => (/^\d+$/.test(s.trim()) ? Number(s.trim()) : NaN);

type Errors = Partial<Record<'files' | 'title' | 'summary' | 'price' | 'oldPrice' | 'buyUrl' | 'cover' | 'previews' | 'form', string>>;

/** Свой товар площадки (админ): к обычному товару добавлены file_id файлов. */
export type AdminProduct = Product & { fileIds: string[] };
const fileLines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean);

export function ProductForm({
  admin,
  product,
  sections,
  onSaved,
  onCancel,
  onDeleted,
}: {
  /** Режим админа: сохранение в /api/admin/products, поле «Файлы», ссылка на покупку не обязательна. */
  admin?: boolean;
  product?: Product | AdminProduct;
  sections: Section[];
  onSaved(p: Product): void;
  onCancel(): void;
  onDeleted?(): void;
}) {
  const [title, setTitle] = useState(product?.title ?? '');
  const [summary, setSummary] = useState(product?.summary ?? '');
  const [description, setDescription] = useState(product?.description ?? '');
  const [sectionId, setSectionId] = useState(product?.sectionId ?? '');
  const [format, setFormat] = useState<Format>(product?.format ?? 'pdf');
  const [price, setPrice] = useState(product ? String(product.price) : '');
  const [oldPrice, setOldPrice] = useState(product?.oldPrice != null ? String(product.oldPrice) : '');
  const [buyUrl, setBuyUrl] = useState(product?.buyUrl ?? '');
  const [coverUrl, setCoverUrl] = useState<string | null>(product?.coverUrl ?? null);
  const [previews, setPreviews] = useState<string[]>(product?.previewUrls ?? []);
  const [publish, setPublish] = useState(product ? product.status === 'published' : false);
  const [files, setFiles] = useState(((product as AdminProduct | undefined)?.fileIds ?? []).join('\n'));
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const blocked = product?.status === 'blocked';

  async function pick(files: FileList | null, type: 'cover' | 'preview') {
    const f = files?.[0];
    const key = type === 'cover' ? 'cover' : 'previews';
    if (!f) return;
    const bad = imageError(f) ?? (type === 'preview' && previews.length >= MAX_PREVIEWS ? `Не больше ${MAX_PREVIEWS} превью` : null);
    if (bad) return setErrors((e) => ({ ...e, [key]: bad }));
    setErrors((e) => ({ ...e, [key]: undefined }));
    setBusy(true);
    try {
      const url = await upload(f, type, admin);
      if (type === 'cover') setCoverUrl(url);
      else setPreviews((p) => [...p, url]);
    } catch (e) {
      setErrors((er) => ({ ...er, [key]: errorText(e) }));
    } finally {
      setBusy(false);
    }
  }

  function validate(): Errors {
    const e: Errors = {};
    if (title.trim().length < 3) e.title = 'Введите название от 3 символов';
    if (summary.trim().length < 10) e.summary = 'Краткое описание — от 10 символов';
    const p = intOf(price);
    if (!Number.isInteger(p) || p > 100_000) e.price = 'Цена — целое число от 0 до 100 000';
    if (oldPrice.trim()) {
      const o = intOf(oldPrice);
      if (!Number.isInteger(o) || o < 1) e.oldPrice = 'Старая цена — целое число';
      else if (Number.isInteger(p) && o <= p) e.oldPrice = 'Старая цена должна быть больше цены';
    }
    if (admin && publish && fileLines(files).length === 0) e.files = 'Для публикации нужен хотя бы один файл';
    e.buyUrl = linkError(buyUrl) ?? (!admin && publish && !buyUrl.trim() ? 'Для публикации укажите, где купить' : undefined);
    return Object.fromEntries(Object.entries(e).filter(([, v]) => v)) as Errors;
  }

  async function save() {
    if (busy) return;
    const e = validate();
    setErrors(e);
    if (Object.keys(e).length) return;
    // Автор не задаёт kind, authorId, fileIds — их не шлём.
    const input: Record<string, unknown> = {
      title: title.trim(), summary: summary.trim(), description: description.trim(),
      sectionId: sectionId || null, format, price: intOf(price), oldPrice: oldPrice.trim() ? intOf(oldPrice) : null,
      buyUrl: buyUrl.trim() || null, coverUrl, previewUrls: previews,
    };
    if (admin) input.fileIds = fileLines(files);
    if (!blocked) input.status = publish ? 'published' : 'draft';
    setBusy(true);
    try {
      const base = admin ? '/api/admin/products' : '/api/author/products';
      const saved = await api<Product>(product ? `${base}/${product.id}` : base, {
        method: product ? 'PATCH' : 'POST',
        body: JSON.stringify(input),
      });
      onSaved(saved);
    } catch (er) {
      setErrors({ form: errorText(er) });
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!product || !window.confirm('Удалить товар? Это нельзя отменить.')) return;
    setBusy(true);
    try {
      await api(`/api/author/products/${product.id}`, { method: 'DELETE' });
      onDeleted?.();
    } catch (er) {
      setErrors({ form: errorText(er) });
    } finally {
      setBusy(false);
    }
  }

  const err = (k: keyof Errors) => errors[k] && <p className="note err" role="alert">{errors[k]}</p>;

  return (
    <form className="pform" noValidate onSubmit={(ev) => { ev.preventDefault(); void save(); }}>
      <h1 className="page-title">{product ? 'Редактирование' : 'Новый товар'}</h1>
      {blocked && <p className="note err">Товар заблокирован модератором — статус менять нельзя</p>}
      <div className="block">
        <label className="field"><span>Название</span><input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} /></label>
        {err('title')}
        <label className="field"><span>Краткое описание</span><textarea rows={2} value={summary} maxLength={300} onChange={(e) => setSummary(e.target.value)} /></label>
        {err('summary')}
        <label className="field"><span>Описание</span><textarea rows={5} value={description} maxLength={5000} onChange={(e) => setDescription(e.target.value)} /></label>
        <label className="field">
          <span>Раздел</span>
          <select value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
            <option value="">Без раздела</option>
            {sections.map((s) => <option key={s.id} value={s.id}>{s.emoji} {s.title}</option>)}
          </select>
        </label>
        <label className="field">
          <span>Формат</span>
          <select value={format} onChange={(e) => setFormat(e.target.value as Format)}>
            {FORMATS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}
          </select>
        </label>
        <label className="field"><span>Цена, ₽</span><input inputMode="numeric" value={price} onChange={(e) => setPrice(e.target.value)} /></label>
        {err('price')}
        <label className="field"><span>Старая цена, ₽</span><input inputMode="numeric" value={oldPrice} onChange={(e) => setOldPrice(e.target.value)} /></label>
        {err('oldPrice')}
        {admin && (
          <>
            <label className="field"><span>Файлы (по одному file_id в строке)</span><textarea rows={3} value={files} onChange={(e) => setFiles(e.target.value)} /></label>
            {err('files')}
          </>
        )}
        {!admin && <label className="field"><span>Ссылка на покупку</span><input type="url" inputMode="url" placeholder="https://" value={buyUrl} maxLength={500} onChange={(e) => setBuyUrl(e.target.value)} /></label>}
        {!admin && err('buyUrl')}
      </div>

      <div className="block">
        <label className="field">
          <span>Обложка</span>
          <input type="file" accept={IMAGE_TYPES.join(',')} disabled={busy} onChange={(e) => { void pick(e.target.files, 'cover'); e.target.value = ''; }} />
        </label>
        {coverUrl && (
          <div className="pv">
            <img src={coverUrl} alt="Обложка товара" />
            <button type="button" className="link" onClick={() => setCoverUrl(null)}>Убрать</button>
          </div>
        )}
        {err('cover')}
        <label className="field">
          <span>Превью (до 3)</span>
          <input type="file" accept={IMAGE_TYPES.join(',')} disabled={busy || previews.length >= MAX_PREVIEWS} onChange={(e) => { void pick(e.target.files, 'preview'); e.target.value = ''; }} />
        </label>
        <div className="pvs">
          {previews.map((u, i) => (
            <div key={u} className="pv">
              <img src={u} alt={`Превью ${i + 1}`} />
              <button type="button" className="link" onClick={() => setPreviews((p) => p.filter((x) => x !== u))}>Убрать</button>
            </div>
          ))}
        </div>
        {err('previews')}
      </div>

      {!blocked && (
        <label className="block chk">
          <input type="checkbox" checked={publish} onChange={(e) => setPublish(e.target.checked)} />
          <span>Опубликовать в каталоге</span>
        </label>
      )}
      {err('form')}
      <div className="btns pad">
        <button type="button" className="ghost" onClick={onCancel}>Отмена</button>
        <button type="submit" className="mb" disabled={busy}>Сохранить</button>
      </div>
      {product && onDeleted && <button type="button" className="link del" disabled={busy} onClick={remove}>Удалить товар</button>}
    </form>
  );
}
