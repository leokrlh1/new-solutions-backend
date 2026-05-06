import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { ensureEmployee } from '../../shared/middleware/auth';
import { getEmployeeProfile, loginAdmin, loginEmployee } from './auth.service';

const employeeLoginSchema = z.object({
  employeeCode: z.string().min(1),
  pin: z.string().min(4).max(12),
  deviceId: z.string().min(1),
  deviceName: z.string().min(1),
  platform: z.string().min(1)
});

const adminLoginSchema = z.object({
  email: z.email(),
  password: z.string().min(6)
});

export async function authRoutes(app: FastifyInstance) {
  app.post('/employee/auth/pin', async (request, reply) => {
    try {
      const input = employeeLoginSchema.parse(request.body);
      const result = await loginEmployee(input);

      return reply.send(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Não foi possível autenticar o funcionário.';

      return reply.status(400).send({ message });
    }
  });

  app.post('/admin/auth/login', async (request, reply) => {
    try {
      const input = adminLoginSchema.parse(request.body);
      const result = await loginAdmin(input);

      return reply.send(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Não foi possível autenticar o admin.';

      return reply.status(400).send({ message });
    }
  });

  app.get('/employee/me', { preHandler: [ensureEmployee] }, async (request, reply) => {
    const profile = await getEmployeeProfile(request.auth!.sub);

    if (!profile) {
      return reply.status(404).send({
        message: 'Funcionário não encontrado.'
      });
    }

    return reply.send(profile);
  });
}
