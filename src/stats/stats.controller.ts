import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { StatsService } from './stats.service';

@ApiTags('stats')
@Controller('stats')
export class StatsController {
  constructor(private readonly stats: StatsService) {}

  @Get()
  @ApiOperation({
    summary: 'Service metrics',
    description:
      'Aggregate delivery counts by status, success rate, and subscription/event totals.',
  })
  overview() {
    return this.stats.overview();
  }
}
