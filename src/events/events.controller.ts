import { Body, Controller, Headers, Post } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiHeader,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CreateEventDto } from './dto/create-event.dto';
import { EventsService } from './events.service';

@ApiTags('events')
@Controller('events')
export class EventsController {
  constructor(private readonly events: EventsService) {}

  @Post()
  @ApiOperation({
    summary: 'Trigger an event',
    description:
      'Records the event and enqueues a delivery for every active subscriber whose event types match. Supply an optional `Idempotency-Key` header to deduplicate retried submissions.',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Unique key to deduplicate this event submission.',
  })
  @ApiCreatedResponse({
    description:
      'Event accepted. `duplicate: true` indicates it matched a prior Idempotency-Key.',
  })
  async trigger(
    @Body() dto: CreateEventDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    const result = await this.events.ingest(dto, idempotencyKey);
    return {
      id: result.event.id,
      type: result.event.type,
      occurredAt: result.event.occurredAt,
      deliveriesScheduled: result.deliveriesScheduled,
      duplicate: result.duplicate,
    };
  }
}
