import { DeliveryStatus } from '@prisma/client';
import { DeliveriesService } from '../src/deliveries/deliveries.service';
import { MAX_ATTEMPTS } from '../src/common/retry-policy';

/**
 * Unit tests for the delivery retry/backoff orchestration. Prisma, the BullMQ
 * queue and `fetch` are all mocked so the logic is exercised in isolation.
 */
describe('DeliveriesService.attemptDelivery', () => {
  const subscription = {
    id: 'sub_1',
    url: 'https://receiver.test/hook',
    secret: 'whsec_secret',
    eventTypes: ['order.created'],
    isActive: true,
  };
  const event = {
    id: 'evt_1',
    type: 'order.created',
    payload: { ok: true },
    occurredAt: new Date('2026-06-04T00:00:00Z'),
  };

  let prisma: any;
  let queue: any;
  let config: any;
  let subscriptions: any;
  let metrics: any;
  let service: DeliveriesService;
  let deliveryState: any;

  const buildDelivery = (overrides: Record<string, unknown> = {}) => ({
    id: 'del_1',
    eventId: event.id,
    subscriptionId: subscription.id,
    status: DeliveryStatus.PENDING,
    attempts: 0,
    idempotencyKey: 'idem_del_1',
    subscription,
    event,
    ...overrides,
  });

  beforeEach(() => {
    deliveryState = buildDelivery();

    prisma = {
      delivery: {
        findUnique: jest.fn(async () => deliveryState),
        update: jest.fn(async ({ data }: any) => {
          deliveryState = { ...deliveryState, ...data };
          return deliveryState;
        }),
      },
      deliveryAttempt: {
        create: jest.fn(async () => ({})),
      },
    };
    queue = { add: jest.fn(async () => ({ id: 'job_1' })) };
    config = {
      get: jest.fn((key: string, def?: unknown) =>
        key === 'webhook.autoDisableThreshold' ? 5 : (def ?? 10_000),
      ),
    };
    subscriptions = { autoDisableIfFailing: jest.fn(async () => false) };
    metrics = {
      recordAttempt: jest.fn(),
      recordTerminal: jest.fn(),
      recordEvent: jest.fn(),
    };

    service = new DeliveriesService(
      prisma,
      config,
      subscriptions,
      metrics,
      queue,
    );
  });

  afterEach(() => jest.restoreAllMocks());

  const mockFetch = (impl: () => Promise<any>) => {
    global.fetch = jest.fn(impl) as unknown as typeof fetch;
  };

  it('marks the delivery SUCCESS on a 2xx response and does not re-enqueue', async () => {
    mockFetch(async () => ({ status: 200, text: async () => 'ok' }));

    await service.attemptDelivery('del_1');

    expect(prisma.deliveryAttempt.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ attemptNumber: 1, succeeded: true }),
      }),
    );
    expect(deliveryState.status).toBe(DeliveryStatus.SUCCESS);
    expect(deliveryState.attempts).toBe(1);
    expect(queue.add).not.toHaveBeenCalled();
    expect(metrics.recordAttempt).toHaveBeenCalledWith('success', expect.any(Number));
    expect(metrics.recordTerminal).toHaveBeenCalledWith('success');
  });

  it('marks FAILED and re-enqueues with 5s backoff after the first failure', async () => {
    mockFetch(async () => ({ status: 500, text: async () => 'boom' }));

    await service.attemptDelivery('del_1');

    expect(deliveryState.status).toBe(DeliveryStatus.FAILED);
    expect(deliveryState.attempts).toBe(1);
    expect(deliveryState.lastResponseCode).toBe(500);
    expect(deliveryState.nextRetryAt).toBeInstanceOf(Date);
    expect(queue.add).toHaveBeenCalledTimes(1);
    // Third arg carries job options including the backoff delay.
    const opts = queue.add.mock.calls[0][2];
    expect(opts.delay).toBe(5_000);
  });

  it('uses the next backoff step based on prior attempts', async () => {
    deliveryState = buildDelivery({ attempts: 2, status: DeliveryStatus.FAILED });
    mockFetch(async () => ({ status: 503, text: async () => 'busy' }));

    await service.attemptDelivery('del_1');

    expect(deliveryState.attempts).toBe(3);
    const opts = queue.add.mock.calls[0][2];
    expect(opts.delay).toBe(120_000); // 2 minutes for attempt #3
  });

  it('marks the delivery DEAD once the retry budget is exhausted', async () => {
    deliveryState = buildDelivery({
      attempts: MAX_ATTEMPTS - 1,
      status: DeliveryStatus.FAILED,
    });
    mockFetch(async () => ({ status: 500, text: async () => 'still broken' }));

    await service.attemptDelivery('del_1');

    expect(deliveryState.attempts).toBe(MAX_ATTEMPTS);
    expect(deliveryState.status).toBe(DeliveryStatus.DEAD);
    expect(deliveryState.nextRetryAt).toBeNull();
    expect(queue.add).not.toHaveBeenCalled();
    // Circuit breaker is consulted when a delivery dies.
    expect(subscriptions.autoDisableIfFailing).toHaveBeenCalledWith('sub_1', 5);
  });

  it('treats an aborted request (timeout) as a failure', async () => {
    mockFetch(async () => {
      const err = new Error('aborted');
      err.name = 'AbortError';
      throw err;
    });

    await service.attemptDelivery('del_1');

    expect(deliveryState.status).toBe(DeliveryStatus.FAILED);
    expect(deliveryState.lastResponseCode).toBeNull();
    expect(deliveryState.lastError).toMatch(/timed out/i);
    expect(queue.add).toHaveBeenCalledTimes(1);
  });

  it('is a no-op for an already-terminal delivery', async () => {
    deliveryState = buildDelivery({ status: DeliveryStatus.SUCCESS, attempts: 1 });
    mockFetch(async () => ({ status: 200, text: async () => 'ok' }));

    await service.attemptDelivery('del_1');

    expect(global.fetch).not.toHaveBeenCalled();
    expect(prisma.delivery.update).not.toHaveBeenCalled();
  });

  it('sends signature, timestamp and idempotency headers on the request', async () => {
    mockFetch(async () => ({ status: 200, text: async () => 'ok' }));

    await service.attemptDelivery('del_1');

    const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
    expect(url).toBe(subscription.url);
    expect(init.headers['x-webhook-signature']).toMatch(/^t=\d+,v1=[0-9a-f]+$/);
    expect(init.headers['x-webhook-timestamp']).toEqual(expect.any(String));
    expect(init.headers['x-idempotency-key']).toBe('idem_del_1');
    expect(init.method).toBe('POST');
  });
});
