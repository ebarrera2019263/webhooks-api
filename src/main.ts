import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bufferLogs: false });
  const config = app.get(ConfigService);

  // Graceful shutdown (closes Prisma + BullMQ connections via lifecycle hooks).
  app.enableShutdownHooks();

  // Global, strict request validation.
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  // Uniform error responses.
  app.useGlobalFilters(new AllExceptionsFilter());

  // OpenAPI / Swagger docs.
  const swaggerConfig = new DocumentBuilder()
    .setTitle('Webhooks API')
    .setDescription(
      'Receive events, queue them, and deliver to subscribed URLs with ' +
        'automatic exponential-backoff retries, HMAC payload signing and idempotency.',
    )
    .setVersion('1.0')
    .addTag('subscriptions', 'Manage webhook subscribers')
    .addTag('events', 'Trigger events that fan out to subscribers')
    .addTag('deliveries', 'Inspect and retry delivery attempts')
    .addTag('stats', 'Aggregate metrics')
    .addTag('health', 'Service health')
    .addApiKey(
      { type: 'apiKey', name: 'X-API-Key', in: 'header' },
      'api-key',
    )
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document, {
    swaggerOptions: { persistAuthorization: true },
  });

  const port = config.get<number>('port', 3000);
  await app.listen(port);
  // eslint-disable-next-line no-console
  console.log(`🚀 Webhooks API listening on http://localhost:${port}`);
  // eslint-disable-next-line no-console
  console.log(`📚 Swagger docs at   http://localhost:${port}/api/docs`);
  // eslint-disable-next-line no-console
  console.log(`📊 Queue dashboard   http://localhost:${port}/admin/queues`);
  // eslint-disable-next-line no-console
  console.log(`📈 Prometheus metrics http://localhost:${port}/metrics`);
}

void bootstrap();
