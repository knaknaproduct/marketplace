// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { findProducts } from '../../scripts/find-products';

const DESC = 'Описание — 12 блоков.md';
let root: string;

const put = (...parts: string[]): string => {
  const path = join(root, ...parts);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, 'x');
  return path;
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'find-products-'));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

test('продукт в группе: описание в «Запуск», макет в «Запуск/Визуал» важнее PDF', () => {
  const desc = put('Мамы', 'Продукт — А', 'Запуск', DESC);
  const mockup = put('Мамы', 'Продукт — А', 'Запуск', 'Визуал', 'Макап обложки.png');
  put('Мамы', 'Продукт — А', 'А.pdf');
  expect(findProducts(root)).toEqual([{ name: 'Продукт — А', descPath: desc, coverSource: mockup }]);
});

test('прежняя плоская структура: описание в корне продукта, обложка из PDF', () => {
  const desc = put('Продукт — Б', DESC);
  const pdf = put('Продукт — Б', 'Б.pdf');
  expect(findProducts(root)).toEqual([{ name: 'Продукт — Б', descPath: desc, coverSource: pdf }]);
});

test('папка без префикса, но с «Запуск» — продукт; без описания — не готов', () => {
  put('Мамы', 'Старт', 'Запуск', 'План.md');
  expect(findProducts(root)).toEqual([{ name: 'Старт', descPath: null, coverSource: null }]);
});

test('посторонние папки и файлы не считаются продуктами', () => {
  put('Деньги', 'Запуск — Три продукта', 'План.md');
  put('Деньги', '.DS_Store');
  expect(findProducts(root)).toEqual([]);
});
