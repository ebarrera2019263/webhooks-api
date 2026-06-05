import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { DeliveriesService } from './deliveries.service';
import { QueryDeliveriesDto } from './dto/query-deliveries.dto';
import { RetryDeadDto } from './dto/retry-dead.dto';

@ApiTags('deliveries')
@Controller('deliveries')
export class DeliveriesController {
  constructor(private readonly deliveries: DeliveriesService) {}

  @Get()
  @ApiOperation({
    summary: 'List deliveries',
    description: 'Filter by status, subscription or event. Paginated.',
  })
  @ApiOkResponse({ description: 'Paginated list of deliveries.' })
  findAll(@Query() query: QueryDeliveriesDto) {
    return this.deliveries.findAll(query);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get a delivery with its full attempt history',
  })
  findOne(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.deliveries.findOne(id);
  }

  @Post('retry-dead')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Bulk-retry DEAD deliveries',
    description:
      'Re-queues every DEAD delivery, optionally scoped to a single subscription.',
  })
  @ApiQuery({ name: 'subscriptionId', required: false })
  retryDead(@Query() query: RetryDeadDto) {
    return this.deliveries.retryAllDead(query.subscriptionId);
  }

  @Post(':id/retry')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Manually retry a DEAD delivery',
    description:
      'Resets the retry budget and re-queues the delivery for immediate processing.',
  })
  retry(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.deliveries.retry(id);
  }
}
