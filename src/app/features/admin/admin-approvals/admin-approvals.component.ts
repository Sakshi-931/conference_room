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
  Meeting,
  RunningProject,
} from '../../../core/models/meeting.model';
import { ConfirmDialogService } from '../../../core/services/confirm-dialog.service';
import { MasterDataService } from '../../../core/services/master-data.service';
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

  readonly managedProjects = computed<RunningProject[]>(
    () => this.projectService.allProjects?.() ?? this.projectService.projects()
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
  readonly pageSizeOptions = computed(
    () =>
      this.masterData.pageSizeOptions?.() ??
      this.reviewedPagination.pageSizeOptions
  );

  ngOnInit(): void {
    void this.masterData.load();
    void this.meetingService.loadRooms?.();
    this.loadMeetings();
    void this.projectService.loadProjects();
  }

  retryMeetings(): void {
    this.loadMeetings(true);
  }

  retryProjects(): void {
    void this.projectService.loadProjects(true);
  }

  private loadMeetings(force = false): void {
    this.meetingService
      .getMeetings({ force, includeAllPending: true })
      .subscribe({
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
    const cleanReason = this.rejectionReason().trim();
    if (cleanReason.length > 500) {
      this.feedback.show(
        'error',
        'Rejection reason cannot exceed 500 characters.'
      );
      return;
    }

    this.processingId.set(meeting.id);
    this.meetingService
      .rejectMeeting(meeting.id, cleanReason)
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
