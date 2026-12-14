import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { AuthService } from './auth.service';
import { MasterDataService } from './master-data.service';
import { NotificationService } from './notification.service';
import { SupabaseService } from './supabase.service';

interface RealtimeNotificationPayload {
  eventType: 'INSERT' | 'UPDATE' | 'DELETE';
  new?: Record<string, unknown>;
  old?: Record<string, unknown>;
}

describe('NotificationService', () => {
  let service: NotificationService;
  let fromMock: ReturnType<typeof vi.fn>;
  let realtimeCallback: ((payload: RealtimeNotificationPayload) => void) | null;
  let currentUser: ReturnType<typeof signal<{ id: string } | null>>;

  const sampleRow = {
    id: 'n-1',
    recipient_id: 'u-1',
    meeting_id: 'm-1',
    title: 'New Room Request Pending Approval',
    message: 'Employee requested Room A',
    type: 'REQUEST_SUBMITTED',
    is_read: false,
    created_at: '2026-12-05T10:00:00Z',
  };

  beforeEach(() => {
    fromMock = vi.fn();
    realtimeCallback = null;
    currentUser = signal({ id: 'u-1' });

    TestBed.configureTestingModule({
      providers: [
        NotificationService,
        {
          provide: AuthService,
          useValue: {
            currentUser,
          },
        },
        {
          provide: MasterDataService,
          useValue: {
            notificationsFetchLimit: signal(30),
          },
        },
        {
          provide: SupabaseService,
          useValue: {
            client: {
              from: fromMock,
              removeChannel: vi.fn(),
              channel: vi.fn().mockImplementation(() => ({
                on: vi.fn().mockImplementation((_type, _filter, cb) => {
                  realtimeCallback = cb;
                  return { subscribe: vi.fn().mockReturnValue({}) };
                }),
              })),
            },
          },
        },
      ],
    });

    service = TestBed.inject(NotificationService);
  });

  it('should load notifications and compute unreadCount', async () => {
    fromMock.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          order: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue({ data: [sampleRow], error: null }),
          }),
        }),
      }),
    });

    await service.loadNotifications();

    expect(service.notifications().length).toBe(1);
    expect(service.unreadCount()).toBe(1);
  });

  it('should reuse an in-flight load for the same user', async () => {
    let resolveLoad!: (result: { data: typeof sampleRow[]; error: null }) => void;
    const loadResult = new Promise<{ data: typeof sampleRow[]; error: null }>(
      (resolve) => {
        resolveLoad = resolve;
      }
    );
    const limitMock = vi.fn().mockReturnValue(loadResult);
    fromMock.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          order: vi.fn().mockReturnValue({ limit: limitMock }),
        }),
      }),
    });

    const firstLoad = service.loadNotifications();
    const secondLoad = service.loadNotifications();
    expect(fromMock).toHaveBeenCalledTimes(1);

    resolveLoad({ data: [sampleRow], error: null });
    await Promise.all([firstLoad, secondLoad]);
    expect(service.notifications()).toHaveLength(1);
  });

  it('should not restore notifications after the user is cleared during a load', async () => {
    let resolveLoad!: (result: { data: typeof sampleRow[]; error: null }) => void;
    const loadResult = new Promise<{ data: typeof sampleRow[]; error: null }>(
      (resolve) => {
        resolveLoad = resolve;
      }
    );
    fromMock.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          order: vi.fn().mockReturnValue({
            limit: vi.fn().mockReturnValue(loadResult),
          }),
        }),
      }),
    });

    const request = service.loadNotifications();
    currentUser.set(null);
    service.clear();
    resolveLoad({ data: [sampleRow], error: null });
    await request;

    expect(service.notifications()).toEqual([]);
    expect(service.loading()).toBe(false);
  });

  it('should preserve realtime inserts that arrive while loading', async () => {
    let resolveLoad!: (result: { data: typeof sampleRow[]; error: null }) => void;
    const loadResult = new Promise<{ data: typeof sampleRow[]; error: null }>(
      (resolve) => {
        resolveLoad = resolve;
      }
    );
    fromMock.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          order: vi.fn().mockReturnValue({
            limit: vi.fn().mockReturnValue(loadResult),
          }),
        }),
      }),
    });

    const request = service.loadNotifications();
    service.subscribeToRealtime();
    realtimeCallback?.({
      eventType: 'INSERT',
      new: { ...sampleRow, id: 'n-live' },
    });
    resolveLoad({ data: [], error: null });
    await request;

    expect(service.notifications().map((notification) => notification.id)).toContain(
      'n-live'
    );
  });

  it('should patch INSERT and UPDATE Realtime payloads without reloading', () => {
    service.subscribeToRealtime();
    expect(realtimeCallback).toBeTruthy();

    realtimeCallback?.({ eventType: 'INSERT', new: sampleRow });
    expect(service.notifications().length).toBe(1);
    expect(service.unreadCount()).toBe(1);

    realtimeCallback?.({
      eventType: 'UPDATE',
      new: { ...sampleRow, is_read: true },
    });
    expect(service.unreadCount()).toBe(0);
    expect(fromMock).not.toHaveBeenCalled();
  });

  it('should mark single notification as read', async () => {
    service.notifications.set([
      {
        id: 'n-1',
        recipientId: 'u-1',
        meetingId: 'm-1',
        title: 'Test',
        message: 'Test',
        type: 'REQUEST_APPROVED',
        isRead: false,
        createdAt: '2026-12-05T10:00:00Z',
      },
    ]);

    fromMock.mockReturnValue({
      update: vi.fn().mockReturnValue({
        eq: vi.fn().mockResolvedValue({ error: null }),
      }),
    });

    await service.markAsRead('n-1');
    expect(service.unreadCount()).toBe(0);
  });

  it('should record an action error without replacing the load error', async () => {
    fromMock.mockReturnValue({
      update: vi.fn().mockReturnValue({
        eq: vi.fn().mockResolvedValue({ error: { message: 'Permission denied' } }),
      }),
    });

    await service.markAsRead('n-1');
    expect(service.actionError()).toBe('Permission denied');
    expect(service.error()).toBeNull();
  });
});
