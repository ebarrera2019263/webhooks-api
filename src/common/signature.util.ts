import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Webhook payload signing, modelled after Stripe / GitHub conventions.
 *
 * The signed string is `${timestamp}.${rawBody}` and the header value is:
 *   `t=<unix_seconds>,v1=<hex_hmac_sha256>`
 *
 * Including the timestamp in the signed material lets receivers reject replayed
 * requests outside a tolerance window.
 */

export const SIGNATURE_HEADER = 'x-webhook-signature';
export const TIMESTAMP_HEADER = 'x-webhook-timestamp';
export const IDEMPOTENCY_HEADER = 'x-idempotency-key';

export interface SignedPayload {
  /** Unix timestamp in seconds used in the signature. */
  timestamp: number;
  /** Header value: `t=...,v1=...`. */
  signature: string;
}

/** Build the `${timestamp}.${body}` string that gets HMAC'd. */
function signedContent(timestamp: number, body: string): string {
  return `${timestamp}.${body}`;
}

/** Compute the hex HMAC-SHA256 of `${timestamp}.${body}` using `secret`. */
export function computeSignature(
  secret: string,
  body: string,
  timestamp: number,
): string {
  return createHmac('sha256', secret)
    .update(signedContent(timestamp, body))
    .digest('hex');
}

/** Produce the `X-Webhook-Signature` header value for a payload. */
export function signPayload(
  secret: string,
  body: string,
  timestamp: number = Math.floor(Date.now() / 1000),
): SignedPayload {
  const v1 = computeSignature(secret, body, timestamp);
  return { timestamp, signature: `t=${timestamp},v1=${v1}` };
}

/** Parse a `t=...,v1=...` header value into its parts. */
export function parseSignatureHeader(
  header: string,
): { timestamp: number; v1: string } | null {
  const parts = header.split(',').reduce<Record<string, string>>((acc, kv) => {
    const [k, v] = kv.split('=');
    if (k && v) acc[k.trim()] = v.trim();
    return acc;
  }, {});

  const timestamp = Number.parseInt(parts.t ?? '', 10);
  const v1 = parts.v1;
  if (!Number.isFinite(timestamp) || !v1) {
    return null;
  }
  return { timestamp, v1 };
}

/**
 * Verify a signature header against the raw body and secret.
 *
 * @param toleranceSeconds Reject if the signed timestamp is older/newer than
 *                         this window. Pass 0 to skip the freshness check.
 */
export function verifySignature(
  secret: string,
  body: string,
  header: string | undefined,
  toleranceSeconds = 300,
): boolean {
  if (!header) return false;

  const parsed = parseSignatureHeader(header);
  if (!parsed) return false;

  if (toleranceSeconds > 0) {
    const now = Math.floor(Date.now() / 1000);
    if (Math.abs(now - parsed.timestamp) > toleranceSeconds) {
      return false;
    }
  }

  const expected = computeSignature(secret, body, parsed.timestamp);
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(parsed.v1, 'hex');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
