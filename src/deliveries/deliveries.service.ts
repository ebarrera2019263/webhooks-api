import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  Delivery,
  DeliveryStatus,
  Event,
  Prisma,
  Subscription,
} from '@prisma/client';
import { Queue } from 'bullmq';
import {
  PaginatedResult,
  paginate,
} from '../common/dto/pagination.dto';
import {
  computeBackoffDelay,
  hasRetriesLeft,
  isFailureStatus,
} from '../common/retry-policy';
import {
  IDEMPOTENCY_HEADER,
  SIGNATURE_HEADER,
  TIMESTAMP_HEADER,
  signPayload,
} from '../common/signature.util';
import { MetricsService } from '../metrics/metrics.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  DELIVERY_QUEUE,
  DELIVER_JOB,
  DeliveryJobData,
} from '../queue/queue.constants';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { QueryDeliveriesDto } from './dto/query-deliveries.dto';

/** Result of a single outbound HTTP attempt. */
interface AttemptOutcome {
  responseCode: number | null;
  error: string | null;
  durationMs: number;
  succeeded: boolean;
}

@Injectable()
export class DeliveriesService {
  private readonly logger = new Logger(DeliveriesService.name);
  private readonly httpTimeoutMs: number;
  private readonly autoDisableThreshold: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly subscriptions: SubscriptionsService,
    private readonly metrics: MetricsService,
    @InjectQueue(DELIVERY_QUEUE) private readonly queue: Queue<DeliveryJobData>,
  ) {
    this.httpTimeoutMs = this.config.get<number>('webhook.httpTimeoutMs', 10000);
    this.autoDisableThreshold = this.config.get<number>(
      'webhook.autoDisableThreshold',
      5,
    );
  }

  // ───────────────────────────────────────────────────────────────────────
  // Fan-out: create a Delivery per matching subscriber and enqueue each one.
  // ───────────────────────────────────────────────────────────────────────

  /**
   * Create one Delivery per active subscriber matching `event.type` and enqueue
   * a job for each. Returns the number of deliveries scheduled.
   */
  async fanout(
    event: Event,
    subscriptions: Subscription[],
  ): Promise<number> {
    if (subscriptions.length === 0) {
      return 0;
    }

    const deliveries = await this.prisma.$transaction(
      subscriptions.map((sub) =>
        this.prisma.delivery.create({
          data: {
            eventId: event.id,
            subscriptionId: sub.id,
            status: DeliveryStatus.PENDING,
          },
        }),
      ),
    );

    await Promise.all(deliveries.map((d) => this.enqueue(d.id)));
    this.logger.log(
      `Fanned out event ${event.id} (${event.type}) to ${deliveries.length} subscriber(s)`,
    );
    return deliveries.length;
  }

  /** Add a delivery job to the queue, optionally delayed (used for backoff). */
  private enqueue(deliveryId: string, delayMs = 0): Promise<unknown> {
    return this.queue.add(
      DELIVER_JOB,
      { deliveryId },
      {
        delay: delayMs,
        // Retries are handled explicitly by re-enqueuing in attemptDelivery(),
        // so BullMQ itself does not retry the job.
        attempts: 1,
        removeOnComplete: { age: 3600, count: 1000 },
        removeOnFail: false,
      },
    );
  }

  // ───────────────────────────────────────────────────────────────────────
  // The delivery attempt itself (invoked by the worker for each job).
  // ───────────────────────────────────────────────────────────────────────

  /**
   * Execute one delivery attempt: sign and POST the payload, record the result,
   * and either complete, schedule the next retry, or mark the delivery DEAD.
   *
   * Idempotent: no-op if the delivery is already SUCCESS or DEAD.
   */
  async attemptDelivery(deliveryId: string): Promise<void> {
    const delivery = await this.prisma.delivery.findUnique({
      where: { id: deliveryId },
      include: { subscription: true, event: true },
    });

    if (!delivery) {
      this.logger.warn(`Delivery ${deliveryId} no longer exists; skipping`);
      return;
    }
    if (
      delivery.status === DeliveryStatus.SUCCESS ||
      delivery.status === DeliveryStatus.DEAD
    ) {
      // Terminal state — a duplicate job; ignore.
      return;
    }

    const currentAttempt = delivery.attempts + 1;
    const outcome = await this.sendRequest(delivery, delivery.subscription, delivery.event);
    this.metrics.recordAttempt(
      outcome.succeeded ? 'success' : 'failure',
      outcome.durationMs,
    );

    await this.prisma.deliveryAttempt.create({
      data: {
        deliveryId: delivery.id,
        attemptNumber: currentAttempt,
        responseCode: outcome.responseCode,
        error: outcome.error,
        durationMs: outcome.durationMs,
        succeeded: outcome.succeeded,
      },
    });

    if (outcome.succeeded) {
      await this.prisma.delivery.update({
        where: { id: delivery.id },
        data: {
          status: DeliveryStatus.SUCCESS,
          attempts: currentAttempt,
          lastResponseCode: outcome.responseCode,
          lastError: null,
          nextRetryAt: null,
        },
      });
      this.metrics.recordTerminal('success');
      this.logger.log(
        `Delivery ${delivery.id} succeeded on attempt ${currentAttempt}`,
      );
      return;
    }

    // Failure path.
    if (hasRetriesLeft(currentAttempt)) {
      const delay = computeBackoffDelay(currentAttempt);
      const next = new Date(Date.now() + delay);
      await this.prisma.delivery.update({
        where: { id: delivery.id },
        data: {
          status: DeliveryStatus.FAILED,
          attempts: currentAttempt,
          lastResponseCode: outcome.responseCode,
          lastError: outcome.error,
          nextRetryAt: next,
        },
      });
      await this.enqueue(delivery.id, delay);
      this.logger.warn(
        `Delivery ${delivery.id} failed on attempt ${currentAttempt} ` +
          `(code=${outcome.responseCode ?? 'n/a'}); retrying in ${delay}ms`,
      );
    } else {
      await this.prisma.delivery.update({
        where: { id: delivery.id },
        data: {
          status: DeliveryStatus.DEAD,
          attempts: currentAttempt,
          lastResponseCode: outcome.responseCode,
          lastError: outcome.error,
          nextRetryAt: null,
        },
      });
      this.metrics.recordTerminal('dead');
      this.logger.error(
        `Delivery ${delivery.id} marked DEAD after ${currentAttempt} attempts`,
      );
      // Circuit breaker: disable subscriptions that keep failing.
      await this.subscriptions.autoDisableIfFailing(
        delivery.subscriptionId,
        this.autoDisableThreshold,
      );
    }
  }

  /** Perform the signed HTTP POST with a hard timeout. */
  private async sendRequest(
    delivery: Delivery,
    subscription: Subscription,
    event: Event,
  ): Promise<AttemptOutcome> {
    const body = JSON.stringify({
      id: event.id,
      type: event.type,
      data: event.payload,
      occurredAt: event.occurredAt,
    });
    const { timestamp, signature } = signPayload(subscription.secret, body);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.httpTimeoutMs);
    const startedAt = Date.now();

    try {
      const res = await fetch(subscription.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'user-agent': 'webhooks-api/1.0',
          [SIGNATURE_HEADER]: signature,
          [TIMESTAMP_HEADER]: String(timestamp),
          [IDEMPOTENCY_HEADER]: delivery.idempotencyKey,
          'x-event-type': event.type,
          'x-event-id': event.id,
        },
        body,
        signal: controller.signal,
      });
      const durationMs = Date.now() - startedAt;
      const succeeded = !isFailureStatus(res.status);
      let error: string | null = null;
      if (!succeeded) {
        const text = await res.text().catch(() => '');
        error = `HTTP ${res.status}: ${text.slice(0, 500)}`;
      }
      return { responseCode: res.status, error, durationMs, succeeded };
    } catch (err) {
      const durationMs = Date.now() - startedAt;
      const aborted = err instanceof Error && err.name === 'AbortError';
      const message = aborted
        ? `Request timed out after ${this.httpTimeoutMs}ms`
        : err instanceof Error
          ? err.message
          : 'Unknown transport error';
      return {
        responseCode: null,
        error: message.slice(0, 500),
        durationMs,
        succeeded: false,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  // ───────────────────────────────────────────────────────────────────────
  // Read & manual-retry endpoints.
  // ───────────────────────────────────────────────────────────────────────

  async findAll(query: QueryDeliveriesDto): Promise<PaginatedResult<Delivery>> {
    const where: Prisma.DeliveryWhereInput = {
      status: query.status,
      subscriptionId: query.subscriptionId,
      eventId: query.eventId,
    };

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.delivery.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.delivery.count({ where }),
    ]);
    return paginate(rows, total, query.page, query.limit);
  }

  async findOne(id: string) {
    const delivery = await this.prisma.delivery.findUnique({
      where: { id },
      include: {
        attemptLogs: { orderBy: { attemptNumber: 'asc' } },
        event: { select: { id: true, type: true, occurredAt: true } },
        subscription: { select: { id: true, url: true } },
      },
    });
    if (!delivery) {
      throw new NotFoundException(`Delivery ${id} not found`);
    }
    return delivery;
  }

  /** Manually retry a DEAD delivery: reset its budget and re-enqueue now. */
  async retry(id: string): Promise<Delivery> {
    const delivery = await this.prisma.delivery.findUnique({ where: { id } });
    if (!delivery) {
      throw new NotFoundException(`Delivery ${id} not found`);
    }
    if (delivery.status !== DeliveryStatus.DEAD) {
      throw new BadRequestException(
        `Only DEAD deliveries can be retried manually (current status: ${delivery.status})`,
      );
    }

    const updated = await this.prisma.delivery.update({
      where: { id },
      data: {
        status: DeliveryStatus.PENDING,
        attempts: 0,
        lastError: null,
        nextRetryAt: null,
      },
    });
    await this.enqueue(updated.id);
    this.logger.log(`Delivery ${id} manually re-queued`);
    return updated;
  }

  /**
   * Bulk-replay every DEAD delivery (optionally scoped to one subscription):
   * reset their budget and re-enqueue. Returns how many were requeued.
   */
  async retryAllDead(subscriptionId?: string): Promise<{ requeued: number }> {
    const dead = await this.prisma.delivery.findMany({
      where: { status: DeliveryStatus.DEAD, subscriptionId },
      select: { id: true },
    });
    if (dead.length === 0) return { requeued: 0 };

    await this.prisma.delivery.updateMany({
      where: { id: { in: dead.map((d) => d.id) } },
      data: {
        status: DeliveryStatus.PENDING,
        attempts: 0,
        lastError: null,
        nextRetryAt: null,
      },
    });
    await Promise.all(dead.map((d) => this.enqueue(d.id)));
    this.logger.log(
      `Bulk-requeued ${dead.length} DEAD deliver${dead.length === 1 ? 'y' : 'ies'}` +
        (subscriptionId ? ` for subscription ${subscriptionId}` : ''),
    );
    return { requeued: dead.length };
  }
}
