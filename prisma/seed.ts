import 'dotenv/config';

import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client';
import { hashSecret } from '../src/shared/utils/hash';

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error('DATABASE_URL não configurada');
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString })
});

async function main() {
  const company = await prisma.company.upsert({
    where: { id: 'new-point-company-seed' },
    update: {},
    create: {
      id: 'new-point-company-seed',
      name: 'New Point LTDA'
    }
  });

  await prisma.adminUser.upsert({
    where: { email: 'admin@newpoint.local' },
    update: {},
    create: {
      companyId: company.id,
      name: 'Administrador',
      email: 'admin@newpoint.local',
      passwordHash: await hashSecret('123456'),
      role: 'ADMIN'
    }
  });

  const employee = await prisma.employee.upsert({
    where: {
      companyId_employeeCode: {
        companyId: company.id,
        employeeCode: '1001'
      }
    },
    update: {},
    create: {
      companyId: company.id,
      name: 'Nycolas Gabriel',
      employeeCode: '1001',
      pinHash: await hashSecret('1234'),
      role: 'Operador',
      department: 'Operações'
    }
  });

  const location = await prisma.workLocation.upsert({
    where: { id: 'new-point-location-seed' },
    update: {},
    create: {
      id: 'new-point-location-seed',
      companyId: company.id,
      name: 'Sede Principal',
      latitude: '-23.5505200',
      longitude: '-46.6333080',
      radiusMeters: 250
    }
  });

  await prisma.employeeLocationRule.upsert({
    where: {
      employeeId_locationId: {
        employeeId: employee.id,
        locationId: location.id
      }
    },
    update: {},
    create: {
      employeeId: employee.id,
      locationId: location.id
    }
  });

  const weekdays = [1, 2, 3, 4, 5];
  for (const weekday of weekdays) {
    await prisma.workShift.upsert({
      where: {
        id: `shift-${employee.id}-${weekday}`
      },
      update: {},
      create: {
        id: `shift-${employee.id}-${weekday}`,
        employeeId: employee.id,
        weekday,
        startTime: '08:00',
        breakStartTime: '12:00',
        breakEndTime: '13:00',
        endTime: '18:00',
        lateToleranceMinutes: 10
      }
    });
  }

  console.log('Seed concluído com sucesso.');
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
