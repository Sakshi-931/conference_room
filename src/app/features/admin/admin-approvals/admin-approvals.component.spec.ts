import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { AdminApprovalsComponent } from './admin-approvals.component';
import { ConfirmDialogService } from '../../../core/services/confirm-dialog.service';
import { MasterDataService } from '../../../core/services/master-data.service';
import { MeetingService } from '../../../core/services/meeting.service';
import { ProjectService } from '../../../core/services/project.service';
import {
  ConferenceRoom,
  Meeting,
  RunningProject,
} from '../../../core/models/meeting.model';

interface AdminMeetingServiceMock {
  rooms: ReturnType<typeof signal<ConferenceRoom[]>>;
  roomsError: ReturnType<typeof signal<string | null>>;
  roomsLoading: ReturnType<typeof signal<boolean>>;
  loadRooms: ReturnType<typeof vi.fn>;
  meetings: ReturnType<typeof signal<Meeting[]>>;
  loading: ReturnType<typeof signal<boolean>>;
  error: ReturnType<typeof signal<string | null>>;
  getMeetings: ReturnType<typeof vi.fn>;
  checkAvailability: ReturnType<typeof vi.fn>;
  approveMeeting: ReturnType<typeof vi.fn>;
  rejectMeeting: ReturnType<typeof vi.fn>;
}

describe('AdminApprovalsComponent', () => {
  let component: AdminApprovalsComponent;
  let fixture: ComponentFixture<AdminApprovalsComponent>;
  let meetingServiceMock: AdminMeetingServiceMock;
  let meetingsError: ReturnType<typeof signal<string | null>>;
  let projectServiceMock: {
    projects: ReturnType<typeof signal<RunningProject[]>>;
    allProjects: ReturnType<typeof signal<RunningProject[]>>;
    loading: ReturnType<typeof signal<boolean>>;
    error: ReturnType<typeof signal<string | null>>;
    loadProjects: ReturnType<typeof vi.fn>;
    addProject: ReturnType<typeof vi.fn>;
    toggleProjectActive: ReturnType<typeof vi.fn>;
    removeProject: ReturnType<typeof vi.fn>;
  };

  const pendingMeeting: Meeting = {
    id: 'm-pend-1',
    roomId: 'room-a',
    userId: 'emp-1',
    requesterName: 'Sakshi',
    projectName: 'Sprint Demo',
    fromTime: '2026-12-06T10:00:00+05:30',
    toTime: '2026-12-06T11:00:00+05:30',
    description: 'Sprint demo presentation',
    leadName: 'Sakshi',
    status: 'PENDING',
    createdAt: '2026-12-05T09:00:00Z',
    updatedAt: '2026-12-05T09:00:00Z',
  };

  beforeEach(async () => {
    meetingsError = signal<string | null>(null);
    meetingServiceMock = {
      rooms: signal([
        { id: 'room-a', name: 'Conference Room', isActive: true, capacity: 12 },
        { id: 'room-b', name: 'Board Room', isActive: true, capacity: 8 },
      ]),
      roomsError: signal<string | null>(null),
      roomsLoading: signal(false),
      loadRooms: vi.fn().mockResolvedValue([]),
      meetings: signal<Meeting[]>([pendingMeeting]),
      loading: signal(false),
      error: meetingsError,
      getMeetings: vi.fn().mockReturnValue(of([pendingMeeting])),
      checkAvailability: vi.fn().mockReturnValue({ status: 'AVAILABLE' }),
      approveMeeting: vi
        .fn()
        .mockReturnValue(of({ ...pendingMeeting, status: 'CONFIRMED' })),
      rejectMeeting: vi
        .fn()
        .mockReturnValue(of({ ...pendingMeeting, status: 'REJECTED' })),
    };

    const initialProjects: RunningProject[] = [
      {
        id: 'p-1',
        name: 'VG Global Pricing and Subscription',
        isActive: true,
        createdAt: '2026-12-07T00:00:00Z',
      },
      {
        id: 'p-2',
        name: 'VG Pay Mobile',
        isActive: true,
        createdAt: '2026-12-07T00:01:00Z',
      },
    ];
    projectServiceMock = {
      projects: signal<RunningProject[]>(initialProjects),
      allProjects: signal<RunningProject[]>(initialProjects),
      loading: signal(false),
      error: signal(null),
      loadProjects: vi.fn().mockResolvedValue([]),
      addProject: vi.fn().mockResolvedValue({
        id: 'p-5',
        name: 'VG Cloud Core',
        isActive: true,
        createdAt: '2026-12-07T01:00:00Z',
      }),
      toggleProjectActive: vi.fn().mockResolvedValue(true),
      removeProject: vi.fn().mockResolvedValue(true),
    };

    await TestBed.configureTestingModule({
      imports: [AdminApprovalsComponent],
      providers: [
        provideRouter([]),
        { provide: MeetingService, useValue: meetingServiceMock },
        { provide: ProjectService, useValue: projectServiceMock },
        {
          provide: ConfirmDialogService,
          useValue: { confirm: vi.fn().mockResolvedValue(true) },
        },
        {
          provide: MasterDataService,
          useValue: {
            getStatusLabel: (status: string) => status,
            loaded: signal(true),
            loading: signal(false),
            error: signal<string | null>(null),
            defaultAdminDecisionsPageSize: signal(5),
            timezone: signal('Asia/Kolkata'),
            timezoneLabel: signal('IST'),
            datePipeTimezone: signal('+0530'),
            feedbackDurationMs: signal(5000),
            meetingTypes: signal([]),
            allMeetingTypes: signal([
              {
                id: 'mt-other',
                category: 'MEETING_TYPE',
                code: 'OTHER',
                label: 'Other',
                sortOrder: 8,
                isActive: true,
                metadata: { requires_custom_reason: true },
              },
            ]),
            settingsList: signal([
              { key: 'app_title', value: 'Conference Room Scheduler', description: 'Title' },
            ]),
            addMeetingType: vi.fn().mockResolvedValue({
              id: 'mt-9',
              category: 'MEETING_TYPE',
              code: 'Workshop',
              label: 'Workshop',
              sortOrder: 9,
              isActive: true,
              metadata: {},
            }),
            toggleLookupActive: vi.fn().mockResolvedValue(true),
            updateAppSetting: vi.fn().mockResolvedValue(true),
            load: vi.fn().mockResolvedValue(undefined),
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AdminApprovalsComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should list pending requests in queue including items older than 90 days and pass includeAllPending', () => {
    const ancientPending: Meeting = {
      ...pendingMeeting,
      id: 'm-pend-ancient',
      projectName: 'Legacy Pending Audit',
      fromTime: '2025-01-15T10:00:00+05:30',
      toTime: '2025-01-15T11:00:00+05:30',
      createdAt: '2025-01-14T09:00:00Z',
      updatedAt: '2025-01-14T09:00:00Z',
    };

    expect(meetingServiceMock.getMeetings).toHaveBeenCalledWith({
      force: false,
      includeAllPending: true,
    });

    (meetingServiceMock.meetings as ReturnType<typeof signal<Meeting[]>>).set([
      pendingMeeting,
      ancientPending,
    ]);
    fixture.detectChanges();

    expect(component.pendingRequests().length).toBe(2);
    expect(component.pendingRequests()[0].projectName).toBe('Legacy Pending Audit');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Legacy Pending Audit'
    );
  });

  it('should show only the running projects master-data tab', () => {
    const tabs = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('[role="tab"]')
    ).map((tab) => tab.textContent?.trim());

    expect(tabs).toHaveLength(1);
    expect(tabs[0]).toContain('Running Projects');
  });

  it('should show a load error instead of an empty queue and allow retry', () => {
    meetingsError.set('Network unavailable');
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('Network unavailable');
    expect(compiled.textContent).not.toContain('All caught up');

    const retryButton = Array.from(
      compiled.querySelectorAll('button')
    ).find((button) => button.textContent?.trim() === 'Retry');
    retryButton?.click();

    expect(meetingServiceMock.getMeetings).toHaveBeenCalledTimes(2);
  });

  it('should approve request when slot has no confirmed conflict', () => {
    component.onApprove(pendingMeeting);
    expect(meetingServiceMock.approveMeeting).toHaveBeenCalledWith('m-pend-1');
    expect(component.feedbackMessage()?.type).toBe('success');
  });

  it('should block approval if slot overlaps a confirmed booking', () => {
    meetingServiceMock.checkAvailability.mockReturnValue({
      status: 'UNAVAILABLE',
    });

    component.onApprove(pendingMeeting);

    expect(meetingServiceMock.approveMeeting).not.toHaveBeenCalled();
    expect(component.feedbackMessage()?.type).toBe('error');
  });

  it('should reject request with reason and enforce 500-character limit', () => {
    component.openRejectForm('m-pend-1');
    component.rejectionReason.set('a'.repeat(501));
    component.confirmReject(pendingMeeting);
    expect(meetingServiceMock.rejectMeeting).not.toHaveBeenCalled();
    expect(component.feedbackMessage()?.type).toBe('error');

    component.rejectionReason.set('Executive meeting priority');
    component.confirmReject(pendingMeeting);

    expect(meetingServiceMock.rejectMeeting).toHaveBeenCalledWith(
      'm-pend-1',
      'Executive meeting priority'
    );
  });

  it('should allow Super Admin to add and archive running projects', async () => {
    component.newProjectName.set('VG Cloud Core');
    await component.onAddProject();

    expect(projectServiceMock.addProject).toHaveBeenCalledWith('VG Cloud Core');
    expect(component.newProjectName()).toBe('');
    expect(component.feedbackMessage()?.type).toBe('success');

    await component.onToggleProject(projectServiceMock.projects()[0]);
    expect(projectServiceMock.toggleProjectActive).toHaveBeenCalledWith('p-1', false);

    await component.onRemoveProject(projectServiceMock.projects()[0]);
    expect(projectServiceMock.removeProject).toHaveBeenCalledWith('p-1');
    expect(component.feedbackMessage()?.text).toContain('Removed');
  });

  it('should paginate recent decisions by 5 per page and support page navigation', () => {
    const reviewed = Array.from({ length: 7 }, (_, i) => ({
      ...pendingMeeting,
      id: `m-rev-${i + 1}`,
      projectName: `Decision ${i + 1}`,
      status: i % 2 === 0 ? ('CONFIRMED' as const) : ('REJECTED' as const),
      updatedAt: `2026-12-0${7 - Math.floor(i / 2)}T10:0${i}:00Z`,
    }));

    (meetingServiceMock.meetings as ReturnType<typeof signal<Meeting[]>>).set(
      reviewed
    );
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(component.reviewedPagination.totalPages()).toBe(2);
    expect(compiled.querySelectorAll('.reviewed-row').length).toBe(5);
    expect(
      compiled.querySelector('nav[aria-label="Recent decisions pagination"]')
    ).toBeTruthy();

    component.reviewedPagination.goToPage(2);
    fixture.detectChanges();
    expect(component.reviewedPagination.safeCurrentPage()).toBe(2);
    expect(compiled.querySelectorAll('.reviewed-row').length).toBe(2);
  });
});
