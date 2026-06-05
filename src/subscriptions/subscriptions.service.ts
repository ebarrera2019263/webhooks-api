import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { Subscription } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  PaginatedResult,
  paginate,
} from '../common/dto/pagination.dto';
import { matchesEventType } from '../common/event-matcher';
import { CreateSubscriptionDto } from './dto/create-subscription.dto';
import { UpdateSubscriptionDto } from './dto/update-subscription.dto';

/** A subscription with its secret stripped, safe to return in API responses. */
export type PublicSubscription = Omit<Subscription, 'secret'> & {
  secretPreview: string;
};

@Injectable()
export class SubscriptionsService {
  private readonly logger = new Logger(SubscriptionsService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Generate a Stripe-style signing secret. */
  private static generateSecret(): string {
    return `whsec_${randomBytes(24).toString('hex')}`;
  }

  /** Strip the secret from a subscription before returning it to clients. */
  private static toPublic(sub: Subscription): PublicSubscription {
    const { secret, ...rest } = sub;
    return {
      ...rest,
      secretPreview: `${secret.slice(0, 10)}…${secret.slice(-4)}`,
    };
  }

  async create(
    dto: CreateSubscriptionDto,
  ): Promise<PublicSubscription & { secret: string }> {
    const secret = dto.secret ?? SubscriptionsService.generateSecret();
    const sub = await this.prisma.subscription.create({
      data: {
        url: dto.url,
        eventTypes: dto.eventTypes,
        secret,
        isActive: dto.isActive ?? true,
        description: dto.description,
      },
    });
    // The full secret is returned exactly once, at creation time.
    return { ...SubscriptionsService.toPublic(sub), secret };
  }

  async findAll(page = 1, limit = 20): Promise<PaginatedResult<PublicSubscription>> {
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.subscription.findMany({
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.subscription.count(),
    ]);
    return paginate(rows.map(SubscriptionsService.toPublic), total, page, limit);
  }

  async findOne(id: string): Promise<PublicSubscription> {
    const sub = await this.prisma.subscription.findUnique({ where: { id } });
    if (!sub) {
      throw new NotFoundException(`Subscription ${id} not found`);
    }
    return SubscriptionsService.toPublic(sub);
  }

  async update(
    id: string,
    dto: UpdateSubscriptionDto,
  ): Promise<PublicSubscription> {
    await this.findOne(id); // 404 if missing
    const sub = await this.prisma.subscription.update({
      where: { id },
      data: {
        url: dto.url,
        eventTypes: dto.eventTypes,
        isActive: dto.isActive,
        description: dto.description,
      },
    });
    return SubscriptionsService.toPublic(sub);
  }

  async remove(id: string): Promise<void> {
    await this.findOne(id); // 404 if missing
    await this.prisma.subscription.delete({ where: { id } });
  }

  /**
   * Active subscriptions matching the given event type, honouring wildcard
   * patterns (e.g. `order.*`). Exact matches are filtered in the DB; wildcard
   * candidates are matched in memory.
   */
  async findActiveForEvent(eventType: string): Promise<Subscription[]> {
    const candidates = await this.prisma.subscription.findMany({
      where: { isActive: true },
    });
    return candidates.filter((s) => matchesEventType(s.eventTypes, eventType));
  }

  /** Rotate a subscription's signing secret. The new secret is returned once. */
  async rotateSecret(id: string): Promise<{ id: string; secret: string }> {
    await this.findOne(id); // 404 if missing
    const secret = SubscriptionsService.generateSecret();
    await this.prisma.subscription.update({ where: { id }, data: { secret } });
    this.logger.log(`Rotated secret for subscription ${id}`);
    return { id, secret };
  }

  /**
   * Circuit breaker: disable a subscription once its most recent `threshold`
   * terminal deliveries are all DEAD. Returns true if it was disabled.
   */
  async autoDisableIfFailing(
    subscriptionId: string,
    threshold: number,
  ): Promise<boolean> {
    if (threshold <= 0) return false;

    const recent = await this.prisma.delivery.findMany({
      where: {
        subscriptionId,
        status: { in: ['SUCCESS', 'DEAD'] },
      },
      orderBy: { updatedAt: 'desc' },
      take: threshold,
      select: { status: true },
    });

    if (recent.length < threshold || recent.some((d) => d.status !== 'DEAD')) {
      return false;
    }

    await this.prisma.subscription.update({
      where: { id: subscriptionId },
      data: { isActive: false },
    });
    this.logger.warn(
      `Auto-disabled subscription ${subscriptionId} after ${threshold} consecutive DEAD deliveries`,
    );
    return true;
  }
}
