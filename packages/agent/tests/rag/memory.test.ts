import { expect, it, vi } from "vitest";
import { compressHistory, shouldCompress } from "../../src/memory/context-compressor";
import { UserPreferenceStore } from "../../src/memory/user-preference-store";
import type { ChatMessage, LLMProvider } from "../../src/llm/types";
import type { Redis } from "ioredis";

it("压缩保留系统要求和最近一次完整的工具往返", async () => {
  const messages: ChatMessage[] = [
    { role: "system", content: "店规" },
    { role: "user", content: "我常玩端游" },
    { role: "assistant", content: "好的" },
    { role: "user", content: "第二个呢" },
    {
      role: "assistant",
      content: "",
      tool_calls: [{ id: "1", type: "function", function: { name: "look", arguments: "{}" } }]
    },
    { role: "tool", content: "北辰", tool_call_id: "1" }
  ];
  expect(shouldCompress(messages, { maxMessages: 4, maxTokens: 800 })).toBe(true);
  const chat = vi.fn(async () => ({ text: "常玩端游", finishReason: "stop" }));
  const result = await compressHistory({
    llm: { chat } as unknown as LLMProvider,
    messages,
    keepRecent: 1
  });
  expect(result[0]).toEqual(messages[0]);
  expect(result[1].content).toContain("常玩端游");
  expect(result.slice(2)).toEqual(messages.slice(3));
});
it("偏好按用户分开，同一游戏只保留一次，拒绝敏感备注", async () => {
  const redis = {
    hgetall: vi.fn(async () => ({ favoriteGames: '["三角洲"]' })),
    multi: vi.fn().mockReturnThis(),
    hset: vi.fn().mockReturnThis(),
    expire: vi.fn().mockReturnThis(),
    exec: vi.fn()
  };
  const prefs = new UserPreferenceStore(redis as unknown as Redis);
  const next = await prefs.merge("u", { favoriteGames: ["三角洲"], budgetMax: 200 });
  expect(next.favoriteGames).toEqual(["三角洲"]);
  expect(prefs.toPromptText(next)).toContain("200");
  await prefs.merge("u", { notes: "00000000000" });
  expect(redis.hset).toHaveBeenCalledTimes(1);
  await expect(prefs.get("")).rejects.toThrow();
});
