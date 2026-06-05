import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Job } from 'bullmq';
import { DELIVERY_QUEUE, DeliveryJobData } from '../queue/queue.constants';
import { DeliveriesService } from './deliveries.service';

/**
 * BullMQ worker that processes delivery jobs. Each job triggers exactly one
 * attempt; retry scheduling (with backoff) is owned by DeliveriesService, which
 * re-enqueues a delayed job on failure.
 */
@Processor(DELIVERY_QUEUE, {
  concurrency: Number.parseInt(process.env.WEBHOOK_WORKER_CONCURRENCY ?? '10', 10),
})
export class DeliveryProcessor extends WorkerHost {
  private readonly logger = new Logger(DeliveryProcessor.name);

  constructor(
    private readonly deliveries: DeliveriesService,
    // Injected so config is fully initialized before the worker starts.
    private readonly _config: ConfigService,
  ) {
    super();
  }

  async process(job: Job<DeliveryJobData>): Promise<void> {
    const { deliveryId } = job.data;
    await this.deliveries.attemptDelivery(deliveryId);
  }
}
