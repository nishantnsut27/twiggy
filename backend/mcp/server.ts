import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'

export function createMcpServer(_userId: string) {
  return new McpServer({ name: 'twiggy-genie', version: '0.1.0' }, { capabilities: { tools: {} } })
}
