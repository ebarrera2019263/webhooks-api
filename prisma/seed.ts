import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

/**
 * Seeds one example subscription pointing at the built-in test sink so you can
 * fire an event and watch the whole pipeline run locally.
 */
async function main(): Promise<void> {
  const existing = await prisma.subscription.findFirst({
    where: { url: 'http://localhost:3000/test/sink' },
  });
  if (existing) {
    console.log('Seed subscription already exists:', existing.id);
    return;
  }

  const sub = await prisma.subscription.create({
    data: {
      url: 'http://localhost:3000/test/sink',
      eventTypes: ['order.created', 'payment.succeeded'],
      secret: 'whsec_demo-secret-set-TEST_SINK_SECRET-to-verify',
      description: 'Local test sink subscriber',
    },
  });
  console.log('Created seed subscription:', sub.id);
  console.log('Secret:', sub.secret);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => prisma.$disconnect());
