import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';

/**
 * Tiny in-memory stand-in for PrismaService covering only the operations the
 * services use. Lets the e2e tests exercise real controllers, DTO validation
 * and the exception filter without a running database.
 */
export function createInMemoryPrisma() {
  const db = {
    subscriptions: [] as any[],
    events: [] as any[],
    deliveries: [] as any[],
    deliveryAttempts: [] as any[],
  };

  const now = () => new Date();

  const asTime = (v: any) => (v instanceof Date ? v.getTime() : v);

  const matchWhere = (row: any, where: any = {}): boolean =>
    Object.entries(where).every(([key, cond]) => {
      if (cond === undefined) return true;
      if (cond && typeof cond === 'object') {
        const c = cond as any;
        if ('has' in c) {
          return Array.isArray(row[key]) && row[key].includes(c.has);
        }
        if ('in' in c) {
          return c.in.includes(row[key]);
        }
        if ('gte' in c || 'lte' in c) {
          const v = asTime(row[key]);
          const okGte = c.gte !== undefined ? v >= asTime(c.gte) : true;
          const okLte = c.lte !== undefined ? v <= asTime(c.lte) : true;
          return okGte && okLte;
        }
      }
      return row[key] === cond;
    });

  const paginate = (rows: any[], { skip = 0, take } = {} as any) =>
    take ? rows.slice(skip, skip + take) : rows.slice(skip);

  const sortByCreatedDesc = (rows: any[]) =>
    [...rows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

  return {
    _db: db,

    subscription: {
      create: async ({ data }: any) => {
        const row = {
          id: randomUUID(),
          isActive: true,
          description: null,
          createdAt: now(),
          updatedAt: now(),
          ...data,
        };
        db.subscriptions.push(row);
        return { ...row };
      },
      findMany: async ({ where, skip, take }: any = {}) =>
        paginate(
          sortByCreatedDesc(db.subscriptions.filter((r) => matchWhere(r, where))),
          { skip, take },
        ).map((r) => ({ ...r })),
      count: async ({ where }: any = {}) =>
        db.subscriptions.filter((r) => matchWhere(r, where)).length,
      findUnique: async ({ where }: any) => {
        const row = db.subscriptions.find((r) => r.id === where.id);
        return row ? { ...row } : null;
      },
      update: async ({ where, data }: any) => {
        const row = db.subscriptions.find((r) => r.id === where.id);
        if (!row) throw notFound();
        Object.assign(
          row,
          Object.fromEntries(
            Object.entries(data).filter(([, v]) => v !== undefined),
          ),
          { updatedAt: now() },
        );
        return { ...row };
      },
      delete: async ({ where }: any) => {
        const idx = db.subscriptions.findIndex((r) => r.id === where.id);
        if (idx < 0) throw notFound();
        return db.subscriptions.splice(idx, 1)[0];
      },
    },

    event: {
      findUnique: async ({ where }: any) => {
        const row = db.events.find((r) =>
          where.id ? r.id === where.id : r.idempotencyKey === where.idempotencyKey,
        );
        return row ? { ...row } : null;
      },
      findUniqueOrThrow: async ({ where }: any) => {
        const row = db.events.find((r) => r.idempotencyKey === where.idempotencyKey);
        if (!row) throw notFound();
        return { ...row };
      },
      create: async ({ data }: any) => {
        if (
          data.idempotencyKey &&
          db.events.some((r) => r.idempotencyKey === data.idempotencyKey)
        ) {
          throw uniqueViolation(['idempotencyKey']);
        }
        const row = {
          id: randomUUID(),
          occurredAt: now(),
          createdAt: now(),
          idempotencyKey: null,
          ...data,
        };
        db.events.push(row);
        return { ...row };
      },
      count: async ({ where }: any = {}) =>
        db.events.filter((r) => matchWhere(r, where)).length,
    },

    delivery: {
      create: async ({ data }: any) => {
        const row = {
          id: randomUUID(),
          status: 'PENDING',
          attempts: 0,
          lastResponseCode: null,
          lastError: null,
          nextRetryAt: null,
          idempotencyKey: randomUUID(),
          createdAt: now(),
          updatedAt: now(),
          ...data,
        };
        db.deliveries.push(row);
        return { ...row };
      },
      findMany: async ({ where, skip, take }: any = {}) =>
        paginate(
          sortByCreatedDesc(db.deliveries.filter((r) => matchWhere(r, where))),
          { skip, take },
        ).map((r) => ({ ...r })),
      count: async ({ where }: any = {}) =>
        db.deliveries.filter((r) => matchWhere(r, where)).length,
      groupBy: async ({ by }: any) => {
        // Only supports grouping by a single field (e.g. ['status']).
        const field = by[0];
        const groups: Record<string, number> = {};
        for (const d of db.deliveries) {
          groups[d[field]] = (groups[d[field]] ?? 0) + 1;
        }
        return Object.entries(groups).map(([value, c]) => ({
          [field]: value,
          _count: { _all: c },
        }));
      },
      findUnique: async ({ where, include }: any) => {
        const row = db.deliveries.find((r) => r.id === where.id);
        if (!row) return null;
        const result: any = { ...row };
        if (include?.attemptLogs) {
          result.attemptLogs = db.deliveryAttempts
            .filter((a) => a.deliveryId === row.id)
            .sort((a, b) => a.attemptNumber - b.attemptNumber);
        }
        if (include?.subscription) {
          result.subscription = db.subscriptions.find(
            (s) => s.id === row.subscriptionId,
          );
        }
        if (include?.event) {
          result.event = db.events.find((e) => e.id === row.eventId);
        }
        return result;
      },
      update: async ({ where, data }: any) => {
        const row = db.deliveries.find((r) => r.id === where.id);
        if (!row) throw notFound();
        Object.assign(row, data, { updatedAt: now() });
        return { ...row };
      },
      updateMany: async ({ where, data }: any) => {
        const rows = db.deliveries.filter((r) => matchWhere(r, where));
        for (const row of rows) Object.assign(row, data, { updatedAt: now() });
        return { count: rows.length };
      },
    },

    deliveryAttempt: {
      create: async ({ data }: any) => {
        const row = { id: randomUUID(), createdAt: now(), ...data };
        db.deliveryAttempts.push(row);
        return { ...row };
      },
    },

    // Services call $transaction with an array of operation promises.
    $transaction: async (ops: Promise<any>[]) => Promise.all(ops),
    $queryRaw: async () => [{ '?column?': 1 }],
  };
}

function notFound(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('Record not found', {
    code: 'P2025',
    clientVersion: 'test',
  });
}

function uniqueViolation(target: string[]): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
    meta: { target },
  });
}
