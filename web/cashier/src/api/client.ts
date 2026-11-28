// ---------------------------------------------------------------------------
// Клиент REST API кассы. Интерфейс раздаётся тем же сервером, поэтому адреса
// относительные. Токен устройства обменивается на HttpOnly-cookie через
// POST /api/device/session и в JavaScript не хранится: его нельзя украсть
// через XSS и он не остаётся в localStorage между сеансами.
//
// Ничего не считает сам: все формулы и правила — на сервере.
// ---------------------------------------------------------------------------

declare global {
  interface Window {
    /** Заполняет оболочка WebView2 до загрузки страницы, только для обмена на cookie. */
    __SMENA__?: { token?: string };
  }
}

/** Токен из оболочки — живёт только до обмена на cookie. */
export function getDeviceToken(): string | null {
  return window.__SMENA__?.token ?? null;
}

/** Обменивает токен на HttpOnly-cookie. После вызова токен можно забыть. */
export async function establishDeviceSession(token: string): Promise<void> {
  const response = await fetch('/api/device/session', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token.trim()}` },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new ApiError('unauthorized', 'Сервер не принял токен устройства.');
  }
}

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

/**
 * UUID для заголовка Idempotency-Key. crypto.randomUUID() доступен только в
 * защищённом контексте (https или localhost), а касса открывает сервер по
 * http в локальной сети — поэтому собираем UUID v4 из getRandomValues.
 */
export function newRequestKey(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

interface RequestOptions {
  body?: unknown;
  requestKey?: string;
  /** Статусы, тело которых вызывающий разбирает сам, а не получает исключением. */
  passThrough?: number[];
}

async function request(method: 'GET' | 'POST' | 'DELETE', path: string, options: RequestOptions = {}): Promise<Response> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.requestKey) headers['Idempotency-Key'] = options.requestKey;

  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new ApiError('network', 'Нет связи с сервером.');
  }

  if (response.ok || options.passThrough?.includes(response.status)) return response;

  if (response.status === 401) {
    throw new ApiError('unauthorized', 'Сервер не принял токен устройства.');
  }

  // 400 и 422 несут { message } с текстом для администратора.
  const message = await response
    .json()
    .then((data: { message?: string }) => data.message)
    .catch(() => undefined);

  throw new ApiError(
    response.status === 422 || response.status === 400 ? 'rejected' : 'server',
    message ?? `Ошибка сервера (${response.status}).`,
  );
}

async function get<T>(path: string): Promise<T> {
  return (await request('GET', path)).json() as Promise<T>;
}

async function post<T>(path: string, body: unknown, requestKey?: string): Promise<T> {
  return (await request('POST', path, { body, requestKey })).json() as Promise<T>;
}

// ---- Типы ответа сервера (см. Smena.Server/Cashier/CashierContracts.cs) ----

export interface ShiftConfig {
  cashFloat: number;
  maxEmployees: number;
  maxTotalHours: number;
  minPhotos: number;
}

export interface Employee {
  id: string;
  name: string;
  hourlyRate: number;
  /** Сколько клуб должен сотруднику; отрицательное — сотрудник в минусе. */
  balance: number;
}

export interface Category {
  id: number;
  name: string;
  commentRequired: boolean;
  isOpex: boolean;
}

export interface ShiftInput {
  factCash: number;
  factNonCash: number;
  skladCash: number;
  skladNonCash: number;
  langameCash: number;
  langameNonCash: number;
  factSafe: number;
  shortageReason: string | null;
  employees: { employeeId: string; hours: number; minus: number }[];
  /** Сессия, в которую сняты фото к этой смене. */
  photoSessionId: string | null;
}

export interface Photo {
  id: string;
  takenAt: string | null;
  /** Старый снимок или без времени съёмки: принят, но будет отмечен в отчёте. */
  isStale: boolean;
  uploadedAt: string;
  /** Снимок экрана, вставленный на кассе из буфера обмена. */
  pastedAtCashier: boolean;
}

export interface PhotoSession {
  id: string;
  /** Ссылка для QR: страница загрузки, открывается с телефона. */
  uploadUrl: string;
  minPhotos: number;
  maxPhotos: number;
  photos: Photo[];
}

export interface ShiftProblem {
  code: string;
  message: string;
  employeeId: string | null;
}

export interface ShiftCalculation {
  cashFloat: number;
  expectedSafe: number;
  programTotal: number;
  revenue: number;
  cashToSafe: number;
  nonCash: number;
  cashDiscrepancy: number;
  safeDiscrepancy: number;
  requiredMinus: number;
  enteredMinus: number;
  payrollAccrued: number;
  payrollNet: number;
  total: number;
  safeAfter: number;
  canClose: boolean;
  employees: {
    employeeId: string;
    name: string;
    hours: number;
    hourlyRate: number;
    accrued: number;
    minus: number;
    payable: number;
  }[];
  problems: ShiftProblem[];
}

export type ShiftCloseResult =
  | { closed: true; shiftId: string; replayed: boolean }
  | { closed: false; calculation: ShiftCalculation };

export interface CashOperationResult {
  operationId: string;
  replayed: boolean;
  safeBalance: number;
}

// ---- Вызовы ----

export const getConfig = () => get<ShiftConfig>('/config');

export const getEmployees = () => get<Employee[]>('/employees');

export const getSafe = () => get<{ balance: number }>('/safe').then((r) => r.balance);

export const getAttributes = (kind: 'incomeAttribute' | 'expenseAttribute') => get<Category[]>(`/categories?kind=${kind}`);

export const calculateShift = (input: ShiftInput) => post<ShiftCalculation>('/shifts/calc', input);

/** 422 здесь — не ошибка связи, а отказ с расчётом и списком проблем. */
export async function closeShift(input: ShiftInput, requestKey: string): Promise<ShiftCloseResult> {
  const response = await request('POST', '/shifts', { body: input, requestKey, passThrough: [422] });

  if (response.status === 422) {
    const rejected = (await response.json()) as { calculation: ShiftCalculation };
    return { closed: false, calculation: rejected.calculation };
  }

  const closed = (await response.json()) as { shiftId: string; replayed: boolean };
  return { closed: true, shiftId: closed.shiftId, replayed: closed.replayed };
}

/** Новая сессия фото. Прежние неотправленные фото сервер при этом стирает. */
export const createPhotoSession = () => post<PhotoSession>('/photo-sessions', undefined);

/** null — сессии больше нет: смена с ней уже закрыта или создана новая. */
export async function getPhotoSession(id: string): Promise<PhotoSession | null> {
  const response = await request('GET', `/photo-sessions/${id}`, { passThrough: [404] });
  return response.status === 404 ? null : ((await response.json()) as PhotoSession);
}

/** «Сбросить фото»: сессия и загруженные в неё снимки удаляются. */
export async function cancelPhotoSession(id: string): Promise<void> {
  await request('DELETE', `/photo-sessions/${id}`);
}

/**
 * Снимок экрана с кассы в сессию фото. Тело запроса — сам файл, как и при
 * загрузке с телефона. Отказ (не картинка, повтор, сессия закрыта) приходит
 * исключением с текстом для администратора.
 */
export async function pastePhoto(sessionId: string, image: Blob): Promise<Photo> {
  let response: Response;
  try {
    response = await fetch(`/api/photo-sessions/${sessionId}/photos`, {
      method: 'POST',
      body: image,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new ApiError('network', 'Нет связи с сервером.');
  }

  if (response.ok) return (await response.json()) as Photo;
  if (response.status === 401) throw new ApiError('unauthorized', 'Сервер не принял токен устройства.');

  const message = await response
    .json()
    .then((data: { message?: string }) => data.message)
    .catch(() => undefined);
  throw new ApiError(response.status >= 500 ? 'server' : 'rejected', message ?? `Ошибка сервера (${response.status}).`);
}

/** Убирает снимок из ещё не отправленной сессии. */
export async function removePhoto(sessionId: string, photoId: string): Promise<void> {
  await request('DELETE', `/photo-sessions/${sessionId}/photos/${photoId}`);
}

export interface StockItem {
  /** Устойчивый ключ позиции: по нему товар узнаётся после обновления остатков. */
  id: string;
  name: string;
  article: string | null;
  folder: string | null;
  /** Остаток по «МойСклад». Бывает дробным и отрицательным. */
  stock: number;
}

export interface Stock {
  /** false — доступ к «МойСклад» на сервере не настроен. */
  enabled: boolean;
  /** Когда сервер в последний раз удачно загрузил остатки; null — ещё ни разу. */
  refreshedAt: string | null;
  /** Почему не удалась последняя попытка обновления; остатки при этом прежние. */
  error: string | null;
  items: StockItem[];
}

/** Остатки «МойСклад» из памяти сервера — мгновенно. */
export const getStock = () => get<Stock>('/stock');

/** Просит сервер перечитать остатки из «МойСклад» (не чаще раза в полминуты). */
export const refreshStock = () => post<Stock>('/stock/refresh', undefined);

export const payout = (
  body: { employeeId: string; amount: number; isSalary: boolean; comment: string | null },
  requestKey: string,
) => post<CashOperationResult>('/payouts', body, requestKey);

type SafeMove = { attributeId: number | null; transfer: boolean; amount: number; comment: string | null };

export const safeIncome = (body: SafeMove, requestKey: string) =>
  post<CashOperationResult>('/safe/income', body, requestKey);

export const safeExpense = (body: SafeMove, requestKey: string) =>
  post<CashOperationResult>('/safe/expense', body, requestKey);
