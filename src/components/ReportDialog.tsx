import { useState } from 'react';
import { api } from '../lib/api';
import { errorText } from '../lib/useLoad';

/** Жалоба на товар: причина 3–500 символов → POST /api/reports. */
export function ReportDialog({ productId, onClose }: { productId: string; onClose(): void }) {
  const [reason, setReason] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);
  const valid = reason.trim().length >= 3;

  async function send() {
    setState('sending');
    setError(null);
    try {
      await api('/api/reports', { method: 'POST', body: JSON.stringify({ productId, reason: reason.trim() }) });
      setState('sent');
    } catch (e) {
      setError(errorText(e));
      setState('idle');
    }
  }

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="Жалоба на товар">
      <div className="sheet">
        {state === 'sent' ? (
          <>
            <p>Жалоба отправлена. Спасибо — мы проверим товар.</p>
            <button className="mb" onClick={onClose}>
              Закрыть
            </button>
          </>
        ) : (
          <>
            <h2>Пожаловаться на товар</h2>
            <textarea
              aria-label="Причина жалобы"
              placeholder="Что не так с товаром?"
              maxLength={500}
              rows={4}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            {error && <p className="note err">{error}</p>}
            <div className="btns">
              <button className="ghost" onClick={onClose}>
                Отмена
              </button>
              <button className="mb" disabled={!valid || state === 'sending'} onClick={send}>
                Отправить
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
