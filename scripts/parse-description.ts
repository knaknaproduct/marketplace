// Чистый разбор «Описание — 12 блоков.md»: название, summary, description, цена. Без файлов и сети.
export interface ParsedDescription {
  title: string;
  summary: string;
  description: string;
  price: number | null;
  warnings: string[];
}

const MAX_SUMMARY = 300;
const MAX_DESCRIPTION = 5000;

const plain = (s: string) => s.replace(/~~(.*?)~~/g, '$1').replace(/\*\*/g, '').replace(/^#+\s*/, '').trim();

/** Блоки `## N. Название` → { номер: текст }. */
function blocks(md: string): Map<number, string> {
  const out = new Map<number, string>();
  const re = /^##\s+(\d+)\.[^\n]*\n/gm;
  const marks: { n: number; start: number; end: number }[] = [];
  for (let m = re.exec(md); m; m = re.exec(md)) marks.push({ n: Number(m[1]), start: m.index + m[0].length, end: m.index });
  marks.forEach((b, i) => out.set(b.n, md.slice(b.start, marks[i + 1]?.end ?? md.length).replace(/\n---\s*$/m, '').trim()));
  return out;
}

function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max - 1);
  const sp = head.lastIndexOf(' ');
  return `${(sp > max * 0.6 ? head.slice(0, sp) : head).replace(/[\s,;:—-]+$/, '')}…`;
}

function parsePrice(b7: string | undefined): number | null {
  const line = b7?.split('\n').find((l) => /цена сегодня/i.test(l));
  if (!line) return null;
  const nums = [...plain(line).matchAll(/(\d[\d\s ]*)\s*₽/g)].map((m) => Number(m[1].replace(/\D/g, '')));
  return nums.length ? nums[nums.length - 1] : null;
}

export function parseDescription(md: string): ParsedDescription {
  const warnings: string[] = [];
  const b = blocks(md);

  const h1 = /^#\s+(.+)$/m.exec(md)?.[1] ?? '';
  const title = plain(h1)
    .replace(/\s*[—-]\s*продающее описание.*$/i, '')
    .replace(/^[«"“](.*)[»"”]$/, '$1')
    .trim();
  if (!title) warnings.push('не найден заголовок первого уровня (название)');

  const summary = cut(plain(b.get(1) ?? '').replace(/\s+/g, ' '), MAX_SUMMARY);
  if (!summary) warnings.push('нет блока «Дескриптор»');

  const headline = plain((b.get(2) ?? '').split('\n').find((l) => l.trim()) ?? '');
  if (!headline) warnings.push('нет блока «Заголовок»');
  const solution = plain(b.get(4) ?? '').replace(/\n{3,}/g, '\n\n');
  if (!solution) warnings.push('нет блока «Решение»');
  const inside = (b.get(5) ?? '').split('\n').map((l) => plain(l)).filter(Boolean);
  if (!inside.length) warnings.push('нет блока «Что внутри»');

  const parts = [headline, solution, inside.length ? `Что внутри:\n${inside.join('\n')}` : ''].filter(Boolean);
  const description = cut(parts.join('\n\n'), MAX_DESCRIPTION);

  const price = parsePrice(b.get(7));
  if (price === null) warnings.push('не найдена цена («Твоя цена сегодня: …₽» в блоке 7)');

  return { title, summary, description, price, warnings };
}
