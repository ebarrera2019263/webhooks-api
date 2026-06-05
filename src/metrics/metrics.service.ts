import { Injectable } from '@nestjs/common';
import {
  Counter,
  Histogram,
  Registry,
  collectDefaultMetrics,
} from 'prom-client';

export type AttemptResult = 'success' | 'failure';
export type EventResult = 'accepted' | 'duplicate';

/**
 * Owns a dedicated Prometheus registry and the service's business metrics.
 * Exposed at GET /metrics for scraping (Grafana/Prometheus-ready).
 */
@Injectable()
export class MetricsService {
  readonly registry = new Registry();

  private readonly eventsReceived = new Counter({
    name: 'webhook_events_received_total',
    help: 'Events ingested, labelled by ingestion result.',
    labelNames: ['result'] as const,
    registers: [this.registry],
  });

  private readonly deliveriesTerminal = new Counter({
    name: 'webhook_deliveries_total',
    help: 'Deliveries that reached a terminal state.',
    labelNames: ['status'] as const,
    registers: [this.registry],
  });

  private readonly attempts = new Counter({
    name: 'webhook_delivery_attempts_total',
    help: 'Individual outbound delivery attempts, labelled by result.',
    labelNames: ['result'] as const,
    registers: [this.registry],
  });

  private readonly duration = new Histogram({
    name: 'webhook_delivery_duration_seconds',
    help: 'Outbound delivery request duration in seconds.',
    buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    registers: [this.registry],
  });

  constructor() {
    collectDefaultMetrics({ register: this.registry });
  }

  recordEvent(result: EventResult): void {
    this.eventsReceived.inc({ result });
  }

  recordAttempt(result: AttemptResult, durationMs: number): void {
    this.attempts.inc({ result });
    this.duration.observe(durationMs / 1000);
  }

  /** Record a delivery reaching SUCCESS or DEAD. */
  recordTerminal(status: 'success' | 'dead'): void {
    this.deliveriesTerminal.inc({ status });
  }

  contentType(): string {
    return this.registry.contentType;
  }

  metrics(): Promise<string> {
    return this.registry.metrics();
  }
}
