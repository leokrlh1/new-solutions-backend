import type { RequestStatus, RequestType } from '../../generated/prisma/enums';
import { prisma } from '../../shared/lib/prisma';

type CreateAdjustmentRequestInput = {
  employeeId: string;
  requestType: RequestType;
  referenceDate: string;
  requestedTime?: string;
  description: string;
  attachmentUrl?: string;
};

export async function createAdjustmentRequest(input: CreateAdjustmentRequestInput) {
  return prisma.adjustmentRequest.create({
    data: {
      employeeId: input.employeeId,
      requestType: input.requestType,
      referenceDate: new Date(input.referenceDate),
      requestedTime: input.requestedTime,
      description: input.description,
      attachmentUrl: input.attachmentUrl
    }
  });
}

export async function listEmployeeAdjustmentRequests(employeeId: string) {
  return prisma.adjustmentRequest.findMany({
    where: {
      employeeId
    },
    orderBy: {
      createdAt: 'desc'
    }
  });
}

export async function listAdminAdjustmentRequests(companyId: string, status?: RequestStatus) {
  return prisma.adjustmentRequest.findMany({
    where: {
      employee: {
        companyId
      },
      status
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
    orderBy: {
      createdAt: 'desc'
    }
  });
}

export async function reviewAdjustmentRequest(input: {
  requestId: string;
  status: Extract<RequestStatus, 'APPROVED' | 'REJECTED'>;
  reviewNotes?: string;
  actorId: string;
}) {
  const updated = await prisma.adjustmentRequest.update({
    where: {
      id: input.requestId
    },
    data: {
      status: input.status,
      reviewNotes: input.reviewNotes,
      reviewedBy: input.actorId,
      reviewedAt: new Date()
    }
  });

  await prisma.auditLog.create({
    data: {
      actorType: 'admin',
      actorId: input.actorId,
      action: 'ADJUSTMENT_REQUEST_REVIEWED',
      targetType: 'AdjustmentRequest',
      targetId: updated.id,
      detailsJson: {
        status: input.status,
        reviewNotes: input.reviewNotes ?? null
      }
    }
  });

  return updated;
}
