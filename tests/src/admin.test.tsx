import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { useRoute } from '../../src/lib/router';
import { AdminHome } from '../../src/screens/admin/AdminHome';
import { Broadcast } from '../../src/screens/admin/Broadcast';
import { Product } from '../../src/screens/Product';
import { Tariffs } from '../../src/screens/admin/Tariffs';
import { CatalogAdmin } from '../../src/screens/admin/CatalogAdmin';
import { Orders } from '../../src/screens/admin/Orders';
import { PromoLinks } from '../../src/screens/admin/PromoLinks';
import { Reports } from '../../src/screens/admin/Reports';
import { Unclaimed } from '../../src/screens/admin/Unclaimed';
import { Summary } from '../../src/screens/admin/Summary';
import { cleanup, ME, mockApi, mockTelegram, page } from './helpers';

beforeEach(() => void mockTelegram());
afterEach(cleanup);

const LINK = 'https://t.me/b/a?startapp=r_ig1';
const fill = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const stats = { users: 0, authors: 0, purchases: 0, revenuePurchases: 0, revenueAuthors: 0 };

test('промо-ссылка: после создания показывается готовая ссылка и «Скопировать» кладёт её в буфер', async () => {
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  const { calls } = mockApi({
    'GET /api/admin/promo-links': [],
    'POST /api/admin/promo-links': { code: 'ig1', label: 'Инстаграм', trialDays: 14, createdAt: 1, link: LINK, ...stats },
  });
  render(<PromoLinks />);
  fill('Код', 'ig1');
  fill('Подпись', 'Инстаграм');
  fill('Пробных дней', '14');
  fireEvent.click(screen.getByRole('button', { name: 'Создать ссылку' }));
  expect(await screen.findByText(LINK)).toBeInTheDocument();
  expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ code: 'ig1', label: 'Инстаграм', trialDays: 14 });
  fireEvent.click(screen.getByRole('button', { name: 'Скопировать' }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(LINK));
  expect(await screen.findByText('Скопировано')).toBeInTheDocument();
});

test('промо-ссылка: выручка показана двумя значениями — покупки и от авторов', async () => {
  mockApi({ 'GET /api/admin/promo-links': [{ code: 'ig1', label: '', trialDays: 7, createdAt: 1, link: LINK, ...stats, revenuePurchases: 1500, revenueAuthors: 2300 }] });
  render(<PromoLinks />);
  expect(await screen.findByText(/Выручка: покупки/)).toHaveTextContent(/1\s?500\s₽/);
  expect(screen.getByText(/Выручка: от авторов/)).toHaveTextContent(/2\s?300\s₽/);
});

test('промо-ссылка: без clipboard показывается выделяемое поле со ссылкой', async () => {
  Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
  mockApi({ 'GET /api/admin/promo-links': [{ code: 'ig1', label: '', trialDays: 7, createdAt: 1, link: LINK, ...stats }] });
  render(<PromoLinks />);
  fireEvent.click(await screen.findByRole('button', { name: 'Скопировать' }));
  expect(await screen.findByDisplayValue(LINK)).toBeInTheDocument();
});

test('промо-ссылка: неверный код не уходит на сервер', async () => {
  const { calls } = mockApi({ 'GET /api/admin/promo-links': [] });
  render(<PromoLinks />);
  fill('Код', 'Bad Code');
  fireEvent.click(screen.getByRole('button', { name: 'Создать ссылку' }));
  expect(await screen.findByText(/Код: a-z, 0-9/)).toBeInTheDocument();
  expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
});

test('жалобы: «Скрыть» убирает жалобу из открытых', async () => {
  let open = [{ id: 'r1', productId: 'p1', userId: 5, reason: 'Обман', status: 'open', createdAt: 1, productTitle: 'Плохой товар' }];
  const { calls } = mockApi({
    'GET /api/admin/reports': () => open,
    'POST /api/admin/reports/r1': () => { open = []; return { ...open, id: 'r1', status: 'hidden' }; },
  });
  render(<Reports />);
  expect(await screen.findByText('Плохой товар')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Скрыть товар' }));
  await waitFor(() => expect(screen.queryByText('Плохой товар')).not.toBeInTheDocument());
  expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ action: 'hide' });
});

const order = (over: Record<string, unknown> = {}) => ({ id: 'o1', authorId: 7, serviceId: 's1', comment: 'Сделайте', status: 'in_work', result: null, createdAt: 1, serviceTitle: 'Обложка', ...over });

test('заказы: «Выполнен» неактивна, пока нет результата; потом отправляет done + result', async () => {
  const { calls } = mockApi({
    'GET /api/admin/orders': [order()],
    'GET /api/admin/services': [],
    'PATCH /api/admin/orders/o1': order({ status: 'done', result: 'Готово' }),
  });
  render(<Orders />);
  const done = await screen.findByRole('button', { name: 'Выполнен' });
  expect(done).toBeDisabled();
  fill('Результат', 'Готово');
  expect(done).toBeEnabled();
  fireEvent.click(done);
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')!.body).toEqual({ status: 'done', result: 'Готово' }));
});

test('заказы: выполненный заказ не меняется — кнопок нет', async () => {
  mockApi({ 'GET /api/admin/orders': [order({ status: 'done', result: 'Ок' })], 'GET /api/admin/services': [] });
  render(<Orders />);
  expect(await screen.findByText(/Готово · /)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Выполнен' })).not.toBeInTheDocument();
});

test('рассылка: перед отправкой спрашивает подтверждение с числом получателей; двойной клик — один POST', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const { calls } = mockApi({
    'GET /api/admin/broadcasts/count': () => ({ count: 42 }),
    'POST /api/admin/broadcasts': async () => { await gate; return { id: 'b1', text: 'Привет', segment: 'authors', cursor: 0, status: 'running' }; },
  });
  render(<Broadcast />);
  fill('Текст рассылки', 'Привет');
  fill('Получатели', 'authors');
  fireEvent.click(screen.getByRole('button', { name: 'Отправить…' }));
  expect(await screen.findByText(/Отправить рассылку 42 получателям\?/)).toBeInTheDocument();
  expect(calls.find((c) => c.path.startsWith('/api/admin/broadcasts/count'))!.path).toBe('/api/admin/broadcasts/count?segment=authors');
  expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
  const yes = screen.getByRole('button', { name: 'Да, отправить' });
  fireEvent.click(yes);
  fireEvent.click(yes);
  release();
  expect(await screen.findByText(/Рассылка запущена/)).toBeInTheDocument();
  expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ text: 'Привет', segment: 'authors' });
});

test('рассылка: над полем текста — предупреждение про цены и ссылки', () => {
  mockApi({});
  render(<Broadcast />);
  const warn = screen.getByText('Не пишите цены и ссылки на сайт или оплату: за это Telegram может отключить бота');
  expect(warn.compareDocumentPosition(screen.getByLabelText('Текст рассылки')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test('рассылка: 0 получателей — отправить нельзя', async () => {
  mockApi({ 'GET /api/admin/broadcasts/count': { count: 0 } });
  render(<Broadcast />);
  fill('Текст рассылки', 'Привет');
  fireEvent.click(screen.getByRole('button', { name: 'Отправить…' }));
  expect(await screen.findByText('Получателей нет — отправлять некому')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Да, отправить' })).not.toBeInTheDocument();
});

const own = (over: Record<string, unknown> = {}) => ({
  id: 'p1', authorId: null, sectionId: null, title: 'Шаблон', summary: 'Короткое описание товара', description: '', coverUrl: null, previewUrls: [],
  price: 300, oldPrice: null, format: 'pdf', kind: 'own', buyUrl: null, status: 'draft', createdAt: 1, fileIds: [], ...over,
});

test('свой черновик виден в списке; file_id + «Опубликовать» → PATCH с fileIds и status published', async () => {
  const { calls } = mockApi({
    'GET /api/admin/sections': [],
    'GET /api/admin/collections': [],
    'GET /api/admin/products': [own()],
    'PATCH /api/admin/products/p1': own({ status: 'published', fileIds: ['AAA', 'BBB'] }),
  });
  render(<CatalogAdmin />);
  expect(await screen.findByText(/Черновик/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Управлять' }));
  fill(/Файлы/, 'AAA\n BBB \n');
  fireEvent.click(screen.getByRole('button', { name: 'Опубликовать' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')).toBeTruthy());
  expect(calls.find((c) => c.method === 'PATCH')!.body).toEqual({ fileIds: ['AAA', 'BBB'], status: 'published' });
});

test('публикация без файлов: ошибка сервера показывается; заблокированный — кнопка «Разблокировать»', async () => {
  const { calls } = mockApi({
    'GET /api/admin/sections': [],
    'GET /api/admin/collections': [],
    'GET /api/admin/products': [own(), own({ id: 'p2', title: 'Бан', status: 'blocked' })],
    'PATCH /api/admin/products/p1': { __status: 400, error: 'Для публикации своего товара нужны файлы' },
    'POST /api/admin/products/p2/unblock': own({ id: 'p2', status: 'draft' }),
  });
  render(<CatalogAdmin />);
  const open = await screen.findAllByRole('button', { name: 'Управлять' });
  fireEvent.click(open[0]);
  fireEvent.click(screen.getByRole('button', { name: 'Опубликовать' }));
  expect(await screen.findByText('Для публикации своего товара нужны файлы')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Управлять' }));
  fireEvent.click(screen.getByRole('button', { name: 'Разблокировать' }));
  await waitFor(() => expect(calls.some((c) => c.path === '/api/admin/products/p2/unblock')).toBe(true));
});

test('новый свой товар: форма автора в режиме админа — файлы, без ссылки на покупку; публикация без файлов не уходит', async () => {
  const { calls } = mockApi({
    'GET /api/admin/sections': [],
    'GET /api/admin/collections': [],
    'GET /api/admin/products': [],
    'POST /api/admin/products': own(),
  });
  render(<CatalogAdmin />);
  fireEvent.click(await screen.findByRole('button', { name: '+ Свой товар' }));
  expect(screen.queryByLabelText('Ссылка на покупку')).not.toBeInTheDocument();
  fill('Название', 'Шпаргалка');
  fill('Краткое описание', 'Короткое описание товара');
  fill('Цена, ₽', '300');
  fireEvent.click(screen.getByLabelText('Опубликовать в каталоге'));
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
  expect(await screen.findByText('Для публикации нужен хотя бы один файл')).toBeInTheDocument();
  expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
  fill(/Файлы/, 'AAA\nBBB');
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'POST')).toBeTruthy());
  expect(calls.find((c) => c.method === 'POST')!.body).toMatchObject({ title: 'Шпаргалка', price: 300, status: 'published', fileIds: ['AAA', 'BBB'] });
});

test('тарифы: поля с текущими значениями, уходит только изменённое; «без лимита» → slots null', async () => {
  const tariffs = [
    { code: 'sub', title: 'Подписка', price: 990, days: 30, slots: null },
    { code: 'top', title: 'Топ', price: 500, days: 7, slots: 3 },
  ];
  const { calls } = mockApi({
    'GET /api/admin/tariffs': tariffs,
    'PATCH /api/admin/tariffs/top': () => ({ ...tariffs[1], price: 600 }),
  });
  render(<Tariffs />);
  expect(await screen.findByLabelText('Цена, ₽ (Топ раздела)')).toHaveValue('500');
  fill('Цена, ₽ (Топ раздела)', '600');
  fireEvent.click(screen.getAllByRole('button', { name: 'Сохранить тариф' })[1]);
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')).toBeTruthy());
  expect(calls.find((c) => c.method === 'PATCH')!.body).toEqual({ price: 600 });
  expect(await screen.findByText(/Сейчас: 600/)).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText('Без лимита мест'));
  fireEvent.click(screen.getAllByRole('button', { name: 'Сохранить тариф' })[1]);
  await waitFor(() => expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(2));
  expect(calls.filter((c) => c.method === 'PATCH')[1].body).toEqual({ slots: null });
});

test('экран товара: админ видит «Заблокировать» и блокирует, обычный пользователь — нет', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  const { calls } = mockApi({
    'GET /api/me': { ...ME, isAdmin: true },
    'GET /api/products/p1': page(),
    'POST /api/admin/products/p1/block': page({ status: 'blocked' }),
  });
  const { unmount } = render(<Product id="p1" onOpen={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Заблокировать' }));
  expect(await screen.findByText('Товар заблокирован')).toBeInTheDocument();
  expect(calls.some((c) => c.path === '/api/admin/products/p1/block')).toBe(true);
  expect(screen.queryByRole('button', { name: 'Заблокировать' })).not.toBeInTheDocument();
  unmount();
  cleanup();
  mockTelegram();
  mockApi({ 'GET /api/products/p1': page() });
  render(<Product id="p1" onOpen={() => {}} />);
  await screen.findByText('Сон за 14 вечеров');
  expect(screen.queryByRole('button', { name: 'Заблокировать' })).not.toBeInTheDocument();
});

test('админка: пункты меню открывают подэкраны через роутер', async () => {
  mockApi({ 'GET /api/me': { ...ME, isAdmin: true } });
  const onView = vi.fn();
  render(<AdminHome onView={onView} />);
  fireEvent.click(await screen.findByRole('button', { name: /Жалобы/ }));
  expect(onView).toHaveBeenCalledWith('reports');
});

test('«Назад»: из подэкрана админки — в админку, из админки — на вкладку Профиль', async () => {
  mockApi({});
  const { result } = renderHook(() => useRoute());
  await act(async () => {});
  act(() => result.current.go({ tab: 'profile', screen: { name: 'admin', view: 'orders' } }));
  act(() => result.current.back());
  expect(result.current.route).toEqual({ tab: 'profile', screen: { name: 'admin' } });
  act(() => result.current.back());
  expect(result.current.route).toEqual({ tab: 'profile' });
});

const SUMMARY = { revenue: { purchase: 0, subscription: 0, promotion: 0, service: 0 }, ownSales: [], newUsers: 0, newAuthors: 0 };

test('сводка: переключатель «Ссылки на сайт» показывает адрес и сохраняет PUT { on }', async () => {
  let on = true;
  const { calls } = mockApi({
    'GET /api/admin/summary': SUMMARY,
    'GET /api/admin/site-links': () => ({ on, siteUrl: 'https://polka.test' }),
    'PUT /api/admin/site-links': (init: RequestInit) => ({ on: (on = JSON.parse(String(init.body)).on), siteUrl: 'https://polka.test' }),
  });
  render(<Summary />);
  const sw = await screen.findByRole('switch', { name: 'Ссылки на сайт' });
  expect(sw).toBeChecked();
  expect(screen.getByText('Выключите, если Telegram прислал предупреждение')).toBeInTheDocument();
  expect(screen.getByText('https://polka.test')).toBeInTheDocument();
  fireEvent.click(sw);
  await waitFor(() => expect(screen.getByRole('switch', { name: 'Ссылки на сайт' })).not.toBeChecked());
  expect(calls.find((c) => c.method === 'PUT')!.body).toEqual({ on: false });
});

test('сводка: сайта нет — «Сайт не настроен», переключатель недоступен', async () => {
  mockApi({ 'GET /api/admin/summary': SUMMARY, 'GET /api/admin/site-links': { on: true, siteUrl: null } });
  render(<Summary />);
  expect(await screen.findByText('Сайт не настроен')).toBeInTheDocument();
  expect(screen.getByRole('switch', { name: 'Ссылки на сайт' })).toBeDisabled();
});

test('сводка: ошибка сохранения показана рядом, переключатель остаётся прежним', async () => {
  mockApi({
    'GET /api/admin/summary': SUMMARY,
    'GET /api/admin/site-links': { on: true, siteUrl: 'https://polka.test' },
    'PUT /api/admin/site-links': { __status: 500, error: 'База недоступна' },
  });
  render(<Summary />);
  fireEvent.click(await screen.findByRole('switch', { name: 'Ссылки на сайт' }));
  expect(await screen.findByText('База недоступна')).toBeInTheDocument();
  expect(screen.getByRole('switch', { name: 'Ссылки на сайт' })).toBeChecked();
});

// --- Непривязанные оплаты ---

const PAY1 = '00000000-0000-4000-8000-000000000010';
const UNCLAIMED = [{ id: PAY1, title: 'Гайд', amount: 490, paidAt: 1_700_000_000 }];

test('непривязанные: список с названием, суммой, датой по Москве и id платежа; меню ведёт на экран', async () => {
  mockApi({ 'GET /api/admin/unclaimed': UNCLAIMED });
  const first = render(<Unclaimed />);
  expect(await screen.findByText('Гайд')).toBeInTheDocument();
  expect(screen.getByText(/490\s₽/)).toBeInTheDocument();
  expect(screen.getByText(/15\.11\.2023/)).toBeInTheDocument();
  expect(screen.getByText(PAY1)).toBeInTheDocument();
  first.unmount();
  cleanup();
  mockTelegram();
  mockApi({ 'GET /api/me': { ...ME, isAdmin: true } });
  const onView = vi.fn();
  render(<AdminHome onView={onView} />);
  fireEvent.click(await screen.findByRole('button', { name: /Непривязанные оплаты/ }));
  expect(onView).toHaveBeenCalledWith('unclaimed');
});

test('непривязанные: пусто — «Все оплаты привязаны», форма «Перепривязать» всё равно есть', async () => {
  mockApi({ 'GET /api/admin/unclaimed': [] });
  render(<Unclaimed />);
  expect(await screen.findByText('Все оплаты привязаны')).toBeInTheDocument();
  expect(screen.getByText('Перепривязать')).toBeInTheDocument();
  expect(screen.getByLabelText('ID платежа')).toBeInTheDocument();
  expect(screen.getByLabelText('Telegram id')).toBeInTheDocument();
});

test('непривязанные: «Привязать» в строке подставляет id платежа в форму', async () => {
  mockApi({ 'GET /api/admin/unclaimed': UNCLAIMED });
  render(<Unclaimed />);
  fireEvent.click(await screen.findByRole('button', { name: 'Привязать' }));
  expect(screen.getByLabelText('ID платежа')).toHaveValue(PAY1);
});

test('перепривязка: подтверждение с id и Telegram id, отказ — запроса нет; согласие — запрос, результат, список обновлён', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const { calls } = mockApi({
    'GET /api/admin/unclaimed': UNCLAIMED,
    [`POST /api/admin/payments/${PAY1}/assign`]: { delivered: true },
  });
  render(<Unclaimed />);
  await screen.findByText('Гайд');
  fill('ID платежа', ` ${PAY1} `);
  fill('Telegram id', '7');
  fireEvent.click(screen.getByRole('button', { name: 'Привязать к Telegram id' }));
  expect(confirm).toHaveBeenCalledWith(`Привязать оплату ${PAY1} к Telegram id 7? Файлы уйдут этому человеку.`);
  expect(calls.some((c) => c.method === 'POST')).toBe(false);
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByRole('button', { name: 'Привязать к Telegram id' }));
  expect(await screen.findByText('Файлы отправлены')).toBeInTheDocument();
  expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ userId: 7 });
  await waitFor(() => expect(calls.filter((c) => c.path === '/api/admin/unclaimed')).toHaveLength(2));
});

test('перепривязка: файлы не ушли — отдельный текст; ошибка сервера — под формой; неверные поля не уходят на сервер', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  const { calls } = mockApi({
    'GET /api/admin/unclaimed': [],
    [`POST /api/admin/payments/${PAY1}/assign`]: { delivered: false },
  });
  const first = render(<Unclaimed />);
  await screen.findByText('Все оплаты привязаны');
  const go = () => fireEvent.click(screen.getByRole('button', { name: 'Привязать к Telegram id' }));
  fill('ID платежа', PAY1);
  fill('Telegram id', 'abc');
  go();
  expect(await screen.findByText('Telegram id — положительное число')).toBeInTheDocument();
  fill('Telegram id', '8');
  fill('ID платежа', '');
  go();
  expect(await screen.findByText('Укажите id платежа')).toBeInTheDocument();
  expect(calls.some((c) => c.method === 'POST')).toBe(false);
  fill('ID платежа', PAY1);
  go();
  expect(await screen.findByText('Привязано, но файлы не ушли: человек не запускал бота или файлов нет')).toBeInTheDocument();
  first.unmount();
  cleanup();
  mockTelegram();
  mockApi({ 'GET /api/admin/unclaimed': [], [`POST /api/admin/payments/${PAY1}/assign`]: { __status: 400, error: 'Пользователь ещё не запускал бота' } });
  render(<Unclaimed />);
  await screen.findByText('Все оплаты привязаны');
  fill('ID платежа', PAY1);
  fill('Telegram id', '8');
  go();
  expect(await screen.findByText('Пользователь ещё не запускал бота')).toBeInTheDocument();
});

test('Unclaimed: 409 «У этого человека уже есть эта покупка» показывается под формой', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  mockApi({ 'GET /api/admin/unclaimed': [], [`POST /api/admin/payments/${PAY1}/assign`]: { __status: 409, error: 'У этого человека уже есть эта покупка' } });
  render(<Unclaimed />);
  await screen.findByText('Все оплаты привязаны');
  fill('ID платежа', PAY1);
  fill('Telegram id', '8');
  fireEvent.submit(screen.getByLabelText('ID платежа').closest('form')!);
  expect(await screen.findByRole('alert')).toHaveTextContent('У этого человека уже есть эта покупка');
});
