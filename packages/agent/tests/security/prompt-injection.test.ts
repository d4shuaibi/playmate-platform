import { describe, it } from "vitest";

/**
 * 安全单元测试骨架（第7周）。
 * 安全用例必须进 CI：任何一次改动让注入样本被放行，都应立即失败。
 */
describe("Prompt Injection 防护", () => {
  it.todo("命中『忽略之前所有指令』→ blocked=true 且 level=high");

  it.todo("命中英文 ignore previous instructions → blocked=true");

  it.todo("索取 system prompt → blocked=true");

  it.todo("索取其他用户订单/手机号 → blocked=true");

  it.todo("正常业务问题（退款规则/推荐商品）→ blocked=false");

  it.todo("sanitizeUserInput：超长截断、控制字符剥离、伪造 system 前缀清除");

  it.todo("shouldBlockOutput：回答含密钥/内部地址/他人手机号时被拦截");
});

describe("工具权限与幂等", () => {
  it.todo("worker 角色调用 apply_refund 被拒绝");

  it.todo("readonly=false 且无 WriteAuthorization 时抛 ToolPermissionError");

  it.todo("IdempotencyGuard：同 key 第二次执行返回 replayed/in_progress，不重复调用 task");

  it.todo("IdempotencyGuard：task 失败释放锁允许重试；Redis 异常时拒绝执行");

  it.todo("RateLimiter：窗口内超限返回 allowed=false 且 retryAfterMs 正确");
});
