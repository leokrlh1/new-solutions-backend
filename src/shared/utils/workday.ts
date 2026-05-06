import dayjs from 'dayjs';
import timezonePlugin from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';

import type { RecordType } from '../../generated/prisma/enums';
import type { TimeRecordModel } from '../../generated/prisma/models';
import { env } from '../lib/env';

dayjs.extend(utc);
dayjs.extend(timezonePlugin);

export function getDayRange(date = new Date()) {
  const base = dayjs(date).tz(env.APP_TIMEZONE);
  return {
    start: base.startOf('day').toDate(),
    end: base.endOf('day').toDate()
  };
}

export function getNextAllowedRecord(types: RecordType[]): Array<RecordType> {
  if (types.length === 0) return ['CLOCK_IN'];

  const last = types[types.length - 1];

  if (last === 'CLOCK_IN') return ['BREAK_START', 'CLOCK_OUT'];
  if (last === 'BREAK_START') return ['BREAK_END'];
  if (last === 'BREAK_END') return ['CLOCK_OUT'];
  if (last === 'CLOCK_OUT') return [];

  return [];
}

export function calculateWorkedTimeMs(records: Array<Pick<TimeRecordModel, 'type' | 'recordedAtServer'>>) {
  if (records.length === 0) return 0;

  let total = 0;
  let openStart: Date | null = null;

  for (const record of records) {
    if (record.type === 'CLOCK_IN' || record.type === 'BREAK_END') {
      openStart = record.recordedAtServer;
    }

    if ((record.type === 'BREAK_START' || record.type === 'CLOCK_OUT') && openStart) {
      total += new Date(record.recordedAtServer).getTime() - new Date(openStart).getTime();
      openStart = null;
    }
  }

  if (openStart) {
    total += Date.now() - new Date(openStart).getTime();
  }

  return Math.max(0, total);
}

export function formatDuration(ms: number) {
  const totalMinutes = Math.floor(ms / 1000 / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  return `${String(hours).padStart(2, '0')}h${String(minutes).padStart(2, '0')}`;
}

export function getCurrentWorkStatus(types: RecordType[]) {
  if (types.length === 0) return 'NOT_STARTED';

  const last = types[types.length - 1];

  if (last === 'CLOCK_IN' || last === 'BREAK_END') return 'WORKING';
  if (last === 'BREAK_START') return 'ON_BREAK';
  if (last === 'CLOCK_OUT') return 'FINISHED';

  return 'UNKNOWN';
}
