export const Loading = () => (
  <p className="status" role="status">
    Загрузка…
  </p>
);

export const ErrorBox = ({ text, onRetry }: { text: string; onRetry?(): void }) => (
  <div className="status err" role="alert">
    <p>{text}</p>
    {onRetry && <button onClick={onRetry}>Повторить</button>}
  </div>
);

export const Empty = ({ children }: { children: string }) => <p className="status">{children}</p>;
