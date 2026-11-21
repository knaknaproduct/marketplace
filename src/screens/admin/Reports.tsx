import { useState } from 'react';
import type { Report } from '../../../shared/types';
import { formatDateMsk } from '../../../server/dates';
import { Empty, ErrorBox, Loading } from '../../components/Status';
import { api } from '../../lib/api';
import { useAction, useLoad } from '../../lib/useLoad';

type ReportRow = Report & { productTitle: string | null };
const TABS: [Report['status'], string][] = [['open', 'Открытые'], ['hidden', 'Скрытые'], ['rejected', 'Отклонённые']];

function ReportList({ status }: { status: Report['status'] }) {
  const list = useLoad(() => api<ReportRow[]>(`/api/admin/reports?status=${status}`));
  const act = useAction();

  async function resolve(id: string, action: 'hide' | 'reject') {
    const r = await act.run(() => api(`/api/admin/reports/${id}`, { method: 'POST', body: JSON.stringify({ action }) }));
    if (!r) return;
    list.setData((rows) => rows.filter((x) => x.id !== id)); // сразу убираем из открытых
    list.reload(); // «скрыть» закрывает и другие жалобы на этот товар
  }

  if (list.error) return <ErrorBox text={list.error} onRetry={list.reload} />;
  if (!list.data) return <Loading />;
  return (
    <>
      {act.error && <p className="note err" role="alert">{act.error}</p>}
      {list.data.length === 0 && <Empty>Жалоб нет</Empty>}
      {list.data.map((r) => (
        <div key={r.id} className="block">
          <b>{r.productTitle ?? 'Товар удалён'}</b>
          <p className="desc">{r.reason}</p>
          <p className="sub">{formatDateMsk(r.createdAt)}</p>
          {status === 'open' && (
            <div className="btns">
              <button className="ghost" disabled={act.busy} onClick={() => resolve(r.id, 'reject')}>Отклонить</button>
              <button className="mb sm" disabled={act.busy} onClick={() => resolve(r.id, 'hide')}>Скрыть товар</button>
            </div>
          )}
        </div>
      ))}
    </>
  );
}

export function Reports() {
  const [status, setStatus] = useState<Report['status']>('open');
  return (
    <>
      <div className="chips">
        {TABS.map(([s, t]) => (
          <button key={s} className={`chip${status === s ? ' on' : ''}`} aria-pressed={status === s} onClick={() => setStatus(s)}>{t}</button>
        ))}
      </div>
      <ReportList key={status} status={status} />
    </>
  );
}
