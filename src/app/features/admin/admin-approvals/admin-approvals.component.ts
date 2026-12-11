import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import {
  AvailabilityResult,
  ConferenceRoom,
  MasterLookupItem,
  Meeting,
  RunningProject,
} from '../../../core/models/meeting.model';
import { ConfirmDialogService } from '../../../core/services/confirm-dialog.service';
import {
  AppSettingItem,
  MasterDataService,
} from '../../../core/services/master-data.service';
import { MeetingService } from '../../../core/services/meeting.service';
import { ProjectService } from '../../../core/services/project.service';
import { formatIstTime12 } from '../../../core/utils/availability.util';
import { createAutoClearFeedback } from '../../../core/utils/feedback-timer.util';
import { createPagination } from '../../../core/utils/pagination.util';

@Component({
  selector: 'app-admin-approvals',
  standalone: true,
  imports: [DatePipe, FormsModule, RouterLink],
  templateUrl: './admin-approvals.component.html',
  styleUrl: './admin-approvals.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AdminApprovalsComponent implements OnInit {
  readonly meetingService = inject(MeetingService);
  readonly projectService = inject(ProjectService);
  readonly masterData = inject(MasterDataService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly destroyRef = inject(DestroyRef);

  readonly rooms = computed<ConferenceRoom[]>(
    () => this.meetingService.rooms?.() ?? []
  );

  readonly rejectingId = signal<string | null>(null);
  readonly rejectionReason = signal<string>('');
  readonly processingId = signal<string | null>(null);
  readonly newProjectName = signal<string>('');
  readonly projectSaving = signal<boolean>(false);
  readonly masterTab = signal<'projects' | 'rooms' | 'meetingTypes' | 'settings'>('projects');

  readonly newRoomName = signal<string>('');
  readonly newRoomCapacity = signal<string>('');
  readonly roomSaving = signal<boolean>(false);

  readonly newMeetingTypeLabel = signal<string>('');
  readonly newMeetingTypeRequiresReason = signal<boolean>(false);
  readonly meetingTypeSaving = signal<boolean>(false);

  readonly settingDrafts = signal<Record<string, string>>({});
  readonly savingSettingKey = signal<string | null>(null);

  readonly managedProjects = computed<RunningProject[]>(
    () => this.projectService.allProjects?.() ?? this.projectService.projects()
  );
  readonly managedMeetingTypes = computed<MasterLookupItem[]>(
    () => this.masterData.allMeetingTypes?.() ?? this.masterData.meetingTypes()
  );
  readonly managedSettings = computed<AppSettingItem[]>(
    () => this.masterData.settingsList?.() ?? []
  );

  private readonly feedback = createAutoClearFeedback(
    this.destroyRef,
    this.masterData.feedbackDurationMs()
  );
  readonly feedbackMessage = this.feedback.message;

  readonly pendingRequests = computed<Meeting[]>(() =>
    this.meetingService
      .meetings()
      .filter((m) => m.status === 'PENDING')
      .sort(
        (a, b) =>
          new Date(a.fromTime).getTime() - new Date(b.fromTime).getTime()
      )
  );

  readonly reviewedRequests = computed<Meeting[]>(() =>
    this.meetingService
      .meetings()
      .filter((m) => m.status === 'CONFIRMED' || m.status === 'REJECTED')
      .sort(
        (a, b) =>
          new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      )
  );

  readonly reviewedPagination = createPagination(
    this.reviewedRequests,
    this.masterData.defaultAdminDecisionsPageSize()
  );
  readonly pageSizeOptions = computed(() => this.reviewedPagination.pageSizeOptions);

  ngOnInit(): void {
    void this.masterData.load();
    void this.meetingService.loadRooms?.(true);
    this.loadMeetings();
    void this.projectService.loadProjects();
  }

  retryMeetings(): void {
    this.loadMeetings();
  }

  retryProjects(): void {
    void this.projectService.loadProjects();
  }

  retryMasterData(): void {
    void this.masterData.load(true);
  }

  private loadMeetings(): void {
    this.meetingService.getMeetings().subscribe({
      error: (error: unknown) => {
        this.feedback.show(
          'error',
          error instanceof Error && error.message
            ? error.message
            : 'Unable to load booking requests.'
        );
      },
    });
  }

  async onAddProject(): Promise<void> {
    const trimmed = this.newProjectName().trim();
    if (trimmed.length < 3 || trimmed.length > 100) {
      this.feedback.show(
        'error',
        'Project name must be between 3 and 100 characters.'
      );
      return;
    }

    this.projectSaving.set(true);
    try {
      const created = await this.projectService.addProject(trimmed);
      if (!created) {
        this.feedback.show(
          'error',
          this.projectService.error() || 'Unable to add project.'
        );
        return;
      }

      this.newProjectName.set('');
      this.feedback.show(
        'success',
        `Added "${created.name}" to currently running projects.`
      );
    } finally {
      this.projectSaving.set(false);
    }
  }

  async onRemoveProject(project: RunningProject): Promise<void> {
    const confirmed = await this.confirmDialog.confirm({
      title: 'Remove Running Project',
      message: `Remove "${project.name}" from currently running projects? Existing past and pending meetings will still keep their project name.`,
      confirmLabel: 'Remove Project',
      cancelLabel: 'Keep Project',
      variant: 'danger',
    });
    if (!confirmed) {
      return;
    }

    const removed = await this.projectService.removeProject(project.id);
    if (!removed) {
      this.feedback.show(
        'error',
        this.projectService.error() || 'Unable to remove project.'
      );
      return;
    }

    this.feedback.show(
      'success',
      `Removed "${project.name}" from currently running projects.`
    );
  }

  async onToggleProject(project: RunningProject): Promise<void> {
    const nextActive = project.isActive === false;
    const ok = await this.projectService.toggleProjectActive(project.id, nextActive);
    if (!ok) {
      this.feedback.show(
        'error',
        this.projectService.error() || 'Unable to update project status.'
      );
      return;
    }

    this.feedback.show(
      'success',
      `${nextActive ? 'Activated' : 'Archived'} project "${project.name}".`
    );
  }

  async onAddRoom(): Promise<void> {
    const trimmed = this.newRoomName().trim();
    if (trimmed.length < 2 || trimmed.length > 80) {
      this.feedback.show(
        'error',
        'Room name must be between 2 and 80 characters.'
      );
      return;
    }

    const capRaw = this.newRoomCapacity().trim();
    const parsedCap = capRaw ? Number(capRaw) : null;
    if (capRaw && (!Number.isInteger(parsedCap) || (parsedCap ?? 0) <= 0)) {
      this.feedback.show('error', 'Room capacity must be a positive whole number.');
      return;
    }

    this.roomSaving.set(true);
    try {
      const created = await this.meetingService.addRoom(trimmed, parsedCap);
      if (!created) {
        this.feedback.show(
          'error',
          this.meetingService.error() ||
            'Unable to add room. It may already exist.'
        );
        return;
      }

      this.newRoomName.set('');
      this.newRoomCapacity.set('');
      this.feedback.show('success', `Added conference room "${created.name}".`);
    } catch (error: unknown) {
      this.feedback.show(
        'error',
        this.getErrorMessage(error, 'Unable to add conference room.')
      );
    } finally {
      this.roomSaving.set(false);
    }
  }

  async onToggleRoom(room: ConferenceRoom): Promise<void> {
    const nextActive = room.isActive === false;
    try {
      const ok = await this.meetingService.toggleRoomActive(room.id, nextActive);
      if (!ok) {
        this.feedback.show(
          'error',
          this.meetingService.error() || 'Unable to update room status.'
        );
        return;
      }

      this.feedback.show(
        'success',
        `${nextActive ? 'Activated' : 'Archived'} room "${room.name}".`
      );
    } catch (error: unknown) {
      this.feedback.show(
        'error',
        this.getErrorMessage(error, 'Unable to update room status.')
      );
    }
  }

  async onAddMeetingType(): Promise<void> {
    const trimmed = this.newMeetingTypeLabel().trim();
    if (trimmed.length < 2 || trimmed.length > 60) {
      this.feedback.show(
        'error',
        'Meeting type must be between 2 and 60 characters.'
      );
      return;
    }

    this.meetingTypeSaving.set(true);
    try {
      const created = await this.masterData.addMeetingType(
        trimmed,
        this.newMeetingTypeRequiresReason()
      );
      if (!created) {
        this.feedback.show(
          'error',
          this.masterData.error() || 'Unable to add meeting type.'
        );
        return;
      }

      this.newMeetingTypeLabel.set('');
      this.newMeetingTypeRequiresReason.set(false);
      this.feedback.show('success', `Added meeting type "${created.label}".`);
    } catch (error: unknown) {
      this.feedback.show(
        'error',
        this.getErrorMessage(error, 'Unable to add meeting type.')
      );
    } finally {
      this.meetingTypeSaving.set(false);
    }
  }

  async onToggleMeetingType(item: MasterLookupItem): Promise<void> {
    const nextActive = !item.isActive;
    try {
      const ok = await this.masterData.toggleLookupActive(item.id, nextActive);
      if (!ok) {
        this.feedback.show(
          'error',
          this.masterData.error() || 'Unable to update meeting type status.'
        );
        return;
      }

      this.feedback.show(
        'success',
        `${nextActive ? 'Activated' : 'Archived'} meeting type "${item.label}".`
      );
    } catch (error: unknown) {
      this.feedback.show(
        'error',
        this.getErrorMessage(error, 'Unable to update meeting type status.')
      );
    }
  }

  getSettingDraft(item: AppSettingItem): string {
    const drafts = this.settingDrafts();
    return Object.prototype.hasOwnProperty.call(drafts, item.key)
      ? drafts[item.key]
      : item.value;
  }

  setSettingDraft(key: string, value: string): void {
    this.settingDrafts.update((curr) => ({ ...curr, [key]: value }));
  }

  async onSaveSetting(item: AppSettingItem): Promise<void> {
    const nextValue = this.getSettingDraft(item);
    this.savingSettingKey.set(item.key);
    try {
      const ok = await this.masterData.updateAppSetting(item.key, nextValue);
      if (!ok) {
        this.feedback.show(
          'error',
          this.masterData.error() || `Unable to update setting "${item.key}".`
        );
        return;
      }
      this.settingDrafts.update((curr) => {
        const copy = { ...curr };
        delete copy[item.key];
        return copy;
      });
      this.feedback.show('success', `Saved setting "${item.key}".`);
    } catch (error: unknown) {
      this.feedback.show(
        'error',
        this.getErrorMessage(error, `Unable to update setting "${item.key}".`)
      );
    } finally {
      this.savingSettingKey.set(null);
    }
  }

  private getErrorMessage(error: unknown, fallback: string): string {
    return error instanceof Error && error.message ? error.message : fallback;
  }

  getRoomName(roomId: string): string {
    return this.rooms().find((r) => r.id === roomId)?.name ?? roomId;
  }

  getSlotCheck(meeting: Meeting): AvailabilityResult {
    return this.meetingService.checkAvailability(
      meeting.roomId,
      meeting.fromTime,
      meeting.toTime,
      meeting.id
    );
  }

  formatConflictTime(isoStr: string): string {
    return formatIstTime12(isoStr, this.masterData.timezone());
  }

  onApprove(meeting: Meeting): void {
    const check = this.getSlotCheck(meeting);
    if (check.status === 'UNAVAILABLE') {
      this.feedback.show(
        'error',
        'Cannot approve this slot because it overlaps an existing CONFIRMED booking.'
      );
      return;
    }

    this.processingId.set(meeting.id);
    this.meetingService.approveMeeting(meeting.id).subscribe({
      next: () => {
        this.processingId.set(null);
        this.feedback.show(
          'success',
          `Approved "${meeting.projectName}". Employee has been notified.`
        );
      },
      error: (err) => {
        this.processingId.set(null);
        this.feedback.show('error', err.message || 'Unable to approve request.');
      },
    });
  }

  openRejectForm(meetingId: string): void {
    this.rejectingId.set(meetingId);
    this.rejectionReason.set('');
  }

  cancelRejectForm(): void {
    this.rejectingId.set(null);
    this.rejectionReason.set('');
  }

  confirmReject(meeting: Meeting): void {
    this.processingId.set(meeting.id);
    this.meetingService
      .rejectMeeting(meeting.id, this.rejectionReason())
      .subscribe({
        next: () => {
          this.processingId.set(null);
          this.rejectingId.set(null);
          this.rejectionReason.set('');
          this.feedback.show(
            'success',
            `Rejected "${meeting.projectName}". Employee has been notified.`
          );
        },
        error: (err) => {
          this.processingId.set(null);
          this.feedback.show('error', err.message || 'Unable to reject request.');
        },
      });
  }
}
