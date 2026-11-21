import type { Me } from '../../shared/types';
import { api } from './api';

let pending: Promise<Me> | null = null;

/** GET /api/me один раз за сессию; упавший запрос можно повторить. */
export function loadMe(): Promise<Me> {
  pending ??= api<Me>('/api/me').catch((e) => {
    pending = null;
    throw e;
  });
  return pending;
}

/** Для тестов. */
export function resetMe() {
  pending = null;
}
