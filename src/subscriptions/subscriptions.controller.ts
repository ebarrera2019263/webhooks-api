import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { PaginationQueryDto } from '../common/dto/pagination.dto';
import { CreateSubscriptionDto } from './dto/create-subscription.dto';
import { UpdateSubscriptionDto } from './dto/update-subscription.dto';
import { SubscriptionsService } from './subscriptions.service';

@ApiTags('subscriptions')
@Controller('subscriptions')
export class SubscriptionsController {
  constructor(private readonly subscriptions: SubscriptionsService) {}

  @Post()
  @ApiOperation({
    summary: 'Register a subscriber',
    description:
      'Creates a subscription. The full signing secret is returned only in this response.',
  })
  @ApiCreatedResponse({ description: 'Subscription created.' })
  create(@Body() dto: CreateSubscriptionDto) {
    return this.subscriptions.create(dto);
  }

  @Get()
  @ApiOperation({ summary: 'List subscriptions (paginated)' })
  @ApiOkResponse({ description: 'Paginated list of subscriptions.' })
  findAll(@Query() query: PaginationQueryDto) {
    return this.subscriptions.findAll(query.page, query.limit);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a subscription by id' })
  findOne(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.subscriptions.findOne(id);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Update a subscription',
    description: 'Activate/deactivate or change its URL, event types or label.',
  })
  update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateSubscriptionDto,
  ) {
    return this.subscriptions.update(id, dto);
  }

  @Post(':id/rotate-secret')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Rotate the signing secret',
    description:
      'Generates a new HMAC signing secret. The new secret is returned only in this response.',
  })
  rotateSecret(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.subscriptions.rotateSecret(id);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a subscription' })
  remove(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.subscriptions.remove(id);
  }
}
