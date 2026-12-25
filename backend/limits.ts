import { ApiError } from './http'

const minute = 60_000

function waitText(seconds: number) {
  if (seconds < 60) return `${seconds} second${seconds === 1 ? '' : 's'}`
  const minutes = Math.ceil(seconds / 60)
  return `${minutes} minute${minutes === 1 ? '' : 's'}`
}

// Counts live in memory. That is enough for one server process, and a restart clears them.
export function createLimiter(limit: number, windowMs: number, problem: string, now = Date.now) {
  const windows = new Map<string, { count: number; endsAt: number }>()
  let nextSweep = 0

  return {
    take(key: string) {
      const time = now()
      if (time >= nextSweep) {
        for (const [name, { endsAt }] of windows) if (endsAt <= time) windows.delete(name)
        nextSweep = time + minute
      }
      const window = windows.get(key)
      if (!window || window.endsAt <= time) {
        windows.set(key, { count: 1, endsAt: time + windowMs })
        return
      }
      if (window.count >= limit) {
        const seconds = Math.ceil((window.endsAt - time) / 1000)
        throw new ApiError(429, 'too_many_requests', `${problem} Try again in ${waitText(seconds)}.`, seconds)
      }
      window.count++
    },
    clear: (key: string) => { windows.delete(key) },
  }
}

export const failedLogins = createLimiter(10, 15 * minute, 'Too many failed logins.')
export const signups = createLimiter(10, 60 * minute, 'Too many new accounts from this network.')
export const evalTokens = createLimiter(60, minute, 'Too many demo accounts from this network.')
export const customerMessages = createLimiter(10, minute, 'You are sending messages too quickly.')
export const networkMessages = createLimiter(120, 60 * minute, 'Genie has had too many messages from this network.')
