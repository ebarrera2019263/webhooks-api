/**
 * Event-type matching with optional wildcards, so a subscription can listen to
 * a family of events without enumerating each one.
 *
 * Supported patterns:
 *   - exact:    "order.created"  matches only "order.created"
 *   - prefix:   "order.*"        matches "order.created", "order.items.added", …
 *   - catch-all:"*"              matches everything
 */
export function patternMatches(pattern: string, eventType: string): boolean {
  if (pattern === '*') return true;
  if (pattern === eventType) return true;
  if (pattern.endsWith('.*')) {
    const prefix = pattern.slice(0, -2);
    return eventType === prefix || eventType.startsWith(`${prefix}.`);
  }
  return false;
}

/** True if any of the subscription's patterns matches the event type. */
export function matchesEventType(
  patterns: string[],
  eventType: string,
): boolean {
  return patterns.some((p) => patternMatches(p, eventType));
}
