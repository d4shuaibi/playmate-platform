import type { z } from "zod";

/**
 * 工具（Function Calling）统一类型（第1周定义，第2周被 Agent Loop 消费）。
 * 工具是 Agent 触达业务系统的唯一通道：商品查询、订单查询、售后申请等。
 * 原则：只读工具默认可用；写操作工具必须经过权限校验 + 人工确认（第4/7周）。
 */

/** 工具执行上下文：由 Agent Runtime 在每次对话开始时注入，工具内禁止信任模型传入的用户身份。 */
export type ToolContext = {
  /** 当前登录用户 ID（来自小程序 JWT，后端注入，绝不允许模型伪造） */
  userId: string;
  /** 会话 ID（用于日志串联、缓存、幂等键） */
  sessionId: string;
  /** 用户角色：user=普通用户 worker=打手；决定工具可用范围（第7周权限隔离） */
  role: "user" | "worker";
  /** 该次工具调用的唯一 ID（tool_call_id），用于日志与追踪 */
  callId: string;
  /** 中止信号：Agent 超时/取消时工具内部 IO 必须响应 */
  signal?: AbortSignal;
};

/** 工具执行结果（统一包一层，模型只能看到 content 文本）。 */
export type ToolExecutionResult = {
  /** true=执行成功；false=业务失败（会作为错误信息反馈给模型，让它换策略） */
  ok: boolean;
  /** 序列化给模型的内容（JSON 字符串或自然语言），注意脱敏与长度截断 */
  content: string;
  /** 结构化数据（可选）：用于前端动态卡片、评测断言，不直接给模型 */
  data?: unknown;
};

/** 工具定义：Zod 参数 schema + 执行函数。 */
export type ToolDefinition<TArgs = unknown> = {
  /** 工具名：模型可见， snake_case，如 search_products */
  name: string;
  /** 工具描述：模型据此决定何时调用，必须写清「什么时候用/不要用」 */
  description: string;
  /** 入参 schema：解析模型 arguments 并校验，失败不执行函数体 */
  argsSchema: z.ZodType<TArgs>;
  /** 是否只读：只读工具无需人工确认；写工具（退款/取消）需要走审批流 */
  readonly: boolean;
  /** 允许使用的角色（第7周工具权限隔离），缺省表示登录用户均可用 */
  allowedRoles?: Array<ToolContext["role"]>;
  /** 单个工具执行超时（毫秒），防止外部服务拖死 Agent Loop */
  timeoutMs?: number;
  /** 执行体：参数已通过 Zod 校验；内部调用 services/api 或数据库，返回统一结果 */
  execute(args: TArgs, context: ToolContext): Promise<ToolExecutionResult>;
};
