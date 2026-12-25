import { useEffect, useRef, useState } from 'react';

export interface AppNotification {
  id: string;
  message: string;
  tone: 'info' | 'success' | 'warning' | 'error';
  at: string;
}

interface NotificationInboxProps {
  items: AppNotification[];
  onClear: () => void;
}

export function NotificationInbox({ items, onClear }: NotificationInboxProps) {
  const [open, setOpen] = useState(false);
  const [lastSeenCount, setLastSeenCount] = useState(0);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const unreadCount = Math.max(0, items.length - lastSeenCount);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next) setLastSeenCount(items.length);
  };

  return (
    <div ref={rootRef} className="notif-root">
      <button
        type="button"
        className="panel-icon-btn notif-trigger"
        onClick={toggle}
        aria-label={`Notifications (${unreadCount} unread)`}
        title="Activity & notifications"
      >
        <svg
          width="15"
          height="15"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
        {unreadCount > 0 && <span className="notif-dot" aria-hidden="true" />}
      </button>

      {open && (
        <div className="notif-popover" role="region" aria-label="Activity inbox">
          <div className="notif-header">
            <span>Activity</span>
            {items.length > 0 && (
              <button
                type="button"
                className="icon-btn-subtle"
                onClick={() => {
                  onClear();
                  setLastSeenCount(0);
                }}
              >
                Clear
              </button>
            )}
          </div>
          {items.length === 0 ? (
            <p className="notif-empty">No recent activity yet.</p>
          ) : (
            <ul className="notif-list">
              {items.slice(0, 12).map((item) => (
                <li key={item.id} className={`notif-item tone-${item.tone}`}>
                  <span className="notif-msg">{item.message}</span>
                  <span className="notif-time mono">{item.at}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
