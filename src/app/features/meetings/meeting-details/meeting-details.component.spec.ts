import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';
import { convertToParamMap } from '@angular/router';
import { MeetingDetailsComponent } from './meeting-details.component';
import { AuthService } from '../../../core/services/auth.service';
import { ConfirmDialogService } from '../../../core/services/confirm-dialog.service';
import { MasterDataService } from '../../../core/services/master-data.service';
import { MeetingService } from '../../../core/services/meeting.service';
import { ConferenceRoom, Meeting } from '../../../core/models/meeting.model';

interface DetailsMeetingServiceMock {
  rooms: ReturnType<typeof signal<ConferenceRoom[]>>;
  roomsError: ReturnType<typeof signal<string | null>>;
  roomsLoading: ReturnType<typeof signal<boolean>>;
  meetings: ReturnType<typeof signal<Meeting[]>>;
  loadRooms: ReturnType<typeof vi.fn>;
  loading: ReturnType<typeof signal<boolean>>;
  error: ReturnType<typeof signal<string | null>>;
  getMeetingById: ReturnType<typeof vi.fn>;
  cancelMeeting: ReturnType<typeof vi.fn>;
  deleteMeeting: ReturnType<typeof vi.fn>;
}

describe('MeetingDetailsComponent', () => {
  let component: MeetingDetailsComponent;
  let fixture: ComponentFixture<MeetingDetailsComponent>;
  let meetingServiceMock: DetailsMeetingServiceMock;
  let router: Router;
  let routeParamMap: BehaviorSubject<ReturnType<typeof convertToParamMap>>;

  const mockMeeting: Meeting = {
    id: 'm-detail-1',
    roomId: 'room-a',
    userId: 'user-1',
    projectName: 'Angular Deep Dive',
    fromTime: '2099-11-20T10:00:00+05:30',
    toTime: '2099-11-20T11:00:00+05:30',
    description: 'Architecture review and roadmap',
    leadName: 'Sakshi',
    status: 'CONFIRMED',
    createdAt: '2026-11-19T08:00:00Z',
    updatedAt: '2026-11-19T08:00:00Z',
  };

  beforeEach(async () => {
    meetingServiceMock = {
      rooms: signal([
        { id: 'room-a', name: 'Conference Room' },
        { id: 'room-b', name: 'Board Room' },
      ]),
      roomsError: signal<string | null>(null),
      roomsLoading: signal(false),
      meetings: signal<Meeting[]>([]),
      loadRooms: vi.fn().mockResolvedValue(undefined),
      loading: signal(false),
      error: signal<string | null>(null),
      getMeetingById: vi.fn().mockReturnValue(of(mockMeeting)),
      cancelMeeting: vi
        .fn()
        .mockReturnValue(of({ ...mockMeeting, status: 'CANCELLED' })),
      deleteMeeting: vi.fn().mockReturnValue(of(undefined)),
    };
    routeParamMap = new BehaviorSubject(convertToParamMap({ id: 'm-detail-1' }));

    await TestBed.configureTestingModule({
      imports: [MeetingDetailsComponent],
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
          provide: ActivatedRoute,
          useValue: {
            paramMap: routeParamMap.asObservable(),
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
            getStatusLabel: (status: string) => status,
            timezoneLabel: signal('IST'),
            datePipeTimezone: signal('+0530'),
            feedbackDurationMs: signal(4500),
            liveClockRefreshMs: signal(30000),
          },
        },
      ],
    }).compileComponents();

    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockImplementation(() => Promise.resolve(true));

    fixture = TestBed.createComponent(MeetingDetailsComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create and load meeting details by id', () => {
    expect(component).toBeTruthy();
    expect(meetingServiceMock.getMeetingById).toHaveBeenCalledWith('m-detail-1');
    expect(component.meeting()).toEqual(mockMeeting);
    expect(component.roomName()).toBe('Conference Room');
  });

  it('should display cached details immediately and refresh them from the server', () => {
    const cachedMeeting = {
      ...mockMeeting,
      projectName: 'Cached meeting title',
    };
    (meetingServiceMock.meetings as ReturnType<typeof signal<Meeting[]>>).set([
      cachedMeeting,
    ]);
    const refresh = new Subject<Meeting>();
    (meetingServiceMock.getMeetingById as ReturnType<typeof vi.fn>).mockReturnValueOnce(
      refresh
    );

    component.loadMeeting(mockMeeting.id);

    expect(component.meeting()?.projectName).toBe('Cached meeting title');
    refresh.next(mockMeeting);
    expect(component.meeting()?.projectName).toBe('Angular Deep Dive');
    refresh.complete();
  });

  it('should reload details when the route meeting id changes', () => {
    (meetingServiceMock.getMeetingById as ReturnType<typeof vi.fn>).mockReturnValue(
      of({ ...mockMeeting, id: 'm-detail-2', projectName: 'Second meeting' })
    );

    routeParamMap.next(convertToParamMap({ id: 'm-detail-2' }));

    expect(meetingServiceMock.getMeetingById).toHaveBeenLastCalledWith(
      'm-detail-2'
    );
    expect(component.meeting()?.projectName).toBe('Second meeting');
  });

  it('should ignore a slower response for a previous meeting id', () => {
    const firstRequest = new Subject<Meeting>();
    const secondRequest = new Subject<Meeting>();
    (meetingServiceMock.getMeetingById as ReturnType<typeof vi.fn>)
      .mockReturnValueOnce(firstRequest)
      .mockReturnValueOnce(secondRequest);

    component.loadMeeting('m-detail-old');
    component.loadMeeting('m-detail-new');
    firstRequest.next({
      ...mockMeeting,
      id: 'm-detail-old',
      projectName: 'Old meeting',
    });

    expect(component.meeting()).toBeNull();
    expect(component.detailsLoading()).toBe(true);

    secondRequest.next({
      ...mockMeeting,
      id: 'm-detail-new',
      projectName: 'Latest meeting',
    });
    expect(component.meeting()?.projectName).toBe('Latest meeting');
    expect(component.detailsLoading()).toBe(false);
  });

  it('should render meeting details in the DOM', () => {
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('.project-title')?.textContent).toContain(
      'Angular Deep Dive'
    );
    expect(
      compiled.querySelector('.detail-description')?.textContent
    ).toContain('Architecture review and roadmap');
  });

  it('should cancel meeting upon confirmation and update displayed status', async () => {
    await component.onCancel();

    expect(meetingServiceMock.cancelMeeting).toHaveBeenCalledWith('m-detail-1');
    expect(component.meeting()?.status).toBe('CANCELLED');
  });

  it('should handle error when meeting is not found', () => {
    meetingServiceMock.getMeetingById.mockReturnValue(
      throwError(() => new Error('404 Not Found'))
    );

    component.loadMeeting('missing-id');
    expect(component.errorMessage()).toBe('404 Not Found');
  });

  it('should disable Edit Meeting for CONFIRMED/REJECTED requests and enable it for PENDING requests', () => {
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('button.btn-outline-primary[disabled]')).toBeTruthy();
    expect(compiled.querySelector('a.btn-outline-primary')).toBeNull();

    component.meeting.set({ ...mockMeeting, status: 'REJECTED' });
    fixture.detectChanges();
    expect(compiled.querySelector('button.btn-outline-primary[disabled]')).toBeTruthy();

    component.meeting.set({ ...mockMeeting, status: 'PENDING' });
    fixture.detectChanges();
    expect(compiled.querySelector('a.btn-outline-primary')).toBeTruthy();
    expect(compiled.querySelector('button.btn-outline-primary[disabled]')).toBeNull();
  });

  it('should disable Cancel Meeting for past meetings and ignore onCancel', async () => {
    component.meeting.set({
      ...mockMeeting,
      fromTime: '2020-01-10T10:00:00+05:30',
      toTime: '2020-01-10T11:00:00+05:30',
    });
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('button.btn-outline-warning[disabled]')).toBeTruthy();
    expect(component.canCancel()).toBe(false);

    await component.onCancel();
    expect(meetingServiceMock.cancelMeeting).not.toHaveBeenCalled();
  });
});
