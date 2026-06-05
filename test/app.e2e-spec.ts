import { getQueueToken } from '@nestjs/bullmq';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { DeliveriesController } from '../src/deliveries/deliveries.controller';
import { DeliveriesService } from '../src/deliveries/deliveries.service';
import { EventsController } from '../src/events/events.controller';
import { EventsService } from '../src/events/events.service';
import { MetricsService } from '../src/metrics/metrics.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { DELIVERY_QUEUE } from '../src/queue/queue.constants';
import { StatsController } from '../src/stats/stats.controller';
import { StatsService } from '../src/stats/stats.service';
import { SubscriptionsController } from '../src/subscriptions/subscriptions.controller';
import { SubscriptionsService } from '../src/subscriptions/subscriptions.service';
import { createInMemoryPrisma } from './in-memory-prisma';

describe('Webhooks API (e2e)', () => {
  let app: INestApplication;
  let queue: { add: jest.Mock };
  let prisma: ReturnType<typeof createInMemoryPrisma>;

  beforeAll(async () => {
    prisma = createInMemoryPrisma();
    queue = { add: jest.fn(async () => ({ id: 'job' })) };

    const moduleRef = await Test.createTestingModule({
      controllers: [
        SubscriptionsController,
        EventsController,
        DeliveriesController,
        StatsController,
      ],
      providers: [
        SubscriptionsService,
        EventsService,
        DeliveriesService,
        StatsService,
        { provide: PrismaService, useValue: prisma },
        {
          provide: ConfigService,
          useValue: { get: (_k: string, d?: unknown) => d ?? 10_000 },
        },
        {
          provide: MetricsService,
          useValue: {
            recordEvent: jest.fn(),
            recordAttempt: jest.fn(),
            recordTerminal: jest.fn(),
          },
        },
        { provide: getQueueToken(DELIVERY_QUEUE), useValue: queue },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
  });

  afterAll(async () => app?.close());

  describe('/subscriptions', () => {
    let createdId: string;

    it('rejects an invalid URL with a uniform 400 error', async () => {
      const res = await request(app.getHttpServer())
        .post('/subscriptions')
        .send({ url: 'not-a-url', eventTypes: ['order.created'] })
        .expect(400);

      expect(res.body).toMatchObject({
        statusCode: 400,
        error: expect.any(String),
        path: '/subscriptions',
      });
      expect(Array.isArray(res.body.message)).toBe(true);
    });

    it('rejects unknown properties (forbidNonWhitelisted)', async () => {
      await request(app.getHttpServer())
        .post('/subscriptions')
        .send({
          url: 'https://example.com/hook',
          eventTypes: ['order.created'],
          hacker: true,
        })
        .expect(400);
    });

    it('creates a subscription and returns the secret once', async () => {
      const res = await request(app.getHttpServer())
        .post('/subscriptions')
        .send({
          url: 'https://example.com/hook',
          eventTypes: ['order.created', 'order.updated'],
        })
        .expect(201);

      expect(res.body.id).toEqual(expect.any(String));
      expect(res.body.secret).toMatch(/^whsec_/);
      expect(res.body.eventTypes).toContain('order.created');
      expect(res.body).not.toHaveProperty('secretPreview', undefined);
      createdId = res.body.id;
    });

    it('lists subscriptions with pagination metadata', async () => {
      const res = await request(app.getHttpServer())
        .get('/subscriptions')
        .expect(200);
      expect(res.body.meta).toMatchObject({ page: 1, limit: 20 });
      expect(res.body.data.length).toBeGreaterThanOrEqual(1);
      // Secret must never appear in list responses.
      expect(res.body.data[0]).not.toHaveProperty('secret');
    });

    it('returns 404 for an unknown id', async () => {
      await request(app.getHttpServer())
        .get('/subscriptions/00000000-0000-0000-0000-000000000000')
        .expect(404);
    });

    it('deactivates via PATCH', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/subscriptions/${createdId}`)
        .send({ isActive: false })
        .expect(200);
      expect(res.body.isActive).toBe(false);
    });

    it('rotates the signing secret', async () => {
      // reactivate first so later fan-out tests still have it available
      await request(app.getHttpServer())
        .patch(`/subscriptions/${createdId}`)
        .send({ isActive: true })
        .expect(200);

      const res = await request(app.getHttpServer())
        .post(`/subscriptions/${createdId}/rotate-secret`)
        .expect(200);
      expect(res.body).toMatchObject({ id: createdId });
      expect(res.body.secret).toMatch(/^whsec_/);
    });
  });

  describe('/events fan-out and idempotency', () => {
    beforeAll(async () => {
      // An active subscriber for payment.succeeded.
      await request(app.getHttpServer())
        .post('/subscriptions')
        .send({
          url: 'https://example.com/payments',
          eventTypes: ['payment.succeeded'],
        })
        .expect(201);
    });

    it('schedules a delivery per matching active subscriber', async () => {
      queue.add.mockClear();
      const res = await request(app.getHttpServer())
        .post('/events')
        .send({ type: 'payment.succeeded', payload: { amount: 100 } })
        .expect(201);

      expect(res.body.deliveriesScheduled).toBe(1);
      expect(res.body.duplicate).toBe(false);
      expect(queue.add).toHaveBeenCalledTimes(1);
    });

    it('deduplicates events sharing an Idempotency-Key', async () => {
      queue.add.mockClear();
      const key = 'evt-key-123';

      const first = await request(app.getHttpServer())
        .post('/events')
        .set('Idempotency-Key', key)
        .send({ type: 'payment.succeeded', payload: { amount: 200 } })
        .expect(201);
      expect(first.body.duplicate).toBe(false);
      expect(first.body.deliveriesScheduled).toBe(1);

      const second = await request(app.getHttpServer())
        .post('/events')
        .set('Idempotency-Key', key)
        .send({ type: 'payment.succeeded', payload: { amount: 999 } })
        .expect(201);
      expect(second.body.duplicate).toBe(true);
      expect(second.body.deliveriesScheduled).toBe(0);
      expect(second.body.id).toBe(first.body.id);

      // Only the first submission enqueued work.
      expect(queue.add).toHaveBeenCalledTimes(1);
    });

    it('rejects an invalid event type', async () => {
      await request(app.getHttpServer())
        .post('/events')
        .send({ type: 'bad type!!', payload: {} })
        .expect(400);
    });

    it('fans out to wildcard subscribers (inventory.*)', async () => {
      await request(app.getHttpServer())
        .post('/subscriptions')
        .send({
          url: 'https://example.com/inventory',
          eventTypes: ['inventory.*'],
        })
        .expect(201);

      queue.add.mockClear();
      const res = await request(app.getHttpServer())
        .post('/events')
        .send({ type: 'inventory.low', payload: { sku: 'A1' } })
        .expect(201);

      expect(res.body.deliveriesScheduled).toBe(1);
      expect(queue.add).toHaveBeenCalledTimes(1);
    });
  });

  describe('/deliveries', () => {
    it('lists deliveries with pagination', async () => {
      const res = await request(app.getHttpServer())
        .get('/deliveries')
        .expect(200);
      expect(res.body.meta).toMatchObject({ page: 1, limit: 20 });
      expect(res.body.data.length).toBeGreaterThanOrEqual(1);
    });

    it('filters by status', async () => {
      const res = await request(app.getHttpServer())
        .get('/deliveries?status=PENDING')
        .expect(200);
      expect(
        res.body.data.every((d: any) => d.status === 'PENDING'),
      ).toBe(true);
    });

    it('rejects retry of a non-DEAD delivery with 400', async () => {
      const list = await request(app.getHttpServer()).get('/deliveries');
      const id = list.body.data[0].id;
      await request(app.getHttpServer())
        .post(`/deliveries/${id}/retry`)
        .expect(400);
    });

    it('bulk-retries DEAD deliveries (none yet -> 0 requeued)', async () => {
      const res = await request(app.getHttpServer())
        .post('/deliveries/retry-dead')
        .expect(202);
      expect(res.body).toEqual({ requeued: 0 });
    });
  });

  describe('/stats', () => {
    it('returns aggregate metrics', async () => {
      const res = await request(app.getHttpServer()).get('/stats').expect(200);
      expect(res.body).toHaveProperty('deliveries.byStatus');
      expect(res.body).toHaveProperty('subscriptions.total');
      expect(res.body).toHaveProperty('events.total');
      expect(res.body.deliveries.total).toBeGreaterThanOrEqual(1);
    });
  });
});
