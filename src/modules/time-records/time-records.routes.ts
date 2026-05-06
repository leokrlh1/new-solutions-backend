import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import type { RecordStatus } from '../../generated/prisma/enums';
import { ensureAdmin, ensureEmployee } from '../../shared/middleware/auth';
import {
  buildEmployeeMonthSheet,
  createTimeRecord,
  getTodaySummary,
  listAdminRecords,
  listEmployeeRecords,
  upsertAdminDaySheet,
  updateAdminTimeRecord,
  updateRecordStatus
} from './time-records.service';

const createRecordSchema = z.object({
  type: z.enum(['CLOCK_IN', 'BREAK_START', 'BREAK_END', 'CLOCK_OUT']),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  deviceId: z.string().min(1),
  notes: z.string().max(500).optional(),
  recordedAtDevice: z.iso.datetime().optional()
});

const adminStatusSchema = z.object({
  status: z.enum(['CONFIRMED', 'PENDING', 'REJECTED', 'MANUAL'])
});


const adminRecordEditSchema = z.object({
  type: z.enum(['CLOCK_IN', 'BREAK_START', 'BREAK_END', 'CLOCK_OUT']).optional(),
  status: z.enum(['CONFIRMED', 'PENDING', 'REJECTED', 'MANUAL']).optional(),
  recordedAtServer: z.iso.datetime().optional(),
  notes: z.string().max(500).optional().or(z.literal(''))
});


const adminDaySheetSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  entry: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/).optional().or(z.literal('')),
  breakStart: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/).optional().or(z.literal('')),
  breakEnd: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/).optional().or(z.literal('')),
  exit: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/).optional().or(z.literal('')),
  notes: z.string().max(500).optional().or(z.literal(''))
});

const adminQuerySchema = z.object({
  employeeId: z.string().optional(),
  status: z.enum(['CONFIRMED', 'PENDING', 'REJECTED', 'MANUAL']).optional(),
  start: z.string().optional(),
  end: z.string().optional()
});

const employeeQuerySchema = z.object({
  start: z.string().optional(),
  end: z.string().optional()
});

const monthQuerySchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/)
});

export async function timeRecordsRoutes(app: FastifyInstance) {
  app.get('/employee/today', { preHandler: [ensureEmployee] }, async (request, reply) => {
    try {
      const result = await getTodaySummary(request.auth!.sub);
      return reply.send(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Não foi possível carregar o dia atual.';
      return reply.status(400).send({ message });
    }
  });

  app.get('/employee/month-sheet', { preHandler: [ensureEmployee] }, async (request, reply) => {
    try {
      const query = monthQuerySchema.parse(request.query);
      const result = await buildEmployeeMonthSheet({ employeeId: request.auth!.sub, month: query.month });
      return reply.send(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Não foi possível carregar a folha mensal.';
      return reply.status(400).send({ message });
    }
  });

  app.post('/employee/time-records', { preHandler: [ensureEmployee] }, async (request, reply) => {
    try {
      const body = createRecordSchema.parse(request.body);

      const result = await createTimeRecord({
        employeeId: request.auth!.sub,
        type: body.type,
        latitude: body.latitude,
        longitude: body.longitude,
        deviceId: body.deviceId,
        notes: body.notes,
        recordedAtDevice: body.recordedAtDevice ? new Date(body.recordedAtDevice) : undefined
      });

      return reply.status(201).send(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Não foi possível registrar o ponto.';
      return reply.status(400).send({ message });
    }
  });

  app.get('/employee/time-records', { preHandler: [ensureEmployee] }, async (request, reply) => {
    const query = employeeQuerySchema.parse(request.query);
    const records = await listEmployeeRecords(request.auth!.sub, query.start, query.end);

    return reply.send(records);
  });

  app.get('/admin/time-records', { preHandler: [ensureAdmin] }, async (request, reply) => {
    const query = adminQuerySchema.parse(request.query);

    const records = await listAdminRecords({
      companyId: request.auth!.companyId,
      employeeId: query.employeeId,
      status: query.status as RecordStatus | undefined,
      start: query.start,
      end: query.end
    });

    return reply.send(records);
  });


  app.put('/admin/employees/:id/day-sheet', { preHandler: [ensureAdmin] }, async (request, reply) => {
    try {
      const params = z.object({ id: z.string().min(1) }).parse(request.params);
      const body = adminDaySheetSchema.parse(request.body);

      const result = await upsertAdminDaySheet({
        employeeId: params.id,
        companyId: request.auth!.companyId,
        actorId: request.auth!.sub,
        date: body.date,
        entry: body.entry || undefined,
        breakStart: body.breakStart || undefined,
        breakEnd: body.breakEnd || undefined,
        exit: body.exit || undefined,
        notes: body.notes || undefined,
      });

      return reply.send(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Não foi possível salvar a folha do dia.';
      return reply.status(400).send({ message });
    }
  });

  app.get('/admin/employees/:id/month-sheet', { preHandler: [ensureAdmin] }, async (request, reply) => {
    try {
      const params = z.object({ id: z.string().min(1) }).parse(request.params);
      const query = monthQuerySchema.parse(request.query);
      const result = await buildEmployeeMonthSheet({
        employeeId: params.id,
        month: query.month,
        companyId: request.auth!.companyId
      });
      return reply.send(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Não foi possível carregar a folha do funcionário.';
      return reply.status(400).send({ message });
    }
  });


  app.put('/admin/time-records/:id', { preHandler: [ensureAdmin] }, async (request, reply) => {
    try {
      const params = z.object({ id: z.string().min(1) }).parse(request.params);
      const body = adminRecordEditSchema.parse(request.body);

      const updated = await updateAdminTimeRecord({
        recordId: params.id,
        actorId: request.auth!.sub,
        companyId: request.auth!.companyId,
        type: body.type,
        status: body.status,
        recordedAtServer: body.recordedAtServer ? new Date(body.recordedAtServer) : undefined,
        notes: body.notes,
      });

      return reply.send(updated);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Não foi possível editar o ponto.';
      return reply.status(400).send({ message });
    }
  });

  app.patch('/admin/time-records/:id/status', { preHandler: [ensureAdmin] }, async (request, reply) => {
    try {
      const params = z.object({ id: z.string().min(1) }).parse(request.params);
      const body = adminStatusSchema.parse(request.body);

      const updated = await updateRecordStatus({
        recordId: params.id,
        status: body.status,
        actorId: request.auth!.sub
      });

      return reply.send(updated);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Não foi possível atualizar o status.';
      return reply.status(400).send({ message });
    }
  });
}
