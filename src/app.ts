import Fastify from 'fastify';
import cors from '@fastify/cors';

import { registerRoutes } from './routes';
import { env } from './shared/lib/env';

export async function buildApp() {
  const app = Fastify({
    logger: true
  });

  await app.register(cors, {
    origin: true
  });

  app.setErrorHandler((error, _request, reply) => {
    app.log.error(error);

    return reply.status(500).send({
      message: 'Erro interno do servidor.'
    });
  });

  await app.register(async (instance) => {
    instance.register(registerRoutes, { prefix: '/api' });
  });

  app.get('/', async () => ({
    name: 'New Point API',
    status: 'running',
    port: env.PORT
  }));

  return app;
}
