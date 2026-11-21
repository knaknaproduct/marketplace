import { useState } from 'react';
import type { AuthorProfile, Product } from '../../../shared/types';
import type { HomePage } from '../../../server/routes/catalog';
import { Empty, ErrorBox, Loading } from '../../components/Status';
import { api } from '../../lib/api';
import type { AuthorView } from '../../lib/router';
import { meErrorText, resetMe, useMe } from '../../lib/me';
import { errorText, useLoad } from '../../lib/useLoad';
import { linkError, ProductForm } from './ProductForm';
import { Promotions } from './Promotions';
import { Services } from './Services';
import { Stats } from './Stats';
import { Subscription } from './Subscription';

const STATUS: Record<Product['status'], string> = { draft: 'Черновик', published: 'Опубликован', blocked: 'Заблокирован' };
const money = (n: number) => `${n.toLocaleString('ru-RU')} ₽`;

/** Регистрация автора: имя и ссылка для связи. */
function BecomeAuthor({ onDone }: { onDone(): void }) {
  const [name, setName] = useState('');
  const [link, setLink] = useState('');
  const [errors, setErrors] = useState<{ name?: string; link?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (busy) return;
    const e = {
      name: name.trim().length < 2 ? 'Имя — от 2 символов' : undefined,
      link: link.trim() ? linkError(link) ?? undefined : 'Укажите ссылку для связи (https://t.me/…)',
    };
    setErrors(e);
    if (e.name || e.link) return;
    setBusy(true);
    try {
      await api<AuthorProfile>('/api/author', { method: 'POST', body: JSON.stringify({ displayName: name.trim(), contactUrl: link.trim() }) });
      resetMe();
      onDone();
    } catch (er) {
      setErrors({ form: errorText(er) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="pform" noValidate onSubmit={(ev) => { ev.preventDefault(); void submit(); }}>
      <h1 className="page-title">Стать автором</h1>
      <p className="note">Публикуйте свои товары на площадке. Покупатели свяжутся с вами по ссылке.</p>
      <div className="block">
        <label className="field"><span>Имя автора</span><input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></label>
        {errors.name && <p className="note err" role="alert">{errors.name}</p>}
        <label className="field"><span>Ссылка для связи</span><input type="url" inputMode="url" placeholder="https://t.me/…" value={link} maxLength={500} onChange={(e) => setLink(e.target.value)} /></label>
        {errors.link && <p className="note err" role="alert">{errors.link}</p>}
      </div>
      {errors.form && <p className="note err" role="alert">{errors.form}</p>}
      <div className="btns pad">
        <button type="submit" className="mb" disabled={busy}>Стать автором</button>
      </div>
    </form>
  );
}

function Cabinet({ author, view, setView }: { author: AuthorProfile; view?: AuthorView; setView(v?: AuthorView): void }) {
  const products = useLoad(() => api<Product[]>('/api/author/products'));
  const home = useLoad(() => api<HomePage>('/api/home'));
  const sections = home.data?.sections ?? [];
  const list = products.data ?? [];
  const toMain = () => { setView(); products.reload(); };
  const sub = (title: string, body: React.ReactNode) => (
    <>
      <button className="back-link" onClick={() => setView()}>‹ Кабинет</button>
      <h1 className="page-title">{title}</h1>
      {body}
    </>
  );

  if (typeof view === 'object') {
    const product = list.find((p) => p.id === view.edit);
    if (!product) return products.error ? <ErrorBox text={products.error} onRetry={products.reload} /> : <Loading />;
    return <ProductForm product={product} sections={sections} onSaved={toMain} onCancel={() => setView()} onDeleted={toMain} />;
  }
  if (view === 'new') return <ProductForm sections={sections} onSaved={toMain} onCancel={() => setView()} />;
  if (view === 'stats') return sub('Статистика', <Stats products={list} />);
  if (view === 'promo') return sub('Продвижение', <Promotions products={list} />);
  if (view === 'services') return sub('Услуги площадки', <Services />);

  return (
    <>
      <h1 className="page-title">Кабинет автора</h1>
      <Subscription author={author} />
      <div className="list menu">
        {([['stats', 'Статистика', 'Просмотры и переходы'], ['promo', 'Продвижение', 'Топ, баннер, рассылка'], ['services', 'Услуги площадки', 'Заказать работу']] as const).map(([v, t, s]) => (
          <button key={v} className="li" onClick={() => setView(v)}>
            <span className="x"><b>{t}</b><span className="sub">{s}</span></span>
            <span className="chev" aria-hidden="true">›</span>
          </button>
        ))}
      </div>
      <div className="h"><h3>Мои товары</h3><button onClick={() => setView('new')}>+ Новый товар</button></div>
      {products.error && <ErrorBox text={products.error} onRetry={products.reload} />}
      {!products.data && !products.error && <Loading />}
      {products.data && list.length === 0 && <Empty>Пока нет товаров</Empty>}
      {list.length > 0 && (
        <div className="list">
          {list.map((p) => (
            <button key={p.id} className="li" onClick={() => setView({ edit: p.id })}>
              <span className="x"><b>{p.title}</b><span className="sub">{STATUS[p.status]} · {money(p.price)}</span></span>
              <span className="chev" aria-hidden="true">›</span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

export function AuthorHome({ view: routed, onView }: { view?: AuthorView; onView?(v?: AuthorView): void } = {}) {
  // Без роутера (тесты) подэкран живёт локально.
  const [local, setLocal] = useState<AuthorView | undefined>();
  const view = onView ? routed : local;
  const setView = onView ?? setLocal;
  const { me, error, retry } = useMe();
  if (error) return <ErrorBox text={meErrorText(error)} onRetry={retry} />;
  if (!me) return <Loading />;
  if (!me.author) return <BecomeAuthor onDone={retry} />;
  return <Cabinet author={me.author} view={view} setView={setView} />;
}
