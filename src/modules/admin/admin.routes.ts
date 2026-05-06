import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { ensureAdmin } from '../../shared/middleware/auth';
import { getDayRange } from '../../shared/utils/workday';
import { prisma } from '../../shared/lib/prisma';
import { hashSecret } from '../../shared/utils/hash';

const employeeSchema = z.object({
  name: z.string().min(2),
  employeeCode: z.string().min(4),
  pin: z.string().min(4).optional(),
  role: z.string().min(2),
  department: z.string().min(2).optional().or(z.literal('')),
  status: z.enum(['ACTIVE', 'INACTIVE', 'BLOCKED']).default('ACTIVE')
});

const employeeUpdateSchema = employeeSchema.partial().extend({
  name: z.string().min(2).optional(),
  employeeCode: z.string().min(4).optional(),
  role: z.string().min(2).optional(),
  status: z.enum(['ACTIVE', 'INACTIVE', 'BLOCKED']).optional()
});

const timePattern = /^([01]\d|2[0-3]):([0-5]\d)$/;
const shiftItemSchema = z.object({
  weekday: z.number().int().min(0).max(6),
  startTime: z.string().regex(timePattern),
  endTime: z.string().regex(timePattern),
  breakStartTime: z.string().regex(timePattern).optional().nullable(),
  breakEndTime: z.string().regex(timePattern).optional().nullable(),
  lateToleranceMinutes: z.number().int().min(0).max(180).default(10)
});

const shiftsSchema = z.object({
  shifts: z.array(shiftItemSchema).max(7)
});


export async function adminRoutes(app: FastifyInstance) {
  app.get('/admin/dashboard', { preHandler: [ensureAdmin] }, async (request, reply) => {
    const { start, end } = getDayRange();
    const companyId = request.auth!.companyId;

    const [activeEmployees, todayRecords, pendingRecords, openRequests] = await Promise.all([
      prisma.employee.count({ where: { companyId, status: 'ACTIVE' } }),
      prisma.timeRecord.count({
        where: {
          employee: { companyId },
          recordedAtServer: { gte: start, lte: end }
        }
      }),
      prisma.timeRecord.count({
        where: {
          employee: { companyId },
          status: 'PENDING',
          recordedAtServer: { gte: start, lte: end }
        }
      }),
      prisma.adjustmentRequest.count({
        where: {
          employee: { companyId },
          status: 'OPEN'
        }
      })
    ]);

    return reply.send({ activeEmployees, todayRecords, pendingRecords, openRequests });
  });

  app.get('/admin/employees', { preHandler: [ensureAdmin] }, async (request, reply) => {
    const employees = await prisma.employee.findMany({
      where: { companyId: request.auth!.companyId },
      include: {
        devices: { orderBy: { createdAt: 'desc' } },
        shifts: { orderBy: { weekday: 'asc' } }
      },
      orderBy: { name: 'asc' }
    });

    return reply.send(employees);
  });

  app.post('/admin/employees', { preHandler: [ensureAdmin] }, async (request, reply) => {
    try {
      const body = employeeSchema.parse(request.body);
      const employeeCode = body.employeeCode.replace(/\D/g, '');

      if (employeeCode.length < 4) {
        return reply.status(400).send({ message: 'A matrícula precisa ter no mínimo 4 dígitos.' });
      }

      const exists = await prisma.employee.findFirst({
        where: {
          companyId: request.auth!.companyId,
          employeeCode
        }
      });

      if (exists) {
        return reply.status(400).send({ message: 'Já existe um funcionário com essa matrícula.' });
      }

      const pin = body.pin?.replace(/\D/g, '') || employeeCode;
      const pinHash = await hashSecret(pin);

      const employee = await prisma.employee.create({
        data: {
          companyId: request.auth!.companyId,
          name: body.name,
          employeeCode,
          pinHash,
          role: body.role,
          department: body.department || null,
          status: body.status
        }
      });

      await prisma.auditLog.create({
        data: {
          actorType: 'admin',
          actorId: request.auth!.sub,
          action: 'EMPLOYEE_CREATED',
          targetType: 'Employee',
          targetId: employee.id,
          detailsJson: { employeeCode, status: body.status }
        }
      });

      return reply.status(201).send(employee);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Não foi possível criar o funcionário.';
      return reply.status(400).send({ message });
    }
  });

  app.put('/admin/employees/:id', { preHandler: [ensureAdmin] }, async (request, reply) => {
    try {
      const params = z.object({ id: z.string().min(1) }).parse(request.params);
      const body = employeeUpdateSchema.parse(request.body);

      const current = await prisma.employee.findFirst({
        where: { id: params.id, companyId: request.auth!.companyId }
      });

      if (!current) {
        return reply.status(404).send({ message: 'Funcionário não encontrado.' });
      }

      const nextEmployeeCode = body.employeeCode ? body.employeeCode.replace(/\D/g, '') : current.employeeCode;
      if (nextEmployeeCode.length < 4) {
        return reply.status(400).send({ message: 'A matrícula precisa ter no mínimo 4 dígitos.' });
      }

      if (nextEmployeeCode !== current.employeeCode) {
        const duplicated = await prisma.employee.findFirst({
          where: {
            companyId: request.auth!.companyId,
            employeeCode: nextEmployeeCode,
            NOT: { id: current.id }
          }
        });
        if (duplicated) {
          return reply.status(400).send({ message: 'Já existe um funcionário com essa matrícula.' });
        }
      }

      const data: Record<string, unknown> = {
        name: body.name ?? current.name,
        employeeCode: nextEmployeeCode,
        role: body.role ?? current.role,
        department: body.department === '' ? null : body.department ?? current.department,
        status: body.status ?? current.status
      };

      const desiredPin = body.pin?.replace(/\D/g, '');
      if (desiredPin || body.employeeCode) {
        data.pinHash = await hashSecret(desiredPin || nextEmployeeCode);
      }

      const updated = await prisma.employee.update({
        where: { id: current.id },
        data
      });

      await prisma.auditLog.create({
        data: {
          actorType: 'admin',
          actorId: request.auth!.sub,
          action: 'EMPLOYEE_UPDATED',
          targetType: 'Employee',
          targetId: updated.id,
          detailsJson: {
            employeeCode: updated.employeeCode,
            status: updated.status,
            pinMode: desiredPin ? 'custom' : 'employeeCode'
          }
        }
      });

      return reply.send(updated);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Não foi possível atualizar o funcionário.';
      return reply.status(400).send({ message });
    }
  });

  app.get('/admin/employees/:id/shifts', { preHandler: [ensureAdmin] }, async (request, reply) => {
    const params = z.object({ id: z.string().min(1) }).parse(request.params);

    const employee = await prisma.employee.findFirst({
      where: { id: params.id, companyId: request.auth!.companyId },
      include: {
        shifts: { orderBy: { weekday: 'asc' } }
      }
    });

    if (!employee) {
      return reply.status(404).send({ message: 'Funcionário não encontrado.' });
    }

    return reply.send({ employeeId: employee.id, shifts: employee.shifts });
  });

  app.put('/admin/employees/:id/shifts', { preHandler: [ensureAdmin] }, async (request, reply) => {
    try {
      const params = z.object({ id: z.string().min(1) }).parse(request.params);
      const body = shiftsSchema.parse(request.body);

      const employee = await prisma.employee.findFirst({
        where: { id: params.id, companyId: request.auth!.companyId }
      });

      if (!employee) {
        return reply.status(404).send({ message: 'Funcionário não encontrado.' });
      }

      await prisma.workShift.deleteMany({
        where: { employeeId: employee.id }
      });

      if (body.shifts.length) {
        await prisma.workShift.createMany({
          data: body.shifts.map((shift) => ({
            employeeId: employee.id,
            weekday: shift.weekday,
            startTime: shift.startTime,
            endTime: shift.endTime,
            breakStartTime: shift.breakStartTime || null,
            breakEndTime: shift.breakEndTime || null,
            lateToleranceMinutes: shift.lateToleranceMinutes ?? 10
          }))
        });
      }

      await prisma.auditLog.create({
        data: {
          actorType: 'admin',
          actorId: request.auth!.sub,
          action: 'EMPLOYEE_SHIFTS_UPDATED',
          targetType: 'Employee',
          targetId: employee.id,
          detailsJson: { shiftCount: body.shifts.length }
        }
      });

      const shifts = await prisma.workShift.findMany({
        where: { employeeId: employee.id },
        orderBy: { weekday: 'asc' }
      });

      return reply.send({ employeeId: employee.id, shifts });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Não foi possível salvar a escala.';
      return reply.status(400).send({ message });
    }
  });
  app.get('/admin/devices/pending', { preHandler: [ensureAdmin] }, async (request, reply) => {
    const devices = await prisma.employeeDevice.findMany({
      where: {
        authorized: false,
        employee: { companyId: request.auth!.companyId }
      },
      include: {
        employee: {
          select: {
            id: true,
            name: true,
            employeeCode: true,
            role: true
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    });

    const latestByEmployee = new Map<string, (typeof devices)[number]>();
    for (const device of devices) {
      if (!latestByEmployee.has(device.employee.id)) {
        latestByEmployee.set(device.employee.id, device);
      }
    }

    return reply.send(Array.from(latestByEmployee.values()));
  });

  app.patch('/admin/devices/:id/authorize', { preHandler: [ensureAdmin] }, async (request, reply) => {
    try {
      const params = z.object({ id: z.string().min(1) }).parse(request.params);

      const current = await prisma.employeeDevice.findFirst({
        where: {
          id: params.id,
          employee: { companyId: request.auth!.companyId }
        }
      });

      if (!current) {
        return reply.status(404).send({ message: 'Dispositivo não encontrado.' });
      }

      const updated = await prisma.employeeDevice.update({
        where: { id: current.id },
        data: { authorized: true }
      });

      await prisma.employeeDevice.deleteMany({
        where: {
          employeeId: current.employeeId,
          authorized: false,
          NOT: { id: current.id }
        }
      });

      await prisma.auditLog.create({
        data: {
          actorType: 'admin',
          actorId: request.auth!.sub,
          action: 'DEVICE_AUTHORIZED',
          targetType: 'EmployeeDevice',
          targetId: updated.id,
          detailsJson: { authorized: true }
        }
      });

      return reply.send(updated);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Não foi possível autorizar o dispositivo.';
      return reply.status(400).send({ message });
    }
  });

  app.delete('/admin/devices/:id/reject', { preHandler: [ensureAdmin] }, async (request, reply) => {
    try {
      const params = z.object({ id: z.string().min(1) }).parse(request.params);

      const current = await prisma.employeeDevice.findFirst({
        where: {
          id: params.id,
          employee: { companyId: request.auth!.companyId },
          authorized: false
        }
      });

      if (!current) {
        return reply.status(404).send({ message: 'Dispositivo pendente não encontrado.' });
      }

      await prisma.employeeDevice.delete({
        where: { id: current.id }
      });

      await prisma.auditLog.create({
        data: {
          actorType: 'admin',
          actorId: request.auth!.sub,
          action: 'DEVICE_REJECTED',
          targetType: 'EmployeeDevice',
          targetId: current.id,
          detailsJson: { authorized: false, rejected: true }
        }
      });

      return reply.send({ success: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Não foi possível recusar o dispositivo.';
      return reply.status(400).send({ message });
    }
  });
}
