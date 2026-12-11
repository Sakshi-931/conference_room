import { AvailabilityResult, Meeting } from '../models/meeting.model';

export const IST_TIMEZONE = 'Asia/Kolkata';
export const IST_OFFSET = '+05:30';

function normalizeClockForIso(timeStr: string): string {
  const parts = timeStr.trim().split(':');
  const hh = (parts[0] ?? '00').padStart(2, '0');
  const mm = (parts[1] ?? '00').padStart(2, '0');
  const ss = (parts[2] ?? '00').padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

/**
 * Combines a YYYY-MM-DD date and HH:MM(:SS) time into an explicit offset ISO-8601 string.
 */
export function toIstIsoString(
  dateStr: string,
  timeStr: string,
  offset = IST_OFFSET
): string {
  if (!dateStr || !timeStr) {
    return '';
  }
  return `${dateStr.trim()}T${normalizeClockForIso(timeStr)}${offset}`;
}

/**
 * Formats an ISO timestamp as YYYY-MM-DD in the configured timezone.
 */
export function formatIstDateKey(
  isoStr: string,
  timezone = IST_TIMEZONE
): string {
  if (!isoStr) return '';
  const date = new Date(isoStr);
  if (Number.isNaN(date.getTime())) return '';

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const year = parts.find((p) => p.type === 'year')?.value ?? '';
  const month = parts.find((p) => p.type === 'month')?.value ?? '';
  const day = parts.find((p) => p.type === 'day')?.value ?? '';
  return `${year}-${month}-${day}`;
}

/**
 * Formats an ISO timestamp as 24-hour HH:MM in the configured timezone.
 */
export function formatIstTime24(
  isoStr: string,
  timezone = IST_TIMEZONE
): string {
  if (!isoStr) return '';
  const date = new Date(isoStr);
  if (Number.isNaN(date.getTime())) return '';

  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const hour = parts.find((p) => p.type === 'hour')?.value ?? '00';
  const minute = parts.find((p) => p.type === 'minute')?.value ?? '00';
  return `${hour}:${minute}`;
}

/**
 * Formats an ISO timestamp as 12-hour hh:mm AM/PM in the configured timezone.
 */
export function formatIstTime12(
  isoStr: string,
  timezone = IST_TIMEZONE
): string {
  if (!isoStr) return '';
  const date = new Date(isoStr);
  if (Number.isNaN(date.getTime())) return '';

  return date.toLocaleTimeString('en-IN', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

/**
 * Validates that fromTime and toTime are valid dates and toTime > fromTime.
 */
export function isValidTimeRange(fromTime: string, toTime: string): boolean {
  if (!fromTime || !toTime) {
    return false;
  }
  const start = new Date(fromTime).getTime();
  const end = new Date(toTime).getTime();
  if (Number.isNaN(start) || Number.isNaN(end)) {
    return false;
  }
  return end > start;
}

/**
 * Validates that both timestamps are valid (toTime > fromTime) and fall on
 * the same calendar date in the configured timezone.
 */
export function isSameCalendarDayIst(
  fromTime: string,
  toTime: string,
  timezone = IST_TIMEZONE
): boolean {
  if (!isValidTimeRange(fromTime, toTime)) {
    return false;
  }

  const fromDateKey = formatIstDateKey(fromTime, timezone);
  const toDateKey = formatIstDateKey(toTime, timezone);
  return Boolean(fromDateKey) && fromDateKey === toDateKey;
}

/**
 * Determines whether a room is available against CONFIRMED meetings.
 *
 * Availability rule:
 * Two time windows [start1, end1) and [start2, end2) overlap if and only if:
 * newStart < existingEnd AND newEnd > existingStart
 *
 * Exceptions:
 * - CANCELLED, REJECTED, and PENDING requests do not hard-lock room availability.
 * - Different rooms do not conflict.
 * - The meeting currently being edited is excluded from collision checks.
 */
export function checkMeetingAvailability(
  roomId: string,
  newStartStr: string,
  newEndStr: string,
  meetings: readonly Meeting[],
  editingMeetingId?: string
): AvailabilityResult {
  if (!isValidTimeRange(newStartStr, newEndStr)) {
    return {
      status: 'UNAVAILABLE',
    };
  }

  const newStart = new Date(newStartStr).getTime();
  const newEnd = new Date(newEndStr).getTime();

  for (const meeting of meetings) {
    if (editingMeetingId && meeting.id === editingMeetingId) {
      continue;
    }

    if (meeting.roomId !== roomId) {
      continue;
    }

    if (meeting.status !== 'CONFIRMED') {
      continue;
    }

    const existingStart = new Date(meeting.fromTime).getTime();
    const existingEnd = new Date(meeting.toTime).getTime();

    if (newStart < existingEnd && newEnd > existingStart) {
      return {
        status: 'UNAVAILABLE',
        conflictingMeeting: meeting,
      };
    }
  }

  return {
    status: 'AVAILABLE',
  };
}

/**
 * Finds competing PENDING requests in the same room and time window
 * so employees and Super Admins have visibility before creating or approving.
 */
export function findPendingOverlaps(
  roomId: string,
  newStartStr: string,
  newEndStr: string,
  meetings: readonly Meeting[],
  editingMeetingId?: string
): Meeting[] {
  if (!isValidTimeRange(newStartStr, newEndStr)) {
    return [];
  }

  const newStart = new Date(newStartStr).getTime();
  const newEnd = new Date(newEndStr).getTime();

  return meetings.filter((meeting) => {
    if (editingMeetingId && meeting.id === editingMeetingId) {
      return false;
    }
    if (meeting.roomId !== roomId || meeting.status !== 'PENDING') {
      return false;
    }
    const existingStart = new Date(meeting.fromTime).getTime();
    const existingEnd = new Date(meeting.toTime).getTime();
    return newStart < existingEnd && newEnd > existingStart;
  });
}
