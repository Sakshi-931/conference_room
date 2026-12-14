import { TestBed } from '@angular/core/testing';
import { MasterDataService, normalizeLookupCode } from './master-data.service';
import { SupabaseService } from './supabase.service';

describe('MasterDataService', () => {
  let service: MasterDataService;
  let fromMock: ReturnType<typeof vi.fn>;
  let getSessionMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fromMock = vi.fn();
    getSessionMock = vi.fn().mockResolvedValue({
      data: { session: { user: { id: 'u-1' } } },
      error: null,
    });

    TestBed.configureTestingModule({
      providers: [
        MasterDataService,
        {
          provide: SupabaseService,
          useValue: {
            client: {
              from: fromMock,
              auth: { getSession: getSessionMock },
              channel: vi.fn().mockReturnValue({
                on: vi.fn().mockReturnThis(),
                subscribe: vi.fn().mockReturnValue({}),
              }),
              removeChannel: vi.fn(),
            },
          },
        },
      ],
    });

    service = TestBed.inject(MasterDataService);
  });

  it('should load master_lookups and app_settings when authenticated', async () => {
    fromMock.mockImplementation((table: string) => {
      if (table === 'master_lookups') {
        return {
          select: vi.fn().mockReturnValue({
            order: vi.fn().mockResolvedValue({
              data: [
                {
                  id: '1',
                  category: 'MEETING_TYPE',
                  code: 'SPRINT_PLANNING',
                  label: 'Sprint Planning',
                  sort_order: 1,
                  is_active: true,
                  metadata: {},
                },
                {
                  id: '2',
                  category: 'MEETING_TYPE',
                  code: 'OTHER',
                  label: 'Other',
                  sort_order: 2,
                  is_active: true,
                  metadata: { requires_custom_reason: true },
                },
                {
                  id: '3',
                  category: 'MEETING_TYPE',
                  code: 'DEPRECATED_TYPE',
                  label: 'Deprecated Type',
                  sort_order: 3,
                  is_active: false,
                  metadata: {},
                },
                {
                  id: '4',
                  category: 'MEETING_STATUS',
                  code: 'PENDING',
                  label: 'Pending Approval',
                  sort_order: 1,
                  is_active: true,
                  metadata: {},
                },
              ],
              error: null,
            }),
          }),
        };
      }

      return {
        select: vi.fn().mockReturnValue({
          order: vi.fn().mockResolvedValue({
            data: [
              { key: 'allowed_email_domain', value: 'techvgi.com', description: 'Domain' },
              { key: 'meetings_fetch_limit', value: '250', description: 'Limit' },
              { key: 'timezone_label', value: 'IST', description: 'TZ Label' },
              { key: 'app_title', value: 'Conference Room Scheduler', description: 'Title' },
              { key: 'footer_text', value: '@ 2026 All Rights are reserved', description: 'Footer' },
              { key: 'export_file_prefix', value: 'conference-meetings', description: 'Prefix' },
            ],
            error: null,
          }),
        }),
      };
    });

    await service.load();

    expect(service.loaded()).toBe(true);
    expect(service.allMeetingTypes().length).toBe(3);
    expect(service.meetingTypes().length).toBe(2);
    expect(service.meetingTypes()[1].requiresCustomReason).toBe(true);
    expect(service.meetingStatuses()).toEqual(['PENDING']);
    expect(service.meetingStatusOptions()).toEqual([
      { code: 'PENDING', label: 'Pending Approval' },
    ]);
    expect(service.getStatusLabel('PENDING')).toBe('Pending Approval');
    expect(service.allowedEmailDomain()).toBe('techvgi.com');
    expect(service.appTitle()).toBe('Conference Room Scheduler');
    expect(service.footerText()).toBe('@ 2026 All Rights are reserved');
    expect(service.exportFilePrefix()).toBe('conference-meetings');
    expect(service.meetingsFetchLimit()).toBe(250);
  });

  it('should skip master_lookups query when unauthenticated and still load app_settings', async () => {
    getSessionMock.mockResolvedValueOnce({
      data: { session: null },
      error: null,
    });
    fromMock.mockImplementation(() => ({
      select: vi.fn().mockReturnValue({
        order: vi.fn().mockResolvedValue({
          data: [{ key: 'allowed_email_domain', value: 'techvgi.com', description: 'Domain' }],
          error: null,
        }),
      }),
    }));

    await service.load(true);

    expect(service.loaded()).toBe(true);
    expect(service.error()).toBeNull();
    expect(fromMock).not.toHaveBeenCalledWith('master_lookups');
    expect(fromMock).toHaveBeenCalledWith('app_settings');
    expect(service.allowedEmailDomain()).toBe('techvgi.com');
  });

  it('should normalize code on addMeetingType, toggle active state, and update app setting', async () => {
    const insertSpy = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        single: vi.fn().mockResolvedValue({
          data: {
            id: '9',
            category: 'MEETING_TYPE',
            code: 'ARCHITECTURE_REVIEW',
            label: 'Architecture Review',
            sort_order: 1,
            is_active: true,
            metadata: {},
          },
          error: null,
        }),
      }),
    });

    fromMock.mockImplementation((table: string) => {
      if (table === 'master_lookups') {
        return {
          insert: insertSpy,
          update: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({ error: null }),
          }),
        };
      }

      return {
        update: vi.fn().mockReturnValue({
          eq: vi.fn().mockResolvedValue({ error: null }),
        }),
      };
    });

    expect(normalizeLookupCode('  Internal Team Meeting  ')).toBe('INTERNAL_TEAM_MEETING');
    const created = await service.addMeetingType('Architecture Review', false);
    expect(insertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        category: 'MEETING_TYPE',
        code: 'ARCHITECTURE_REVIEW',
        label: 'Architecture Review',
      })
    );
    expect(created?.code).toBe('ARCHITECTURE_REVIEW');
    expect(service.allMeetingTypes().length).toBe(1);

    const toggled = await service.toggleLookupActive('9', false);
    expect(toggled).toBe(true);
    expect(service.meetingTypes().length).toBe(0);

    service.clearLookups();
    expect(service.allMeetingTypes().length).toBe(0);

    service.settingsList.set([{ key: 'app_title', value: 'Old', description: 'Title' }]);
    const saved = await service.updateAppSetting('app_title', 'New Title');
    expect(saved).toBe(true);
    expect(service.appTitle()).toBe('New Title');

    service.settingsList.set([
      { key: 'page_size_options', value: '15, 5, 30, 15', description: 'Page sizes' },
      { key: 'max_profile_photo_mb', value: '8', description: 'Photo limit' },
    ]);
    expect(service.pageSizeOptions()).toEqual([5, 15, 30]);
    expect(service.maxProfilePhotoMb()).toBe(8);
    expect(await service.updateAppSetting('page_size_options', 'abc, 10')).toBe(false);
    expect(await service.updateAppSetting('max_profile_photo_mb', '100')).toBe(false);
  });
});
