import type { RecordStatus, RecordType } from '../../generated/prisma/enums';
import { prisma } from '../../shared/lib/prisma';
import { getNearestAllowedLocation } from '../../shared/utils/geofence';
import {
  calculateWorkedTimeMs,
  formatDuration,
  getCurrentWorkStatus,
  getDayRange,
  getNextAllowedRecord
} from '../../shared/utils/workday';

type CreateTimeRecordInput = {
  employeeId: string;
  type: RecordType;
  latitude: number;
  longitude: number;
  deviceId: string;
  notes?: string;
  recordedAtDevice?: Date;
};

type MonthSheetRow = {
  dateKey: string;
  dateLabel: string;
  weekdayLabel: string;
  entry: string;
  breakStart: string;
  breakEnd: string;
  exit: string;
  workedMinutes: number;
  extraMinutes: number;
  absent: boolean;
};

const weekdayLabels = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];

function pad(value: number) {
  return String(value).padStart(2, '0');
}

function formatDateLabel(date: Date) {
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
}

function formatTimeLabel(date?: Date | null) {
  if (!date) return '--';
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}


function formatLocalDateKey(date: Date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}


function parseTimeToDate(baseDate: Date, time?: string | null) {
  if (!time) return null;
  const [hour, minute] = time.split(':').map((value) => Number(value));
  if (Number.isNaN(hour) || Number.isNaN(minute)) return null;
  const next = new Date(baseDate);
  next.setHours(hour, minute, 0, 0);
  return next;
}

function isOvernightShift(startTime?: string | null, endTime?: string | null) {
  if (!startTime || !endTime) return false;
  return endTime <= startTime;
}

function parseTimeToShiftDate(baseDate: Date, time?: string | null, shiftStartTime?: string | null) {
  const next = parseTimeToDate(baseDate, time);
  if (!next) return null;
  if (shiftStartTime && time && time < shiftStartTime) {
    next.setDate(next.getDate() + 1);
  }
  return next;
}

function getAnchorDateKeyForRecord(recordedAt: Date, shiftStartTime?: string | null, previousDayOvernight?: boolean) {
  const localKey = formatLocalDateKey(recordedAt);
  if (!shiftStartTime || !previousDayOvernight) return localKey;

  const timeLabel = formatTimeLabel(recordedAt);
  if (timeLabel !== '--' && timeLabel < shiftStartTime) {
    const previousDate = new Date(recordedAt);
    previousDate.setDate(previousDate.getDate() - 1);
    return formatLocalDateKey(previousDate);
  }

  return localKey;
}


function buildAnchoredRecordsByDay(records: Array<{ recordedAtServer: Date; type: RecordType }>, shifts: Array<{ weekday: number; startTime: string; endTime: string }>) {
  const shiftByWeekday = new Map(shifts.map((item) => [item.weekday, item]));
  const grouped = new Map<string, Array<(typeof records)[number]>>();

  for (const record of records) {
    const recordDate = new Date(record.recordedAtServer);
    const previousDate = new Date(recordDate);
    previousDate.setDate(previousDate.getDate() - 1);
    const previousShift = shiftByWeekday.get(previousDate.getDay());
    const key = getAnchorDateKeyForRecord(
      record.recordedAtServer,
      previousShift?.startTime,
      isOvernightShift(previousShift?.startTime, previousShift?.endTime),
    );
    const list = grouped.get(key) ?? [];
    list.push(record);
    grouped.set(key, list);
  }

  return grouped;
}


function sameCalendarDay(first: Date, second: Date) {
  return (
    first.getFullYear() === second.getFullYear()
    && first.getMonth() === second.getMonth()
    && first.getDate() === second.getDate()
  );
}

function minutesBetween(start: Date | null, end: Date | null) {
  if (!start || !end || end <= start) return 0;
  return Math.round((end.getTime() - start.getTime()) / 60000);
}

async function getAuthorizedDevice(employeeId: string, deviceId: string) {
  return prisma.employeeDevice.findUnique({
    where: {
      employeeId_deviceId: {
        employeeId,
        deviceId
      }
    }
  });
}

async function createAutomaticBreakRecord(params: {
  employeeId: string;
  type: RecordType;
  at: Date;
  fallbackRecord?: {
    latitude: unknown;
    longitude: unknown;
    withinAllowedArea: boolean;
    distanceMeters: number | null;
    deviceId: string;
  } | null;
  note: string;
}) {
  const fallbackLat = params.fallbackRecord?.latitude ? Number(params.fallbackRecord.latitude) : 0;
  const fallbackLng = params.fallbackRecord?.longitude ? Number(params.fallbackRecord.longitude) : 0;

  await prisma.timeRecord.create({
    data: {
      employeeId: params.employeeId,
      type: params.type,
      status: 'MANUAL',
      recordedAtServer: params.at,
      recordedAtDevice: params.at,
      latitude: fallbackLat.toFixed(7),
      longitude: fallbackLng.toFixed(7),
      withinAllowedArea: params.fallbackRecord?.withinAllowedArea ?? false,
      distanceMeters: params.fallbackRecord?.distanceMeters ?? null,
      deviceId: params.fallbackRecord?.deviceId ?? 'AUTO_SHIFT',
      notes: params.note
    }
  });
}

export async function syncAutomaticBreakRecords(employeeId: string, baseDate = new Date()) {
  const { start, end } = getDayRange(baseDate);
  const fetchEnd = new Date(end);
  fetchEnd.setDate(fetchEnd.getDate() + 1);

  const employee = await prisma.employee.findUnique({
    where: { id: employeeId },
    include: {
      shifts: {
        where: { weekday: baseDate.getDay() }
      },
      records: {
        where: {
          recordedAtServer: {
            gte: start,
            lte: fetchEnd
          }
        },
        orderBy: {
          recordedAtServer: 'asc'
        }
      }
    }
  });

  if (!employee || !employee.shifts.length || !employee.records.length) {
    return;
  }

  const now = new Date();
  if (!sameCalendarDay(now, baseDate)) {
    return;
  }

  const shift = employee.shifts[0];
  let records = [...employee.records];
  const typeList = () => records.map((item) => item.type);
  const fallbackRecord = () => records[records.length - 1] ?? null;

  const breakStartAt = parseTimeToShiftDate(baseDate, shift.breakStartTime, shift.startTime);
  if (
    breakStartAt
    && now >= breakStartAt
    && typeList().includes('CLOCK_IN')
    && !typeList().includes('BREAK_START')
    && !typeList().includes('CLOCK_OUT')
  ) {
    await createAutomaticBreakRecord({
      employeeId,
      type: 'BREAK_START',
      at: breakStartAt,
      fallbackRecord: fallbackRecord(),
      note: 'Intervalo automático pela escala'
    });

    records = await prisma.timeRecord.findMany({
      where: {
        employeeId,
        recordedAtServer: { gte: start, lte: fetchEnd }
      },
      orderBy: { recordedAtServer: 'asc' }
    });
  }

  const breakEndAt = parseTimeToShiftDate(baseDate, shift.breakEndTime, shift.startTime);
  if (
    breakEndAt
    && now >= breakEndAt
    && typeList().includes('BREAK_START')
    && !typeList().includes('BREAK_END')
    && !typeList().includes('CLOCK_OUT')
  ) {
    await createAutomaticBreakRecord({
      employeeId,
      type: 'BREAK_END',
      at: breakEndAt,
      fallbackRecord: fallbackRecord(),
      note: 'Retorno automático pela escala'
    });
  }
}

export async function getTodaySummary(employeeId: string) {
  await syncAutomaticBreakRecords(employeeId);

  const now = new Date();
  const currentDay = getDayRange(now);
  const previousDay = getDayRange(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  const fetchEnd = new Date(currentDay.end);
  fetchEnd.setDate(fetchEnd.getDate() + 1);

  const employee = await prisma.employee.findUnique({
    where: { id: employeeId },
    include: {
      shifts: true,
      records: {
        where: {
          recordedAtServer: {
            gte: previousDay.start,
            lte: fetchEnd
          }
        },
        orderBy: {
          recordedAtServer: 'asc'
        }
      }
    }
  });

  if (!employee) {
    throw new Error('Funcionário não encontrado.');
  }

  const grouped = buildAnchoredRecordsByDay(employee.records, employee.shifts.map((item) => ({
    weekday: item.weekday,
    startTime: item.startTime,
    endTime: item.endTime
  })));

  const currentKey = formatLocalDateKey(now);
  const previousDate = new Date(now);
  previousDate.setDate(previousDate.getDate() - 1);
  const previousKey = formatLocalDateKey(previousDate);

  const currentRecords = [...(grouped.get(currentKey) ?? [])].sort((a, b) => a.recordedAtServer.getTime() - b.recordedAtServer.getTime());
  const previousRecords = [...(grouped.get(previousKey) ?? [])].sort((a, b) => a.recordedAtServer.getTime() - b.recordedAtServer.getTime());

  let activeRecords = currentRecords;
  if (!currentRecords.length && previousRecords.length) {
    activeRecords = previousRecords;
  }

  const recordTypes = activeRecords.map((record) => record.type);
  const nextAllowedTypes = getNextAllowedRecord(recordTypes);
  const workedMs = calculateWorkedTimeMs(activeRecords);

  return {
    employee: {
      id: employee.id,
      name: employee.name,
      employeeCode: employee.employeeCode,
      role: employee.role
    },
    currentStatus: getCurrentWorkStatus(recordTypes),
    nextAllowedTypes,
    workedTime: {
      milliseconds: workedMs,
      formatted: formatDuration(workedMs)
    },
    records: activeRecords
  };
}

export async function createTimeRecord(input: CreateTimeRecordInput) {
  const device = await getAuthorizedDevice(input.employeeId, input.deviceId);

  if (!device) {
    throw new Error('Dispositivo não encontrado para o funcionário.');
  }

  if (!device.authorized) {
    throw new Error('Dispositivo ainda não autorizado pelo admin.');
  }

  await syncAutomaticBreakRecords(input.employeeId);
  const today = await getTodaySummary(input.employeeId);

  if (!today.nextAllowedTypes.includes(input.type)) {
    throw new Error(`Tipo de registro inválido para o momento atual. Permitidos: ${today.nextAllowedTypes.join(', ') || 'nenhum'}`);
  }

  const locationRules = await prisma.employeeLocationRule.findMany({
    where: {
      employeeId: input.employeeId
    },
    include: {
      location: true
    }
  });

  const nearestLocation = getNearestAllowedLocation({
    current: {
      latitude: input.latitude,
      longitude: input.longitude
    },
    allowed: locationRules
      .filter((rule) => rule.location.active)
      .map((rule) => ({
        id: rule.location.id,
        name: rule.location.name,
        latitude: Number(rule.location.latitude),
        longitude: Number(rule.location.longitude),
        radiusMeters: rule.location.radiusMeters
      }))
  });

  const withinAllowedArea = nearestLocation?.withinAllowedArea ?? false;
  const status: RecordStatus = withinAllowedArea ? 'CONFIRMED' : 'PENDING';

  const record = await prisma.timeRecord.create({
    data: {
      employeeId: input.employeeId,
      type: input.type,
      status,
      recordedAtServer: new Date(),
      recordedAtDevice: input.recordedAtDevice,
      latitude: input.latitude.toFixed(7),
      longitude: input.longitude.toFixed(7),
      withinAllowedArea,
      distanceMeters: nearestLocation?.distanceMeters,
      deviceId: input.deviceId,
      notes: input.notes
    }
  });

  return {
    record,
    geo: nearestLocation
      ? {
          locationId: nearestLocation.id,
          locationName: nearestLocation.name,
          distanceMeters: nearestLocation.distanceMeters,
          withinAllowedArea: nearestLocation.withinAllowedArea
        }
      : null
  };
}

export async function listEmployeeRecords(employeeId: string, start?: string, end?: string) {
  const where: Record<string, unknown> = {
    employeeId
  };

  if (start || end) {
    where.recordedAtServer = {};
    if (start) (where.recordedAtServer as Record<string, unknown>).gte = new Date(start);
    if (end) (where.recordedAtServer as Record<string, unknown>).lte = new Date(end);
  }

  if (!start || !end || sameCalendarDay(new Date(start), new Date()) || sameCalendarDay(new Date(end), new Date())) {
    await syncAutomaticBreakRecords(employeeId);
  }

  return prisma.timeRecord.findMany({
    where,
    orderBy: {
      recordedAtServer: 'desc'
    }
  });
}

export async function listAdminRecords(filters: {
  companyId: string;
  employeeId?: string;
  status?: RecordStatus;
  start?: string;
  end?: string;
}) {
  return prisma.timeRecord.findMany({
    where: {
      employee: {
        companyId: filters.companyId
      },
      employeeId: filters.employeeId,
      status: filters.status,
      recordedAtServer:
        filters.start || filters.end
          ? {
              gte: filters.start ? new Date(filters.start) : undefined,
              lte: filters.end ? new Date(filters.end) : undefined
            }
          : undefined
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
      recordedAtServer: 'desc'
    }
  });
}



export async function upsertAdminDaySheet(input: {
  employeeId: string;
  companyId: string;
  actorId: string;
  date: string;
  entry?: string;
  breakStart?: string;
  breakEnd?: string;
  exit?: string;
  notes?: string;
}) {
  const employee = await prisma.employee.findFirst({
    where: {
      id: input.employeeId,
      companyId: input.companyId
    }
  });

  if (!employee) {
    throw new Error('Funcionário não encontrado.');
  }

  const [year, month, day] = input.date.split('-').map((value) => Number(value));
  if ([year, month, day].some((value) => Number.isNaN(value))) {
    throw new Error('Data inválida.');
  }

  const dayStart = new Date(year, month - 1, day, 0, 0, 0, 0);
  const dayEnd = new Date(year, month - 1, day + 1, 23, 59, 59, 999);

  const shift = await prisma.workShift.findFirst({
    where: {
      employeeId: employee.id,
      weekday: dayStart.getDay()
    }
  });

  await prisma.timeRecord.deleteMany({
    where: {
      employeeId: employee.id,
      recordedAtServer: {
        gte: dayStart,
        lte: dayEnd
      }
    }
  });

  const note = input.notes?.trim() || 'Ajuste manual da folha pelo admin';

  const entries: Array<{ type: RecordType; time?: string }> = [
    { type: 'CLOCK_IN', time: input.entry },
    { type: 'BREAK_START', time: input.breakStart },
    { type: 'BREAK_END', time: input.breakEnd },
    { type: 'CLOCK_OUT', time: input.exit }
  ];

  const shiftStartTime = shift?.startTime ?? undefined;

  for (const item of entries) {
    if (!item.time) continue;
    const at = parseTimeToShiftDate(dayStart, item.time, shiftStartTime);
    if (!at) continue;

    await prisma.timeRecord.create({
      data: {
        employeeId: employee.id,
        type: item.type,
        status: 'MANUAL',
        recordedAtServer: at,
        recordedAtDevice: at,
        latitude: '0.0000000',
        longitude: '0.0000000',
        withinAllowedArea: false,
        distanceMeters: null,
        deviceId: 'ADMIN_DAY_SHEET',
        notes: note
      }
    });
  }

  await prisma.auditLog.create({
    data: {
      actorType: 'admin',
      actorId: input.actorId,
      action: 'TIME_RECORD_DAY_SHEET_UPSERTED',
      targetType: 'Employee',
      targetId: employee.id,
      detailsJson: {
        date: input.date,
        entry: input.entry || null,
        breakStart: input.breakStart || null,
        breakEnd: input.breakEnd || null,
        exit: input.exit || null
      }
    }
  });

  const records = await prisma.timeRecord.findMany({
    where: {
      employeeId: employee.id,
      recordedAtServer: {
        gte: dayStart,
        lte: dayEnd
      }
    },
    orderBy: {
      recordedAtServer: 'asc'
    }
  });

  return {
    employeeId: employee.id,
    date: input.date,
    records
  };
}


export async function updateAdminTimeRecord(input: {
  recordId: string;
  actorId: string;
  companyId: string;
  type?: RecordType;
  status?: RecordStatus;
  recordedAtServer?: Date;
  notes?: string;
}) {
  const current = await prisma.timeRecord.findFirst({
    where: {
      id: input.recordId,
      employee: {
        companyId: input.companyId
      }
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
    }
  });

  if (!current) {
    throw new Error('Registro não encontrado.');
  }

  const data: Record<string, unknown> = {};
  const touchedTime = Boolean(input.recordedAtServer);
  const touchedType = Boolean(input.type);
  const touchedNotes = input.notes !== undefined;

  if (input.type) data.type = input.type;
  if (input.recordedAtServer) {
    data.recordedAtServer = input.recordedAtServer;
    data.recordedAtDevice = input.recordedAtServer;
  }
  if (input.notes !== undefined) {
    data.notes = input.notes.trim() ? input.notes.trim() : null;
  }

  if (input.status) {
    data.status = input.status;
  } else if (touchedTime || touchedType || touchedNotes) {
    data.status = 'MANUAL';
  }

  const updated = await prisma.timeRecord.update({
    where: { id: current.id },
    data,
    include: {
      employee: {
        select: {
          id: true,
          name: true,
          employeeCode: true,
          role: true
        }
      }
    }
  });

  await prisma.auditLog.create({
    data: {
      actorType: 'admin',
      actorId: input.actorId,
      action: 'TIME_RECORD_UPDATED',
      targetType: 'TimeRecord',
      targetId: updated.id,
      detailsJson: {
        type: updated.type,
        status: updated.status,
        recordedAtServer: updated.recordedAtServer,
        notes: updated.notes ?? null
      }
    }
  });

  return updated;
}


export async function updateRecordStatus(input: {
  recordId: string;
  status: RecordStatus;
  actorId: string;
}) {
  const updated = await prisma.timeRecord.update({
    where: {
      id: input.recordId
    },
    data: {
      status: input.status
    }
  });

  await prisma.auditLog.create({
    data: {
      actorType: 'admin',
      actorId: input.actorId,
      action: 'TIME_RECORD_STATUS_UPDATED',
      targetType: 'TimeRecord',
      targetId: updated.id,
      detailsJson: {
        status: input.status
      }
    }
  });

  return updated;
}

export async function buildEmployeeMonthSheet(input: {
  employeeId: string;
  month: string;
  companyId?: string;
}) {
  const [yearStr, monthStr] = input.month.split('-');
  const year = Number(yearStr);
  const monthIndex = Number(monthStr) - 1;

  if (Number.isNaN(year) || Number.isNaN(monthIndex) || monthIndex < 0 || monthIndex > 11) {
    throw new Error('Competência inválida. Use o formato YYYY-MM.');
  }

  const start = new Date(year, monthIndex, 1, 0, 0, 0, 0);
  const end = new Date(year, monthIndex + 1, 0, 23, 59, 59, 999);
  const fetchEnd = new Date(year, monthIndex + 1, 1, 23, 59, 59, 999);
  if (sameCalendarDay(new Date(), end) || (new Date().getFullYear() === year && new Date().getMonth() === monthIndex)) {
    await syncAutomaticBreakRecords(input.employeeId);
  }

  const employee = await prisma.employee.findFirst({
    where: {
      id: input.employeeId,
      companyId: input.companyId
    },
    include: {
      shifts: true,
      records: {
        where: {
          recordedAtServer: {
            gte: start,
            lte: fetchEnd
          }
        },
        orderBy: {
          recordedAtServer: 'asc'
        }
      }
    }
  });

  if (!employee) {
    throw new Error('Funcionário não encontrado.');
  }

  const recordsByDay = buildAnchoredRecordsByDay(employee.records, employee.shifts.map((item) => ({
    weekday: item.weekday,
    startTime: item.startTime,
    endTime: item.endTime
  })));

  const rows: MonthSheetRow[] = [];
  for (let day = 1; day <= end.getDate(); day += 1) {
    const current = new Date(year, monthIndex, day, 12, 0, 0, 0);
    const weekday = current.getDay();
    const shift = employee.shifts.find((item) => item.weekday === weekday);
    if (!shift) continue;

    const key = formatLocalDateKey(current);
    const dayRecords = [...(recordsByDay.get(key) ?? [])].sort((a, b) => a.recordedAtServer.getTime() - b.recordedAtServer.getTime());

    const row: MonthSheetRow = {
      dateKey: key,
      dateLabel: formatDateLabel(current),
      weekdayLabel: weekdayLabels[weekday],
      entry: '--',
      breakStart: '--',
      breakEnd: '--',
      exit: '--',
      workedMinutes: 0,
      extraMinutes: 0,
      absent: false
    };

    if (!dayRecords.length) {
      row.entry = 'FALTA';
      row.absent = true;
      rows.push(row);
      continue;
    }

    const entryRecord = dayRecords.find((item) => item.type === 'CLOCK_IN');
    const breakStartRecord = dayRecords.find((item) => item.type === 'BREAK_START');
    const breakEndRecord = dayRecords.find((item) => item.type === 'BREAK_END');
    const exitRecord = [...dayRecords].reverse().find((item) => item.type === 'CLOCK_OUT');

    row.entry = entryRecord ? formatTimeLabel(entryRecord.recordedAtServer) : '--';
    row.breakStart = breakStartRecord ? formatTimeLabel(breakStartRecord.recordedAtServer) : '--';
    row.breakEnd = breakEndRecord ? formatTimeLabel(breakEndRecord.recordedAtServer) : '--';
    row.exit = exitRecord ? formatTimeLabel(exitRecord.recordedAtServer) : '--';

    const workedMinutes = minutesBetween(entryRecord?.recordedAtServer ?? null, exitRecord?.recordedAtServer ?? null)
      - minutesBetween(breakStartRecord?.recordedAtServer ?? null, breakEndRecord?.recordedAtServer ?? null);
    row.workedMinutes = Math.max(0, workedMinutes);

    const scheduledEntry = parseTimeToDate(current, shift.startTime);
    const scheduledExit = parseTimeToShiftDate(current, shift.endTime, shift.startTime);

    const earlyMinutes = entryRecord?.recordedAtServer && scheduledEntry && entryRecord.recordedAtServer < scheduledEntry
      ? minutesBetween(entryRecord.recordedAtServer, scheduledEntry)
      : 0;
    const lateMinutes = exitRecord?.recordedAtServer && scheduledExit && exitRecord.recordedAtServer > scheduledExit
      ? minutesBetween(scheduledExit, exitRecord.recordedAtServer)
      : 0;

    row.extraMinutes = Math.max(0, earlyMinutes + lateMinutes);

    rows.push(row);
  }

  const summary = {
    workedDays: rows.filter((item) => !item.absent).length,
    monthlyMinutes: rows.reduce((total, item) => total + item.workedMinutes, 0),
    extraMinutes: rows.reduce((total, item) => total + item.extraMinutes, 0),
    absences: rows.filter((item) => item.absent).length
  };

  return {
    employee: {
      id: employee.id,
      name: employee.name,
      employeeCode: employee.employeeCode,
      role: employee.role,
      department: employee.department,
    },
    month: input.month,
    rows,
    summary
  };
}
