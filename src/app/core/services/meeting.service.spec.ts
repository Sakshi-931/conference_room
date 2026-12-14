import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { MeetingService } from './meeting.service';
import { AuthService } from './auth.service';
import { MasterDataService } from './master-data.service';
import { SupabaseService } from './supabase.service';
import { CreateMeetingRequest, UpdateMeetingRequest } from '../models/meeting.model';

describe('MeetingService (Supabase)', () => {
  let service: MeetingService;
  let fromMock: ReturnType<typeof vi.fn>;
  let rpcMock: ReturnType<typeof vi.fn>;
  let authServiceMock: {
    currentUser: ReturnType<typeof signal<{ id: string } | null>>;
  };

  const dbRow = {
    id: 'm-1',
    room_id: 'room-a',
    user_id: 'user-1',
    project_name: 'Angular Training',
    lead_name: 'Sakshi',
    description: 'Frontend discussion',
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

  beforeEach(() => {
    fromMock = vi.fn();
    rpcMock = vi.fn();
    authServiceMock = {
      currentUser: signal({ id: 'user-1' }),
    };

    TestBed.configureTestingModule({
      providers: [
        MeetingService,
        {
          provide: MasterDataService,
          useValue: {
            meetingsLookbackDays: signal(30),
            meetingsFetchLimit: signal(500),
          },
        },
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
                  .mockResolvedValue({ data: { user: { id: 'user-1' } } }),
              },
            },
          },
        },
        { provide: AuthService, useValue: authServiceMock },
      ],
    });

    service = TestBed.inject(MeetingService);
  });

  it('should be created with empty meetings signal', () => {
    expect(service).toBeTruthy();
    expect(service.meetings()).toEqual([]);
    expect(service.loading()).toBe(false);
    expect(service.error()).toBeNull();
  });

  it('getMeetings should fetch rows from Supabase with rolling date window and map camelCase', async () => {
    const rangeMock = vi.fn().mockResolvedValue({ data: [dbRow], error: null });
    const orderMock = vi.fn().mockReturnValue({ range: rangeMock });
    const gteMock = vi.fn().mockReturnValue({ order: orderMock });
    const selectMock = vi.fn().mockReturnValue({ gte: gteMock });
    fromMock.mockImplementation((table: string) => {
      if (table === 'rooms') {
        return {
          select: vi.fn().mockReturnValue({
            order: vi.fn().mockResolvedValue({ data: [], error: null }),
          }),
        };
      }
      return { select: selectMock };
    });

    const meetings = await firstValueFrom(service.getMeetings());

    expect(fromMock).toHaveBeenCalledWith('meetings');
    expect(gteMock).toHaveBeenCalledWith('from_time', expect.any(String));
    expect(orderMock).toHaveBeenCalledWith('from_time', { ascending: false });
    expect(rangeMock).toHaveBeenCalledWith(0, 499);
    expect(meetings.length).toBe(1);
    expect(meetings[0].projectName).toBe('Angular Training');
    expect(meetings[0].requesterName).toBe('Sakshi');
    expect(service.meetings().length).toBe(1);
    expect(service.loading()).toBe(false);
  });

  it('getMeetings({ silent: true }) should refresh meetings without flipping loading state', async () => {
    const rangeMock = vi.fn().mockResolvedValue({ data: [dbRow], error: null });
    const orderMock = vi.fn().mockReturnValue({ range: rangeMock });
    const gteMock = vi.fn().mockReturnValue({ order: orderMock });
    const selectMock = vi.fn().mockReturnValue({ gte: gteMock });
    fromMock.mockImplementation((table: string) => {
      if (table === 'rooms') {
        return {
          select: vi.fn().mockReturnValue({
            order: vi.fn().mockResolvedValue({ data: [], error: null }),
          }),
        };
      }
      return { select: selectMock };
    });

    service.error.set('Previous visible error');
    await firstValueFrom(service.getMeetings({ silent: true }));

    expect(service.loading()).toBe(false);
    expect(service.error()).toBe('Previous visible error');
    expect(service.meetings().length).toBe(1);
  });

  it('getMeetings should fetch all pages and include older rows when lookback is disabled', async () => {
    const firstPage = Array.from({ length: 500 }, (_, index) => ({
      ...dbRow,
      id: `m-${index}`,
    }));
    const rangeMock = vi
      .fn()
      .mockResolvedValueOnce({ data: firstPage, error: null })
      .mockResolvedValueOnce({ data: [dbRow], error: null });
    const orderMock = vi.fn().mockReturnValue({ range: rangeMock });
    const selectMock = vi.fn().mockReturnValue({ order: orderMock });
    fromMock.mockImplementation((table: string) => {
      if (table === 'rooms') {
        return {
          select: vi.fn().mockReturnValue({
            order: vi.fn().mockResolvedValue({ data: [], error: null }),
          }),
        };
      }
      return { select: selectMock };
    });

    const meetings = await firstValueFrom(
      service.getMeetings({ lookbackDays: 0 })
    );

    expect(rangeMock).toHaveBeenNthCalledWith(1, 0, 499);
    expect(rangeMock).toHaveBeenNthCalledWith(2, 500, 999);
    expect(meetings).toHaveLength(501);
  });

  it('createMeeting should insert PENDING row and append to signal', async () => {
    const singleMock = vi.fn().mockResolvedValue({ data: dbRow, error: null });
    const selectMock = vi.fn().mockReturnValue({ single: singleMock });
    const insertMock = vi.fn().mockReturnValue({ select: selectMock });
    fromMock.mockReturnValue({ insert: insertMock });

    const request: CreateMeetingRequest = {
      roomId: 'room-a',
      projectName: 'Angular Training',
      fromTime: '2026-11-20T10:00:00+05:30',
      toTime: '2026-11-20T11:00:00+05:30',
      description: 'Frontend discussion',
      leadName: 'Sakshi',
      status: 'PENDING',
    };

    const created = await firstValueFrom(service.createMeeting(request));
    expect(created.id).toBe('m-1');
    expect(created.status).toBe('PENDING');
    expect(service.meetings().length).toBe(1);
  });

  it('updateMeeting should update row and signal', async () => {
    service.meetings.set([
      {
        id: 'm-1',
        roomId: 'room-a',
        userId: 'user-1',
        projectName: 'Angular Training',
        fromTime: '2026-11-20T10:00:00+05:30',
        toTime: '2026-11-20T11:00:00+05:30',
        description: 'Frontend discussion',
        leadName: 'Sakshi',
        status: 'PENDING',
        createdAt: '2026-11-19T08:00:00Z',
        updatedAt: '2026-11-19T08:00:00Z',
      },
    ]);

    const updatedRow = { ...dbRow, project_name: 'Angular Updated' };
    const singleMock = vi.fn().mockResolvedValue({ data: updatedRow, error: null });
    const selectMock = vi.fn().mockReturnValue({ single: singleMock });
    const eqMock = vi.fn().mockReturnValue({ select: selectMock });
    const updateMock = vi.fn().mockReturnValue({ eq: eqMock });
    fromMock.mockReturnValue({ update: updateMock });

    const updateReq: UpdateMeetingRequest = {
      roomId: 'room-a',
      projectName: 'Angular Updated',
      fromTime: '2026-11-20T11:00:00+05:30',
      toTime: '2026-11-20T12:00:00+05:30',
      description: 'Frontend discussion updated',
      leadName: 'Sakshi',
      status: 'PENDING',
    };

    const res = await firstValueFrom(service.updateMeeting('m-1', updateReq));
    expect(res.projectName).toBe('Angular Updated');
    expect(service.meetings()[0].projectName).toBe('Angular Updated');
  });

  it('approveMeeting and rejectMeeting should update status in signal', async () => {
    service.meetings.set([
      {
        id: 'm-1',
        roomId: 'room-a',
        userId: 'user-1',
        projectName: 'Angular Training',
        fromTime: '2026-11-20T10:00:00+05:30',
        toTime: '2026-11-20T11:00:00+05:30',
        description: 'Frontend discussion',
        leadName: 'Sakshi',
        status: 'PENDING',
        createdAt: '2026-11-19T08:00:00Z',
        updatedAt: '2026-11-19T08:00:00Z',
      },
    ]);

    const rejectedRow = {
      ...dbRow,
      status: 'REJECTED',
      rejection_reason: 'Room reserved for client demo',
    };
    const singleMock = vi.fn().mockResolvedValue({ data: rejectedRow, error: null });
    const selectMock = vi.fn().mockReturnValue({ single: singleMock });
    const eqMock = vi.fn().mockReturnValue({ select: selectMock });
    const updateMock = vi.fn().mockReturnValue({ eq: eqMock });
    fromMock.mockReturnValue({ update: updateMock });

    const rejected = await firstValueFrom(
      service.rejectMeeting('m-1', 'Room reserved for client demo')
    );
    expect(rejected.status).toBe('REJECTED');
    expect(rejected.rejectionReason).toBe('Room reserved for client demo');
  });

  it('deleteMeeting should soft-delete row via soft_delete_meeting RPC and remove from signal', async () => {
    service.meetings.set([
      {
        id: 'm-1',
        roomId: 'room-a',
        userId: 'user-1',
        projectName: 'Angular Training',
        fromTime: '2026-11-20T10:00:00+05:30',
        toTime: '2026-11-20T11:00:00+05:30',
        description: 'Frontend discussion',
        leadName: 'Sakshi',
        status: 'PENDING',
        createdAt: '2026-11-19T08:00:00Z',
        updatedAt: '2026-11-19T08:00:00Z',
      },
    ]);

    rpcMock.mockResolvedValueOnce({ data: true, error: null });

    await firstValueFrom(service.deleteMeeting('m-1'));
    expect(rpcMock).toHaveBeenCalledWith('soft_delete_meeting', {
      p_meeting_id: 'm-1',
    });
    expect(service.meetings()).toEqual([]);
  });

  it('checkAvailabilityServer should invoke Supabase check_room_availability RPC', async () => {
    rpcMock.mockResolvedValue({
      data: {
        status: 'UNAVAILABLE',
        conflictingMeeting: {
          id: 'm-1',
          projectName: 'VG Pay Mobile',
          leadName: 'Sakshi',
          fromTime: '2099-11-20T10:00:00+05:30',
          toTime: '2099-11-20T11:00:00+05:30',
        },
        pendingOverlapCount: 1,
      },
      error: null,
    });

    const result = await service.checkAvailabilityServer(
      'room-a',
      '2099-11-20T10:30:00+05:30',
      '2099-11-20T11:30:00+05:30'
    );

    expect(rpcMock).toHaveBeenCalledWith('check_room_availability', {
      p_room_id: 'room-a',
      p_from_time: '2099-11-20T10:30:00+05:30',
      p_to_time: '2099-11-20T11:30:00+05:30',
      p_exclude_meeting_id: null,
    });
    expect(result.status).toBe('UNAVAILABLE');
    expect(result.conflictingMeeting?.projectName).toBe('VG Pay Mobile');
    expect(result.pendingOverlapCount).toBe(1);
  });

  it('addRoom, toggleRoomActive, and loadDashboardSummary should update rooms and summary signals', async () => {
    fromMock.mockImplementationOnce(() => ({
      insert: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({
            data: { id: 'room-c', name: 'Boardroom C', is_active: true, capacity: 16 },
            error: null,
          }),
        }),
      }),
    }));

    const room = await service.addRoom('Boardroom C', 16);
    expect(room?.name).toBe('Boardroom C');
    expect(service.rooms().length).toBe(1);
    expect(service.activeRooms().length).toBe(1);

    fromMock.mockImplementationOnce(() => ({
      update: vi.fn().mockReturnValue({
        eq: vi.fn().mockResolvedValue({ error: null }),
      }),
    }));

    const toggled = await service.toggleRoomActive('room-c', false);
    expect(toggled).toBe(true);
    expect(service.activeRooms().length).toBe(0);

    rpcMock.mockResolvedValueOnce({
      data: {
        totalCount: 7,
        pendingCount: 1,
        confirmedCount: 4,
        upcomingConfirmedCount: 2,
        cancelledOrRejectedCount: 2,
      },
      error: null,
    });

    const summary = await service.loadDashboardSummary();
    expect(summary?.confirmedCount).toBe(4);
    expect(service.dashboardSummary()?.upcomingConfirmedCount).toBe(2);

    service.clear();
    expect(service.dashboardSummary()).toBeNull();
    expect(service.meetings()).toEqual([]);
  });

  it('should deduplicate concurrent loadRooms calls and reuse cached meetings until forced', async () => {
    let resolveRooms!: (res: { data: unknown[]; error: null }) => void;
    const roomsPromise = new Promise<{ data: unknown[]; error: null }>(
      (resolve) => {
        resolveRooms = resolve;
      }
    );
    const roomsOrderMock = vi.fn().mockReturnValue(roomsPromise);
    const meetingsRangeMock = vi.fn().mockResolvedValue({
      data: [{ ...dbRow, requester_name: 'Requested By Sakshi' }],
      error: null,
    });
    const meetingsOrderMock = vi.fn().mockReturnValue({ range: meetingsRangeMock });
    const meetingsGteMock = vi.fn().mockReturnValue({ order: meetingsOrderMock });

    fromMock.mockImplementation((table: string) => {
      if (table === 'rooms') {
        return { select: vi.fn().mockReturnValue({ order: roomsOrderMock }) };
      }
      return { select: vi.fn().mockReturnValue({ gte: meetingsGteMock }) };
    });

    const pendingRooms1 = service.loadRooms();
    const pendingRooms2 = service.loadRooms();
    resolveRooms({
      data: [{ id: 'room-a', name: 'Conference Room', is_active: true, capacity: null }],
      error: null,
    });
    await Promise.all([pendingRooms1, pendingRooms2]);
    expect(roomsOrderMock).toHaveBeenCalledTimes(1);

    const first = await firstValueFrom(service.getMeetings());
    const cached = await firstValueFrom(service.getMeetings());
    expect(first[0].requesterName).toBe('Requested By Sakshi');
    expect(cached.length).toBe(1);
    expect(meetingsRangeMock).toHaveBeenCalledTimes(1);

    await firstValueFrom(service.getMeetings({ force: true }));
    expect(meetingsRangeMock).toHaveBeenCalledTimes(2);
  });

  it('should fall back cleanly if requester_name column is not migrated yet', async () => {
    const rangeMock = vi
      .fn()
      .mockResolvedValueOnce({
        data: null,
        error: { code: '42703', message: 'column meetings.requester_name does not exist' },
      })
      .mockResolvedValueOnce({
        data: [dbRow],
        error: null,
      });
    const orderMock = vi.fn().mockReturnValue({ range: rangeMock });
    const gteMock = vi.fn().mockReturnValue({ order: orderMock });

    fromMock.mockImplementation((table: string) => {
      if (table === 'rooms') {
        return {
          select: vi.fn().mockReturnValue({
            order: vi.fn().mockResolvedValue({ data: [], error: null }),
          }),
        };
      }
      return { select: vi.fn().mockReturnValue({ gte: gteMock }) };
    });

    const meetings = await firstValueFrom(service.getMeetings());
    expect(meetings.length).toBe(1);
    expect(meetings[0].requesterName).toBe('Sakshi');
    expect(rangeMock).toHaveBeenCalledTimes(2);
  });

  it('should fetch all PENDING requests older than lookback when includeAllPending is enabled and preserve mode on silent refresh', async () => {
    const oldPendingRow = {
      ...dbRow,
      id: 'm-old-pend',
      from_time: '2025-01-10T10:00:00+05:30',
      to_time: '2025-01-10T11:00:00+05:30',
      status: 'PENDING',
    };
    const rangeMock = vi.fn().mockResolvedValue({
      data: [dbRow, oldPendingRow],
      error: null,
    });
    const orderMock = vi.fn().mockReturnValue({ range: rangeMock });
    const orMock = vi.fn().mockReturnValue({ order: orderMock });

    fromMock.mockImplementation((table: string) => {
      if (table === 'rooms') {
        return {
          select: vi.fn().mockReturnValue({
            order: vi.fn().mockResolvedValue({ data: [], error: null }),
          }),
        };
      }
      return { select: vi.fn().mockReturnValue({ or: orMock }) };
    });

    const meetings = await firstValueFrom(
      service.getMeetings({ force: true, includeAllPending: true })
    );

    expect(orMock).toHaveBeenCalledWith(
      expect.stringMatching(/^from_time\.gte\..+,status\.eq\.PENDING$/)
    );
    expect(meetings.some((m) => m.id === 'm-old-pend')).toBe(true);

    await firstValueFrom(service.getMeetings({ silent: true, force: true }));
    expect(orMock).toHaveBeenCalledTimes(2);
  });
});
