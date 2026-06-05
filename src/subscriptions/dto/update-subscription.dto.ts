import { OmitType, PartialType } from '@nestjs/swagger';
import { CreateSubscriptionDto } from './create-subscription.dto';

/**
 * All fields optional. The signing secret is intentionally not updatable here
 * to keep secret rotation an explicit, separate concern.
 */
export class UpdateSubscriptionDto extends PartialType(
  OmitType(CreateSubscriptionDto, ['secret'] as const),
) {}
