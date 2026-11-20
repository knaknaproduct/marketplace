// @vitest-environment node
// Тестовая подпись initData даёт войти от имени тестового пользователя.
// Даже если её положить в .env, в production-сборку она попасть не должна.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(__dirname, '..');
const OUT = resolve(ROOT, 'node_modules/.cache/build-secrets');
const MARKER = 'MARKER_dev_init_data_7f3a';

function filesIn(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? filesIn(join(dir, e.name)) : [join(dir, e.name)],
  );
}

test('VITE_DEV_INIT_DATA не попадает в production-сборку', () => {
  rmSync(OUT, { recursive: true, force: true });
  execFileSync(resolve(ROOT, 'node_modules/.bin/vite'), ['build', '--outDir', OUT, '--emptyOutDir', '--logLevel', 'error'], {
    cwd: ROOT,
    // vitest ставит NODE_ENV=test, и Vite тогда собирает в режиме DEV; Vercel собирает с production.
    env: { ...process.env, NODE_ENV: 'production', VITE_DEV_INIT_DATA: MARKER },
    stdio: 'pipe',
  });
  const leaked = filesIn(OUT).filter((f) => readFileSync(f, 'utf8').includes(MARKER));
  expect(leaked).toEqual([]);
}, 60_000);

test('в сборке нет имён серверных секретов', () => {
  // Использует результат сборки из теста выше (тесты в файле идут по порядку).
  const FORBIDDEN = ['SUPABASE', 'service_role', 'BOT_TOKEN', 'PRODAMUS'];
  const leaked = filesIn(OUT).flatMap((f) => {
    const text = readFileSync(f, 'utf8');
    return FORBIDDEN.filter((w) => text.includes(w)).map((w) => `${f}: ${w}`);
  });
  expect(leaked).toEqual([]);
});
