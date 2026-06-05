import { Injectable } from '@nestjs/common';
import { DeliveryStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class StatsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Aggregate counts and success rate across deliveries and subscriptions. */
  async overview() {
    const [byStatus, subsActive, subsTotal, eventsTotal, last24h] =
      await this.prisma.$transaction([
        this.prisma.delivery.groupBy({
          by: ['status'],
          _count: { _all: true },
          orderBy: { status: 'asc' },
        }),
        this.prisma.subscription.count({ where: { isActive: true } }),
        this.prisma.subscription.count(),
        this.prisma.event.count(),
        this.prisma.delivery.count({
          where: { createdAt: { gte: new Date(Date.now() - 24 * 3600 * 1000) } },
        }),
      ]);

    const counts: Record<string, number> = {
      PENDING: 0,
      SUCCESS: 0,
      FAILED: 0,
      DEAD: 0,
    };
    for (const row of byStatus) {
      counts[row.status] = (row._count as { _all: number })._all;
    }

    const totalDeliveries = Object.values(counts).reduce((a, b) => a + b, 0);
    const terminal = counts.SUCCESS + counts.DEAD;
    const successRate =
      terminal > 0 ? Number((counts.SUCCESS / terminal).toFixed(4)) : null;

    return {
      deliveries: {
        total: totalDeliveries,
        byStatus: counts,
        last24h,
        /** Success / (success + dead) — null until any delivery is terminal. */
        successRate,
      },
      subscriptions: {
        active: subsActive,
        inactive: subsTotal - subsActive,
        total: subsTotal,
      },
      events: { total: eventsTotal },
      generatedAt: new Date().toISOString(),
    };
  }
}
