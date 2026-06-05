import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';

/**
 * Marks a route as public, exempting it from the global API-key guard.
 * Used for health checks, the docs redirect and the test sink.
 */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
