import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { WritableSignal, signal } from '@angular/core';
import { of, throwError } from 'rxjs';
import { MeetingFormComponent } from './meeting-form.component';
import { AuthService } from '../../../core/services/auth.service';
import { MasterDataService } from '../../../core/services/master-data.service';
import { MeetingService } from '../../../core/services/meeting.service';
import { ProjectService } from '../../../core/services/project.service';
import { ConferenceRoom, Meeting } from '../../../core/models/meeting.model';

interface FormMeetingServiceMock {
  rooms: WritableSignal<ConferenceRoom[]>;
  roomsError: WritableSignal<string | null>;
  roomsLoading: WritableSignal<boolean>;
  loadRooms: ReturnType<typeof vi.fn>;
  activeRooms: WritableSignal<ConferenceRoom[]>;
  meetings: WritableSignal<Meeting[]>;
  loading: WritableSignal<boolean>;
  error: WritableSignal<string | null>;
  getMeetings: ReturnType<typeof vi.fn>;
  createMeeting: ReturnType<typeof vi.fn>;
  updateMeeting: ReturnType<typeof vi.fn>;
  getMeetingById: ReturnType<typeof vi.fn>;
  checkAvailability: ReturnType<typeof vi.fn>;
  checkAvailabilityServer?: ReturnType<typeof vi.fn>;
}

describe('MeetingFormComponent', () => {
  let component: MeetingFormComponent;
  let fixture: ComponentFixture<MeetingFormComponent>;
  let meetingServiceMock: FormMeetingServiceMock;
  let router: Router;

  const existingMeeting: Meeting = {
    id: 'm-exist-1',
    roomId: 'room-a',
    userId: 'user-1',
    projectName: 'Existing Angular Discussion',
    fromTime: '2026-11-20T10:00:00+05:30',
    toTime: '2026-11-20T11:00:00+05:30',
    description: 'Existing reservation',
    leadName: 'Sakshi',
    status: 'CONFIRMED',
    createdAt: '2026-11-19T00:00:00Z',
    updatedAt: '2026-11-19T00:00:00Z',
  };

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
      meetings: signal<Meeting[]>([existingMeeting]),
      loading: signal(false),
      error: signal<string | null>(null),
      getMeetings: vi.fn().mockReturnValue(of([existingMeeting])),
      createMeeting: vi.fn().mockReturnValue(of(existingMeeting)),
      updateMeeting: vi.fn().mockReturnValue(of(existingMeeting)),
      getMeetingById: vi.fn().mockReturnValue(of(existingMeeting)),
      checkAvailability: vi.fn().mockImplementation((roomId, from, to, editId) => {
        if (
          editId !== 'm-exist-1' &&
          roomId === 'room-a' &&
          from < '2026-11-20T11:00:00+05:30' &&
          to > '2026-11-20T10:00:00+05:30'
        ) {
          return { status: 'UNAVAILABLE', conflictingMeeting: existingMeeting };
        }
        return { status: 'AVAILABLE' };
      }),
    };

    await TestBed.configureTestingModule({
      imports: [MeetingFormComponent],
      providers: [
        provideRouter([]),
        { provide: MeetingService, useValue: meetingServiceMock },
        {
          provide: AuthService,
          useValue: {
            isSuperAdmin: signal(false),
            displayName: signal('Sakshi'),
          },
        },
        {
          provide: ProjectService,
          useValue: {
            projects: signal([
              { id: 'p-1', name: 'VG Global Pricing and Subscription', createdAt: '' },
              { id: 'p-2', name: 'VG Pay Mobile', createdAt: '' },
              { id: 'p-3', name: 'VG Payment Device', createdAt: '' },
              { id: 'p-4', name: 'VG CAres Global', createdAt: '' },
            ]),
            loading: signal(false),
            error: signal(null),
            loadProjects: vi.fn().mockResolvedValue([]),
          },
        },
        {
          provide: MasterDataService,
          useValue: {
            meetingTypes: signal([
              { code: 'Sprint Planning', label: 'Sprint Planning', requiresCustomReason: false },
              { code: 'Sprint Demo', label: 'Sprint Demo', requiresCustomReason: false },
              { code: 'Sprint Retrospective', label: 'Sprint Retrospective', requiresCustomReason: false },
              { code: 'Sprint Grooming', label: 'Sprint Grooming', requiresCustomReason: false },
              { code: 'Internal Team Meeting', label: 'Internal Team Meeting', requiresCustomReason: false },
              { code: 'Training Session', label: 'Training Session', requiresCustomReason: false },
              { code: 'Interview', label: 'Interview', requiresCustomReason: false },
              { code: 'Other', label: 'Other', requiresCustomReason: true },
            ]),
            meetingStatuses: signal(['PENDING', 'CONFIRMED', 'REJECTED', 'CANCELLED']),
            meetingStatusOptions: signal([
              { code: 'PENDING', label: 'Pending Approval' },
              { code: 'CONFIRMED', label: 'Confirmed' },
              { code: 'REJECTED', label: 'Rejected' },
              { code: 'CANCELLED', label: 'Cancelled' },
            ]),
            timezone: signal('Asia/Kolkata'),
            timezoneOffset: signal('+05:30'),
            timezoneLabel: signal('IST'),
            datePipeTimezone: signal('+0530'),
            loading: signal(false),
            error: signal<string | null>(null),
            load: vi.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: {
              paramMap: { get: () => null },
              queryParamMap: { get: (key: string) => (key === 'roomId' ? 'room-b' : null) },
            },
          },
        },
      ],
    }).compileComponents();

    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockImplementation(() => Promise.resolve(true));

    fixture = TestBed.createComponent(MeetingFormComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should initialize form, pre-fill roomId from query params, and pre-fill leadName', () => {
    expect(component).toBeTruthy();
    expect(component.form.get('roomId')?.value).toBe('room-b');
    expect(component.form.get('leadName')?.value).toBe('Sakshi');
    expect(component.isEditMode()).toBe(false);
  });

  it('should reveal required-field errors when submitting an incomplete booking', () => {
    const form = fixture.nativeElement.querySelector('form') as HTMLFormElement;
    const submitButton = form.querySelector(
      'button[type="submit"]'
    ) as HTMLButtonElement;

    expect(submitButton.disabled).toBe(false);
    submitButton.click();
    fixture.detectChanges();

    expect(form.querySelector('#projectName')?.getAttribute('aria-invalid')).toBe(
      'true'
    );
    expect(form.querySelector('#meetingDate')?.getAttribute('aria-invalid')).toBe(
      'true'
    );
    expect(form.textContent).toContain('Please select a project name.');
    expect(form.textContent).toContain('Meeting date is required.');
  });

  it('should allow bookings before 08:00 AM and after 05:00 PM on manual time inputs', () => {
    component.form.patchValue({
      meetingDate: '2026-11-20',
      fromTime: '06:30',
      toTime: '08:00',
    });
    expect(component.form.hasError('invalidTimeRange')).toBe(false);
    expect(component.form.hasError('crossDayBooking')).toBe(false);

    component.form.patchValue({
      fromTime: '17:30',
      toTime: '21:00',
    });
    expect(component.form.hasError('invalidTimeRange')).toBe(false);
    expect(component.form.hasError('crossDayBooking')).toBe(false);
  });

  it('should invalidate time range when toTime <= fromTime', () => {
    component.form.patchValue({
      meetingDate: '2026-11-20',
      fromTime: '10:00',
      toTime: '09:00',
    });
    expect(component.form.hasError('invalidTimeRange')).toBe(true);

    component.form.patchValue({ toTime: '11:00' });
    expect(component.form.hasError('invalidTimeRange')).toBe(false);
  });

  it('should detect live collision against CONFIRMED meeting and set conflictError', () => {
    component.form.patchValue({
      roomId: 'room-a',
      meetingDate: '2026-11-20',
      fromTime: '10:30',
      toTime: '11:30',
    });

    expect(component.conflictError()).toContain('Room Conflict');
    expect(component.conflictError()).toContain('Conference Room');
  });

  it('should not rerun availability checks when unrelated text fields change', () => {
    const validationSpy = vi.spyOn(component, 'validateAvailabilityLive');
    component.form.patchValue({
      roomId: 'room-a',
      meetingDate: '2026-11-20',
      fromTime: '10:30',
      toTime: '11:30',
    });

    expect(validationSpy).toHaveBeenCalledTimes(1);
    expect(component.conflictError()).toContain('Room Conflict');

    validationSpy.mockClear();
    component.form.get('leadName')?.setValue('Sakshi Sharma');
    component.form.get('projectName')?.setValue('Updated Project');

    expect(validationSpy).not.toHaveBeenCalled();
    expect(component.conflictError()).toContain('Room Conflict');
  });

  it('should submit valid booking request with selected built-in meeting type and +05:30 IST timestamps', () => {
    component.form.patchValue({
      roomId: 'room-b',
      projectName: 'New Angular Project',
      meetingDate: '2026-11-20',
      fromTime: '14:00',
      toTime: '15:00',
      meetingType: 'Sprint Planning',
      leadName: 'Alex',
    });

    component.onSubmit();

    expect(meetingServiceMock.createMeeting).toHaveBeenCalledWith({
      roomId: 'room-b',
      projectName: 'New Angular Project',
      fromTime: '2026-11-20T14:00:00+05:30',
      toTime: '2026-11-20T15:00:00+05:30',
      description: 'Sprint Planning',
      leadName: 'Alex',
      status: 'PENDING',
    });
    expect(router.navigate).toHaveBeenCalledWith(['/meetings']);
  });

  it('should apply a room query parameter after rooms finish loading', async () => {
    const activeRooms = meetingServiceMock.activeRooms as WritableSignal<
      ConferenceRoom[]
    >;
    const rooms = meetingServiceMock.rooms as WritableSignal<ConferenceRoom[]>;
    activeRooms.set([]);
    rooms.set([]);

    let finishRoomLoad!: () => void;
    meetingServiceMock.loadRooms = vi.fn().mockImplementation(
      () =>
        new Promise<ConferenceRoom[]>((resolve) => {
          finishRoomLoad = () => {
            const loadedRooms: ConferenceRoom[] = [
              { id: 'room-a', name: 'Conference Room' },
              { id: 'room-b', name: 'Board Room' },
            ];
            activeRooms.set(loadedRooms);
            rooms.set(loadedRooms);
            resolve(loadedRooms);
          };
        })
    );

    const lateFixture = TestBed.createComponent(MeetingFormComponent);
    lateFixture.detectChanges();
    expect(lateFixture.componentInstance.form.get('roomId')?.value).toBe('');

    finishRoomLoad();
    await lateFixture.whenStable();

    expect(lateFixture.componentInstance.form.get('roomId')?.value).toBe(
      'room-b'
    );
    lateFixture.destroy();
  });

  it('should recover from an availability check failure without locking the form', async () => {
    Object.assign(meetingServiceMock, {
      checkAvailabilityServer: vi
        .fn()
        .mockRejectedValue(new Error('Availability check failed.')),
    });
    component.form.patchValue({
      roomId: 'room-b',
      projectName: 'New Angular Project',
      meetingDate: '2026-11-20',
      fromTime: '14:00',
      toTime: '15:00',
      meetingType: 'Sprint Planning',
      leadName: 'Alex',
    });

    await component.onSubmit();

    expect(component.submitError()).toBe('Availability check failed.');
    expect(component.isSubmitting()).toBe(false);
    expect(meetingServiceMock.createMeeting).not.toHaveBeenCalled();
  });

  it('should ignore duplicate submissions while availability is being checked', async () => {
    let resolveCheck!: (result: {
      status: 'AVAILABLE';
      pendingOverlapCount: number;
    }) => void;
    Object.assign(meetingServiceMock, {
      checkAvailabilityServer: vi.fn(
        () =>
          new Promise((resolve) => {
            resolveCheck = resolve;
          })
      ),
    });
    component.form.patchValue({
      roomId: 'room-b',
      projectName: 'New Angular Project',
      meetingDate: '2026-11-20',
      fromTime: '14:00',
      toTime: '15:00',
      meetingType: 'Sprint Planning',
      leadName: 'Alex',
    });

    const firstSubmit = component.onSubmit();
    const duplicateSubmit = component.onSubmit();
    expect(meetingServiceMock.checkAvailabilityServer).toHaveBeenCalledTimes(1);

    resolveCheck({ status: 'AVAILABLE', pendingOverlapCount: 0 });
    await Promise.all([firstSubmit, duplicateSubmit]);

    expect(meetingServiceMock.createMeeting).toHaveBeenCalledTimes(1);
  });

  it('should show a booking-load error instead of claiming the schedule is empty', () => {
    Object.assign(meetingServiceMock, {
      getMeetings: vi.fn().mockReturnValueOnce(
        throwError(() => new Error('Bookings could not be loaded.'))
      ),
    });
    component.form.patchValue({
      roomId: 'room-b',
      meetingDate: '2026-11-20',
    });

    component.retryScheduleLoad();
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('Bookings could not be loaded.');
    expect(compiled.textContent).not.toContain('all time slots are open');
  });

  it('should show custom reason textbox and require valid reason when Other is selected', () => {
    component.form.patchValue({
      roomId: 'room-b',
      projectName: 'Client Sync',
      meetingDate: '2026-11-20',
      fromTime: '14:00',
      toTime: '15:00',
      meetingType: 'Other',
      otherReason: '    ',
      leadName: 'Alex',
    });
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('#otherReason')).toBeTruthy();
    expect(component.form.get('otherReason')?.invalid).toBe(true);

    component.form.patchValue({
      otherReason: '  Quarterly architecture audit with client  ',
    });
    expect(component.form.valid).toBe(true);

    component.onSubmit();
    expect(meetingServiceMock.createMeeting).toHaveBeenCalledWith(
      expect.objectContaining({
        description: 'Quarterly architecture audit with client',
      })
    );
  });

  it('should clear Other reason requirement when switching back to a built-in meeting type', () => {
    component.form.patchValue({
      roomId: 'room-b',
      projectName: 'Team Training',
      meetingDate: '2026-11-20',
      fromTime: '14:00',
      toTime: '15:00',
      meetingType: 'Other',
      leadName: 'Alex',
    });
    expect(component.form.invalid).toBe(true);

    component.form.patchValue({ meetingType: 'Training Session' });
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('#otherReason')).toBeNull();
    expect(component.form.valid).toBe(true);
  });

  it('should prevent submission when there is a confirmed collision', () => {
    component.form.patchValue({
      roomId: 'room-a',
      projectName: 'Conflicting Project',
      meetingDate: '2026-11-20',
      fromTime: '10:30',
      toTime: '11:30',
      meetingType: 'Sprint Demo',
      leadName: 'Sakshi',
    });

    component.onSubmit();

    expect(meetingServiceMock.createMeeting).not.toHaveBeenCalled();
    expect(component.conflictError()).toContain('Cannot submit booking');
  });

  it('should load meeting in edit mode with IST date and 24h manual clock and disable editing when not PENDING', () => {
    component.isEditMode.set(true);
    component.editingMeetingId.set('m-exist-1');
    component.loadMeetingForEdit('m-exist-1');

    expect(component.form.get('meetingDate')?.value).toBe('2026-11-20');
    expect(component.form.get('fromTime')?.value).toBe('10:00');
    expect(component.form.get('toTime')?.value).toBe('11:00');
    expect(component.form.get('meetingType')?.value).toBe('Other');
    expect(component.form.get('otherReason')?.value).toBe('Existing reservation');
    expect(component.form.disabled).toBe(true);
    expect(component.submitError()).toContain('PENDING');

    component.onSubmit();
    expect(meetingServiceMock.updateMeeting).not.toHaveBeenCalled();
  });

  it('should hydrate built-in meeting type cleanly in edit mode when PENDING', () => {
    meetingServiceMock.getMeetingById.mockReturnValueOnce(
      of({
        ...existingMeeting,
        status: 'PENDING',
        description: 'Sprint Retrospective',
      })
    );

    component.isEditMode.set(true);
    component.editingMeetingId.set('m-exist-1');
    component.loadMeetingForEdit('m-exist-1');

    expect(component.form.get('meetingType')?.value).toBe('Sprint Retrospective');
    expect(component.form.get('otherReason')?.value).toBe('');
    expect(component.form.disabled).toBe(false);
  });

  it('should handle normalized UPPER_SNAKE_CASE meetingType codes on submit and edit', () => {
    const masterMock = TestBed.inject(MasterDataService) as unknown as {
      meetingTypes: ReturnType<typeof signal>;
    };
    masterMock.meetingTypes.set([
      { code: 'SPRINT_DEMO', label: 'Sprint Demo', requiresCustomReason: false },
      { code: 'SPRINT_RETROSPECTIVE', label: 'Sprint Retrospective', requiresCustomReason: false },
      { code: 'OTHER', label: 'Other', requiresCustomReason: true },
    ]);

    meetingServiceMock.getMeetingById.mockReturnValueOnce(
      of({
        ...existingMeeting,
        status: 'PENDING',
        description: 'Sprint Retrospective',
      })
    );
    component.isEditMode.set(true);
    component.editingMeetingId.set('m-exist-1');
    component.loadMeetingForEdit('m-exist-1');
    expect(component.form.get('meetingType')?.value).toBe('SPRINT_RETROSPECTIVE');

    component.isEditMode.set(false);
    component.editingMeetingId.set(null);
    component.form.patchValue({
      roomId: 'room-b',
      projectName: 'VG Pay Mobile',
      meetingDate: '2026-11-20',
      fromTime: '14:00',
      toTime: '15:00',
      meetingType: 'SPRINT_DEMO',
      otherReason: '',
      leadName: 'Sakshi',
    });
    component.onSubmit();
    expect(meetingServiceMock.createMeeting).toHaveBeenCalledWith(
      expect.objectContaining({
        description: 'Sprint Demo',
      })
    );
  });

  it('should hide Approval Status field when creating a meeting and auto-confirm Super Admin bookings', () => {
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('#status')).toBeNull();
    expect(compiled.textContent).not.toContain('Approval Status');

    const authMock = TestBed.inject(AuthService) as unknown as {
      isSuperAdmin: ReturnType<typeof signal<boolean>>;
    };
    authMock.isSuperAdmin.set(true);
    fixture.detectChanges();

    expect(compiled.querySelector('#status')).toBeNull();
    expect(compiled.textContent).not.toContain('Approval Status');
    const leadGroup = compiled.querySelector('#leadName')?.closest('.form-group');
    expect(leadGroup?.classList.contains('full-width')).toBe(true);
    expect(leadGroup?.classList.contains('half-width')).toBe(false);

    component.form.patchValue({
      roomId: 'room-b',
      projectName: 'VG Pay Mobile',
      meetingDate: '2026-11-20',
      fromTime: '14:00',
      toTime: '15:00',
      meetingType: 'Sprint Planning',
      leadName: 'Super Admin',
    });
    component.onSubmit();

    expect(meetingServiceMock.createMeeting).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'CONFIRMED',
      })
    );

    // Approval Status appears only when a Super Admin edits a still-PENDING request
    component.isEditMode.set(true);
    component.editablePendingEdit.set(true);
    fixture.detectChanges();
    const statusOptions = Array.from(
      compiled.querySelectorAll('select#status option')
    ).map((el) => el.getAttribute('value'));
    expect(compiled.querySelector('select#status')).toBeTruthy();
    expect(leadGroup?.classList.contains('half-width')).toBe(true);
    expect(statusOptions).toEqual(['PENDING', 'CONFIRMED']);

    component.editablePendingEdit.set(false);
    fixture.detectChanges();
    expect(compiled.querySelector('select#status')).toBeNull();
    expect(leadGroup?.classList.contains('full-width')).toBe(true);
  });

  it('should render running projects dropdown and reject whitespace-only leadName values', () => {
    const compiled = fixture.nativeElement as HTMLElement;
    const options = Array.from(
      compiled.querySelectorAll('select#projectName option')
    ).map((el) => el.textContent?.trim());

    expect(options).toContain('VG Global Pricing and Subscription');
    expect(options).toContain('VG Pay Mobile');
    expect(options).toContain('VG Payment Device');
    expect(options).toContain('VG CAres Global');

    component.form.patchValue({
      roomId: 'room-b',
      projectName: '',
      meetingDate: '2026-11-20',
      fromTime: '14:00',
      toTime: '15:00',
      meetingType: 'Sprint Planning',
      leadName: '  ',
    });

    expect(component.form.get('projectName')?.hasError('required')).toBe(true);
    expect(component.form.get('leadName')?.hasError('trimmedMinLength')).toBe(true);
    expect(component.form.invalid).toBe(true);
  });

  it('should re-map meetingType once MasterDataService finishes loading in edit mode and link aria-describedby errors', async () => {
    const masterMock = TestBed.inject(MasterDataService) as unknown as {
      meetingTypes: ReturnType<typeof signal>;
    };
    masterMock.meetingTypes.set([]);
    meetingServiceMock.getMeetingById.mockReturnValueOnce(
      of({
        ...existingMeeting,
        status: 'PENDING',
        description: 'Sprint Planning',
      })
    );

    component.isEditMode.set(true);
    component.editingMeetingId.set('m-exist-1');
    component.loadMeetingForEdit('m-exist-1');
    fixture.detectChanges();

    masterMock.meetingTypes.set([
      { code: 'SPRINT_PLANNING', label: 'Sprint Planning', requiresCustomReason: false },
      { code: 'OTHER', label: 'Other', requiresCustomReason: true },
    ]);
    fixture.detectChanges();
    await fixture.whenStable();

    expect(component.form.get('meetingType')?.value).toBe('SPRINT_PLANNING');
    expect(component.form.get('otherReason')?.value).toBe('');

    component.form.patchValue({ roomId: '', projectName: '' });
    component.form.markAllAsTouched();
    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('#roomId')?.getAttribute('aria-describedby')).toBe('roomId-error');
    expect(compiled.querySelector('#projectName')?.getAttribute('aria-describedby')).toBe('projectName-error');
  });
});
