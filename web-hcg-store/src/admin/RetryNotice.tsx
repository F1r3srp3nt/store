/** An error with a retry button, for anything the Control Center or the Account page loads from HCG Store. */
export function RetryNotice({ message, onRetry, label = "Try again" }: { message: string; onRetry: () => void; label?: string }) {
  return (
    <div className="notice retry-notice" role="alert">
      <span>{message}</span>
      <button type="button" className="button button--ghost button--small" onClick={onRetry}>{label}</button>
    </div>
  );
}
