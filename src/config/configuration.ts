/**
 * Centralized, typed configuration loaded from environment variables.
 * Consumed via `ConfigService.get('webhook.httpTimeoutMs')` etc.
 */
export interface AppConfig {
  nodeEnv: string;
  port: number;
  apiKey: string | null;
  redis: {
    /** Full connection URL (e.g. from Render/Upstash); takes priority when set. */
    url: string | null;
    host: string;
    port: number;
  };
  throttle: {
    ttlSeconds: number;
    limit: number;
  };
  webhook: {
    httpTimeoutMs: number;
    workerConcurrency: number;
    signatureToleranceSeconds: number;
    /** Consecutive DEAD deliveries before a subscription is auto-disabled. */
    autoDisableThreshold: number;
  };
}

const toInt = (value: string | undefined, fallback: number): number => {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) ? parsed : fallback;
};

export default (): AppConfig => ({
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: toInt(process.env.PORT, 3000),
  // When unset, the API runs open (handy for local demos); when set, write
  // endpoints require the X-API-Key header.
  apiKey: process.env.API_KEY && process.env.API_KEY.length > 0 ? process.env.API_KEY : null,
  redis: {
    url: process.env.REDIS_URL && process.env.REDIS_URL.length > 0
      ? process.env.REDIS_URL
      : null,
    host: process.env.REDIS_HOST ?? 'localhost',
    port: toInt(process.env.REDIS_PORT, 6379),
  },
  throttle: {
    ttlSeconds: toInt(process.env.THROTTLE_TTL_SECONDS, 60),
    limit: toInt(process.env.THROTTLE_LIMIT, 120),
  },
  webhook: {
    httpTimeoutMs: toInt(process.env.WEBHOOK_HTTP_TIMEOUT_MS, 10000),
    workerConcurrency: toInt(process.env.WEBHOOK_WORKER_CONCURRENCY, 10),
    signatureToleranceSeconds: toInt(
      process.env.WEBHOOK_SIGNATURE_TOLERANCE_SECONDS,
      300,
    ),
    autoDisableThreshold: toInt(process.env.WEBHOOK_AUTO_DISABLE_THRESHOLD, 5),
  },
});
