// Сид своих продуктов владельца: черновики через POST /api/admin/products + обложка через /api/author/images.
// Запуск:  SEED_INIT_DATA='<initData админа>' npx tsx scripts/seed-own-products.ts --api https://<worker>.workers.dev
// Проверка без сети:  npx tsx scripts/seed-own-products.ts --dry-run
// Другая папка продуктов:  --dir '<путь>'
// Папка продуктов только читается (обложка из PDF рендерится во временную папку ОС). fileIds пустые → черновик;
// file_id добавляются в админке приложения, там же «Опубликовать».
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { findProducts } from './find-products';
import { parseDescription } from './parse-description';

const MAX_IMAGE = 2 * 1024 * 1024;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const dryRun = process.argv.includes('--dry-run');
const dir = arg('--dir') ?? join(homedir(), 'Desktop', 'Мини продукты', 'Мини-продукты');
const api = (arg('--api') ?? '').replace(/\/+$/, '');
const initData = process.env.SEED_INIT_DATA ?? '';

function fail(msg: string): never {
  console.error(`Ошибка: ${msg}`);
  process.exit(1);
}

if (!dryRun) {
  if (!/^https?:\/\//.test(api)) fail('укажите адрес приложения: --api https://<worker>.workers.dev');
  if (!initData) fail('не задана переменная окружения SEED_INIT_DATA (initData админа из Telegram). Передавайте её через окружение, не аргументом.');
}
if (!existsSync(dir)) fail(`папка продуктов не найдена: ${dir}`);

async function call(method: string, path: string, body?: BodyInit, contentType?: string): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(`${api}${path}`, {
      method,
      headers: { 'x-init-data': initData, ...(contentType ? { 'content-type': contentType } : {}) },
      body,
    });
  } catch (e) {
    fail(`не удалось связаться с ${api}: ${(e as Error).message}`);
  }
  const text = await res.text();
  let data: unknown = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* не JSON */
  }
  if (res.status === 401) fail('401: initData недействителен или устарел — возьмите свежий (он живёт сутки).');
  if (res.status === 403) fail('403: этот пользователь не админ — проверьте ADMIN_IDS.');
  if (!res.ok) throw new Error(`${res.status}: ${typeof data === 'object' && data && 'error' in data ? String((data as { error: unknown }).error) : text.slice(0, 200)}`);
  return data;
}

/** Обложка: «Макап обложки.png» или первая страница PDF (sips из macOS) → png/jpeg ≤ 2 МБ. Нет картинки → null. */
function prepareCover(source: string | null, tmp: string): { bytes: Buffer; type: string } | null {
  if (!source) return null;
  let src = source;
  if (source.toLowerCase().endsWith('.pdf')) {
    src = join(tmp, `${Math.random().toString(16).slice(2)}.png`);
    try {
      execFileSync('sips', ['-s', 'format', 'png', source, '--out', src], { stdio: 'ignore' });
    } catch {
      return null;
    }
  }
  let file = src;
  if (statSync(file).size > MAX_IMAGE) {
    const small = join(tmp, `${Math.random().toString(16).slice(2)}.jpg`);
    try {
      execFileSync('sips', ['-Z', '1600', '-s', 'format', 'jpeg', file, '--out', small], { stdio: 'ignore' });
    } catch {
      return null;
    }
    file = small;
  }
  const bytes = readFileSync(file);
  if (bytes.byteLength > MAX_IMAGE) return null;
  return { bytes, type: file.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg' };
}

async function main(): Promise<void> {
  const products = findProducts(dir);
  if (!products.length) fail(`в папке нет продуктов: ${dir}`);
  const existing = dryRun ? new Set<string>() : new Set(((await call('GET', '/api/admin/products')) as { title: string }[]).map((p) => p.title));
  const tmp = mkdtempSync(join(tmpdir(), 'seed-cover-'));
  let created = 0;
  let skipped = 0;
  try {
    for (const { name, descPath, coverSource } of products) {
      if (!descPath) {
        console.log(`— ${name}: пропуск, нет «Описание — 12 блоков.md» — продукт не готов`);
        skipped++;
        continue;
      }
      const p = parseDescription(readFileSync(descPath, 'utf8'));
      if (!p.title || !p.summary || p.price === null) {
        console.log(`— ${name}: пропуск, не разобрано (${p.warnings.join('; ')})`);
        skipped++;
        continue;
      }
      for (const w of p.warnings) console.log(`  ! ${name}: ${w}`);
      if (existing.has(p.title)) {
        console.log(`— ${p.title}: уже есть в каталоге, пропуск`);
        skipped++;
        continue;
      }
      const cover = prepareCover(coverSource, tmp);
      if (dryRun) {
        console.log(`✓ ${p.title} — ${p.price} ₽; summary ${p.summary.length} симв., description ${p.description.length} симв.; обложка: ${cover ? `${cover.type}, ${cover.bytes.byteLength} Б` : 'нет'}`);
        continue;
      }
      let coverUrl: string | null = null;
      if (cover) {
        try {
          coverUrl = ((await call('POST', '/api/author/images?type=cover&for=admin', new Uint8Array(cover.bytes), cover.type)) as { url: string }).url;
        } catch (e) {
          console.log(`  ! ${p.title}: обложка не загрузилась (${(e as Error).message}) — создаём без неё`);
        }
      } else console.log(`  ! ${p.title}: нет обложки (нет макета и PDF не отрисовался) — создаём без неё`);
      try {
        await call('POST', '/api/admin/products', JSON.stringify({
          title: p.title, summary: p.summary, description: p.description, price: p.price, format: 'bundle', status: 'draft', ...(coverUrl ? { coverUrl } : {}),
        }), 'application/json');
        console.log(`✓ ${p.title} — ${p.price} ₽ (черновик${coverUrl ? ', с обложкой' : ''})`);
        created++;
      } catch (e) {
        console.log(`✗ ${p.title}: ${(e as Error).message}`);
      }
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  if (dryRun) console.log(`Проверка без сети завершена: подходят ${products.length - skipped}, пропущено ${skipped}.`);
  else console.log(`Готово: создано ${created}, пропущено ${skipped}.${created ? ' Дальше: в админке добавьте file_id и нажмите «Опубликовать».' : ''}`);
}

main().catch((e) => fail((e as Error).message));
