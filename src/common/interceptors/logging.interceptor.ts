import {
  CallHandler,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { Observable, tap } from 'rxjs';

/** Logs one structured line per HTTP request with method, status, duration and correlation id. */
@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger('HTTP');

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }
    const http = context.switchToHttp();
    const req = http.getRequest<Request & { id?: string }>();
    const start = Date.now();
    const { method, originalUrl } = req;
    const requestId = req.id ?? '-';

    const write = () => {
      const res = http.getResponse<Response>();
      const ms = Date.now() - start;
      this.logger.log(
        `${method} ${originalUrl} ${res.statusCode} ${ms}ms req=${requestId}`,
      );
    };

    return next.handle().pipe(tap({ next: write, error: write }));
  }
}
