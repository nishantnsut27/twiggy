import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { ApiError } from '../http'

export async function toolResult(run: () => Promise<Record<string, unknown>>): Promise<CallToolResult> {
  try {
    const result = await run()
    return { structuredContent: result, content: [{ type: 'text', text: JSON.stringify(result) }] }
  } catch (error) {
    if (!(error instanceof ApiError)) console.error(error)
    const code = error instanceof ApiError ? error.code : 'internal_error'
    const message = error instanceof ApiError ? error.message : 'Commerce temporarily unavailable.'
    return { isError: true, content: [{ type: 'text', text: JSON.stringify({ code, message }) }] }
  }
}
