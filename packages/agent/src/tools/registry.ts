import { z } from "zod";
import { TimeoutError, withTimeout } from "../runtime/timeout";
import type { LLMToolSpec } from "../llm/types";
import type { ToolContext, ToolDefinition, ToolExecutionResult } from "./types";

const DEFAULT_TIMEOUT_MS = 10_000;
const CONTENT_LIMIT = 4000;

/** 省略 allowedRoles 表示不限角色。空数组拒绝所有角色，未传角色时只开放不限角色的工具。 */
function allowed(tool: ToolDefinition, role?: ToolContext["role"]) {
  return !tool.allowedRoles || (role !== undefined && tool.allowedRoles.includes(role));
}

/** 只截断发给模型的文本，截断标记也计入长度上限。 */
function limit(content: string): string {
  if (content.length <= CONTENT_LIMIT) return content;
  const suffix = "…（已截断）";
  const prefix = content.slice(0, CONTENT_LIMIT - suffix.length);
  // JS 按 UTF-16 码元切片，去掉末尾落单的高代理项，避免截断表情等字符时出现乱码。
  return prefix.replace(/[\uD800-\uDBFF]$/, "") + suffix;
}

/** 将单次调用失败作为工具结果返回，让模型有机会修正请求。 */
function failure(content: string): ToolExecutionResult {
  return { ok: false, content: limit(content) };
}

/** 集中注册工具，模型可见性与实际执行共用角色检查。 */
export class ToolRegistry {
  private readonly tools = new Map<string, ToolDefinition>();

  /** 注册单个工具并返回当前注册表，支持链式调用。 */
  register<TArgs>(tool: ToolDefinition<TArgs>): this {
    return this.registerAll([tool]);
  }

  /** 先检查批内重名和已有名称冲突，再整批写入，避免注册到一半才报错。 */
  registerAll(tools: readonly ToolDefinition[]): this {
    const names = new Set<string>();
    for (const { name } of tools) {
      if (names.has(name) || this.tools.has(name)) throw new Error("工具重复注册：" + name);
      names.add(name);
    }
    for (const tool of tools) this.tools.set(tool.name, tool);
    return this;
  }

  /** 按名称查找原始定义，不做权限过滤。模型发起的调用应走 execute。 */
  get(name: string): ToolDefinition | undefined {
    return this.tools.get(name);
  }

  /** 按注册顺序列出所有工具名，包含受角色限制的工具。 */
  listNames(): string[] {
    return [...this.tools.keys()];
  }

  /** 模型的工具清单和错误提示共用此过滤逻辑。 */
  private visibleTools(role?: ToolContext["role"]) {
    return [...this.tools.values()].filter((tool) => allowed(tool, role));
  }

  /** 生成模型可见的函数描述。使用 Zod 输入类型，描述应用默认值和转换前的参数。 */
  toLLMToolSpecs(role?: ToolContext["role"]): LLMToolSpec[] {
    return this.visibleTools(role).map(({ name, description, argsSchema }) => ({
      type: "function",
      function: { name, description, parameters: z.toJSONSchema(argsSchema, { io: "input" }) }
    }));
  }

  /** 校验模型请求并执行工具。用户身份和角色由运行时通过 context 提供。 */
  async execute(
    call: { id: string; name: string; arguments: string },
    context: ToolContext
  ): Promise<ToolExecutionResult> {
    const tool = this.get(call.name);
    if (!tool) {
      const names = this.visibleTools(context.role).map((item) => item.name);
      return failure("工具不存在。当前可用工具：" + (names.join("、") || "无"));
    }
    // 即使模型直接指定了清单之外的工具名，执行前也必须再次校验角色。
    if (!allowed(tool, context.role)) return failure("当前角色无权调用该工具。");

    let input: unknown;
    try {
      input = JSON.parse(call.arguments);
    } catch {
      return failure("工具参数必须是合法的 JSON，请检查格式。");
    }
    try {
      // 异步参数校验和工具执行共用一次超时预算。
      const result = await withTimeout(
        async (signal) => {
          const parsed = await tool.argsSchema.safeParseAsync(input);
          if (!parsed.success) {
            // 只反馈有限的字段路径和错误码，避免把原始参数或内部错误详情传回模型。
            const fields = parsed.error.issues.slice(0, 8).map((issue) => {
              const path = issue.path.map(String).join(".");
              const field = /^[\w.-]{1,80}$/.test(path) ? path : "参数";
              return field + " (" + issue.code + ")";
            });
            return failure("参数校验失败，请按工具定义修改：" + fields.join("、"));
          }
          // 校验期间可能已取消，调用有副作用的工具前再检查一次。
          signal.throwIfAborted();
          return tool.execute(parsed.data, { ...context, callId: call.id, signal });
        },
        tool.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        context.signal
      );
      // 保留结构化 data，供前端卡片和评测使用。
      return { ...result, content: limit(result.content) };
    } catch (error) {
      if (context.signal?.aborted) return failure("工具调用已取消。");
      // 超时后远端写操作仍可能成功，避免引导模型直接重试。
      if (error instanceof TimeoutError) return failure("工具调用超时，请先核实执行结果。");
      return failure("工具执行失败，请稍后再试或联系人工客服。");
    }
  }
}
