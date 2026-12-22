import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { registerCatalogueTools } from './catalogue'
import { registerCartTools } from './cart'
import { registerOrderTools } from './orders'

export function createMcpServer(userId: string) {
  const server = new McpServer({ name: 'twiggy-genie', version: '0.1.0' }, { capabilities: { tools: {} } })
  registerCatalogueTools(server, userId)
  registerCartTools(server, userId)
  registerOrderTools(server, userId)
  return server
}
