import type { Deps } from '../deps';
import { runCron } from '../cron';
import { HttpError, json } from '../http';
import { secretMatches } from './webhooks';

/** POST /api/cron — внешний триггер; секрет в x-cron-secret. Не задан или пуст — всегда 401. */
export async function cronEndpoint(req: Request, deps: Deps): Promise<Response> {
  if (!(await secretMatches(req.headers.get('x-cron-secret'), deps.cronSecret ?? ''))) throw new HttpError(401, 'Нет авторизации');
  if (req.method !== 'POST') throw new HttpError(405, 'Метод не поддерживается');
  return json(200, await runCron(deps));
}
