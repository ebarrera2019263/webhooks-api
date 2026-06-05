import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';

export class RetryDeadDto {
  @ApiPropertyOptional({
    description: 'Limit the bulk retry to one subscription.',
  })
  @IsOptional()
  @IsUUID()
  subscriptionId?: string;
}
