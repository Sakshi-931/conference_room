import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DatePipe } from '@angular/common';
import {
  AbstractControl,
  FormBuilder,
  FormGroup,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  AvailabilityResult,
  ConferenceRoom,
  CreateMeetingRequest,
  Meeting,
  MeetingStatus,
  MeetingStatusOption,
  UpdateMeetingRequest,
} from '../../../core/models/meeting.model';
import { AuthService } from '../../../core/services/auth.service';
import {
  MasterDataService,
  MeetingTypeOption,
  normalizeLookupCode,
} from '../../../core/services/master-data.service';
import { MeetingService } from '../../../core/services/meeting.service';
import { ProjectService } from '../../../core/services/project.service';
import {
  findPendingOverlaps,
  formatIstDateKey,
  formatIstTime12,
  formatIstTime24,
  isSameCalendarDayIst,
  isValidTimeRange,
  toIstIsoString,
} from '../../../core/utils/availability.util';
import { trimmedMinLengthValidator } from '../../../core/utils/form-validators.util';

function createTimeWindowValidator(masterData: MasterDataService) {
  return (group: AbstractControl): ValidationErrors | null => {
    const meetingDate = group.get('meetingDate')?.value as string | null;
    const fromTime = group.get('fromTime')?.value as string | null;
    const toTime = group.get('toTime')?.value as string | null;

    if (!fromTime || !toTime) {
      return null;
    }

    const datePrefix = meetingDate || new Date().toISOString().slice(0, 10);
    const offset = masterData.timezoneOffset();
    const tz = masterData.timezone();
    const fromIso = toIstIsoString(datePrefix, fromTime, offset);
    const toIso = toIstIsoString(datePrefix, toTime, offset);

    if (!isValidTimeRange(fromIso, toIso)) {
      return { invalidTimeRange: true };
    }

    if (!isSameCalendarDayIst(fromIso, toIso, tz)) {
      return { crossDayBooking: true };
    }

    return null;
  };
}

@Component({
  selector: 'app-meeting-form',
  standalone: true,
  imports: [ReactiveFormsModule, RouterLink, DatePipe],
  templateUrl: './meeting-form.component.html',
  styleUrl: './meeting-form.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MeetingFormComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly destroyRef = inject(DestroyRef);
  readonly meetingService = inject(MeetingService);
  readonly authService = inject(AuthService);
  readonly projectService = inject(ProjectService);
  readonly masterData = inject(MasterDataService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly archivedEditRoomId = signal<string | null>(null);
  readonly rooms = computed<ConferenceRoom[]>(() => {
    const active =
      this.meetingService.activeRooms?.() ?? this.meetingService.rooms?.() ?? [];
    const archivedId = this.archivedEditRoomId();
    if (archivedId && !active.some((r) => r.id === archivedId)) {
      const archived = (this.meetingService.rooms?.() ?? []).find(
        (r) => r.id === archivedId
      );
      if (archived) {
        return [...active, archived];
      }
    }
    return active;
  });
  readonly archivedEditProject = signal<string | null>(null);
  readonly projectOptions = computed<string[]>(() => {
    const names = this.projectService.projects().map((p) => p.name);
    const archived = this.archivedEditProject()?.trim();
    if (archived && !names.includes(archived)) {
      return [...names, archived];
    }
    return names;
  });
  readonly meetingTypeOptions = this.masterData.meetingTypes;
  readonly statusOptions = computed<MeetingStatusOption[]>(() => {
    const all =
      this.masterData.meetingStatusOptions?.() ??
      this.masterData.meetingStatuses().map((code) => ({ code, label: code }));
    return all.filter((s) => s.code === 'PENDING' || s.code === 'CONFIRMED');
  });
  readonly isEditMode = signal<boolean>(false);
  readonly editingMeetingId = signal<string | null>(null);
  readonly editablePendingEdit = signal<boolean>(true);
  readonly showApprovalStatusField = computed<boolean>(
    () =>
      this.authService.isSuperAdmin() &&
      this.isEditMode() &&
      this.editablePendingEdit()
  );

  readonly isSubmitting = signal<boolean>(false);
  readonly conflictError = signal<string | null>(null);
  readonly pendingNotice = signal<string | null>(null);
  readonly submitError = signal<string | null>(null);
  readonly scheduleError = signal<string | null>(null);

  readonly selectedRoomId = signal<string>('');
  readonly selectedDate = signal<string>('');
  readonly selectedMeetingType = signal<string>('');
  readonly isOtherMeetingType = computed(() => {
    const matched = this.resolveMeetingTypeOption(this.selectedMeetingType());
    return Boolean(matched?.requiresCustomReason);
  });

  readonly dayMeetingsForSelection = computed<Meeting[]>(() => {
    const roomId = this.selectedRoomId();
    const dateKey = this.selectedDate();
    if (!roomId || !dateKey) {
      return [];
    }

    const editId = this.editingMeetingId();
    return this.meetingService
      .meetings()
      .filter(
        (m) =>
          m.id !== editId &&
          m.roomId === roomId &&
          (m.status === 'CONFIRMED' || m.status === 'PENDING') &&
          formatIstDateKey(m.fromTime, this.masterData.timezone()) === dateKey
      )
      .sort(
        (a, b) =>
          new Date(a.fromTime).getTime() - new Date(b.fromTime).getTime()
      );
  });

  readonly form: FormGroup = this.fb.group(
    {
      roomId: ['', [Validators.required]],
      projectName: ['', [Validators.required]],
      meetingDate: ['', [Validators.required]],
      fromTime: ['', [Validators.required]],
      toTime: ['', [Validators.required]],
      meetingType: ['', [Validators.required]],
      otherReason: [''],
      leadName: [
        '',
        [
          Validators.required,
          trimmedMinLengthValidator(2),
          Validators.maxLength(100),
        ],
      ],
      status: ['PENDING' as MeetingStatus, [Validators.required]],
    },
    { validators: [createTimeWindowValidator(this.masterData)] }
  );

  private autoPrefilledLead = '';
  private loadedEditDescription: string | null = null;

  constructor() {
    effect(() => {
      const displayName = this.authService.displayName();
      if (this.isEditMode()) {
        return;
      }
      const leadCtrl = this.form.get('leadName');
      if (!leadCtrl || leadCtrl.dirty) {
        return;
      }
      const currentValue = (leadCtrl.value as string | null) ?? '';
      if (
        displayName &&
        displayName !== 'User' &&
        (!currentValue || currentValue === this.autoPrefilledLead)
      ) {
        this.autoPrefilledLead = displayName;
        leadCtrl.setValue(displayName, { emitEvent: false });
      }
    });

    effect(() => {
      this.masterData.meetingTypes();
      if (
        !this.isEditMode() ||
        this.loadedEditDescription === null ||
        this.form.get('meetingType')?.dirty ||
        this.form.get('otherReason')?.dirty
      ) {
        return;
      }

      const wasDisabled = this.form.disabled;
      this.applyMeetingTypeFromDescription(this.loadedEditDescription);
      if (wasDisabled) {
        this.form.disable({ emitEvent: false });
      }
    });
  }

  ngOnInit(): void {
    void this.masterData.load();
    void this.projectService.loadProjects();
    const roomsLoad = this.meetingService.loadRooms();
    const id = this.route.snapshot.paramMap.get('id');
    const queryRoomId = this.route.snapshot.queryParamMap.get('roomId');
    if (queryRoomId && !id) {
      this.applyQueryRoomId(queryRoomId);
      void roomsLoad.then(() => this.applyQueryRoomId(queryRoomId));
    }

    if (this.meetingService.meetings().length === 0) {
      this.loadScheduleMeetings();
    }

    if (id) {
      this.isEditMode.set(true);
      this.editingMeetingId.set(id);
      this.loadMeetingForEdit(id);
    }

    let lastAvailabilityKey: string | null = null;
    this.form.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((val) => {
        const roomId = val.roomId ?? '';
        const meetingDate = val.meetingDate ?? '';
        const meetingType = val.meetingType ?? '';

        if (this.selectedRoomId() !== roomId) {
          this.selectedRoomId.set(roomId);
        }
        if (this.selectedDate() !== meetingDate) {
          this.selectedDate.set(meetingDate);
        }
        if (this.selectedMeetingType() !== meetingType) {
          this.syncMeetingTypeValidation(meetingType);
        }

        const availabilityKey = JSON.stringify([
          roomId,
          meetingDate,
          val.fromTime ?? '',
          val.toTime ?? '',
        ]);
        if (availabilityKey !== lastAvailabilityKey) {
          lastAvailabilityKey = availabilityKey;
          this.validateAvailabilityLive();
        }
      });
  }

  retryScheduleLoad(): void {
    this.loadScheduleMeetings();
  }

  retryMasterDataLoad(): void {
    void this.masterData.load(true);
  }

  private loadScheduleMeetings(): void {
    this.scheduleError.set(null);
    this.meetingService.getMeetings().subscribe({
      error: (err: unknown) => {
        this.scheduleError.set(
          err instanceof Error && err.message
            ? err.message
            : 'Unable to load existing bookings. Please try again.'
        );
      },
    });
  }

  private applyQueryRoomId(roomId: string): void {
    const currentRoomId = this.form.get('roomId')?.value as string | null;
    if (
      (currentRoomId && currentRoomId !== roomId) ||
      !this.rooms().some((room) => room.id === roomId)
    ) {
      return;
    }

    this.form.patchValue({ roomId });
    this.selectedRoomId.set(roomId);
  }

  private resolveMeetingTypeOption(
    rawValue: string,
    candidates: readonly MeetingTypeOption[] = this.meetingTypeOptions()
  ): MeetingTypeOption | undefined {
    const trimmed = rawValue.trim();
    if (!trimmed) {
      return undefined;
    }
    const normalizedInput = normalizeLookupCode(trimmed);
    const lowerInput = trimmed.toLowerCase();
    return candidates.find(
      (opt) =>
        opt.code === trimmed ||
        opt.label === trimmed ||
        normalizeLookupCode(opt.code) === normalizedInput ||
        opt.label.trim().toLowerCase() === lowerInput
    );
  }

  private syncMeetingTypeValidation(meetingType: string): void {
    this.selectedMeetingType.set(meetingType);
    const reasonControl = this.form.get('otherReason');
    if (!reasonControl) {
      return;
    }

    const selectedMeta = this.resolveMeetingTypeOption(meetingType);
    const requiresReason = Boolean(selectedMeta?.requiresCustomReason);

    if (requiresReason) {
      reasonControl.setValidators([
        Validators.required,
        trimmedMinLengthValidator(5),
        Validators.maxLength(500),
      ]);
    } else {
      reasonControl.clearValidators();
    }
    reasonControl.updateValueAndValidity({ emitEvent: false });
  }

  private applyMeetingTypeFromDescription(
    rawDescription: string
  ): { resolvedType: string; resolvedOtherReason: string } {
    const builtInTypes = this.meetingTypeOptions().filter(
      (opt) => !opt.requiresCustomReason
    );
    const matchedBuiltIn = this.resolveMeetingTypeOption(
      rawDescription,
      builtInTypes
    );
    const otherOptionCode =
      this.meetingTypeOptions().find((opt) => opt.requiresCustomReason)
        ?.code ?? 'OTHER';
    const resolvedType = matchedBuiltIn
      ? matchedBuiltIn.code
      : otherOptionCode;
    const resolvedOtherReason = matchedBuiltIn ? '' : rawDescription;

    this.syncMeetingTypeValidation(resolvedType);
    this.form.patchValue(
      {
        meetingType: resolvedType,
        otherReason: resolvedOtherReason,
      },
      { emitEvent: false }
    );
    return { resolvedType, resolvedOtherReason };
  }

  loadMeetingForEdit(id: string): void {
    this.meetingService.getMeetingById(id).subscribe({
      next: (meeting) => {
        const tz = this.masterData.timezone();
        const istDate = formatIstDateKey(meeting.fromTime, tz);
        const fromClock = formatIstTime24(meeting.fromTime, tz);
        const toClock = formatIstTime24(meeting.toTime, tz);
        const rawDescription = meeting.description?.trim() ?? '';
        this.loadedEditDescription = rawDescription;

        this.archivedEditRoomId.set(meeting.roomId);
        this.archivedEditProject.set(meeting.projectName);
        this.selectedRoomId.set(meeting.roomId);
        this.selectedDate.set(istDate);
        const { resolvedType, resolvedOtherReason } =
          this.applyMeetingTypeFromDescription(rawDescription);

        this.editablePendingEdit.set(meeting.status === 'PENDING');
        this.form.patchValue({
          roomId: meeting.roomId,
          projectName: meeting.projectName,
          meetingDate: istDate,
          fromTime: fromClock,
          toTime: toClock,
          meetingType: resolvedType,
          otherReason: resolvedOtherReason,
          leadName: meeting.leadName,
          status: meeting.status,
        });

        if (meeting.status !== 'PENDING') {
          this.form.disable({ emitEvent: false });
          this.submitError.set(
            `This request is ${meeting.status} and cannot be edited. Editing is only enabled for PENDING requests.`
          );
        }
      },
      error: (err) => {
        this.submitError.set(err.message || 'Unable to load meeting for editing.');
      },
    });
  }

  validateAvailabilityLive(): void {
    const roomId = this.form.get('roomId')?.value as string;
    const meetingDate = this.form.get('meetingDate')?.value as string;
    const fromTime = this.form.get('fromTime')?.value as string;
    const toTime = this.form.get('toTime')?.value as string;

    if (!roomId || !meetingDate || !fromTime || !toTime) {
      this.conflictError.set(null);
      this.pendingNotice.set(null);
      return;
    }

    const tz = this.masterData.timezone();
    const offset = this.masterData.timezoneOffset();
    const fromIso = toIstIsoString(meetingDate, fromTime, offset);
    const toIso = toIstIsoString(meetingDate, toTime, offset);

    if (!isSameCalendarDayIst(fromIso, toIso, tz)) {
      this.conflictError.set(null);
      this.pendingNotice.set(null);
      return;
    }

    const check = this.meetingService.checkAvailability(
      roomId,
      fromIso,
      toIso,
      this.editingMeetingId() ?? undefined
    );

    let conflictMessage: string | null = null;
    let pendingMessage: string | null = null;
    if (check.status === 'UNAVAILABLE' && check.conflictingMeeting) {
      const room = this.rooms().find((r) => r.id === roomId)?.name ?? roomId;
      const conflict = check.conflictingMeeting;
      const conflictStart = formatIstTime12(conflict.fromTime, tz);
      const conflictEnd = formatIstTime12(conflict.toTime, tz);
      conflictMessage =
        `Room Conflict: ${room} is already confirmed for "${conflict.projectName}" (Lead: ${conflict.leadName}) between ${conflictStart} and ${conflictEnd}.`;
    } else {
      const pendingMatches = findPendingOverlaps(
        roomId,
        fromIso,
        toIso,
        this.meetingService.meetings(),
        this.editingMeetingId() ?? undefined
      );

      if (pendingMatches.length > 0) {
        pendingMessage =
          `${pendingMatches.length} pending request(s) already overlap this time window. Your request can still be submitted for Super Admin review.`;
      }
    }

    this.conflictError.set(conflictMessage);
    this.pendingNotice.set(pendingMessage);
  }

  async onSubmit(): Promise<void> {
    this.submitError.set(null);

    if (this.isSubmitting()) {
      return;
    }

    if (this.form.disabled || this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const {
      roomId,
      projectName,
      meetingDate,
      fromTime,
      toTime,
      meetingType,
      otherReason,
      leadName,
      status,
    } = this.form.value as {
      roomId: string;
      projectName: string;
      meetingDate: string;
      fromTime: string;
      toTime: string;
      meetingType: string;
      otherReason: string;
      leadName: string;
      status: MeetingStatus;
    };

    const selectedMeta = this.resolveMeetingTypeOption(meetingType);
    const requiresReason = Boolean(selectedMeta?.requiresCustomReason);
    const description = requiresReason
      ? (otherReason ?? '').trim()
      : (selectedMeta?.label ?? meetingType);

    const tz = this.masterData.timezone();
    const offset = this.masterData.timezoneOffset();
    const fromIso = toIstIsoString(meetingDate, fromTime, offset);
    const toIso = toIstIsoString(meetingDate, toTime, offset);

    if (!isSameCalendarDayIst(fromIso, toIso, tz)) {
      this.submitError.set(
        `Meetings must have a valid time range on the same calendar day (${tz}).`
      );
      return;
    }

    this.isSubmitting.set(true);
    let check: AvailabilityResult;
    try {
      check = this.meetingService.checkAvailabilityServer
        ? await this.meetingService.checkAvailabilityServer(
            roomId,
            fromIso,
            toIso,
            this.editingMeetingId() ?? undefined
          )
        : this.meetingService.checkAvailability(
            roomId,
            fromIso,
            toIso,
            this.editingMeetingId() ?? undefined
          );
    } catch (err: unknown) {
      this.isSubmitting.set(false);
      this.submitError.set(
        err instanceof Error && err.message
          ? err.message
          : 'Unable to verify room availability. Please try again.'
      );
      return;
    }

    if (check.status === 'UNAVAILABLE') {
      this.isSubmitting.set(false);
      const room = this.rooms().find((r) => r.id === roomId)?.name ?? roomId;
      const conflict = check.conflictingMeeting;
      const conflictDetails = conflict ? ` with "${conflict.projectName}"` : '';
      this.conflictError.set(
        `Cannot submit booking. A confirmed conflict exists in ${room}${conflictDetails}.`
      );
      return;
    }

    const effectiveStatus: MeetingStatus = this.authService.isSuperAdmin()
      ? this.isEditMode()
        ? status
        : 'CONFIRMED'
      : 'PENDING';

    if (this.isEditMode() && this.editingMeetingId()) {
      const updatePayload: UpdateMeetingRequest = {
        roomId,
        projectName,
        fromTime: fromIso,
        toTime: toIso,
        description,
        leadName,
        status: effectiveStatus,
      };

      this.meetingService
        .updateMeeting(this.editingMeetingId()!, updatePayload)
        .subscribe({
          next: () => {
            this.isSubmitting.set(false);
            this.router.navigate(['/meetings']);
          },
          error: (err) => {
            this.isSubmitting.set(false);
            this.submitError.set(err.message || 'Unable to update meeting.');
          },
        });
    } else {
      const createPayload: CreateMeetingRequest = {
        roomId,
        projectName,
        fromTime: fromIso,
        toTime: toIso,
        description,
        leadName,
        status: effectiveStatus,
      };

      this.meetingService.createMeeting(createPayload).subscribe({
        next: () => {
          this.isSubmitting.set(false);
          this.router.navigate(['/meetings']);
        },
        error: (err) => {
          this.isSubmitting.set(false);
          this.submitError.set(err.message || 'Unable to submit booking request.');
        },
      });
    }
  }
}
