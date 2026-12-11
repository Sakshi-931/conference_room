import { Meeting } from '../models/meeting.model';
import {
  checkMeetingAvailability,
  findPendingOverlaps,
  formatIstDateKey,
  formatIstTime24,
  isSameCalendarDayIst,
  isValidTimeRange,
  toIstIsoString,
} from './availability.util';

describe('Availability Logic, Overlap Detection & Calendar Day Time Windows', () => {
  const existingMeetingA: Meeting = {
    id: 'm-1',
    roomId: 'room-a',
    projectName: 'Angular Training',
    fromTime: '2026-11-20T10:00:00+05:30',
    toTime: '2026-11-20T11:00:00+05:30',
    description: 'Existing booking in Room A',
    leadName: 'Sakshi',
    status: 'CONFIRMED',
    createdAt: '2026-11-19T00:00:00Z',
    updatedAt: '2026-11-19T00:00:00Z',
  };

  const meetingsList: Meeting[] = [existingMeetingA];

  describe('Overlap Detection Cases', () => {
    it('Case 1: Should detect CONFLICT when new meeting partially overlaps end of existing CONFIRMED meeting', () => {
      const result = checkMeetingAvailability(
        'room-a',
        '2026-11-20T10:30:00+05:30',
        '2026-11-20T11:30:00+05:30',
        meetingsList
      );

      expect(result.status).toBe('UNAVAILABLE');
      expect(result.conflictingMeeting?.id).toBe('m-1');
    });

    it('Case 2: Should be AVAILABLE when new meeting is adjacent (immediately after)', () => {
      const result = checkMeetingAvailability(
        'room-a',
        '2026-11-20T11:00:00+05:30',
        '2026-11-20T12:00:00+05:30',
        meetingsList
      );

      expect(result.status).toBe('AVAILABLE');
      expect(result.conflictingMeeting).toBeUndefined();
    });

    it('Case 3: Should be AVAILABLE when overlapping time is booked in a different room', () => {
      const result = checkMeetingAvailability(
        'room-b',
        '2026-11-20T10:30:00+05:30',
        '2026-11-20T11:30:00+05:30',
        meetingsList
      );

      expect(result.status).toBe('AVAILABLE');
    });

    it('Case 4: Should be AVAILABLE when existing meeting is CANCELLED or REJECTED', () => {
      const cancelled: Meeting = { ...existingMeetingA, status: 'CANCELLED' };
      const rejected: Meeting = { ...existingMeetingA, id: 'm-2', status: 'REJECTED' };

      const result = checkMeetingAvailability(
        'room-a',
        '2026-11-20T10:30:00+05:30',
        '2026-11-20T11:30:00+05:30',
        [cancelled, rejected]
      );

      expect(result.status).toBe('AVAILABLE');
    });

    it('Case 5: Should be AVAILABLE when editing the same meeting with unchanged time', () => {
      const result = checkMeetingAvailability(
        'room-a',
        '2026-11-20T10:00:00+05:30',
        '2026-11-20T11:00:00+05:30',
        meetingsList,
        'm-1'
      );

      expect(result.status).toBe('AVAILABLE');
    });

    it('Case 6: Should detect CONFLICT when new meeting partially overlaps start of existing meeting', () => {
      const result = checkMeetingAvailability(
        'room-a',
        '2026-11-20T09:00:00+05:30',
        '2026-11-20T10:30:00+05:30',
        meetingsList
      );

      expect(result.status).toBe('UNAVAILABLE');
      expect(result.conflictingMeeting?.id).toBe('m-1');
    });

    it('Case 7: Should detect PENDING overlaps via findPendingOverlaps without hard-locking room', () => {
      const pendingMeeting: Meeting = { ...existingMeetingA, id: 'm-p1', status: 'PENDING' };
      const avail = checkMeetingAvailability(
        'room-a',
        '2026-11-20T10:15:00+05:30',
        '2026-11-20T10:45:00+05:30',
        [pendingMeeting]
      );
      expect(avail.status).toBe('AVAILABLE');

      const pendingOverlaps = findPendingOverlaps(
        'room-a',
        '2026-11-20T10:15:00+05:30',
        '2026-11-20T10:45:00+05:30',
        [pendingMeeting]
      );
      expect(pendingOverlaps.length).toBe(1);
    });
  });

  describe('Same Calendar Day Validation (No Office Hours Cap)', () => {
    it('should convert local date & clock to explicit +05:30 IST ISO string', () => {
      expect(toIstIsoString('2026-12-06', '09:30')).toBe(
        '2026-12-06T09:30:00+05:30'
      );
    });

    it('should convert UTC timestamps back to IST date key and 24-hour clock accurately', () => {
      // 2026-12-06T03:30:00Z === 2026-12-06 09:00 AM IST
      expect(formatIstDateKey('2026-12-06T03:30:00Z')).toBe('2026-12-06');
      expect(formatIstTime24('2026-12-06T03:30:00Z')).toBe('09:00');
    });

    it('should accept bookings at any time on the same calendar day including after 05:00 PM', () => {
      expect(
        isSameCalendarDayIst(
          '2026-12-06T06:30:00+05:30',
          '2026-12-06T08:00:00+05:30'
        )
      ).toBe(true);
      expect(
        isSameCalendarDayIst(
          '2026-12-06T17:30:00+05:30',
          '2026-12-06T22:45:00+05:30'
        )
      ).toBe(true);
    });

    it('should reject cross-calendar-day bookings or invalid time ranges', () => {
      expect(
        isSameCalendarDayIst(
          '2026-12-06T22:00:00+05:30',
          '2026-12-07T01:00:00+05:30'
        )
      ).toBe(false);
    });

    it('should reject invalid time range where toTime <= fromTime', () => {
      expect(
        isValidTimeRange('2026-11-20T10:00:00+05:30', '2026-11-20T09:00:00+05:30')
      ).toBe(false);
      expect(
        isValidTimeRange('2026-11-20T10:00:00+05:30', '2026-11-20T10:00:00+05:30')
      ).toBe(false);
    });
  });
});
