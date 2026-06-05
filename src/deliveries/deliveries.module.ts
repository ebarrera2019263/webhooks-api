import { Module } from '@nestjs/common';
import { QueueModule } from '../queue/queue.module';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';
import { DeliveriesController } from './deliveries.controller';
import { DeliveriesService } from './deliveries.service';
import { DeliveryProcessor } from './delivery.processor';

@Module({
  imports: [QueueModule, SubscriptionsModule],
  controllers: [DeliveriesController],
  providers: [DeliveriesService, DeliveryProcessor],
  exports: [DeliveriesService],
})
export class DeliveriesModule {}
