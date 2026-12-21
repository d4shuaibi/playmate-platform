import type { LLMToolSpec } from "../llm/types";
import type { ToolContext, ToolDefinition, ToolExecutionResult } from "./types";

/**
 * 工具注册表（第1周注册，第2周被 Agent Loop 调用）。
 * 职责：集中管理工具、生成模型可见的 LLMToolSpec、统一执行入口（参数校验 + 异常兜底 + 超时）。
 */
export class ToolRegistry {
  /** name → 工具定义 */
  private readonly tools = new Map<string, ToolDefinition<never>>();

  /** 注册工具：重名直接抛错（避免上线后工具被意外覆盖）。 */
  register<TArgs>(tool: ToolDefinition<TArgs>): this {
    throw new Error("Not implemented: ToolRegistry.register", { cause: tool });
  }

  /** 批量注册（在 agent-chat-service 装配默认工具集时使用）。 */
  registerAll(tools: Array<ToolDefinition<never>>): this {
    throw new Error("Not implemented: ToolRegistry.registerAll", { cause: tools });
  }

  /** 按名称获取工具；不存在返回 undefined（执行入口需将其转成模型可理解的错误）。 */
  get(name: string): ToolDefinition<never> | undefined {
    throw new Error("Not implemented: ToolRegistry.get", { cause: name });
  }

  /** 当前注册的全部工具名。 */
  listNames(): string[] {
    throw new Error("Not implemented: ToolRegistry.listNames");
  }

  /**
   * 生成发送给模型的工具描述列表。
   * 实现步骤：
   * 1. 遍历工具，按 allowedRoles 过滤当前角色不可用的工具（模型根本看不到越权工具）。
   * 2. 用 zod-to-json-schema（或手写转换）把 argsSchema 转成 JSON Schema。
   * 3. 组装 { type:"function", function:{ name, description, parameters } }。
   */
  toLLMToolSpecs(role?: ToolContext["role"]): LLMToolSpec[] {
    throw new Error("Not implemented: ToolRegistry.toLLMToolSpecs", { cause: role });
  }

  /**
   * 统一执行入口（Agent Loop 每一步工具调用都走这里，不允许绕过）。
   * 实现步骤：
   * 1. 查工具：不存在 → 返回 ok=false，content 提示可用工具名（让模型自我纠正）。
   * 2. 权限：allowedRoles 不含 context.role → 返回 ok=false 的越权提示（第7周）。
   * 3. 参数：JSON.parse(arguments) 容错 + argsSchema.safeParse；失败返回 ok=false 并附字段错误。
   * 4. 执行：套 runtime/timeout.ts 的 withTimeout（取 tool.timeoutMs 默认值）。
   * 5. 异常：任何 throw 都转成 ok=false 的 ToolExecutionResult，绝不让单工具异常炸掉整个 Loop；
   *    content 用面向模型的安全描述，不泄露堆栈/SQL/内部地址。
   * 6. 结果截断：content 超过阈值（如 4000 字符）时截断，控制上下文长度。
   */
  execute(
    call: { id: string; name: string; arguments: string },
    context: ToolContext
  ): Promise<ToolExecutionResult> {
    throw new Error("Not implemented: ToolRegistry.execute", { cause: { call, context } });
  }
}
