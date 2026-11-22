// ---------------------------------------------------------------------------
// Клиент API панели (/api/root). Вход — по cookie, которую ставит сервер;
// браузер прикладывает её сам. Все правила и расчёты — на сервере.
// ---------------------------------------------------------------------------

/** Запрос, который висит дольше этого времени, считается потерей связи. */
const REQUEST_TIMEOUT_MS = 15_000;

export type ApiErrorKind = 'network' | 'unauthorized' | 'rejected' | 'server';

export class ApiError extends Error {
  readonly kind: ApiErrorKind;

  constructor(kind: ApiErrorKind, message: string) {
    super(message);
    this.kind = kind;
  }
}

/** UUID для Idempotency-Key. crypto.randomUUID() недоступен по http вне localhost. */
export function newRequestKey(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Вызывается, когда сервер отвечает 401 на любой запрос, кроме входа: сессия истекла. */
let onUnauthorized: () => void = () => undefined;
export function setUnauthorizedHandler(handler: () => void) {
  onUnauthorized = handler;
}

async function request<T>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown, requestKey?: string): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (requestKey) headers['Idempotency-Key'] = requestKey;

  let response: Response;
  try {
    response = await fetch(`/api/root${path}`, {
      method,
      headers,
      credentials: 'same-origin',
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new ApiError('network', 'Нет связи с сервером.');
  }

  if (response.ok) {
    return (response.status === 204 ? undefined : await response.json()) as T;
  }

  const message = await response
    .json()
    .then((data: { message?: string }) => data.message)
    .catch(() => undefined);

  if (response.status === 401 && path !== '/login') {
    onUnauthorized();
    throw new ApiError('unauthorized', 'Сессия истекла. Войдите снова.');
  }

  const kind: ApiErrorKind = [400, 401, 422, 429].includes(response.status) ? 'rejected' : 'server';
  throw new ApiError(kind, message ?? `Ошибка сервера (${response.status}).`);
}

export const get = <T,>(path: string) => request<T>('GET', path);
export const post = <T,>(path: string, body?: unknown, key?: string) => request<T>('POST', path, body, key);
export const put = <T,>(path: string, body: unknown) => request<T>('PUT', path, body);
