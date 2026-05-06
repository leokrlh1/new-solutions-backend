import type { FastifyInstance } from 'fastify';

import { adjustmentRequestsRoutes } from '../modules/adjustment-requests/adjustment-requests.routes';
import { adminRoutes } from '../modules/admin/admin.routes';
import { authRoutes } from '../modules/auth/auth.routes';
import { timeRecordsRoutes } from '../modules/time-records/time-records.routes';

export async function registerRoutes(app: FastifyInstance) {
  app.get('/health', async () => ({
    status: 'ok'
  }));

  await authRoutes(app);
  await timeRecordsRoutes(app);
  await adjustmentRequestsRoutes(app);
  await adminRoutes(app);
}
