import { useState } from 'react';
import type { Collection, Product, Section } from '../../../shared/types';
import { Empty, ErrorBox, Loading } from '../../components/Status';
import { api } from '../../lib/api';
import { useAction, useLoad } from '../../lib/useLoad';
import { type AdminProduct, ProductForm } from '../author/ProductForm';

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

const STATUS: Record<Product['status'], string> = { draft: 'Черновик', published: 'Опубликован', blocked: 'Заблокирован' };

/** Свой товар в списке: файлы + «Опубликовать», блокировка/разблокировка, продвижение, полное редактирование. */
function OwnProductRow({ p, sections, onChanged }: { p: AdminProduct; sections: Section[]; onChanged(): void }) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [files, setFiles] = useState(p.fileIds.join('\n'));
  const [type, setType] = useState<'top' | 'banner' | 'mailing'>('top');
  const [days, setDays] = useState('7');
  const [formErr, setFormErr] = useState<string | null>(null);
  const [okMsg, setOkMsg] = useState<string | null>(null);
  const act = useAction();

  if (editing) {
    return <ProductForm admin product={p} sections={sections} onCancel={() => setEditing(false)} onSaved={() => { setEditing(false); onChanged(); }} />;
  }

  const patch = async (body: Record<string, unknown>) => {
    setFormErr(null);
    setOkMsg(null);
    if (await act.run(() => api(`/api/admin/products/${p.id}`, { method: 'PATCH', body: JSON.stringify(body) }))) onChanged();
  };
  const publish = () => patch({ fileIds: lines(files), status: 'published' });
  async function setBlocked(block: boolean) {
    if (block && !window.confirm('Заблокировать товар?')) return;
    if (await act.run(() => api(`/api/admin/products/${p.id}/${block ? 'block' : 'unblock'}`, { method: 'POST' }))) onChanged();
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
      <b>{p.title}</b> <span className="sub">· {STATUS[p.status]} · {money(p.price)} · файлов: {p.fileIds.length}</span>
      <button className="link" onClick={() => setOpen(!open)}>{open ? 'Свернуть' : 'Управлять'}</button>
      {open && (
        <>
          {p.status !== 'blocked' && (
            <label className="field"><span>Файлы (по одному file_id в строке) · {p.title}</span><textarea rows={2} value={files} onChange={(e) => setFiles(e.target.value)} /></label>
          )}
          <div className="btns">
            <button className="ghost" disabled={act.busy} onClick={() => setEditing(true)}>Править</button>
            {p.status === 'draft' && <button className="mb sm" disabled={act.busy} onClick={publish}>Опубликовать</button>}
            {p.status === 'published' && <button className="ghost" disabled={act.busy} onClick={() => patch({ fileIds: lines(files) })}>Сохранить файлы</button>}
            {p.status === 'published' && <button className="ghost" disabled={act.busy} onClick={() => patch({ status: 'draft' })}>В черновик</button>}
          </div>
          {p.status === 'published' && (
            <div className="btns">
              <select aria-label="Вид продвижения" value={type} onChange={(e) => setType(e.target.value as typeof type)}>
                <option value="top">Топ раздела</option><option value="banner">Баннер</option><option value="mailing">Рассылка</option>
              </select>
              {type !== 'mailing' && <input aria-label="Дней продвижения" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />}
              <button className="mb sm" disabled={act.busy} onClick={promote}>Продвинуть</button>
            </div>
          )}
          {okMsg && <p className="note ok" role="status">{okMsg}</p>}
          {(formErr || act.error) && <p className="note err" role="alert">{formErr ?? act.error}</p>}
          {p.status === 'blocked'
            ? <button className="mb sm" disabled={act.busy} onClick={() => setBlocked(false)}>Разблокировать</button>
            : <button className="link del" disabled={act.busy} onClick={() => setBlocked(true)}>Заблокировать</button>}
        </>
      )}
    </div>
  );
}

function OwnProducts({ sections }: { sections: Section[] }) {
  const list = useLoad(() => api<AdminProduct[]>('/api/admin/products'));
  const [creating, setCreating] = useState(false);
  if (creating) return <ProductForm admin sections={sections} onCancel={() => setCreating(false)} onSaved={() => { setCreating(false); list.reload(); }} />;
  return (
    <>
      <div className="h"><h3>Свои товары</h3><button onClick={() => setCreating(true)}>+ Свой товар</button></div>
      {list.error && <ErrorBox text={list.error} onRetry={list.reload} />}
      {!list.data && !list.error && <Loading />}
      {list.data?.length === 0 && <Empty>Своих товаров пока нет</Empty>}
      {list.data?.map((p) => <OwnProductRow key={p.id + p.status + p.fileIds.join()} p={p} sections={sections} onChanged={list.reload} />)}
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
