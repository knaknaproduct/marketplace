import { parseDescription } from '../../scripts/parse-description';

const FIXTURE = `# «Тестовый продукт» — продающее описание (12 блоков)

> служебная заметка, в карточку не идёт

## 1. Дескриптор

**Для тех, кто тестирует парсер и хочет видеть аккуратное описание.**

## 2. Заголовок + подзаголовок

# Как «метод X» за 1 вечер даёт результат — без лишнего

**Даже если ты никогда этого не делал.**

## 3. Боль

Это в карточку не идёт.

## 4. Решение

**Проблема не в тебе.**

Работает в 3 шага:

1. **Шаг один.** Описание.

## 5. Что внутри

- **Первый пункт** — пояснение
- **Второй пункт** — пояснение

## 6. Бонусы

🎁 **Бонус #1** (обычно 290₽) — БЕСПЛАТНО

## 7. Всё, что ты получаешь

- PDF — 990₽

**Общая ценность: 2 550₽**
**Твоя цена сегодня: ~~2 550₽~~ → 490₽**

## 8. Срочность

**490₽ — только для первых 50.** Дальше — 790₽.
`;

test('разбирает название, цену, summary и description', () => {
  const r = parseDescription(FIXTURE);
  expect(r.title).toBe('Тестовый продукт');
  expect(r.price).toBe(490);
  expect(r.summary).toBe('Для тех, кто тестирует парсер и хочет видеть аккуратное описание.');
  expect(r.description).toContain('Как «метод X» за 1 вечер даёт результат — без лишнего');
  expect(r.description).toContain('Проблема не в тебе.');
  expect(r.description).toContain('Что внутри');
  expect(r.description).toContain('- Первый пункт — пояснение');
  expect(r.description).not.toContain('**');
  expect(r.description).not.toContain('служебная');
  expect(r.description).not.toContain('Это в карточку не идёт');
  expect(r.warnings).toEqual([]);
});

test('цена без зачёркнутой старой: «Твоя цена сегодня: 490₽»', () => {
  const r = parseDescription(FIXTURE.replace('~~2 550₽~~ → 490₽', '490₽'));
  expect(r.price).toBe(490);
});

test('нет цены → price null и предупреждение', () => {
  const r = parseDescription(FIXTURE.replace(/\*\*Твоя цена сегодня.*\n/, ''));
  expect(r.price).toBeNull();
  expect(r.warnings.join(' ')).toMatch(/цен/i);
});

test('summary длиннее 300 символов обрезается по слову с многоточием', () => {
  const long = 'слово '.repeat(80).trim();
  const r = parseDescription(FIXTURE.replace('Для тех, кто тестирует парсер и хочет видеть аккуратное описание.', long));
  expect(r.summary.length).toBeLessThanOrEqual(300);
  expect(r.summary.endsWith('…')).toBe(true);
});

test('description не длиннее 5000 символов', () => {
  const r = parseDescription(FIXTURE.replace('- **Второй пункт** — пояснение', Array.from({ length: 400 }, (_, i) => `- **Пункт ${i}** — пояснение пояснение`).join('\n')));
  expect(r.description.length).toBeLessThanOrEqual(5000);
});

test('нет блоков → пустые поля и предупреждения', () => {
  const r = parseDescription('# Пусто\n\nтекст');
  expect(r.title).toBe('Пусто');
  expect(r.summary).toBe('');
  expect(r.warnings.length).toBeGreaterThan(0);
});
