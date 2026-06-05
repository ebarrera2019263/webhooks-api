import { Body, Controller, Headers, Logger, Post } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeController } from '@nestjs/swagger';
import { Public } from '../common/auth/public.decorator';
import {
  IDEMPOTENCY_HEADER,
  SIGNATURE_HEADER,
  verifySignature,
} from '../common/signature.util';

/**
 * Local receiver used to exercise the full delivery flow end-to-end. It logs
 * every webhook it receives and reports whether the HMAC signature is valid.
 *
 * In a real deployment you would point a Subscription at an external URL; this
 * sink simply lets you self-test without leaving the project.
 */
@ApiExcludeController()
@Controller('test/sink')
export class TestSinkController {
  private readonly logger = new Logger('TestSink');
  /** In-memory record of idempotency keys seen, to demonstrate dedup. */
  private readonly seen = new Set<string>();

  constructor(private readonly config: ConfigService) {}

  @Post()
  @Public()
  receive(
    @Body() body: unknown,
    @Headers() headers: Record<string, string>,
  ) {
    const raw = JSON.stringify(body);
    const idempotencyKey = headers[IDEMPOTENCY_HEADER];
    const signatureHeader = headers[SIGNATURE_HEADER];

    // The sink can't know each subscription's secret in a generic way, so it
    // reads an optional shared secret for verification demos. When unset, it
    // reports `signaturePresent` without asserting validity.
    const secret = process.env.TEST_SINK_SECRET;
    const tolerance = this.config.get<number>(
      'webhook.signatureToleranceSeconds',
      300,
    );

    let signatureValid: boolean | null = null;
    if (secret) {
      signatureValid = verifySignature(secret, raw, signatureHeader, tolerance);
    }

    const duplicate = idempotencyKey ? this.seen.has(idempotencyKey) : false;
    if (idempotencyKey) this.seen.add(idempotencyKey);

    this.logger.log(
      `Received event=${headers['x-event-type'] ?? '?'} ` +
        `idempotencyKey=${idempotencyKey ?? 'none'} ` +
        `signatureValid=${signatureValid ?? 'unchecked'} ` +
        `duplicate=${duplicate}`,
    );
    this.logger.debug(`Payload: ${raw}`);

    return {
      ok: true,
      receivedAt: new Date().toISOString(),
      eventType: headers['x-event-type'] ?? null,
      idempotencyKey: idempotencyKey ?? null,
      signaturePresent: Boolean(signatureHeader),
      signatureValid,
      duplicate,
    };
  }
}
