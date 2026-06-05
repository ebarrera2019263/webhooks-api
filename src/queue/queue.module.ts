import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ConnectionOptions } from 'bullmq';
import { createRedisClient } from '../redis/redis-connection';
import { DELIVERY_QUEUE } from './queue.constants';

/**
 * Wires BullMQ to Redis and registers the deliveries queue. Re-exports
 * `BullModule` so feature modules can inject the queue via `@InjectQueue`.
 */
@Module({
  imports: [
    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        // Reuse one client built from REDIS_URL (Render/Upstash) or host/port.
        // maxRetriesPerRequest must be null for BullMQ's blocking commands.
        connection: createRedisClient(config, {
          maxRetriesPerRequest: null,
        }) as unknown as ConnectionOptions,
        defaultJobOptions: {
          // Keep completed jobs briefly for observability, keep failed jobs
          // so a dead delivery's job history remains inspectable.
          removeOnComplete: { age: 3600, count: 1000 },
          removeOnFail: false,
        },
      }),
    }),
    BullModule.registerQueue({ name: DELIVERY_QUEUE }),
  ],
  exports: [BullModule],
})
export class QueueModule {}
