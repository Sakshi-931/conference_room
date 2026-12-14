import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { MeetingListComponent } from './meeting-list.component';
import { AuthService } from '../../../core/services/auth.service';
import { ConfirmDialogService } from '../../../core/services/confirm-dialog.service';
import { MasterDataService } from '../../../core/services/master-data.service';
import { MeetingService } from '../../../core/services/meeting.service';
import {
  ConferenceRoom,
  Meeting,
} from '../../../core/models/meeting.model';

interface ListMeetingServiceMock {
  rooms: ReturnType<typeof signal<ConferenceRoom[]>>;
  roomsError: ReturnType<typeof signal<string | null>>;
  roomsLoading: ReturnType<typeof signal<boolean>>;
  loadRooms: ReturnType<typeof vi.fn>;
  meetings: ReturnType<typeof signal<Meeting[]>>;
  loading: ReturnType<typeof signal<boolean>>;
  error: ReturnType<typeof signal<string | null>>;
  getMeetings: ReturnType<typeof vi.fn>;
  cancelMeeting: ReturnType<typeof vi.fn>;
  deleteMeeting: ReturnType<typeof vi.fn>;
}

describe('MeetingListComponent', () => {
  let component: MeetingListComponent;
  let fixture: ComponentFixture<MeetingListComponent>;
  let meetingServiceMock: ListMeetingServiceMock;

  const mockMeetings: Meeting[] = [
    {
      id: 'm-1',
      roomId: 'room-a',
      userId: 'user-1',
      projectName: 'Sprint Planning',
      fromTime: '2099-11-20T10:00:00+05:30',
      toTime: '2099-11-20T11:00:00+05:30',
      description: 'Sprint planning session',
      leadName: 'Sakshi',
      status: 'CONFIRMED',
      createdAt: '2099-11-19T08:00:00Z',
      updatedAt: '2099-11-19T08:00:00Z',
    },
    {
      id: 'm-2',
      roomId: 'room-b',
      userId: 'user-1',
      projectName: 'Design Review',
      fromTime: '2099-11-20T14:00:00+05:30',
      toTime: '2099-11-20T15:00:00+05:30',
      description: 'Design mock review',
      leadName: 'Alex',
      status: 'PENDING',
      createdAt: '2099-11-19T08:00:00Z',
      updatedAt: '2099-11-19T08:00:00Z',
    },
    {
      id: 'm-3',
      roomId: 'room-a',
      userId: 'user-1',
      projectName: 'Old Retrospective',
      fromTime: '2099-11-21T09:00:00+05:30',
      toTime: '2099-11-21T10:00:00+05:30',
      description: 'Retrospective',
      leadName: 'John',
      status: 'CANCELLED',
      createdAt: '2099-11-19T08:00:00Z',
      updatedAt: '2099-11-19T08:00:00Z',
    },
  ];

  beforeEach(async () => {
    meetingServiceMock = {
      rooms: signal([
        { id: 'room-a', name: 'Conference Room' },
        { id: 'room-b', name: 'Board Room' },
      ]),
      roomsError: signal<string | null>(null),
      roomsLoading: signal(false),
      loadRooms: vi.fn().mockResolvedValue(undefined),
      meetings: signal<Meeting[]>(mockMeetings),
      loading: signal(false),
      error: signal<string | null>(null),
      getMeetings: vi.fn().mockReturnValue(of(mockMeetings)),
      cancelMeeting: vi.fn().mockReturnValue(of({ ...mockMeetings[0], status: 'CANCELLED' })),
      deleteMeeting: vi.fn().mockReturnValue(of(undefined)),
    };

    await TestBed.configureTestingModule({
      imports: [MeetingListComponent],
      providers: [
        provideRouter([]),
        { provide: MeetingService, useValue: meetingServiceMock },
        {
          provide: AuthService,
          useValue: {
            currentUser: signal({ id: 'user-1' }),
            isSuperAdmin: signal(false),
          },
        },
        {
          provide: ConfirmDialogService,
          useValue: {
            confirm: vi.fn().mockResolvedValue(true),
          },
        },
        {
          provide: MasterDataService,
          useValue: {
            meetingStatuses: signal(['PENDING', 'CONFIRMED', 'REJECTED', 'CANCELLED']),
            meetingStatusOptions: signal([
              { code: 'PENDING', label: 'Pending Approval' },
              { code: 'CONFIRMED', label: 'Confirmed' },
              { code: 'REJECTED', label: 'Rejected' },
              { code: 'CANCELLED', label: 'Cancelled' },
            ]),
            getStatusLabel: (status: string) => status,
            defaultMeetingsPageSize: signal(10),
            timezone: signal('Asia/Kolkata'),
            timezoneOffset: signal('+05:30'),
            timezoneLabel: signal('IST'),
            datePipeTimezone: signal('+0530'),
            exportFilePrefix: signal('conference-meetings'),
            feedbackDurationMs: signal(4500),
            liveClockRefreshMs: signal(30000),
            load: vi.fn().mockResolvedValue(undefined),
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(MeetingListComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create and load meetings on init in latest-first order', () => {
    expect(component).toBeTruthy();
    expect(meetingServiceMock.getMeetings).toHaveBeenCalled();
    expect(component.filteredMeetings().map((m) => m.id)).toEqual([
      'm-3',
      'm-2',
      'm-1',
    ]);
  });

  it('should filter meetings by room', () => {
    component.roomFilter.set('room-a');
    expect(component.filteredMeetings().length).toBe(2);

    component.roomFilter.set('room-b');
    expect(component.filteredMeetings().length).toBe(1);
    expect(component.filteredMeetings()[0]?.projectName).toBe('Design Review');
  });

  it('should filter meetings by status including PENDING and CANCELLED', () => {
    component.statusFilter.set('CANCELLED');
    expect(component.filteredMeetings().length).toBe(1);
    expect(component.filteredMeetings()[0]?.projectName).toBe('Old Retrospective');

    component.statusFilter.set('PENDING');
    expect(component.filteredMeetings().length).toBe(1);
    expect(component.filteredMeetings()[0]?.projectName).toBe('Design Review');
  });

  it('should filter meetings by IST date', () => {
    component.dateFilter.set('2099-11-20');
    expect(component.filteredMeetings().length).toBe(2);

    component.dateFilter.set('2099-11-21');
    expect(component.filteredMeetings().length).toBe(1);
    expect(component.filteredMeetings()[0]?.projectName).toBe('Old Retrospective');
  });

  it('should reset filters back to all meetings', () => {
    component.roomFilter.set('room-a');
    component.statusFilter.set('CONFIRMED');
    expect(component.filteredMeetings().length).toBe(1);

    component.resetFilters();
    expect(component.roomFilter()).toBe('ALL');
    expect(component.statusFilter()).toBe('ALL');
    expect(component.dateFilter()).toBe('');
    expect(component.filteredMeetings().length).toBe(3);
  });

  it('should trigger cancelMeeting after user confirmation', async () => {
    await component.onCancelMeeting(mockMeetings[0]);

    expect(meetingServiceMock.cancelMeeting).toHaveBeenCalledWith('m-1');
    expect(component.feedbackMessage()?.text).toContain('was cancelled');
  });

  it('should trigger soft-delete meeting for CANCELLED or PENDING own booking', async () => {
    await component.onDeleteMeeting(mockMeetings[1]);

    expect(meetingServiceMock.deleteMeeting).toHaveBeenCalledWith('m-2');
    expect(component.feedbackMessage()?.text).toContain('was deleted');
  });

  it('should visually apply row-cancelled class to cancelled meetings in the DOM', () => {
    const compiled = fixture.nativeElement as HTMLElement;
    const cancelledRows = compiled.querySelectorAll('tr.row-cancelled');
    expect(cancelledRows.length).toBe(1);
    expect(cancelledRows[0].textContent).toContain('Old Retrospective');
  });

  it('should export only filtered meetings to Excel with active filter metadata', () => {
    const originalCreateObjectUrl = URL.createObjectURL;
    const originalRevokeObjectUrl = URL.revokeObjectURL;
    const createObjectUrlMock = vi.fn().mockReturnValue('blob:mock-xlsx');
    const revokeObjectUrlMock = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: createObjectUrlMock,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: revokeObjectUrlMock,
    });
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);

    try {
      component.roomFilter.set('room-b');
      component.statusFilter.set('PENDING');
      component.onExportExcel();

      expect(createObjectUrlMock).toHaveBeenCalledTimes(1);
      const blobArg = createObjectUrlMock.mock.calls[0]?.[0] as Blob;
      expect(blobArg).toBeInstanceOf(Blob);
      expect(blobArg.type).toBe(
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(component.feedbackMessage()?.text).toContain(
        'Exported 1 meeting(s) to conference-meetings-room-b-pending.xlsx.'
      );
    } finally {
      clickSpy.mockRestore();
      Object.defineProperty(URL, 'createObjectURL', {
        configurable: true,
        writable: true,
        value: originalCreateObjectUrl,
      });
      Object.defineProperty(URL, 'revokeObjectURL', {
        configurable: true,
        writable: true,
        value: originalRevokeObjectUrl,
      });
    }
  });

  it('should enable Edit only for PENDING requests and disable Edit for non-pending requests', () => {
    const compiled = fixture.nativeElement as HTMLElement;
    const enabledEditLinks = compiled.querySelectorAll('a.btn-edit');
    const disabledEditButtons = compiled.querySelectorAll(
      'button.btn-edit[disabled]'
    );

    expect(enabledEditLinks.length).toBe(1);
    expect(disabledEditButtons.length).toBe(2);

    const authMock = TestBed.inject(AuthService) as unknown as {
      isSuperAdmin: ReturnType<typeof signal<boolean>>;
    };
    authMock.isSuperAdmin.set(true);
    fixture.detectChanges();

    expect(compiled.querySelectorAll('a.btn-edit').length).toBe(1);
    expect(compiled.querySelectorAll('button.btn-edit[disabled]').length).toBe(2);
  });

  it('should disable Cancel option for past meetings and block cancel action', async () => {
    const pastConfirmed: Meeting = {
      ...mockMeetings[0],
      id: 'm-past-1',
      fromTime: '2020-01-10T10:00:00+05:30',
      toTime: '2020-01-10T11:00:00+05:30',
    };
    meetingServiceMock.meetings.set([pastConfirmed]);
    component.statusFilter.set('CONFIRMED');
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('button.btn-cancel[disabled]')).toBeTruthy();
    expect(component.canCancel(pastConfirmed)).toBe(false);

    await component.onCancelMeeting(pastConfirmed);
    expect(meetingServiceMock.cancelMeeting).not.toHaveBeenCalled();
  });

  it('should paginate meetings, clamp page when filters shrink results, and reset to page 1 on filter change', () => {
    component.onPageSizeChange(2);
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(component.totalPages()).toBe(2);
    expect(component.paginatedMeetings().length).toBe(2);
    expect(compiled.querySelectorAll('tbody tr').length).toBe(2);
    expect(compiled.querySelector('.pagination-summary')?.textContent).toContain(
      'Showing 1–2 of 3 meetings'
    );

    component.goToPage(2);
    fixture.detectChanges();
    expect(component.safeCurrentPage()).toBe(2);
    expect(component.paginatedMeetings().length).toBe(1);
    expect(compiled.querySelectorAll('tbody tr').length).toBe(1);

    component.onStatusFilterChange('PENDING');
    fixture.detectChanges();
    expect(component.currentPage()).toBe(1);
    expect(component.totalPages()).toBe(1);
    expect(component.paginatedMeetings().length).toBe(1);

    component.onRefresh();
    expect(meetingServiceMock.getMeetings).toHaveBeenCalledWith({ force: true });
  });
});
