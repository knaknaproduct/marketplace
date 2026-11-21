import { useCallback, useEffect, useState } from 'react';
import type { Me } from '../../shared/types';
import { api, ApiError } from './api';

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

/** Текст для экрана сбоя /api/me. 401 — initData не принят, повтор не поможет. */
export const meErrorText = (e: unknown) =>
  e instanceof ApiError && e.status === 401
    ? 'Не удалось загрузить. Откройте приложение заново из Telegram.'
    : 'Не удалось загрузить. Проверьте соединение и попробуйте ещё раз.';

/** Профиль текущего пользователя для компонентов; retry перезапрашивает после сбоя. */
export function useMe(): { me: Me | null; error: unknown; retry(): void } {
  const [state, setState] = useState<{ me: Me | null; error: unknown }>({ me: null, error: null });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    loadMe().then(
      (me) => alive && setState({ me, error: null }),
      (error) => alive && setState({ me: null, error }),
    );
    return () => void (alive = false);
  }, [tick]);
  const retry = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, retry };
}
