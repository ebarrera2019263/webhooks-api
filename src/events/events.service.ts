import { Injectable, Logger } from '@nestjs/common';
import { Event, Prisma } from '@prisma/client';
import { DeliveriesService } from '../deliveries/deliveries.service';
import { MetricsService } from '../metrics/metrics.service';
import { PrismaService } from '../prisma/prisma.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { CreateEventDto } from './dto/create-event.dto';

export interface IngestResult {
  event: Event;
  /** Number of deliveries scheduled (0 when the event was a duplicate replay). */
  deliveriesScheduled: number;
  /** True when this event was deduplicated against a prior Idempotency-Key. */
  duplicate: boolean;
}

@Injectable()
export class EventsService {
  private readonly logger = new Logger(EventsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptions: SubscriptionsService,
    private readonly deliveries: DeliveriesService,
    private readonly metrics: MetricsService,
  ) {}

  /**
   * Ingest an event and fan it out to matching subscribers.
   *
   * If `idempotencyKey` is supplied and was already used, the original event is
   * returned without creating duplicate deliveries.
   */
  async ingest(
    dto: CreateEventDto,
    idempotencyKey?: string,
  ): Promise<IngestResult> {
    if (idempotencyKey) {
      const existing = await this.prisma.event.findUnique({
        where: { idempotencyKey },
      });
      if (existing) {
        this.metrics.recordEvent('duplicate');
        this.logger.log(
          `Idempotency-Key ${idempotencyKey} already processed; returning event ${existing.id}`,
        );
        return { event: existing, deliveriesScheduled: 0, duplicate: true };
      }
    }

    let event: Event;
    try {
      event = await this.prisma.event.create({
        data: {
          type: dto.type,
          payload: dto.payload as Prisma.InputJsonValue,
          idempotencyKey,
        },
      });
    } catch (err) {
      // Handle the race where two requests share an Idempotency-Key.
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002' &&
        idempotencyKey
      ) {
        const existing = await this.prisma.event.findUniqueOrThrow({
          where: { idempotencyKey },
        });
        this.metrics.recordEvent('duplicate');
        return { event: existing, deliveriesScheduled: 0, duplicate: true };
      }
      throw err;
    }

    this.metrics.recordEvent('accepted');
    const subs = await this.subscriptions.findActiveForEvent(event.type);
    const deliveriesScheduled = await this.deliveries.fanout(event, subs);

    return { event, deliveriesScheduled, duplicate: false };
  }
}
