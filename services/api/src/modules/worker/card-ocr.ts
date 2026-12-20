import { ocr } from "tencentcloud-sdk-nodejs-ocr";
import { BadRequestException, ServiceUnavailableException } from "@nestjs/common";
import type { IDCardOCRResponse } from "tencentcloud-sdk-nodejs-ocr/tencentcloud/services/ocr/v20181119/ocr_models";

export type CardScan = {
  side: "front" | "back";
  manual?: boolean;
  realName?: string;
  idNo?: string;
  age?: number;
  authority?: string;
  validDate?: string;
};
function invalid(message: string): never {
  throw new BadRequestException(message);
}
function today() {
  return new Date(Date.now() + 28800000).toISOString().slice(0, 10).replace(/-/g, "");
}
function checkDate(value: string) {
  const date = new Date(
    value.slice(0, 4) + "-" + value.slice(4, 6) + "-" + value.slice(6) + "T00:00:00Z"
  );
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10).replace(/-/g, "") !== value
  )
    invalid("证件日期不正确，请重新拍摄");
}
export function adultAge(id: string, now = today()) {
  const weights = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
  if (
    !/^[1-9]\d{16}[0-9X]$/.test(id) ||
    "10X98765432"[weights.reduce((s, n, i) => s + n * Number(id[i]), 0) % 11] !== id[17]
  )
    invalid("身份证号码校验失败，请核对或重拍");
  const birth = id.slice(6, 14);
  checkDate(birth);
  const age = Math.floor((Number(now) - Number(birth)) / 10000);
  if (age < 18) invalid("申请入驻须年满 18 周岁");
  return age;
}
export function checkValidity(value: string, now = today()) {
  const match = /^(\d{4}\.\d{2}\.\d{2})-(长期|\d{4}\.\d{2}\.\d{2})$/.exec(value);
  if (!match) invalid("未识别到完整有效期，请重拍国徽面");
  const start = match[1].replace(/\./g, ""),
    end = match[2].replace(/\./g, "");
  checkDate(start);
  if (start > now) invalid("身份证尚未生效");
  if (end !== "长期") {
    checkDate(end);
    if (end < now) invalid("身份证已过期，请上传有效证件");
  }
}
export function parseScan(side: CardScan["side"], r: IDCardOCRResponse): CardScan {
  const info = JSON.parse(r.AdvancedInfo || "{}");
  if (
    Number(info.Quality) < 50 ||
    info.WarnInfos?.some((n: number) => [-9101, -9105, -9107].includes(Number(n)))
  )
    invalid("照片模糊、反光或边框不全，请重拍");
  if (side === "front") {
    if (r.ValidDate || r.Authority) invalid("请上传带头像的人像面");
    const idNo = r.IdNum?.trim().toUpperCase(),
      realName = r.Name?.trim();
    if (!realName || !idNo) invalid("未识别到姓名和身份证号，请重拍人像面");
    return { side, idNo, realName, age: adultAge(idNo) };
  }
  if (r.Name || r.IdNum) invalid("请上传带国徽的签发机关面");
  const validDate = r.ValidDate?.replace(/\s/g, ""),
    authority = r.Authority?.trim();
  if (!validDate || !authority) invalid("请拍清签发机关及有效期");
  checkValidity(validDate);
  return { side, authority, validDate };
}
// 控制单实例每账号每小时付费调用次数。
const attempts = new Map<string, number>();
let windowHour = 0;
export async function scanCard(
  userId: string,
  bytes: Buffer,
  side: CardScan["side"]
): Promise<CardScan> {
  const secretId = process.env.TENCENT_OCR_SECRET_ID,
    secretKey = process.env.TENCENT_OCR_SECRET_KEY;
  if (!secretId || !secretKey) throw new ServiceUnavailableException("身份证识别服务尚未配置");
  const hour = Math.floor(Date.now() / 3600000);
  if (hour !== windowHour) {
    windowHour = hour;
    attempts.clear();
  }
  const count = attempts.get(userId) ?? 0;
  if (count >= 12) invalid("本小时识别次数过多，请稍后再试");
  attempts.set(userId, count + 1);
  const client = new ocr.v20181119.Client({
    credential: { secretId, secretKey },
    region: "ap-guangzhou",
    profile: { httpProfile: { reqTimeout: 10 } }
  });
  let result: IDCardOCRResponse;
  try {
    result = await client.IDCardOCR({
      ImageBase64: bytes.toString("base64"),
      Config: JSON.stringify({
        Quality: true,
        ReflectWarn: true,
        BorderCheckWarn: true,
        ReshootWarn: false
      }),
      EnableRecognitionRectify: false
    });
  } catch (error) {
    const code = String((error as { code?: string }).code || "");
    if (
      /^(InternalError|RequestLimitExceeded|FailedOperation\.(OcrFailed|UnKnowError)|ETIMEDOUT|ECONNRESET|ECONNABORTED)/.test(
        code
      )
    )
      return { side, manual: true };
    if (code === "FailedOperation.ImageNoIdCard") invalid("未检测到身份证，请上传本人身份证照片");
    if (code.startsWith("FailedOperation.") && code !== "FailedOperation.UnOpenError")
      invalid("请完整拍摄单张清晰的身份证，避免反光和遮挡");
    throw new ServiceUnavailableException("身份证识别服务不可用，请联系平台客服");
  }
  return parseScan(side, result);
}
