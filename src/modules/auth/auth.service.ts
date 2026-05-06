import { compareSecret } from '../../shared/utils/hash';
import { signAccessToken } from '../../shared/utils/jwt';
import { prisma } from '../../shared/lib/prisma';

type EmployeeLoginInput = {
  employeeCode: string;
  pin: string;
  deviceId: string;
  deviceName: string;
  platform: string;
};

type AdminLoginInput = {
  email: string;
  password: string;
};

export async function loginEmployee(input: EmployeeLoginInput) {
  const employee = await prisma.employee.findFirst({
    where: {
      employeeCode: input.employeeCode
    },
    include: {
      company: true,
      devices: true
    }
  });

  if (!employee) {
    throw new Error('Funcionário não encontrado.');
  }

  if (employee.status !== 'ACTIVE') {
    throw new Error('Funcionário sem acesso ativo.');
  }

  const pinIsValid = await compareSecret(input.pin, employee.pinHash);

  if (!pinIsValid) {
    throw new Error('PIN inválido.');
  }

  const existingDevice = employee.devices.find((device) => device.deviceId === input.deviceId);
  const hasAuthorizedDevice = employee.devices.some((device) => device.authorized);

  let authorized = false;

  if (existingDevice) {
    authorized = existingDevice.authorized;

    await prisma.employeeDevice.update({
      where: {
        id: existingDevice.id
      },
      data: {
        deviceName: input.deviceName,
        platform: input.platform,
        lastLoginAt: new Date()
      }
    });
  } else {
    authorized = !hasAuthorizedDevice;

    await prisma.employeeDevice.create({
      data: {
        employeeId: employee.id,
        deviceId: input.deviceId,
        deviceName: input.deviceName,
        platform: input.platform,
        authorized,
        lastLoginAt: new Date()
      }
    });
  }

  const token = signAccessToken({
    sub: employee.id,
    companyId: employee.companyId,
    type: 'employee',
    role: employee.role
  });

  return {
    token,
    employee: {
      id: employee.id,
      name: employee.name,
      employeeCode: employee.employeeCode,
      role: employee.role,
      companyId: employee.companyId,
      companyName: employee.company.name,
      status: employee.status
    },
    device: {
      deviceId: input.deviceId,
      authorized
    }
  };
}

export async function loginAdmin(input: AdminLoginInput) {
  const admin = await prisma.adminUser.findUnique({
    where: {
      email: input.email
    }
  });

  if (!admin) {
    throw new Error('Usuário admin não encontrado.');
  }

  const passwordIsValid = await compareSecret(input.password, admin.passwordHash);

  if (!passwordIsValid) {
    throw new Error('Senha inválida.');
  }

  const token = signAccessToken({
    sub: admin.id,
    companyId: admin.companyId,
    type: 'admin',
    role: admin.role
  });

  return {
    token,
    admin: {
      id: admin.id,
      name: admin.name,
      email: admin.email,
      role: admin.role,
      companyId: admin.companyId
    }
  };
}

export async function getEmployeeProfile(employeeId: string) {
  return prisma.employee.findUnique({
    where: {
      id: employeeId
    },
    select: {
      id: true,
      name: true,
      employeeCode: true,
      role: true,
      department: true,
      companyId: true,
      status: true,
      company: {
        select: {
          name: true
        }
      },
      devices: {
        orderBy: {
          createdAt: 'desc'
        },
        select: {
          id: true,
          deviceId: true,
          deviceName: true,
          platform: true,
          authorized: true,
          lastLoginAt: true
        }
      }
    }
  });
}
