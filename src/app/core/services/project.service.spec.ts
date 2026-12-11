import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ProjectService } from './project.service';
import { AuthService } from './auth.service';
import { SupabaseService } from './supabase.service';

describe('ProjectService', () => {
  let service: ProjectService;
  let fromMock: ReturnType<typeof vi.fn>;

  const projectRows = [
    {
      id: 'p-1',
      name: 'VG Global Pricing and Subscription',
      is_active: true,
      created_at: '2026-12-07T06:00:00Z',
    },
    {
      id: 'p-2',
      name: 'VG Pay Mobile',
      is_active: false,
      created_at: '2026-12-07T06:01:00Z',
    },
  ];

  beforeEach(() => {
    fromMock = vi.fn();

    TestBed.configureTestingModule({
      providers: [
        ProjectService,
        {
          provide: AuthService,
          useValue: {
            currentUser: signal({ id: 'admin-1' }),
          },
        },
        {
          provide: SupabaseService,
          useValue: {
            client: {
              from: fromMock,
              channel: vi.fn().mockReturnValue({
                on: vi.fn().mockReturnValue({ subscribe: vi.fn().mockReturnValue({}) }),
              }),
              removeChannel: vi.fn(),
            },
          },
        },
      ],
    });

    service = TestBed.inject(ProjectService);
  });

  it('should load running projects from Supabase', async () => {
    fromMock.mockReturnValue({
      select: vi.fn().mockReturnValue({
        order: vi.fn().mockResolvedValue({ data: projectRows, error: null }),
      }),
    });

    const loaded = await service.loadProjects();
    expect(loaded.length).toBe(2);
    expect(service.allProjects().length).toBe(2);
    expect(service.projects().length).toBe(1);
    expect(service.projects()[0].name).toBe('VG Global Pricing and Subscription');
  });

  it('should toggle active state on a project', async () => {
    fromMock.mockReturnValueOnce({
      select: vi.fn().mockReturnValue({
        order: vi.fn().mockResolvedValue({ data: projectRows, error: null }),
      }),
    });
    await service.loadProjects();

    fromMock.mockReturnValueOnce({
      update: vi.fn().mockReturnValue({
        eq: vi.fn().mockResolvedValue({ error: null }),
      }),
    });

    const ok = await service.toggleProjectActive('p-1', false);
    expect(ok).toBe(true);
    expect(service.projects().length).toBe(0);
    expect(service.allProjects().length).toBe(2);
  });

  it('should add and remove running projects', async () => {
    const newRow = {
      id: 'p-3',
      name: 'VG CAres Global',
      created_at: '2026-12-07T06:05:00Z',
    };

    fromMock.mockReturnValueOnce({
      insert: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({ data: newRow, error: null }),
        }),
      }),
    });

    const created = await service.addProject('  VG CAres Global  ');
    expect(created?.name).toBe('VG CAres Global');
    expect(service.projects().length).toBe(1);

    fromMock.mockReturnValueOnce({
      delete: vi.fn().mockReturnValue({
        eq: vi.fn().mockResolvedValue({ error: null }),
      }),
    });

    const removed = await service.removeProject('p-3');
    expect(removed).toBe(true);
    expect(service.projects().length).toBe(0);
  });

  it('should reject too-short project names before calling Supabase', async () => {
    const created = await service.addProject('  VG ');
    expect(created).toBeNull();
    expect(service.error()).toContain('between 3 and 100');
    expect(fromMock).not.toHaveBeenCalled();
  });
});
