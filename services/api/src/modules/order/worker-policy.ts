import { Prisma } from "@prisma/client";
export async function workerPolicy(db: Prisma.TransactionClient) {
  const config = await db.clubConfig.findUnique({ where: { id: "workerPolicy" } });
  return {
    hours: 24,
    first: 30,
    second: 120,
    staff: 720,
    jobs: 0,
    positive: 0,
    ...(config?.rules as Record<string, number>)
  };
}
