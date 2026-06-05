import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { ExpressAdapter } from '@bull-board/express';
import { BullBoardModule } from '@bull-board/nestjs';
import { Module } from '@nestjs/common';
import { QueueModule } from '../queue/queue.module';
import { DELIVERY_QUEUE } from '../queue/queue.constants';

/**
 * Mounts the Bull Board dashboard at /admin/queues for live inspection of the
 * delivery queue: waiting, active, completed, failed and delayed jobs.
 *
 * NOTE: in production this should sit behind authentication / a private network.
 */
@Module({
  imports: [
    QueueModule,
    BullBoardModule.forRoot({
      route: '/admin/queues',
      adapter: ExpressAdapter,
    }),
    BullBoardModule.forFeature({
      name: DELIVERY_QUEUE,
      adapter: BullMQAdapter,
    }),
  ],
})
export class QueueBoardModule {}
