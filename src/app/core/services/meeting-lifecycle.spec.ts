import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { MeetingService } from './meeting.service';
import { AuthService } from './auth.service';
import { SupabaseService } from './supabase.service';
import { CreateMeetingRequest, Meeting } from '../models/meeting.model';

describe('Meeting Approval, Cancellation & Deletion Lifecycle', () => {
  let service: MeetingService;
  let fromMock: ReturnType<typeof vi.fn>;
  let rpcMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fromMock = vi.fn();
    rpcMock = vi.fn().mockResolvedValue({ data: true, error: null });

    TestBed.configureTestingModule({
      providers: [
        MeetingService,
        {
          provide: SupabaseService,
          useValue: {
            client: {
              from: fromMock,
              rpc: rpcMock,
              channel: vi.fn(),
              removeChannel: vi.fn(),
              auth: {
                getUser: vi
                  .fn()
                  .mockResolvedValue({ data: { user: { id: 'emp-1' } } }),
              },
            },
          },
        },
        {
          provide: AuthService,
          useValue: {
            currentUser: signal({ id: 'emp-1' }),
          },
        },
      ],
    });

    service = TestBed.inject(MeetingService);
  });

  it('Employee submits PENDING -> Super Admin confirms -> locks room -> Cancel releases room availability', async () => {
    const createReq: CreateMeetingRequest = {
      roomId: 'room-a',
      projectName: 'Full-Stack Sync',
      fromTime: '2026-11-20T10:00:00+05:30',
      toTime: '2026-11-20T11:00:00+05:30',
      description: 'Sync meeting',
      leadName: 'Sakshi',
      status: 'PENDING',
    };

    const pendingRow = {
      id: 'm-lifecycle-1',
      room_id: 'room-a',
      user_id: 'emp-1',
      project_name: 'Full-Stack Sync',
      lead_name: 'Sakshi',
      description: 'Sync meeting',
      from_time: '2026-11-20T10:00:00+05:30',
      to_time: '2026-11-20T11:00:00+05:30',
      status: 'PENDING',
      rejection_reason: null,
      reviewed_by: null,
      reviewed_at: null,
      created_at: '2026-11-19T08:00:00Z',
      updated_at: '2026-11-19T08:00:00Z',
      profiles: { full_name: 'Sakshi' },
    };

    fromMock.mockReturnValueOnce({
      insert: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({ data: pendingRow, error: null }),
        }),
      }),
    });

    await firstValueFrom(service.createMeeting(createReq));
    expect(service.meetings()[0].status).toBe('PENDING');

    // Approve by Super Admin -> becomes CONFIRMED and locks room
    const confirmedRow = { ...pendingRow, status: 'CONFIRMED' };
    fromMock.mockReturnValueOnce({
      update: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({ data: confirmedRow, error: null }),
          }),
        }),
      }),
    });

    await firstValueFrom(service.approveMeeting('m-lifecycle-1'));

    const lockedCheck = service.checkAvailability(
      'room-a',
      '2026-11-20T10:30:00+05:30',
      '2026-11-20T11:30:00+05:30'
    );
    expect(lockedCheck.status).toBe('UNAVAILABLE');

    // Cancel meeting -> releases room availability
    const cancelledRow = { ...confirmedRow, status: 'CANCELLED' };
    fromMock.mockReturnValueOnce({
      update: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({ data: cancelledRow, error: null }),
          }),
        }),
      }),
    });

    await firstValueFrom(service.cancelMeeting('m-lifecycle-1'));
    expect(service.meetings()[0].status).toBe('CANCELLED');

    const releasedCheck = service.checkAvailability(
      'room-a',
      '2026-11-20T10:30:00+05:30',
      '2026-11-20T11:30:00+05:30'
    );
    expect(releasedCheck.status).toBe('AVAILABLE');
  });

  it('Soft-deletion should invoke soft_delete_meeting RPC and remove meeting record from state', async () => {
    const existing: Meeting = {
      id: 'm-to-delete',
      roomId: 'room-b',
      userId: 'emp-1',
      projectName: 'Obsolete Project',
      fromTime: '2026-11-20T14:00:00+05:30',
      toTime: '2026-11-20T15:00:00+05:30',
      description: 'To be deleted',
      leadName: 'Lead',
      status: 'CANCELLED',
      createdAt: '2026-11-19T08:00:00Z',
      updatedAt: '2026-11-19T08:00:00Z',
    };

    service.meetings.set([existing]);

    await firstValueFrom(service.deleteMeeting('m-to-delete'));
    expect(rpcMock).toHaveBeenCalledWith('soft_delete_meeting', {
      p_meeting_id: 'm-to-delete',
    });
    expect(service.meetings().length).toBe(0);
  });
});
