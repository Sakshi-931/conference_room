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
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ConferenceRoom, Meeting } from '../../../core/models/meeting.model';
import { AuthService } from '../../../core/services/auth.service';
import { ConfirmDialogService } from '../../../core/services/confirm-dialog.service';
import { MasterDataService } from '../../../core/services/master-data.service';
import { MeetingService } from '../../../core/services/meeting.service';
import { createAutoClearFeedback } from '../../../core/utils/feedback-timer.util';
import {
  canCancelMeeting,
  canDeleteMeeting,
  canEditMeeting,
} from '../../../core/utils/meeting-permissions.util';

@Component({
  selector: 'app-meeting-details',
  standalone: true,
  imports: [RouterLink, DatePipe],
  templateUrl: './meeting-details.component.html',
  styleUrl: './meeting-details.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MeetingDetailsComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly destroyRef = inject(DestroyRef);
  readonly meetingService = inject(MeetingService);
  readonly authService = inject(AuthService);
  readonly masterData = inject(MasterDataService);

  readonly rooms = computed<ConferenceRoom[]>(
    () => this.meetingService.rooms?.() ?? []
  );
  readonly meeting = signal<Meeting | null>(null);
  readonly detailsLoading = signal<boolean>(false);
  readonly actionSubmitting = signal<boolean>(false);
  readonly errorMessage = signal<string | null>(null);
  readonly now = signal<number>(Date.now());
  private loadGeneration = 0;

  private readonly feedback = createAutoClearFeedback(
    this.destroyRef,
    this.masterData.feedbackDurationMs()
  );

  constructor() {
    const timer = setInterval(() => {
      this.now.set(Date.now());
    }, this.masterData.liveClockRefreshMs());
    this.destroyRef.onDestroy(() => clearInterval(timer));
  }
  readonly feedbackMessage = this.feedback.message;

  readonly roomName = computed(() => {
    const m = this.meeting();
    if (!m) return '';
    return this.rooms().find((r) => r.id === m.roomId)?.name ?? m.roomId;
  });

  readonly canEdit = computed(() =>
    canEditMeeting(
      this.meeting(),
      this.authService.currentUser()?.id,
      this.authService.isSuperAdmin()
    )
  );

  readonly canSeeEditOption = computed(() => {
    const m = this.meeting();
    if (!m) return false;
    if (this.authService.isSuperAdmin()) return true;
    const userId = this.authService.currentUser()?.id;
    return !!userId && m.userId === userId;
  });

  readonly canCancel = computed(() =>
    canCancelMeeting(
      this.meeting(),
      this.authService.currentUser()?.id,
      this.authService.isSuperAdmin(),
      this.now()
    )
  );

  readonly canSeeCancelOption = computed(() => {
    const m = this.meeting();
    if (!m || m.status === 'CANCELLED' || m.status === 'REJECTED') {
      return false;
    }
    return this.canSeeEditOption();
  });

  readonly canDelete = computed(() =>
    canDeleteMeeting(
      this.meeting(),
      this.authService.currentUser()?.id,
      this.authService.isSuperAdmin()
    )
  );

  ngOnInit(): void {
    this.route.paramMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((params) => {
        const id = params.get('id');
        if (!id) {
          this.loadGeneration++;
          this.meeting.set(null);
          this.detailsLoading.set(false);
          this.errorMessage.set('No meeting ID provided.');
          return;
        }

        this.loadMeeting(id);
      });
  }

  loadMeeting(id: string): void {
    const generation = ++this.loadGeneration;
    this.errorMessage.set(null);
    const cachedMeeting = this.meetingService
      .meetings()
      .find((meeting) => meeting.id === id);
    this.meeting.set(cachedMeeting ?? null);
    this.detailsLoading.set(true);

    this.meetingService.getMeetingById(id).subscribe({
      next: (m) => {
        if (generation !== this.loadGeneration) {
          return;
        }
        this.meeting.set(m);
        this.detailsLoading.set(false);
      },
      error: (err) => {
        if (generation !== this.loadGeneration) {
          return;
        }
        this.detailsLoading.set(false);
        const message = err.message || 'Meeting not found.';
        if (this.meeting()) {
          this.feedback.show(
            'error',
            `Showing previously loaded details. Refresh failed: ${message}`
          );
        } else {
          this.errorMessage.set(message);
        }
      },
    });
  }

  async onCancel(): Promise<void> {
    const current = this.meeting();
    if (!current || !this.canCancel() || this.actionSubmitting()) return;

    const confirmed = await this.confirmDialog.confirm({
      title: 'Cancel Meeting Request',
      message: `Are you sure you want to cancel "${current.projectName}"? It will remain in history and release room availability.`,
      confirmLabel: 'Cancel Meeting',
      cancelLabel: 'Keep Booking',
      variant: 'warning',
    });
    if (!confirmed) return;

    this.actionSubmitting.set(true);
    this.meetingService.cancelMeeting(current.id).subscribe({
      next: (updated) => {
        this.actionSubmitting.set(false);
        this.meeting.set(updated);
        this.feedback.show('success', 'Meeting has been marked as CANCELLED.');
      },
      error: (err) => {
        this.actionSubmitting.set(false);
        this.feedback.show('error', err.message || 'Unable to cancel meeting.');
      },
    });
  }

  async onDelete(): Promise<void> {
    const current = this.meeting();
    if (!current || !this.canDelete() || this.actionSubmitting()) return;

    const confirmed = await this.confirmDialog.confirm({
      title: 'Delete Meeting',
      message: `Are you sure you want to delete "${current.projectName}"? It will be removed from active schedules while preserving audit history.`,
      confirmLabel: 'Delete Meeting',
      cancelLabel: 'Cancel',
      variant: 'danger',
    });
    if (!confirmed) return;

    this.actionSubmitting.set(true);
    this.meetingService.deleteMeeting(current.id).subscribe({
      next: () => {
        this.actionSubmitting.set(false);
        this.router.navigate(['/meetings']);
      },
      error: (err) => {
        this.actionSubmitting.set(false);
        this.feedback.show('error', err.message || 'Unable to delete meeting.');
      },
    });
  }
}
