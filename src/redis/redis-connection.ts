import { ConfigService } from '@nestjs/config';
import { Redis, RedisOptions } from 'ioredis';

/**
 * Build an ioredis client from config, preferring a full `REDIS_URL`
 * (e.g. Render/Upstash, which include auth and may use TLS via `rediss://`)
 * and falling back to discrete host/port for local development.
 */
export function createRedisClient(
  config: ConfigService,
  overrides: RedisOptions = {},
): Redis {
  const url = config.get<string | null>('redis.url');
  if (url) {
    return new Redis(url, overrides);
  }
  return new Redis({
    host: config.get<string>('redis.host'),
    port: config.get<number>('redis.port'),
    ...overrides,
  });
}
