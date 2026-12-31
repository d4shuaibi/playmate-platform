import { loadAgentEnv } from "../config/env";
import { DeepSeekProvider } from "../llm/deepseek.provider";
import { openKnowledge } from "../rag/service";
import { CustomerService } from "./customer-service";

export function createCustomerServer() {
  const env = loadAgentEnv();
  const knowledge = openKnowledge();
  const service = new CustomerService({
    llm: new DeepSeekProvider(env.deepseek),
    knowledgeBase: knowledge.base,
    env: env.runtime
  });
  return {
    answer: (...args: Parameters<CustomerService["answer"]>) => {
      // 连接检查只访问 PostgreSQL，问答才要求模型凭据。密钥不写入错误信息。
      if (!env.deepseek.apiKey || !knowledge.embeddingConfigured) {
        throw new Error("客服模型未配置");
      }
      return service.answer(...args);
    },
    // 即使还没导入知识，这里也能区分网络不通和知识表未就绪。
    async checkConnection() {
      const connection = await knowledge.store.checkConnection();
      const chunks = await knowledge.store.count().catch(() => null);
      return { ...connection, chunks };
    },
    close: () => knowledge.close()
  };
}

export { inspectAgent, probeModel, publishCatalog, catalog } from "./management";

export { explainProbe } from "./probe-error";

export type { KnowledgeDocument } from "../rag/types";
export type { ProductScope } from "../rag/product-scope";
