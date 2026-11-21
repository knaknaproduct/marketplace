import { useState } from 'react';
import type { Collection, Format, Product, Section } from '../../../shared/types';
import type { ProductCard } from '../../../server/routes/catalog';
import { Empty, ErrorBox, Loading } from '../../components/Status';
import { api } from '../../lib/api';
import { useAction, useLoad } from '../../lib/useLoad';

const FORMATS: [Format, string][] = [['pdf', 'PDF'], ['table', 'Таблица'], ['course', 'Курс'], ['audio', 'Аудио'], ['bundle', 'Набор']];
const money = (n: number) => `${n.toLocaleString('ru-RU')} ₽`;
const lines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean);
const ids = (s: string) => [...new Set(s.split(/[\s,;]+/).filter(Boolean))];
const intOf = (s: string) => (/^\d+$/.test(s.trim()) ? Number(s.trim()) : NaN);

/** Раздел: создание и правка (название, эмодзи, порядок), удаление. */
function SectionRow({ s, onChanged }: { s?: Section; onChanged(): void }) {
  const [title, setTitle] = useState(s?.title ?? '');
  const [emoji, setEmoji] = useState(s?.emoji ?? '');
  const [sort, setSort] = useState(String(s?.sort ?? 0));
  const [formErr, setFormErr] = useState<string | null>(null);
  const act = useAction();

  async function save() {
    setFormErr(null);
    if (!title.trim()) return setFormErr('Введите название раздела');
    if (!Number.isInteger(intOf(sort))) return setFormErr('Порядок — целое число');
    const body = JSON.stringify({ title: title.trim(), emoji: emoji.trim(), sort: intOf(sort) });
    const ok = await act.run(() => api(s ? `/api/admin/sections/${s.id}` : '/api/admin/sections', { method: s ? 'PATCH' : 'POST', body }));
    if (!ok) return;
    if (!s) { setTitle(''); setEmoji(''); setSort('0'); }
    onChanged();
  }
  async function remove() {
    if (!s || !window.confirm('Удалить раздел?')) return;
    if ((await act.run(async () => { await api(`/api/admin/sections/${s.id}`, { method: 'DELETE' }); return true; })) !== undefined) onChanged();
  }
  return (
    <form className="block" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <label className="field"><span>{s ? `Раздел «${s.title}»` : 'Название раздела'}</span><input aria-label={s ? `Название раздела ${s.title}` : 'Название раздела'} value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} /></label>
      <label className="field"><span>Эмодзи</span><input value={emoji} maxLength={8} onChange={(e) => setEmoji(e.target.value)} /></label>
      <label className="field"><span>Порядок</span><input inputMode="numeric" value={sort} onChange={(e) => setSort(e.target.value)} /></label>
      {(formErr || act.error) && <p className="note err" role="alert">{formErr ?? act.error}</p>}
      <div className="btns">
        <button type="submit" className="mb sm" disabled={act.busy}>{s ? 'Сохранить раздел' : 'Добавить раздел'}</button>
        {s && <button type="button" className="link del" disabled={act.busy} onClick={remove}>Удалить</button>}
      </div>
    </form>
  );
}

/** Подборка: название, описание, id товаров через пробел/запятую/перенос. */
function CollectionRow({ c, onChanged }: { c?: Collection; onChanged(): void }) {
  const [title, setTitle] = useState(c?.title ?? '');
  const [description, setDescription] = useState(c?.description ?? '');
  const [sort, setSort] = useState(String(c?.sort ?? 0));
  const [productIds, setProductIds] = useState((c?.productIds ?? []).join('\n'));
  const [formErr, setFormErr] = useState<string | null>(null);
  const act = useAction();

  async function save() {
    setFormErr(null);
    if (!title.trim()) return setFormErr('Введите название подборки');
    if (!Number.isInteger(intOf(sort))) return setFormErr('Порядок — целое число');
    const body = JSON.stringify({ title: title.trim(), description: description.trim(), sort: intOf(sort), productIds: ids(productIds) });
    const ok = await act.run(() => api(c ? `/api/admin/collections/${c.id}` : '/api/admin/collections', { method: c ? 'PATCH' : 'POST', body }));
    if (!ok) return;
    if (!c) { setTitle(''); setDescription(''); setSort('0'); setProductIds(''); }
    onChanged();
  }
  async function remove() {
    if (!c || !window.confirm('Удалить подборку?')) return;
    if ((await act.run(async () => { await api(`/api/admin/collections/${c.id}`, { method: 'DELETE' }); return true; })) !== undefined) onChanged();
  }
  const n = c ? ` ${c.title}` : '';
  return (
    <form className="block" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <label className="field"><span>{c ? `Подборка «${c.title}»` : 'Название подборки'}</span><input aria-label={`Название подборки${n}`} value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} /></label>
      <label className="field"><span>Описание</span><textarea rows={2} maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
      <label className="field"><span>Порядок</span><input inputMode="numeric" value={sort} onChange={(e) => setSort(e.target.value)} /></label>
      <label className="field"><span>Товары (id по одному в строке, до 100)</span><textarea rows={3} value={productIds} onChange={(e) => setProductIds(e.target.value)} /></label>
      {(formErr || act.error) && <p className="note err" role="alert">{formErr ?? act.error}</p>}
      <div className="btns">
        <button type="submit" className="mb sm" disabled={act.busy}>{c ? 'Сохранить подборку' : 'Добавить подборку'}</button>
        {c && <button type="button" className="link del" disabled={act.busy} onClick={remove}>Удалить</button>}
      </div>
    </form>
  );
}

/** Новый свой товар («Полка»): файлы — file_id бота; для публикации нужен хотя бы один. */
function OwnProductForm({ sections, onDone, onCancel }: { sections: Section[]; onDone(): void; onCancel(): void }) {
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [description, setDescription] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [format, setFormat] = useState<Format>('pdf');
  const [price, setPrice] = useState('');
  const [files, setFiles] = useState('');
  const [publish, setPublish] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);
  const act = useAction();

  async function save() {
    setFormErr(null);
    const fileIds = lines(files);
    const p = intOf(price);
    if (title.trim().length < 3) return setFormErr('Название — от 3 символов');
    if (summary.trim().length < 10) return setFormErr('Краткое описание — от 10 символов');
    if (!Number.isInteger(p) || p < 1 || p > 100_000) return setFormErr('Цена — целое число от 1 до 100 000');
    if (publish && fileIds.length === 0) return setFormErr('Для публикации нужен хотя бы один файл');
    const body = {
      title: title.trim(), summary: summary.trim(), description: description.trim(), sectionId: sectionId || null,
      format, price: p, fileIds, status: publish ? 'published' : 'draft',
    };
    if (await act.run(() => api<Product>('/api/admin/products', { method: 'POST', body: JSON.stringify(body) }))) onDone();
  }

  return (
    <form className="pform" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="block">
        <label className="field"><span>Название</span><input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} /></label>
        <label className="field"><span>Краткое описание</span><textarea rows={2} maxLength={300} value={summary} onChange={(e) => setSummary(e.target.value)} /></label>
        <label className="field"><span>Описание</span><textarea rows={4} maxLength={5000} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
        <label className="field"><span>Раздел</span>
          <select value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
            <option value="">Без раздела</option>
            {sections.map((s) => <option key={s.id} value={s.id}>{s.emoji} {s.title}</option>)}
          </select>
        </label>
        <label className="field"><span>Формат</span>
          <select value={format} onChange={(e) => setFormat(e.target.value as Format)}>
            {FORMATS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}
          </select>
        </label>
        <label className="field"><span>Цена, ₽</span><input inputMode="numeric" value={price} onChange={(e) => setPrice(e.target.value)} /></label>
        <label className="field"><span>Файлы (по одному file_id в строке)</span><textarea rows={3} value={files} onChange={(e) => setFiles(e.target.value)} /></label>
      </div>
      <label className="block chk"><input type="checkbox" checked={publish} onChange={(e) => setPublish(e.target.checked)} /><span>Опубликовать</span></label>
      {(formErr || act.error) && <p className="note err" role="alert">{formErr ?? act.error}</p>}
      <div className="btns pad">
        <button type="button" className="ghost" onClick={onCancel}>Отмена</button>
        <button type="submit" className="mb" disabled={act.busy}>Сохранить</button>
      </div>
    </form>
  );
}

/** Действия над своим товаром: цена/файлы, снять с публикации, заблокировать, продвинуть. */
function OwnProductRow({ p, onChanged }: { p: ProductCard; onChanged(): void }) {
  const [open, setOpen] = useState(false);
  const [price, setPrice] = useState('');
  const [files, setFiles] = useState('');
  const [type, setType] = useState<'top' | 'banner' | 'mailing'>('top');
  const [days, setDays] = useState('7');
  const [formErr, setFormErr] = useState<string | null>(null);
  const [okMsg, setOkMsg] = useState<string | null>(null);
  const act = useAction();

  const patch = async (body: Record<string, unknown>, then?: () => void) => {
    setFormErr(null);
    setOkMsg(null);
    if (await act.run(() => api(`/api/admin/products/${p.id}`, { method: 'PATCH', body: JSON.stringify(body) }))) (then ?? onChanged)();
  };
  function saveFields() {
    const body: Record<string, unknown> = {};
    if (price.trim()) {
      const v = intOf(price);
      if (!Number.isInteger(v) || v < 1 || v > 100_000) return setFormErr('Цена — целое число от 1 до 100 000');
      body.price = v;
    }
    if (lines(files).length) body.fileIds = lines(files);
    if (!Object.keys(body).length) return setFormErr('Заполните цену или файлы');
    void patch(body);
  }
  async function block() {
    if (!window.confirm('Заблокировать товар?')) return;
    if (await act.run(() => api(`/api/admin/products/${p.id}/block`, { method: 'POST' }))) onChanged();
  }
  async function promote() {
    setFormErr(null);
    const d = intOf(days);
    if (type !== 'mailing' && !(d >= 1 && d <= 365)) return setFormErr('Дней — от 1 до 365');
    const ok = await act.run(() => api('/api/admin/promotions', { method: 'POST', body: JSON.stringify({ productId: p.id, type, ...(type === 'mailing' ? {} : { days: d }) }) }));
    if (ok) setOkMsg('Продвижение запущено');
  }

  return (
    <div className="block">
      <b>{p.title}</b> <span className="sub">· {money(p.price)}</span>
      <button className="link" onClick={() => setOpen(!open)}>{open ? 'Свернуть' : 'Управлять'}</button>
      {open && (
        <>
          <label className="field"><span>Новая цена, ₽</span><input inputMode="numeric" value={price} placeholder="не менять" onChange={(e) => setPrice(e.target.value)} /></label>
          <label className="field"><span>Заменить файлы (file_id по одному в строке)</span><textarea rows={2} value={files} onChange={(e) => setFiles(e.target.value)} /></label>
          <div className="btns">
            <button className="mb sm" disabled={act.busy} onClick={saveFields}>Сохранить</button>
            <button className="ghost" disabled={act.busy} onClick={() => patch({ status: 'draft' })}>В черновик</button>
          </div>
          <div className="btns">
            <select aria-label="Вид продвижения" value={type} onChange={(e) => setType(e.target.value as typeof type)}>
              <option value="top">Топ раздела</option><option value="banner">Баннер</option><option value="mailing">Рассылка</option>
            </select>
            {type !== 'mailing' && <input aria-label="Дней продвижения" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />}
            <button className="mb sm" disabled={act.busy} onClick={promote}>Продвинуть</button>
          </div>
          {okMsg && <p className="note ok" role="status">{okMsg}</p>}
          {(formErr || act.error) && <p className="note err" role="alert">{formErr ?? act.error}</p>}
          <button className="link del" disabled={act.busy} onClick={block}>Заблокировать</button>
        </>
      )}
    </div>
  );
}

function OwnProducts({ sections }: { sections: Section[] }) {
  const list = useLoad(() => api<{ items: ProductCard[]; next: number | null }>('/api/products'));
  const [creating, setCreating] = useState(false);
  const [unblockId, setUnblockId] = useState('');
  const act = useAction();
  const own = list.data?.items.filter((p) => p.kind === 'own') ?? [];

  async function unblock() {
    if (!unblockId.trim()) return;
    if (await act.run(() => api(`/api/admin/products/${unblockId.trim()}/unblock`, { method: 'POST' }))) {
      setUnblockId('');
      list.reload();
    }
  }
  if (creating) return <OwnProductForm sections={sections} onCancel={() => setCreating(false)} onDone={() => { setCreating(false); list.reload(); }} />;
  return (
    <>
      <div className="h"><h3>Свои товары</h3><button onClick={() => setCreating(true)}>+ Свой товар</button></div>
      {list.error && <ErrorBox text={list.error} onRetry={list.reload} />}
      {!list.data && !list.error && <Loading />}
      {list.data && own.length === 0 && <Empty>Своих товаров в каталоге нет</Empty>}
      {own.map((p) => <OwnProductRow key={p.id} p={p} onChanged={list.reload} />)}
      <div className="block">
        <label className="field"><span>Разблокировать товар по id (вернётся в черновик)</span><input value={unblockId} onChange={(e) => setUnblockId(e.target.value)} /></label>
        {act.error && <p className="note err" role="alert">{act.error}</p>}
        <button className="mb sm" disabled={act.busy || !unblockId.trim()} onClick={unblock}>Разблокировать</button>
      </div>
    </>
  );
}

export function CatalogAdmin() {
  const sections = useLoad(() => api<Section[]>('/api/admin/sections'));
  const collections = useLoad(() => api<Collection[]>('/api/admin/collections'));
  return (
    <>
      <OwnProducts sections={sections.data ?? []} />
      <div className="lbl">Разделы</div>
      {sections.error && <ErrorBox text={sections.error} onRetry={sections.reload} />}
      {sections.data?.map((s) => <SectionRow key={s.id + s.title + s.emoji + s.sort} s={s} onChanged={sections.reload} />)}
      <SectionRow onChanged={sections.reload} />
      <div className="lbl">Подборки</div>
      {collections.error && <ErrorBox text={collections.error} onRetry={collections.reload} />}
      {collections.data?.map((c) => <CollectionRow key={c.id + c.title + c.sort + c.productIds.join()} c={c} onChanged={collections.reload} />)}
      <CollectionRow onChanged={collections.reload} />
    </>
  );
}
