import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { ToolDefinition } from './model'

export type ToolResult =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; code: string; message: string }

const callTimeout = 10_000

export async function connectTools(port: number, authorization: string) {
  const client = new Client({ name: 'twiggy-genie-chat', version: '0.1.0' })
  const url = new URL(`http://127.0.0.1:${port}/mcp`)
  await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: authorization } } }))

  return {
    async list(): Promise<ToolDefinition[]> {
      const { tools } = await client.listTools(undefined, { timeout: callTimeout })
      return tools.map(({ name, description, inputSchema }) => {
        const { $schema: _schema, ...parameters } = inputSchema as Record<string, unknown>
        return { name, description: description ?? '', parameters }
      })
    },
    async call(name: string, args: Record<string, unknown>): Promise<ToolResult> {
      const reply = await client.callTool({ name, arguments: args }, undefined, { timeout: callTimeout }) as CallToolResult
      if (!reply.isError) return { ok: true, data: reply.structuredContent ?? {} }
      const text = reply.content[0]?.type === 'text' ? reply.content[0].text : ''
      try {
        const { code, message } = JSON.parse(text)
        return { ok: false, code: String(code), message: String(message) }
      } catch {
        return { ok: false, code: 'invalid_arguments', message: text.slice(0, 300) }
      }
    },
    close: () => client.close(),
  }
}

export type Tools = Awaited<ReturnType<typeof connectTools>>
