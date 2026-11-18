import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from './primitives';
import './confirm.css';

interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

interface Pending {
  id: number;
  opts: ConfirmOptions;
  resolve: (value: boolean) => void;
}

const ConfirmContext = createContext<((opts: ConfirmOptions) => Promise<boolean>) | null>(null);

export function useConfirm() {
  const ctx = useContext(ConfirmContext);
  if (!ctx) throw new Error('useConfirm must be used within ConfirmProvider');
  return ctx;
}

const NEXT_DIALOG_DELAY_MS = 350;

export function ConfirmProvider({ children }: { children: ReactNode }) {
  // Очередь, а не одна ячейка: второй confirm() раньше перезаписывал resolve
  // первого, и его обещание висело вечно. После закрытия окно исчезает сразу,
  // а следующее показывается с задержкой: повторный клик по той же кнопке
  // не подтвердит диалог, который пользователь ещё не видел.
  const queue = useRef<Pending[]>([]);
  const nextId = useRef(0);
  const [current, setCurrent] = useState<Pending | null>(null);
  const nextTimer = useRef<number | null>(null);
  const cooldownUntil = useRef(0);

  useEffect(() => () => {
    if (nextTimer.current !== null) window.clearTimeout(nextTimer.current);
  }, []);

  const confirm = useCallback((opts: ConfirmOptions) => {
    return new Promise<boolean>((resolve) => {
      const pending: Pending = { id: nextId.current++, opts, resolve };
      queue.current.push(pending);
      if (queue.current.length === 1 && nextTimer.current === null && Date.now() >= cooldownUntil.current) {
        setCurrent(pending);
      }
    });
  }, []);

  const close = useCallback((id: number, result: boolean) => {
    const pending = queue.current[0];
    if (!pending || pending.id !== id) return;

    const now = Date.now();
    if (now < cooldownUntil.current) return;
    cooldownUntil.current = now + NEXT_DIALOG_DELAY_MS;

    queue.current.shift();
    pending.resolve(result);
    setCurrent(null);
    nextTimer.current = window.setTimeout(() => {
      nextTimer.current = null;
      setCurrent(queue.current[0] ?? null);
    }, NEXT_DIALOG_DELAY_MS);
  }, []);

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {current && (
        <div className="confirm-backdrop" onClick={() => close(current.id, false)}>
          <div className="confirm-slip" onClick={(e) => e.stopPropagation()}>
            <div className="confirm-slip-perforation" aria-hidden="true" />
            <h4>{current.opts.title}</h4>
            <p>{current.opts.message}</p>
            <div className="confirm-actions">
              <Button variant="ghost" onClick={() => close(current.id, false)}>
                {current.opts.cancelLabel ?? 'Отмена'}
              </Button>
              <Button variant={current.opts.danger ? 'danger' : 'primary'} onClick={() => close(current.id, true)} autoFocus>
                {current.opts.confirmLabel ?? 'Подтвердить'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </ConfirmContext.Provider>
  );
}
