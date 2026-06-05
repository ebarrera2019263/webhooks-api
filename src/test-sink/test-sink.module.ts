import { Module } from '@nestjs/common';
import { TestSinkController } from './test-sink.controller';

@Module({
  controllers: [TestSinkController],
})
export class TestSinkModule {}
