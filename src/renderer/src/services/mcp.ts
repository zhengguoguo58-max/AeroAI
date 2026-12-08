// MCP 的界面侧入口：工具清单、状态、测试连接、执行调用全部走 Preload
import type {
  McpCallOutcome,
  McpServerConfig,
  McpServerStatus,
  McpTestResult,
  McpToolInfo
} from '../types'

export function listMcpTools(): Promise<McpToolInfo[]> {
  return window.api.mcp.tools()
}

export function listMcpStatus(): Promise<McpServerStatus[]> {
  return window.api.mcp.status()
}

export function testMcpServer(config: McpServerConfig): Promise<McpTestResult> {
  return window.api.mcp.test(config)
}

export function callMcpTool(name: string, args: Record<string, unknown>): Promise<McpCallOutcome> {
  return window.api.mcp.call(name, args)
}

export function pickMcpDirectory(): Promise<string | null> {
  return window.api.mcp.pickDirectory()
}

export function onMcpStatus(callback: (statuses: McpServerStatus[]) => void): () => void {
  return window.api.mcp.onStatus(callback)
}
