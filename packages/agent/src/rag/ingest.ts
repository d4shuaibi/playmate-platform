import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { z } from "zod";
import { openKnowledge } from "./service";

// 运维入口只接受明确指定的文件，不自动把开发手册或对话历史当作店规。
async function publish() {
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
  const path = process.argv[2];
  if (!path) throw new Error("请提供已审核的规则 JSON 文件");
  const field = z.string().trim().min(1);
  const schema = z
    .array(
      z.object({
        id: field,
        title: field,
        source: field,
        content: field,
        tags: z.array(field),
        updatedAt: z.number().int()
      })
    )
    .min(1);
  const docs = schema.parse(JSON.parse(await readFile(path, "utf8")));
  if (new Set(docs.map((d) => d.id)).size !== docs.length)
    throw new Error("同一批次的文档编号不能重复");
  const knowledge = openKnowledge();
  try {
    await knowledge.store.init();
    const result = await knowledge.base.ingest(docs);
    console.log(result);
    if (result.failedDocumentIds.length) process.exitCode = 1;
  } finally {
    await knowledge.close();
  }
}
publish().catch(() => {
  console.error("导入失败，请检查文件、数据库权限、向量模型与维度");
  process.exitCode = 1;
});
