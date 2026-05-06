import { buildApp } from './app';
import { env } from './shared/lib/env';
import { prisma } from './shared/lib/prisma';

async function bootstrap() {
  const app = await buildApp();

  try {
    await app.listen({
      host: '0.0.0.0',
      port: env.PORT
    });

    app.log.info(`Servidor iniciado na porta ${env.PORT}`);
  } catch (error) {
    app.log.error(error);
    process.exit(1);
  }
}

const shutdown = async () => {
  try {
    await prisma.$disconnect();
  } finally {
    process.exit(0);
  }
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

bootstrap();
