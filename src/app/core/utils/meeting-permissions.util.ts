import { Meeting } from '../models/meeting.model';

/**
 * Determines whether the signed-in user can edit the given meeting.
 * Editing is only enabled while the request is PENDING.
 */
export function canEditMeeting(
  meeting: Meeting | null | undefined,
  userId: string | undefined,
  isSuperAdmin: boolean
): boolean {
  if (!meeting || meeting.status !== 'PENDING') {
    return false;
  }
  if (isSuperAdmin) {
    return true;
  }
  return !!userId && meeting.userId === userId;
}

/**
 * Returns true once the meeting's end time (`toTime`) has passed.
 */
export function isPastMeeting(
  meeting: Meeting | null | undefined,
  nowMs = Date.now()
): boolean {
  if (!meeting) {
    return false;
  }
  const endMs = new Date(meeting.toTime).getTime();
  return Number.isFinite(endMs) && endMs <= nowMs;
}

/**
 * Determines whether the signed-in user can cancel the given meeting.
 * Past, rejected, and already-cancelled meetings cannot be cancelled.
 */
export function canCancelMeeting(
  meeting: Meeting | null | undefined,
  userId: string | undefined,
  isSuperAdmin: boolean,
  nowMs = Date.now()
): boolean {
  if (
    !meeting ||
    meeting.status === 'CANCELLED' ||
    meeting.status === 'REJECTED' ||
    isPastMeeting(meeting, nowMs)
  ) {
    return false;
  }
  if (isSuperAdmin) {
    return true;
  }
  return !!userId && meeting.userId === userId;
}

/**
 * Determines whether the signed-in user can permanently delete the given meeting.
 */
export function canDeleteMeeting(
  meeting: Meeting | null | undefined,
  userId: string | undefined,
  isSuperAdmin: boolean
): boolean {
  if (!meeting) {
    return false;
  }
  if (isSuperAdmin) {
    return true;
  }
  return (
    !!userId &&
    meeting.userId === userId &&
    (meeting.status === 'PENDING' ||
      meeting.status === 'CANCELLED' ||
      meeting.status === 'REJECTED')
  );
}
