import 'fastify';

declare module 'fastify' {
  interface FastifyRequest {
    auth?: {
      sub: string;
      companyId: string;
      type: 'admin' | 'employee';
      role?: string;
    };
  }
}
