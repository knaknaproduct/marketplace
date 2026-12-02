// Поиск папок продуктов: <корень>/<продукт> или <корень>/<группа>/<продукт>. Только чтение.
import { existsSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';

const DESC_FILE = 'Описание — 12 блоков.md';
const MOCKUP = 'Макап обложки.png';
const LAUNCH = 'Запуск';

export interface ProductFolder {
  name: string;
  /** Описание: в корне продукта или в «Запуск»; null — продукт не готов. */
  descPath: string | null;
  /** Макет обложки, иначе PDF из корня продукта; null — обложки нет. */
  coverSource: string | null;
}

const firstExisting = (paths: string[]): string | null => paths.find((p) => existsSync(p)) ?? null;

const subfolders = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
    .map((d) => join(dir, d.name))
    .sort();

const findDesc = (folder: string) => firstExisting([join(folder, DESC_FILE), join(folder, LAUNCH, DESC_FILE)]);

const isProduct = (folder: string): boolean =>
  basename(folder).startsWith('Продукт — ') || existsSync(join(folder, LAUNCH)) || findDesc(folder) !== null;

function findCover(folder: string): string | null {
  const mockup = firstExisting([join(folder, MOCKUP), join(folder, LAUNCH, MOCKUP), join(folder, LAUNCH, 'Визуал', MOCKUP)]);
  if (mockup) return mockup;
  const pdf = readdirSync(folder).sort().find((f) => f.toLowerCase().endsWith('.pdf'));
  return pdf ? join(folder, pdf) : null;
}

export function findProducts(root: string): ProductFolder[] {
  return subfolders(root)
    .flatMap((f) => (isProduct(f) ? [f] : subfolders(f).filter(isProduct)))
    .map((f) => ({ name: basename(f), descPath: findDesc(f), coverSource: findCover(f) }));
}
