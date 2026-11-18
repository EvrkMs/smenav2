import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '../components/ui/Toast';
import { ApiError, newRequestKey } from './client';

/**
 * Обёртка над вызовами API: ошибку показывает тостом и возвращает null.
 * Страница получает либо результат, либо null — и во втором случае ничего
 * дополнительно сообщать не должна.
 */
export function useCall() {
  const toast = useToast();

  return useCallback(
    async <T,>(promise: Promise<T>): Promise<T | null> => {
      try {
        return await promise;
      } catch (e) {
        toast('error', e instanceof ApiError ? e.message : 'Неожиданная ошибка. Попробуйте ещё раз.');
        return null;
      }
    },
    [toast],
  );
}

/**
 * Ключ запроса для операций с деньгами. Один и тот же, пока не изменилось
 * содержимое формы: если связь оборвалась и администратор нажал кнопку ещё
 * раз, сервер узнает повтор и не проведёт операцию дважды. Изменили форму —
 * ключ новый. После успеха вызывается renew(), чтобы такая же операция
 * следом (вторая покупка на ту же сумму) считалась отдельной.
 *
 * Ключ лежит в ref: useMemo не гарантирует сохранность значения (React вправе
 * выбросить его), а для идемпотентности важно, что ключ не меняется сам.
 */
export function useRequestKey(content: unknown): [string, () => void] {
  const fingerprint = JSON.stringify(content);
  const previousFingerprint = useRef(fingerprint);
  const keyRef = useRef('');
  if (!keyRef.current) keyRef.current = newRequestKey();
  const [, setVersion] = useState(0);

  useEffect(() => {
    if (previousFingerprint.current === fingerprint) return;
    previousFingerprint.current = fingerprint;
    keyRef.current = newRequestKey();
    setVersion((v) => v + 1);
  }, [fingerprint]);

  const renew = useCallback(() => {
    keyRef.current = newRequestKey();
    setVersion((v) => v + 1);
  }, []);

  return [keyRef.current, renew];
}
