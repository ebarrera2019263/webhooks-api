import {
  computeSignature,
  parseSignatureHeader,
  signPayload,
  verifySignature,
} from '../src/common/signature.util';

describe('signature.util', () => {
  const secret = 'whsec_test-secret-value';
  const body = JSON.stringify({ id: 'evt_1', type: 'order.created' });

  it('produces a deterministic HMAC-SHA256 for the same inputs', () => {
    const a = computeSignature(secret, body, 1_700_000_000);
    const b = computeSignature(secret, body, 1_700_000_000);
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it('changes the signature when the body changes', () => {
    const a = computeSignature(secret, body, 1_700_000_000);
    const b = computeSignature(secret, body + ' ', 1_700_000_000);
    expect(a).not.toBe(b);
  });

  it('round-trips: signed payload verifies with the same secret', () => {
    const { signature, timestamp } = signPayload(secret, body);
    expect(parseSignatureHeader(signature)).toEqual({
      timestamp,
      v1: expect.any(String),
    });
    expect(verifySignature(secret, body, signature)).toBe(true);
  });

  it('rejects a tampered body', () => {
    const { signature } = signPayload(secret, body);
    expect(verifySignature(secret, body + 'tamper', signature)).toBe(false);
  });

  it('rejects the wrong secret', () => {
    const { signature } = signPayload(secret, body);
    expect(verifySignature('whsec_wrong-secret-value', body, signature)).toBe(
      false,
    );
  });

  it('rejects a stale timestamp outside the tolerance window', () => {
    const old = Math.floor(Date.now() / 1000) - 10_000;
    const { signature } = signPayload(secret, body, old);
    expect(verifySignature(secret, body, signature, 300)).toBe(false);
    // ...but accepts it when freshness checking is disabled.
    expect(verifySignature(secret, body, signature, 0)).toBe(true);
  });

  it('rejects a missing or malformed header', () => {
    expect(verifySignature(secret, body, undefined)).toBe(false);
    expect(verifySignature(secret, body, 'garbage')).toBe(false);
  });
});
