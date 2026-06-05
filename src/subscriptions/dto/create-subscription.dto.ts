import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  IsUrl,
  MinLength,
} from 'class-validator';

export class CreateSubscriptionDto {
  @ApiProperty({
    description: 'HTTPS endpoint that will receive webhook deliveries.',
    example: 'https://example.com/webhooks/incoming',
  })
  @IsUrl({ require_tld: false, require_protocol: true })
  url!: string;

  @ApiProperty({
    description: 'Event types this subscriber wants to receive.',
    example: ['order.created', 'order.updated'],
    type: [String],
  })
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  eventTypes!: string[];

  @ApiPropertyOptional({
    description:
      'Secret used to HMAC-sign payloads. Auto-generated if omitted. Store it securely — it cannot be retrieved later in full.',
    example: 'whsec_my-strong-secret',
  })
  @IsOptional()
  @IsString()
  @MinLength(16)
  secret?: string;

  @ApiPropertyOptional({
    description: 'Whether the subscription is active.',
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ description: 'Human-readable label.' })
  @IsOptional()
  @IsString()
  description?: string;
}
