import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { DashboardComponent } from './dashboard.component';
import { AuthService } from '../../core/services/auth.service';
import { MasterDataService } from '../../core/services/master-data.service';
import { MeetingService } from '../../core/services/meeting.service';
import {
  ConferenceRoom,
  DashboardSummary,
  Meeting,
} from '../../core/models/meeting.model';

interface DashboardMeetingServiceMock {
  rooms: ReturnType<typeof signal<ConferenceRoom[]>>;
  roomsError: ReturnType<typeof signal<string | null>>;
  roomsLoading: ReturnType<typeof signal<boolean>>;
  loadRooms: ReturnType<typeof vi.fn>;
  activeRooms: ReturnType<typeof signal<ConferenceRoom[]>>;
  dashboardSummary: ReturnType<typeof signal<DashboardSummary | null>>;
  loadDashboardSummary: ReturnType<typeof vi.fn>;
  meetings: ReturnType<typeof signal<Meeting[]>>;
  loading: ReturnType<typeof signal<boolean>>;
  error: ReturnType<typeof signal<string | null>>;
  getMeetings: ReturnType<typeof vi.fn>;
}

describe('DashboardComponent', () => {
  let component: DashboardComponent;
  let fixture: ComponentFixture<DashboardComponent>;
  let meetingServiceMock: DashboardMeetingServiceMock;

  const now = Date.now();
  const pastTime = new Date(now - 7200000).toISOString();
  const activeStart = new Date(now - 1800000).toISOString();
  const activeEnd = new Date(now + 1800000).toISOString();
  const futureStart = new Date(now + 3600000).toISOString();
  const futureEnd = new Date(now + 7200000).toISOString();

  const mockMeetings: Meeting[] = [
    {
      id: 'm-active-a',
      roomId: 'room-a',
      projectName: 'Sprint Review',
      fromTime: activeStart,
      toTime: activeEnd,
      description: 'Active session in Room A',
      leadName: 'Alice',
      status: 'CONFIRMED',
      createdAt: pastTime,
      updatedAt: pastTime,
    },
    {
      id: 'm-future-b',
      roomId: 'room-b',
      projectName: 'Architecture Discussion',
      fromTime: futureStart,
      toTime: futureEnd,
      description: 'Future session in Room B',
      leadName: 'Bob',
      status: 'PENDING',
      createdAt: pastTime,
      updatedAt: pastTime,
    },
    {
      id: 'm-cancelled-a',
      roomId: 'room-a',
      projectName: 'Cancelled Workshop',
      fromTime: activeStart,
      toTime: activeEnd,
      description: 'Cancelled session',
      leadName: 'Charlie',
      status: 'CANCELLED',
      createdAt: pastTime,
      updatedAt: pastTime,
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
      activeRooms: signal([
        { id: 'room-a', name: 'Conference Room', isActive: true },
        { id: 'room-b', name: 'Board Room', isActive: true },
      ]),
      dashboardSummary: signal<DashboardSummary | null>(null),
      loadDashboardSummary: vi.fn().mockResolvedValue(null),
      meetings: signal<Meeting[]>(mockMeetings),
      loading: signal(false),
      error: signal<string | null>(null),
      getMeetings: vi.fn().mockReturnValue(of(mockMeetings)),
    };

    await TestBed.configureTestingModule({
      imports: [DashboardComponent],
      providers: [
        provideRouter([]),
        { provide: MeetingService, useValue: meetingServiceMock },
        {
          provide: AuthService,
          useValue: {
            isSuperAdmin: signal(false),
          },
        },
        {
          provide: MasterDataService,
          useValue: {
            liveClockRefreshMs: signal(30000),
            timezoneLabel: signal('IST'),
            datePipeTimezone: signal('+0530'),
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(DashboardComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create and load meetings on init', () => {
    expect(component).toBeTruthy();
    expect(meetingServiceMock.getMeetings).toHaveBeenCalled();
  });

  it('should compute room availability distinguishing CONFIRMED vs PENDING bookings', () => {
    const statuses = component.roomStatuses();
    const roomA = statuses.find((s) => s.roomId === 'room-a');
    const roomB = statuses.find((s) => s.roomId === 'room-b');

    expect(roomA?.isAvailable).toBe(false);
    expect(roomA?.activeMeeting?.projectName).toBe('Sprint Review');

    expect(roomB?.isAvailable).toBe(true);
    expect(roomB?.activeMeeting).toBeUndefined();
    // PENDING bookings do not appear as confirmed nextMeeting
    expect(roomB?.nextMeeting).toBeUndefined();
  });

  it('should compute summary metrics accurately', () => {
    expect(component.totalMeetings()).toBe(3);
    expect(component.upcomingMeetings()).toBe(1);
    expect(component.pendingMeetings()).toBe(1);
    expect(component.confirmedMeetings()).toBe(1);
    expect(component.cancelledMeetings()).toBe(1);
  });

  it('should render availability badges and metric values in the DOM', () => {
    const compiled = fixture.nativeElement as HTMLElement;
    const badges = Array.from(
      compiled.querySelectorAll('.availability-badge')
    ).map((el) => el.textContent?.trim());

    expect(badges).toContain('UNAVAILABLE');
    expect(badges).toContain('AVAILABLE');

    const totalEl = compiled.querySelector('.metric-card.total .metric-value');
    expect(totalEl?.textContent?.trim()).toBe('3');
  });
});
