import { Meeting } from '../models/meeting.model';
import {
  canCancelMeeting,
  canDeleteMeeting,
  canEditMeeting,
} from './meeting-permissions.util';

describe('meeting-permissions.util', () => {
  const baseMeeting: Meeting = {
    id: 'm-1',
    roomId: 'room-a',
    userId: 'emp-1',
    projectName: 'Sprint Planning',
    fromTime: '2099-12-06T10:00:00+05:30',
    toTime: '2099-12-06T11:00:00+05:30',
    description: 'Planning session',
    leadName: 'Sakshi',
    status: 'PENDING',
    createdAt: '2026-12-05T10:00:00Z',
    updatedAt: '2026-12-05T10:00:00Z',
  };

  it('should allow employee to edit/cancel/delete only their own PENDING meeting', () => {
    expect(canEditMeeting(baseMeeting, 'emp-1', false)).toBe(true);
    expect(canCancelMeeting(baseMeeting, 'emp-1', false)).toBe(true);
    expect(canDeleteMeeting(baseMeeting, 'emp-1', false)).toBe(true);

    // Another employee cannot touch it
    expect(canEditMeeting(baseMeeting, 'emp-2', false)).toBe(false);
    expect(canCancelMeeting(baseMeeting, 'emp-2', false)).toBe(false);
    expect(canDeleteMeeting(baseMeeting, 'emp-2', false)).toBe(false);
  });

  it('should prevent employee from editing or deleting CONFIRMED meetings, while allowing cancel', () => {
    const confirmed: Meeting = { ...baseMeeting, status: 'CONFIRMED' };
    expect(canEditMeeting(confirmed, 'emp-1', false)).toBe(false);
    expect(canCancelMeeting(confirmed, 'emp-1', false)).toBe(true);
    expect(canDeleteMeeting(confirmed, 'emp-1', false)).toBe(false);
  });

  it('should prevent cancelling already REJECTED or CANCELLED meetings', () => {
    const rejected: Meeting = { ...baseMeeting, status: 'REJECTED' };
    const cancelled: Meeting = { ...baseMeeting, status: 'CANCELLED' };

    expect(canCancelMeeting(rejected, 'emp-1', true)).toBe(false);
    expect(canCancelMeeting(cancelled, 'emp-1', true)).toBe(false);
  });

  it('should allow Super Admin to edit only PENDING meetings, while retaining cancel and delete rights', () => {
    const confirmed: Meeting = { ...baseMeeting, status: 'CONFIRMED' };
    const rejected: Meeting = { ...baseMeeting, status: 'REJECTED' };
    const cancelled: Meeting = { ...baseMeeting, status: 'CANCELLED' };

    expect(canEditMeeting(baseMeeting, 'admin-1', true)).toBe(true);
    expect(canEditMeeting(confirmed, 'admin-1', true)).toBe(false);
    expect(canEditMeeting(rejected, 'admin-1', true)).toBe(false);
    expect(canEditMeeting(cancelled, 'admin-1', true)).toBe(false);

    expect(canCancelMeeting(confirmed, 'admin-1', true)).toBe(true);
    expect(canDeleteMeeting(confirmed, 'admin-1', true)).toBe(true);
  });

  it('should prevent cancelling past meetings for both employees and Super Admin', () => {
    const pastPending: Meeting = {
      ...baseMeeting,
      fromTime: '2020-01-10T10:00:00+05:30',
      toTime: '2020-01-10T11:00:00+05:30',
    };
    const pastConfirmed: Meeting = {
      ...pastPending,
      status: 'CONFIRMED',
    };

    expect(canCancelMeeting(pastPending, 'emp-1', false)).toBe(false);
    expect(canCancelMeeting(pastConfirmed, 'admin-1', true)).toBe(false);
  });
});
