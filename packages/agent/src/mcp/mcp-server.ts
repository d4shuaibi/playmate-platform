import type { ToolRegistry } from "../tools/registry";

/**
 * MCP Server（第8周：将部分业务工具封装为 MCP Server）。
 * 目标：把商品/订单查询等只读工具以标准 MCP 协议暴露，
 * 供其他 Agent（如内部运营助手、IDE 插件）直接复用，不再重复开发。
 * 注意：MCP 暴露的工具集应是只读子集；写操作（退款/投诉）不通过 MCP 开放。
 */

/** 把 ToolRegistry 中的工具定义转换为 MCP Tool Schema（name/description/inputSchema）。 */
export const toMcpToolSchemas = (
  registry: ToolRegistry,
  options?: { readonlyOnly?: boolean }
): Array<{ name: string; description: string; inputSchema: Record<string, unknown> }> => {
  throw new Error("Not implemented: toMcpToolSchemas", { cause: { registry, options } });
};

/**
 * 创建 MCP Server 实例（使用 @modelcontextprotocol/sdk）。
 * 实现步骤：
 * 1. new Server({ name: "playmate-business-tools", version }) + 注册 capabilities.tools。
 * 2. ListToolsRequestSchema → 返回 toMcpToolSchemas 结果。
 * 3. CallToolRequestSchema → 适配为 registry.execute（鉴权上下文由 MCP 会话初始化时注入）。
 * 4. 传输层：开发期 StdioServerTransport；生产期 Streamable HTTP（挂在 services/api 受保护路由后）。
 */
export const createBusinessMcpServer = (deps: {
  registry: ToolRegistry;
  version?: string;
}): unknown => {
  throw new Error("Not implemented: createBusinessMcpServer", { cause: deps });
};
