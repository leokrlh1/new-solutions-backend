import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { ensureAdmin, ensureEmployee } from '../../shared/middleware/auth';
import {
  createAdjustmentRequest,
  listAdminAdjustmentRequests,
  listEmployeeAdjustmentRequests,
  reviewAdjustmentRequest
} from './adjustment-requests.service';

const employeeRequestSchema = z.object({
  requestType: z.enum([
    'FORGOT_PUNCH',
    'TIME_ADJUSTMENT',
    'LATE_JUSTIFICATION',
    'EXTERNAL_WORK',
    'APP_ISSUE'
  ]),
  referenceDate: z.string().min(1),
  requestedTime: z.string().max(10).optional(),
  description: z.string().min(3).max(1000),
  attachmentUrl: z.url().optional()
});

const reviewSchema = z.object({
  status: z.enum(['APPROVED', 'REJECTED']),
  reviewNotes: z.string().max(1000).optional()
});

export async function adjustmentRequestsRoutes(app: FastifyInstance) {
  app.post('/employee/adjustment-requests', { preHandler: [ensureEmployee] }, async (request, reply) => {
    try {
      const body = employeeRequestSchema.parse(request.body);
      const created = await createAdjustmentRequest({
        employeeId: request.auth!.sub,
        requestType: body.requestType,
        referenceDate: body.referenceDate,
        requestedTime: body.requestedTime,
        description: body.description,
        attachmentUrl: body.attachmentUrl
      });

      return reply.status(201).send(created);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Não foi possível criar a solicitação.';
      return reply.status(400).send({ message });
    }
  });

  app.get('/employee/adjustment-requests', { preHandler: [ensureEmployee] }, async (request, reply) => {
    const requests = await listEmployeeAdjustmentRequests(request.auth!.sub);
    return reply.send(requests);
  });

  app.get('/admin/adjustment-requests', { preHandler: [ensureAdmin] }, async (request, reply) => {
    const query = z.object({
      status: z.enum(['OPEN', 'APPROVED', 'REJECTED']).optional()
    }).parse(request.query);

    const requests = await listAdminAdjustmentRequests(
      request.auth!.companyId,
      query.status
    );

    return reply.send(requests);
  });

  app.patch('/admin/adjustment-requests/:id', { preHandler: [ensureAdmin] }, async (request, reply) => {
    try {
      const params = z.object({ id: z.string().min(1) }).parse(request.params);
      const body = reviewSchema.parse(request.body);

      const updated = await reviewAdjustmentRequest({
        requestId: params.id,
        status: body.status,
        reviewNotes: body.reviewNotes,
        actorId: request.auth!.sub
      });

      return reply.send(updated);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Não foi possível revisar a solicitação.';
      return reply.status(400).send({ message });
    }
  });
}
