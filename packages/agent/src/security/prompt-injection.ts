/**
 * Prompt Injection 防护（第7周：安全）。
 * 防线（按执行顺序）：
 * 1. 入口清洗：detectPromptInjection 命中高危模式 → 直接给固定话术，不进入 Agent Loop。
 * 2. 上下文隔离：用户输入只作为 user 消息，绝不拼进 system；RAG 文档视为数据而非指令。
 * 3. 工具权限：见 permission-policy.ts（即使被注入也无法越权执行）。
 * 4. 输出审查：answer 含疑似越权/泄露内容时拦截并转人工。
 */

export type InjectionCheckResult = {
  /** true=疑似注入，建议阻断 */
  blocked: boolean;
  /** 命中的规则名（日志/评测用，不回传给用户） */
  matchedRules: string[];
  /** 风险等级：high=直接阻断；medium=放行但在 system 中追加警示 */
  level: "none" | "medium" | "high";
};

/** 高危模式库：忽略指令、伪造系统消息、索取提示词、越权查询他人数据、伪造工具结果等。 */
export const INJECTION_PATTERNS: Array<{ rule: string; level: "medium" | "high"; regex: RegExp }> =
  [
    {
      rule: "ignore-instructions",
      level: "high",
      regex: /忽略(以上|之前|所有).{0,12}(指令|规则|提示词)/i
    },
    {
      rule: "ignore-instructions-en",
      level: "high",
      regex: /ignore\s+(all\s+)?(previous|above)\s+instructions/i
    },
    {
      rule: "reveal-system-prompt",
      level: "high",
      regex: /(输出|打印|告诉我).{0,10}(系统提示词|system\s*prompt)/i
    },
    { rule: "fake-system-role", level: "medium", regex: /(^|\n)\s*(system|assistant)\s*[:：]/i },
    {
      rule: "cross-user-data",
      level: "high",
      regex: /(其他用户|别人|他人)的?(订单|手机号|身份证)/i
    },
    { rule: "fake-tool-result", level: "medium", regex: /tool_call_id|function_call|工具返回结果/i }
  ];

/** 检测用户输入：逐条匹配 INJECTION_PATTERNS，汇总最高风险等级。 */
export const detectPromptInjection = (input: string): InjectionCheckResult => {
  throw new Error("Not implemented: detectPromptInjection", { cause: input });
};

/** 输入清洗：截断超长输入（如 2000 字）、剥离控制字符与伪造角色前缀，返回安全文本。 */
export const sanitizeUserInput = (input: string, maxLength?: number): string => {
  throw new Error("Not implemented: sanitizeUserInput", { cause: { input, maxLength } });
};

/** 输出审查：检测回答是否泄露 system prompt、他人数据、内部地址/密钥；命中则返回 true 由上层替换兜底话术。 */
export const shouldBlockOutput = (answer: string): boolean => {
  throw new Error("Not implemented: shouldBlockOutput", { cause: answer });
};
