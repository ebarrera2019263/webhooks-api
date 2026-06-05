import { matchesEventType, patternMatches } from '../src/common/event-matcher';

describe('event-matcher', () => {
  describe('patternMatches', () => {
    it('matches exact event types', () => {
      expect(patternMatches('order.created', 'order.created')).toBe(true);
      expect(patternMatches('order.created', 'order.updated')).toBe(false);
    });

    it('matches the catch-all *', () => {
      expect(patternMatches('*', 'anything.at.all')).toBe(true);
    });

    it('matches prefix wildcards (order.*)', () => {
      expect(patternMatches('order.*', 'order.created')).toBe(true);
      expect(patternMatches('order.*', 'order.items.added')).toBe(true);
      expect(patternMatches('order.*', 'order')).toBe(true);
      expect(patternMatches('order.*', 'payment.created')).toBe(false);
      // must not match a different prefix that merely starts with the letters
      expect(patternMatches('order.*', 'orders.created')).toBe(false);
    });
  });

  describe('matchesEventType', () => {
    it('is true when any pattern matches', () => {
      expect(
        matchesEventType(['payment.succeeded', 'order.*'], 'order.created'),
      ).toBe(true);
    });

    it('is false when no pattern matches', () => {
      expect(
        matchesEventType(['payment.*', 'refund.created'], 'order.created'),
      ).toBe(false);
    });

    it('is false for an empty pattern list', () => {
      expect(matchesEventType([], 'order.created')).toBe(false);
    });
  });
});
