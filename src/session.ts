import { useSyncExternalStore } from 'react'
import type { Diet } from '../backend/profiles'

const storageKey = 'twiggy-token'
const listeners = new Set<() => void>()

export type Profile = {
  city: string
  diet: Diet
  allergens: string[]
  budget: number | null
  address: string | null
}

export function getToken() {
  return sessionStorage.getItem(storageKey)
}

export function setToken(token: string | null) {
  if (token) sessionStorage.setItem(storageKey, token)
  else sessionStorage.removeItem(storageKey)
  listeners.forEach((notify) => notify())
}

export function onTokenChange(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useToken() {
  return useSyncExternalStore(onTokenChange, getToken)
}

export class RequestError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message)
  }
}

export async function send(path: string, options: { method?: string; body?: unknown; signal?: AbortSignal } = {}) {
  const token = getToken()
  const { body } = options
  const binary = body instanceof Blob
  const response = await fetch(path, {
    method: options.method,
    headers: {
      ...(token && { Authorization: 'Bearer ' + token }),
      ...(!binary && body !== undefined && { 'Content-Type': 'application/json' }),
    },
    body: binary ? body : JSON.stringify(body),
    signal: options.signal,
  })
  if (response.ok) return response
  const problem = await response.json().catch(() => ({}))
  // An old request must not sign out someone who has just signed in again.
  if (response.status === 401 && token && token === getToken()) setToken(null)
  throw new RequestError(response.status, problem.code ?? 'unknown', problem.error ?? 'Something went wrong. Try again.')
}

export async function request<T>(path: string, options?: Parameters<typeof send>[1]): Promise<T> {
  return (await send(path, options)).json()
}

export const wait = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds))

export function problemText(error: unknown) {
  return error instanceof RequestError ? error.message : 'Could not reach Twiggy. Check your connection and try again.'
}
