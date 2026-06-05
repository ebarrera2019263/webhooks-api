import { Module } from '@nestjs/common';
import { DeliveriesModule } from '../deliveries/deliveries.module';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';
import { EventsController } from './events.controller';
import { EventsService } from './events.service';

@Module({
  imports: [SubscriptionsModule, DeliveriesModule],
  controllers: [EventsController],
  providers: [EventsService],
})
export class EventsModule {}
