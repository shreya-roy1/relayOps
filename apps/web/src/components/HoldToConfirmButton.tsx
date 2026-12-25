import { useRef, useState } from 'react';

interface HoldToConfirmButtonProps {
  onConfirm: () => void;
  disabled?: boolean;
  label?: string;
  holdMs?: number;
  title?: string;
  className?: string;
}

/**
 * Safer delete button: hold for `holdMs` to confirm.
 * Releasing early drains the progress fill back down cleanly.
 */
export function HoldToConfirmButton({
  onConfirm,
  disabled = false,
  label = '×',
  holdMs = 650,
  title = 'Hold to delete',
  className = '',
}: HoldToConfirmButtonProps) {
  const [holding, setHolding] = useState(false);
  const timerRef = useRef<number | null>(null);

  const cancelHold = () => {
    setHolding(false);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const startHold = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (disabled) return;
    setHolding(true);
    timerRef.current = window.setTimeout(() => {
      setHolding(false);
      timerRef.current = null;
      onConfirm();
    }, holdMs);
  };

  return (
    <button
      type="button"
      className={`hold-confirm-btn ${holding ? 'holding' : ''} ${className}`}
      disabled={disabled}
      title={title}
      aria-label={title}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={startHold}
      onPointerUp={cancelHold}
      onPointerLeave={cancelHold}
      onPointerCancel={cancelHold}
      style={{ '--hold-ms': `${holdMs}ms` } as React.CSSProperties}
    >
      <span className="hold-fill" aria-hidden="true" />
      <span className="hold-label">{label}</span>
    </button>
  );
}
