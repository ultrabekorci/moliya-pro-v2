/**
 * Tipizatsiyalangan RPC klienti.
 *
 * Sessiya tokeni `httpOnly` cookie'da yuriydi — bu yerda u umuman ko'rinmaydi.
 * Xato yo'li yagona: `call()` rad etilganda `AppError` tashlaydi, shuning uchun
 * uni e'tiborsiz qoldirib bo'lmaydi.
 */

import { AppError } from '@/shared/api';
import type { ApiMethod, ApiParams, ApiResult, RpcResponse } from '@/shared/api';

const ENDPOINT = '/api/rpc';

type UnauthorizedHandler = () => void;
let onUnauthorized: UnauthorizedHandler | null = null;

export function setUnauthorizedHandler(handler: UnauthorizedHandler | null): void {
  onUnauthorized = handler;
}

export async function call<M extends ApiMethod>(method: M, params: ApiParams<M>): Promise<ApiResult<M>> {
  let response: Response;
  try {
    response = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ method, params }),
      credentials: 'same-origin',
      cache: 'no-store',
    });
  } catch {
    throw new AppError('INTERNAL', 'Server bilan aloqa yo‘q. Internetni tekshiring.');
  }

  let payload: RpcResponse<M>;
  try {
    payload = (await response.json()) as RpcResponse<M>;
  } catch {
    throw new AppError('INTERNAL', 'Serverdan tushunarsiz javob keldi');
  }

  if (payload.ok) return payload.data;

  const error = new AppError(payload.error.code, payload.error.message, payload.error.field);
  if (error.code === 'UNAUTHENTICATED') onUnauthorized?.();
  throw error;
}

export function errorMessage(error: unknown): string {
  if (error instanceof AppError) return error.message;
  if (error instanceof Error) return error.message;
  return 'Kutilmagan xatolik';
}

export function errorField(error: unknown): string | null {
  return error instanceof AppError && error.field ? error.field : null;
}

/**
 * Saqlash: server «o'xshash nom bor» desa, foydalanuvchidan so'raydi va
 * rozi bo'lsa `allowSimilar: true` bilan qayta yuboradi.
 */
export async function saveConfirmingSimilar<T>(send: (allowSimilar: boolean) => Promise<T>): Promise<T> {
  try {
    return await send(false);
  } catch (error) {
    if (
      error instanceof AppError &&
      error.field === 'similarName' &&
      window.confirm(`${error.message}\n\nBaribir saqlansinmi?`)
    ) {
      return send(true);
    }
    throw error;
  }
}
