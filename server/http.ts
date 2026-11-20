// Общие помощники HTTP для маршрутов.

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export const json = (status: number, body?: unknown) =>
  body === undefined
    ? new Response(null, { status })
    : new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Postgres падает на не-uuid в колонке uuid — отвечаем 404 до запроса в базу. */
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const bad = (msg: string) => new HttpError(400, msg);

export function str(v: unknown, field: string, min: number, max: number): string {
  if (typeof v !== 'string') throw bad(`${field}: ожидается строка`);
  const t = v.trim();
  const len = [...t].length;
  if (len < min || len > max) throw bad(`${field}: длина ${min}–${max}`);
  return t;
}

export async function body(req: Request): Promise<Record<string, unknown>> {
  try {
    const b = await req.json();
    if (b && typeof b === 'object' && !Array.isArray(b)) return b as Record<string, unknown>;
  } catch {
    /* fallthrough */
  }
  throw bad('Ожидается JSON-объект');
}

/** Маршрут: из пути /api/... или из ?path=... */
export function routeOf(req: Request): string[] {
  const url = new URL(req.url);
  const p = url.searchParams.get('path') ?? url.pathname.replace(/^\/api\/?/, '');
  return p.split('/').filter(Boolean);
}
