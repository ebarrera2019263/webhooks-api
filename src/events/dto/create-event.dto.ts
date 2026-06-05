import { ApiProperty } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsObject,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

export class CreateEventDto {
  @ApiProperty({
    description: 'Event type. Subscribers match on this value.',
    example: 'order.created',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  @Matches(/^[a-zA-Z0-9._-]+$/, {
    message:
      'type may only contain letters, numbers, dots, underscores and hyphens',
  })
  type!: string;

  @ApiProperty({
    description: 'Arbitrary JSON payload delivered to subscribers.',
    example: { orderId: 'ord_123', amount: 4200, currency: 'usd' },
    type: 'object',
    additionalProperties: true,
  })
  @IsObject()
  payload!: Record<string, unknown>;
}
