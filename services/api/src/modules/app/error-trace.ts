import {
  ArgumentsHost,
  CallHandler,
  Catch,
  ExceptionFilter,
  ExecutionContext,
  HttpException,
  Injectable,
  Logger,
  NestInterceptor
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type { Request, Response } from "express";
import { map } from "rxjs";

// 仅记录路由模板，避免把 URL 中的证件地址、订单号或查询参数写入日志。
function report(host: ArgumentsHost, code: number | string) {
  const http = host.switchToHttp();
  const req = http.getRequest<Request>();
  const res = http.getResponse<Response>();
  const traceId = randomUUID();
  if (!res.headersSent) res.setHeader("X-Request-Id", traceId);
  const event = { traceId, method: req.method, route: req.route?.path ?? "unmatched", code };
  if (res.statusCode >= 500 || Number(code) >= 500) Logger.error(event, "ApiError");
  else Logger.warn(event, "ApiError");
  return traceId;
}

// Guard 和解析请求体时的异常不会经过正常的业务返回路径。
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const status = error instanceof HttpException ? error.getStatus() : 500;
    const traceId = report(host, status);
    if (res.headersSent) return;
    const detail = error instanceof HttpException ? error.getResponse() : null;
    const body =
      typeof detail === "object" && detail !== null
        ? detail
        : { message: typeof detail === "string" ? detail : "服务暂时不可用" };
    res.status(status).json({ ...body, statusCode: status, traceId });
  }
}

// 业务接口还会用 HTTP 200 + 非零 code 表示失败。微信回调保持原应答协议，只加响应头。
@Injectable()
export class BusinessErrorTrace implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler) {
    return next.handle().pipe(
      map((body: unknown) => {
        if (!body || typeof body !== "object" || !("code" in body)) return body;
        const { code } = body;
        if (code === "FAIL") {
          report(context, code);
          return body;
        }
        if (typeof code !== "number" || code === 0) return body;
        return { ...body, traceId: report(context, code) };
      })
    );
  }
}
