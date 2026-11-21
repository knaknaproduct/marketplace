import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from './api';

export const errorText = (e: unknown) => (e instanceof ApiError ? e.message : 'Не удалось загрузить. Проверьте соединение.');

/**
 * Загрузка данных экрана. reload() обновляет «тихо»: старые данные остаются на экране,
 * ошибка показывается только пока данных нет. Смена id — через key у экрана.
 */
export function useLoad<T>(load: () => Promise<T>) {
  const [state, setState] = useState<{ data: T | null; error: string | null }>({ data: null, error: null });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    load().then(
      (data) => alive && setState({ data, error: null }),
      (e) => alive && setState((s) => (s.data ? s : { data: null, error: errorText(e) })),
    );
    return () => void (alive = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load привязан к экрану (key), перезапуск только по tick
  }, [tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  const setData = useCallback((fn: (d: T) => T) => setState((s) => (s.data ? { ...s, data: fn(s.data) } : s)), []);
  return { ...state, reload, setData };
}

/** Мутация с защитой от двойного нажатия: пока выполняется предыдущая, новый вызов игнорируется. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    if (busyRef.current) return undefined;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (e) {
      setError(errorText(e));
      return undefined;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, []);
  return { busy, error, run, setError };
}
