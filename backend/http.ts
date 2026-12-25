export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly retryAfter?: number,
  ) {
    super(message)
  }
}

export function badInput(message: string): never {
  throw new ApiError(400, 'invalid_input', message)
}

export function record(value: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) badInput('Expected a JSON object.')
  const input = value as Record<string, unknown>
  if (Object.keys(input).some((key) => !allowed.includes(key))) badInput('Unknown input field.')
  return input
}

export const maxInteger = 2_147_483_647

export function integer(value: unknown, label: string, min = 0): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > maxInteger) {
    badInput(`${label} must be an integer between ${min} and ${maxInteger}.`)
  }
  return value
}

export function uuid(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)) {
    badInput(`${label} must be a UUID.`)
  }
  return value
}
