import { AgentRuntime } from "../runtime/agent-loop";
import { ToolRegistry } from "../tools/registry";
import type { ToolContext } from "../tools/types";
import type { KnowledgeBase } from "../rag/knowledge-base";
import { resolveProductScope, type ProductScope } from "../rag/product-scope";
import { handoff, publicSource, isPolicyQuestion } from "../rag/service";

type RuntimeDeps = ConstructorParameters<typeof AgentRuntime>[0];
type Deps = Omit<RuntimeDeps, "tools" | "requireVector" | "knowledgeBase"> & {
  knowledgeBase: KnowledgeBase;
};

export class CustomerService {
  private readonly runtime: AgentRuntime;
  constructor(deps: Deps) {
    this.runtime = new AgentRuntime({ ...deps, tools: new ToolRegistry(), requireVector: true });
  }

  async answer(
    input: { question: string; productId?: string },
    context: ToolContext,
    available?: ProductScope[]
  ) {
    const question = input.question.trim();
    if (!question || Array.from(question).length > 200) return { kind: "invalid" as const };
    const scope = resolveProductScope(question, input.productId, available);
    // 顾客只问通用店规时查公开资料。商品有歧义时先请他选择，不能拿全店规则代替商品承诺。
    const general =
      scope.kind === "unresolved" && (available !== undefined || isPolicyQuestion(question));
    if (scope.kind !== "product" && !general) return scope;
    const product = scope.kind === "product" ? scope.product : null;
    const source = product?.source ?? publicSource;
    const result = await this.runtime.run(
      { messages: [{ role: "user", content: question }], knowledgeSource: source },
      context
    );
    const hits = result.knowledgeHits ?? [];
    if (
      result.finishReason !== "completed" ||
      !hits.length ||
      hits.some(
        (hit) =>
          hit.chunk.source !== source || (hit.matchedBy !== "vector" && hit.matchedBy !== "both")
      )
    )
      return { kind: "handoff" as const, answer: handoff };
    return {
      kind: "answer" as const,
      product,
      answer: result.answer,
      evidence: hits.map((hit) => ({
        title: hit.chunk.title,
        text: hit.chunk.text,
        matchedBy: hit.matchedBy
      }))
    };
  }
}
