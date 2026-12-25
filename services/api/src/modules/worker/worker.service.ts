import {
  publicFields,
  workerCode,
  handleProfileConflict,
  type ProfileInput
} from "./public-profile";
import type { WorkerPublicProfile } from "@prisma/client";
import { adultAge, checkValidity, type CardScan } from "./card-ocr";
import { Injectable } from "@nestjs/common";
import type {
  Prisma,
  WorkerAccount as WorkerAccountRow,
  WorkerJoinApplication as WorkerJoinApplicationRow
} from "@prisma/client";
import {
  UserRole,
  WorkerAccountOperationalStatus,
  WorkerAssessmentKind,
  WorkerJoinApplicationStatus
} from "@prisma/client";
import { randomUUID } from "crypto";
import { PrismaService } from "../../prisma/prisma.service";
import {
  type Worker,
  type WorkerAssessmentOptionDto,
  type WorkerAssessmentType,
  type WorkerJoinApplication,
  type WorkerJoinStatus,
  type WorkerStatus
} from "./worker.types";

type ApiEnvelope<T> =
  | { code: 0; message: string; data: T }
  | { code: number; message: string; data: null };

/**
 * 入驻考核类型选项（与 WorkerAssessmentType 一致；提交时会校验 value）
 */
const WORKER_ASSESSMENT_OPTIONS: WorkerAssessmentOptionDto[] = [
  { value: "moba", label: "MOBA 技术考核（王者/LOL）", description: "MOBA 品类技术与配合" },
  { value: "fps", label: "FPS 竞技考核（和平/永劫）", description: "FPS 射击与走位" },
  { value: "strategy", label: "战术策略考核", description: "战术指挥与地图理解" },
  { value: "all-around", label: "全能打手综合考核", description: "多品类综合能力" }
];

const buildRefNo = (): string => {
  return `WK-${new Date().getFullYear()}-${randomUUID().slice(0, 8).toUpperCase()}`;
};

const normalizePhone = (value: string): string => value.trim();
const normalizeIdNo = (value: string): string => value.trim().toUpperCase();
const normalizeName = (value: string): string => value.trim();

const resolveAssessmentType = (raw: unknown): WorkerAssessmentType | null => {
  const s = typeof raw === "string" ? raw.trim() : "";
  const hit = WORKER_ASSESSMENT_OPTIONS.find((o) => o.value === s && !o.disabled);
  return hit ? hit.value : null;
};

const toPrismaAssessment = (t: WorkerAssessmentType): WorkerAssessmentKind => {
  if (t === "all-around") return WorkerAssessmentKind.all_around;
  if (t === "moba") return WorkerAssessmentKind.moba;
  if (t === "fps") return WorkerAssessmentKind.fps;
  if (t === "strategy") return WorkerAssessmentKind.strategy;
  return WorkerAssessmentKind.all_around;
};

const toApiAssessment = (t: WorkerAssessmentKind): WorkerAssessmentType => {
  if (t === WorkerAssessmentKind.all_around) return "all-around";
  if (t === WorkerAssessmentKind.moba) return "moba";
  if (t === WorkerAssessmentKind.fps) return "fps";
  return "strategy";
};

const formatTs = (d: Date): string => {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};

const mapJoinStatus = (s: WorkerJoinApplicationStatus): WorkerJoinStatus => {
  if (s === WorkerJoinApplicationStatus.submitted) return "submitted";
  if (s === WorkerJoinApplicationStatus.reviewing) return "reviewing";
  if (s === WorkerJoinApplicationStatus.approved) return "approved";
  return "rejected";
};

const mapApplicationRow = (row: WorkerJoinApplicationRow): WorkerJoinApplication => ({
  id: row.id,
  refNo: row.refNo,
  userId: row.userId,
  workerNickname: row.workerNickname ?? undefined,
  workerAvatar: row.workerAvatar ?? undefined,
  bio: row.bio ?? undefined,
  realName: row.realName,
  age: row.age,
  phone: row.phone,
  idNo: row.idNo,
  cardReview: row.cardReview ?? undefined,
  idCardFrontUrl: row.idCardFrontUrl ?? undefined,
  idCardBackUrl: row.idCardBackUrl ?? undefined,
  assessmentType: toApiAssessment(row.assessmentType),
  status: mapJoinStatus(row.status),
  rejectReason: row.rejectReason ?? undefined,
  createdAt: formatTs(row.createdAt),
  updatedAt: formatTs(row.updatedAt)
});

const mapWorkerAccountRow = (
  row: WorkerAccountRow & { publicProfile: WorkerPublicProfile | null }
): Worker => ({
  maps: row.publicProfile?.maps ?? undefined,
  skills: row.publicProfile?.skills ?? undefined,
  voice: row.publicProfile?.voice ?? undefined,
  experience: row.publicProfile?.experience ?? undefined,
  album: Array.isArray(row.publicProfile?.album)
    ? row.publicProfile.album.filter((v): v is string => typeof v === "string")
    : [],
  workerCode: row.publicProfile ? workerCode(row.publicProfile.serial) : undefined,
  workerNickname: row.publicProfile?.workerNickname ?? undefined,
  workerAvatar: row.publicProfile?.workerAvatar ?? undefined,
  bio: row.publicProfile?.bio ?? undefined,
  grade: row.grade,
  id: row.id,
  userId: row.userId,
  realName: row.realName,
  phone: row.phone,
  idNo: row.idNo ?? undefined,
  address: row.address ?? undefined,
  idCardFrontUrl: row.idCardFrontUrl ?? undefined,
  idCardBackUrl: row.idCardBackUrl ?? undefined,
  assessmentType: toApiAssessment(row.assessmentType),
  joinStatus: mapJoinStatus(row.joinStatus),
  status: row.status === WorkerAccountOperationalStatus.active ? "active" : "disabled",
  createdAt: formatTs(row.createdAt),
  updatedAt: formatTs(row.updatedAt)
});

@Injectable()
export class WorkerService {
  constructor(private readonly prisma: PrismaService) {}
  // 多实例同时启动也只为每个老账号创建一次编号。
  async onModuleInit() {
    const missing = await this.prisma.workerAccount.findMany({
      where: { publicProfile: null },
      select: { id: true },
      orderBy: { createdAt: "asc" }
    });
    if (missing.length)
      await this.prisma.workerPublicProfile.createMany({
        data: missing.map(({ id }) => ({ workerId: id })),
        skipDuplicates: true
      });
  }

  async listApplications(params?: {
    keyword?: string;
    status?: WorkerJoinStatus;
    page?: number;
    pageSize?: number;
  }): Promise<ApiEnvelope<{ items: WorkerJoinApplication[]; total: number }>> {
    const keyword = (params?.keyword ?? "").trim();
    const pageSize = Math.max(1, Math.min(100, Math.floor(params?.pageSize ?? 10)));
    const page = Math.max(1, Math.floor(params?.page ?? 1));

    const prismaStatus = params?.status
      ? ({
          submitted: WorkerJoinApplicationStatus.submitted,
          reviewing: WorkerJoinApplicationStatus.reviewing,
          approved: WorkerJoinApplicationStatus.approved,
          rejected: WorkerJoinApplicationStatus.rejected
        }[params.status] as WorkerJoinApplicationStatus)
      : undefined;

    const where: Prisma.WorkerJoinApplicationWhereInput = {
      ...(prismaStatus ? { status: prismaStatus } : {}),
      ...(keyword.length > 0
        ? {
            OR: [
              { workerNickname: { contains: keyword } },
              { refNo: { contains: keyword } },
              { realName: { contains: keyword } },
              { phone: { contains: keyword } },
              { userId: { contains: keyword } }
            ]
          }
        : {})
    };

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.workerJoinApplication.count({ where }),
      this.prisma.workerJoinApplication.findMany({
        where,
        orderBy: { updatedAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize
      })
    ]);

    return {
      code: 0,
      message: "ok",
      data: {
        items: rows.map(mapApplicationRow),
        total
      }
    };
  }

  async getOwnCardRef(userId: string, side: "front" | "back") {
    const row = await this.prisma.workerJoinApplication.findFirst({
      where: { userId },
      orderBy: { updatedAt: "desc" },
      select: { status: true, idCardFrontUrl: true, idCardBackUrl: true }
    });
    if (row?.status !== WorkerJoinApplicationStatus.rejected) return null;
    const ref = side === "front" ? row.idCardFrontUrl : row.idCardBackUrl;
    return typeof ref === "string" && ref.startsWith("private:") ? ref.slice(8) : null;
  }

  async getApplicationByUserId(userId: string): Promise<ApiEnvelope<WorkerJoinApplication | null>> {
    const row = await this.prisma.workerJoinApplication.findFirst({
      where: { userId },
      orderBy: { updatedAt: "desc" }
    });
    return {
      code: 0,
      message: "ok",
      data: row ? mapApplicationRow(row) : null
    };
  }

  /**
   * GET /api/mini/worker-join/assessment-options — 考核类型枚举（小程序表单）
   */
  listAssessmentOptions(): ApiEnvelope<{ items: WorkerAssessmentOptionDto[] }> {
    return {
      code: 0,
      message: "ok",
      data: { items: [...WORKER_ASSESSMENT_OPTIONS] }
    };
  }

  private async ownsDocument(ownerId: string, ref: string) {
    if (!ref.startsWith("private:")) return false;
    return !!(await this.prisma.privateDocument.findFirst({
      where: { id: ref.slice(8), ownerId },
      select: { id: true }
    }));
  }

  private async readScan(ownerId: string, ref: string) {
    if (!ref.startsWith("private:")) return null;
    const doc = await this.prisma.privateDocument.findFirst({
      where: { ownerId, id: ref.slice(8) },
      select: { cardScan: true }
    });
    return doc?.cardScan as CardScan | null;
  }
  async submitApplication(input: {
    userId: string;
    workerNickname?: string;
    workerAvatar?: string;
    bio?: string;
    realName: string;
    age: number;
    phone: string;
    idNo: string;
    idCardFrontUrl?: string;
    idCardBackUrl?: string;
    assessmentType: unknown;
  }): Promise<ApiEnvelope<Pick<WorkerJoinApplication, "id" | "refNo" | "status">>> {
    const fields = publicFields(input, true);
    if (
      await this.prisma.workerPublicProfile.findUnique({
        where: { workerNickname: fields.workerNickname }
      })
    )
      return { code: 409, message: "打手昵称已被使用", data: null };
    const realName = normalizeName(input.realName);
    const phone = normalizePhone(input.phone);
    const idNo = normalizeIdNo(input.idNo);
    const idCardFrontUrl = (input.idCardFrontUrl ?? "").trim();
    const idCardBackUrl = (input.idCardBackUrl ?? "").trim();
    const age = adultAge(idNo);
    const assessmentType = resolveAssessmentType(input.assessmentType);

    if (!realName) return { code: 400, message: "Missing realName", data: null };
    if (!Number.isFinite(age) || age <= 0) return { code: 400, message: "Invalid age", data: null };
    if (!phone) return { code: 400, message: "Missing phone", data: null };
    if (!idNo) return { code: 400, message: "Missing idNo", data: null };
    if (!idCardFrontUrl) return { code: 400, message: "Missing idCardFrontUrl", data: null };
    if (!idCardBackUrl) return { code: 400, message: "Missing idCardBackUrl", data: null };
    if (!assessmentType) {
      return { code: 400, message: "Invalid assessmentType", data: null };
    }

    const [front, back] = await Promise.all([
      this.readScan(input.userId, idCardFrontUrl),
      this.readScan(input.userId, idCardBackUrl)
    ]);
    if (front?.side !== "front" || back?.side !== "back")
      return { code: 400, message: "请重新上传本人身份证正反面", data: null };
    if (!front.manual && (front.idNo !== idNo || front.realName !== realName))
      return { code: 400, message: "姓名或身份证号与识别结果不符，请重新上传", data: null };
    if (!back.manual) checkValidity(back.validDate ?? "");
    const cardReview = [
      front.manual ? "人像面识别异常，须人工核实" : "人像面已识别",
      back.manual ? "国徽面识别异常，须人工核实有效期" : back.authority + " " + back.validDate
    ].join(" · ");
    const duplicate = { code: 409, message: "该身份证或账号已有入驻记录", data: null };
    if (
      (await this.prisma.workerAccount.findFirst({
        where: { OR: [{ idNo }, { userId: input.userId }] },
        select: { id: true }
      })) ||
      (await this.prisma.workerJoinApplication.findFirst({
        where: { idNo, status: { not: WorkerJoinApplicationStatus.rejected } },
        select: { id: true }
      }))
    )
      return duplicate;
    const existed = await this.prisma.workerJoinApplication.findFirst({
      where: { userId: input.userId },
      orderBy: { updatedAt: "desc" }
    });

    if (existed && mapJoinStatus(existed.status) !== "rejected") {
      return { code: 409, message: "Application already exists", data: null };
    }

    const prismaEnum = toPrismaAssessment(assessmentType);

    const claims = { create: [{ key: "card:" + idNo }, { key: "user:" + input.userId }] };
    try {
      if (existed) {
        const row = await this.prisma.workerJoinApplication.update({
          where: { id: existed.id, status: WorkerJoinApplicationStatus.rejected },
          data: {
            claims,
            cardReview,
            ...fields,
            realName,
            age,
            phone,
            idNo,
            idCardFrontUrl,
            idCardBackUrl,
            assessmentType: prismaEnum,
            status: WorkerJoinApplicationStatus.reviewing,
            rejectReason: null,
            updatedAt: new Date()
          }
        });
        return {
          code: 0,
          message: "ok",
          data: {
            id: row.id,
            refNo: row.refNo,
            status: mapJoinStatus(row.status)
          }
        };
      }

      const row = await this.prisma.workerJoinApplication.create({
        data: {
          id: randomUUID(),
          claims,
          cardReview,
          ...fields,
          refNo: buildRefNo(),
          userId: input.userId,
          realName,
          age,
          phone,
          idNo,
          idCardFrontUrl,
          idCardBackUrl,
          assessmentType: prismaEnum,
          status: WorkerJoinApplicationStatus.reviewing
        }
      });

      return {
        code: 0,
        message: "ok",
        data: {
          id: row.id,
          refNo: row.refNo,
          status: mapJoinStatus(row.status)
        }
      };
    } catch (error) {
      if (["P2002", "P2025"].includes((error as { code?: string }).code ?? "")) return duplicate;
      throw error;
    }
  }

  async setGrade(id: string, grade: unknown) {
    if (grade !== "normal" && grade !== "top")
      return { code: 400, message: "档位无效", data: null };
    await this.prisma.workerAccount.update({ where: { id }, data: { grade } });
    return { code: 0, message: "ok", data: { success: true } };
  }
  async auditApplication(input: {
    grade?: string;
    id: string;
    action: "approve" | "reject";
    rejectReason?: string;
  }): Promise<ApiEnvelope<{ success: true; workerId?: string }>> {
    const found = await this.prisma.workerJoinApplication.findUnique({ where: { id: input.id } });
    if (!found) return { code: 404, message: "Application not found", data: null };

    if (found.status === "approved" || found.status === "rejected")
      return { code: 409, message: "申请已处理", data: null };
    const ts = new Date();

    if (input.action === "approve") {
      const profile = {
        workerNickname: found.workerNickname,
        workerAvatar: found.workerAvatar,
        bio: found.bio
      };
      const grade = input.grade ?? "normal";
      if (grade !== "normal" && grade !== "top")
        return { code: 400, message: "档位无效", data: null };
      adultAge(found.idNo.toUpperCase());
      const back = await this.readScan(found.userId, found.idCardBackUrl ?? "");
      if (back?.validDate) checkValidity(back.validDate);
      if (
        await this.prisma.workerAccount.findFirst({
          where: { idNo: found.idNo, userId: { not: found.userId } },
          select: { id: true }
        })
      )
        return { code: 409, message: "此身份证已入驻", data: null };
      const [, approved] = await this.prisma
        .$transaction([
          this.prisma.workerJoinApplication.update({
            where: { id: input.id, status: found.status },
            data: {
              status: WorkerJoinApplicationStatus.approved,
              rejectReason: null,
              updatedAt: ts
            }
          }),
          this.prisma.workerAccount.upsert({
            where: { userId: found.userId },
            create: {
              id: randomUUID(),
              userId: found.userId,
              publicProfile: { create: profile },
              realName: found.realName,
              phone: found.phone,
              idNo: found.idNo,
              idCardFrontUrl: found.idCardFrontUrl,
              idCardBackUrl: found.idCardBackUrl,
              grade,
              assessmentType: found.assessmentType,
              joinStatus: WorkerJoinApplicationStatus.approved,
              status: WorkerAccountOperationalStatus.active
            },
            update: {
              publicProfile: { upsert: { create: profile, update: profile } },
              realName: found.realName,
              phone: found.phone,
              idNo: found.idNo,
              idCardFrontUrl: found.idCardFrontUrl,
              idCardBackUrl: found.idCardBackUrl,
              grade,
              assessmentType: found.assessmentType,
              joinStatus: WorkerJoinApplicationStatus.approved,
              status: WorkerAccountOperationalStatus.active,
              updatedAt: ts
            }
          }),
          // 通过审核后将账号角色提升为 WORKER，否则登录小程序仍是 user，访问打手接口会 403
          this.prisma.user.update({
            where: { id: found.userId },
            data: { role: UserRole.WORKER }
          }),
          // 吊销旧 refresh token，迫使重新登录，确保新 access token 携带 role=worker
          this.prisma.refreshToken.updateMany({
            where: { userId: found.userId, revokedAt: null },
            data: { revokedAt: ts }
          })
        ])
        .catch(handleProfileConflict);
      return { code: 0, message: "ok", data: { success: true, workerId: approved.id } };
    }

    const reason = (input.rejectReason ?? "").trim();
    await this.prisma.workerJoinApplication.update({
      where: { id: input.id, status: found.status },
      data: {
        status: WorkerJoinApplicationStatus.rejected,
        claims: { deleteMany: {} },
        rejectReason: reason || "资料不符合要求",
        updatedAt: ts
      }
    });
    return { code: 0, message: "ok", data: { success: true } };
  }

  async listWorkers(params?: {
    keyword?: string;
    joinStatus?: WorkerJoinStatus;
    status?: WorkerStatus;
    page?: number;
    pageSize?: number;
  }): Promise<ApiEnvelope<{ items: Worker[]; total: number }>> {
    const keyword = (params?.keyword ?? "").trim();
    const pageSize = Math.max(1, Math.min(100, Math.floor(params?.pageSize ?? 10)));
    const page = Math.max(1, Math.floor(params?.page ?? 1));

    const joinPrisma = params?.joinStatus
      ? ({
          submitted: WorkerJoinApplicationStatus.submitted,
          reviewing: WorkerJoinApplicationStatus.reviewing,
          approved: WorkerJoinApplicationStatus.approved,
          rejected: WorkerJoinApplicationStatus.rejected
        }[params.joinStatus] as WorkerJoinApplicationStatus)
      : undefined;

    const opStatus =
      params?.status === "active"
        ? WorkerAccountOperationalStatus.active
        : params?.status === "disabled"
          ? WorkerAccountOperationalStatus.disabled
          : undefined;

    const where: Prisma.WorkerAccountWhereInput = {
      ...(joinPrisma ? { joinStatus: joinPrisma } : {}),
      ...(opStatus ? { status: opStatus } : {}),
      ...(keyword.length > 0
        ? {
            OR: [
              { publicProfile: { workerNickname: { contains: keyword } } },
              ...(/^DS[1-9]\d{4,8}$/i.test(keyword)
                ? [{ publicProfile: { serial: Number(keyword.slice(2)) - 10000 } }]
                : []),
              { realName: { contains: keyword } },
              { phone: { contains: keyword } },
              { userId: { contains: keyword } }
            ]
          }
        : {})
    };

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.workerAccount.count({ where }),
      this.prisma.workerAccount.findMany({
        include: { publicProfile: true },
        where,
        orderBy: { updatedAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize
      })
    ]);

    return {
      code: 0,
      message: "ok",
      data: {
        items: rows.map(mapWorkerAccountRow),
        total
      }
    };
  }

  async getWorker(id: string): Promise<ApiEnvelope<Worker>> {
    const row = await this.prisma.workerAccount.findUnique({
      include: { publicProfile: true },
      where: { id }
    });
    if (!row) return { code: 404, message: "Worker not found", data: null };
    return { code: 0, message: "ok", data: mapWorkerAccountRow(row) };
  }

  // 收回授权时只解除尚未开始的指派，和权限变更在同一事务提交。
  private releaseUnavailable(userId: string) {
    return this.prisma
      .$executeRaw`UPDATE biz_orders o JOIN WorkerAccount w ON w.userId=o.assignedWorkerId
LEFT JOIN WorkerCapability c ON c.workerId=w.id AND c.productId=o.productId
AND c.gamePlatform=o.gamePlatform AND c.gameName=o.gameName
SET o.assignedWorkerId=NULL,o.assignedAt='',o.workerName='',o.needsChoice=NOT o.allowReplacement,
o.buyerReadState=NULL,o.updatedAt=GREATEST(CURRENT_TIMESTAMP(3),TIMESTAMPADD(MICROSECOND,1000,o.updatedAt)),
o.dispatchLog=RIGHT(CONCAT_WS(CHAR(10),o.dispatchLog,CONCAT(UTC_TIMESTAMP(),' 打手停用或商品授权变更，解除指派')),14000)
WHERE w.userId=${userId} AND o.status='pendingTake' AND (w.status='disabled' OR c.workerId IS NULL)`;
  }
  async toggleWorkerStatus(input: {
    id: string;
    status: WorkerStatus;
  }): Promise<ApiEnvelope<{ success: true }>> {
    const op =
      input.status === "active"
        ? WorkerAccountOperationalStatus.active
        : WorkerAccountOperationalStatus.disabled;

    const account = await this.prisma.workerAccount.findUnique({ where: { id: input.id } });
    if (!account) return { code: 404, message: "Worker not found", data: null };

    await this.prisma.$transaction([
      this.prisma.workerAccount.update({
        where: { id: input.id, exitState: "" },
        data: {
          status: op,
          ...(input.status === "disabled" ? { presenceMode: "rest" } : {}),
          updatedAt: new Date()
        }
      }),
      ...(input.status === "disabled" ? [this.releaseUnavailable(account.userId)] : []),
      // 启停时同步账号角色：停用后回退为 user，避免仍可访问打手接口
      this.prisma.user.update({
        where: { id: account.userId },
        data: { role: input.status === "active" ? UserRole.WORKER : UserRole.USER }
      })
      // 保留老板端登录。刷新时从 User 重新读取角色，旧访问令牌也受实时守卫限制。
    ]);
    return { code: 0, message: "ok", data: { success: true } };
  }

  /**
   * 管理端：修改打手身份证信息 / 现居住地信息（留底用），可选同步更正身份证照片。
   */
  async serviceOptions(id: string) {
    const products = await this.prisma.product.findMany({
      select: {
        id: true,
        name: true,
        category: { select: { name: true, gameName: true, gamePlatform: true } },
        providers: { where: { workerId: id }, select: { gameName: true, gamePlatform: true } }
      },
      orderBy: { name: "asc" }
    });
    return {
      code: 0,
      message: "ok",
      data: products.map(({ id, name, category, providers }) => ({
        value: id,
        label: [
          category.gameName,
          category.gamePlatform === "pc" ? "端游" : "手游",
          category.name,
          name
        ].join(" / "),
        selected: providers.some(
          (p) => p.gameName === category.gameName && p.gamePlatform === category.gamePlatform
        )
      }))
    };
  }
  async updateWorkerDetails(
    id: string,
    input: ProfileInput & {
      productIds?: string[];
      idNo?: string;
      address?: string;
      idCardFrontUrl?: string;
      idCardBackUrl?: string;
    }
  ): Promise<ApiEnvelope<Worker>> {
    const account = await this.prisma.workerAccount.findUnique({ where: { id } });
    if (!account) return { code: 404, message: "Worker not found", data: null };

    for (const field of ["idCardFrontUrl", "idCardBackUrl"] as const) {
      const ref = input[field]?.trim();
      if (ref && ref !== account[field] && !(await this.ownsDocument(account.userId, ref)))
        return { code: 400, message: "证件照片无效", data: null };
    }
    const ids = input.productIds;
    if (ids !== undefined && (!Array.isArray(ids) || ids.some((i) => typeof i !== "string")))
      return { code: 400, message: "商品选择无效", data: null };
    const services = ids
      ? await this.prisma.product.findMany({
          where: { id: { in: ids } },
          select: { id: true, category: { select: { gameName: true, gamePlatform: true } } }
        })
      : undefined;
    if (services && services.length !== ids?.length)
      return { code: 400, message: "商品已变化，请刷新", data: null };
    const fields = publicFields(input);
    const update = this.prisma.workerAccount.update({
      include: { publicProfile: true },
      where: { id },
      data: {
        services: services
          ? { deleteMany: {}, create: services.map((p) => ({ productId: p.id, ...p.category })) }
          : undefined,
        publicProfile: { upsert: { create: fields, update: fields } },
        idNo: input.idNo !== undefined ? normalizeIdNo(input.idNo) : undefined,
        address: input.address !== undefined ? input.address.trim() : undefined,
        idCardFrontUrl:
          input.idCardFrontUrl !== undefined ? input.idCardFrontUrl.trim() : undefined,
        idCardBackUrl: input.idCardBackUrl !== undefined ? input.idCardBackUrl.trim() : undefined,
        updatedAt: new Date()
      }
    });
    const [row] = await this.prisma
      .$transaction([
        update,
        ...(services ? [this.releaseUnavailable(account.userId)] : [])
      ] as const)
      .catch(handleProfileConflict);
    return { code: 0, message: "ok", data: mapWorkerAccountRow(row) };
  }
}
