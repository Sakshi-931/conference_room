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
import { RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import {
  ConferenceRoom,
  Meeting,
  MeetingStatusOption,
} from '../../../core/models/meeting.model';
import { AuthService } from '../../../core/services/auth.service';
import { ConfirmDialogService } from '../../../core/services/confirm-dialog.service';
import { MasterDataService } from '../../../core/services/master-data.service';
import { MeetingService } from '../../../core/services/meeting.service';
import { formatIstDateKey } from '../../../core/utils/availability.util';
import { downloadMeetingsExcel } from '../../../core/utils/excel-export.util';
import { createAutoClearFeedback } from '../../../core/utils/feedback-timer.util';
import {
  canCancelMeeting,
  canDeleteMeeting,
  canEditMeeting,
} from '../../../core/utils/meeting-permissions.util';
import { createPagination } from '../../../core/utils/pagination.util';

@Component({
  selector: 'app-meeting-list',
  standalone: true,
  imports: [RouterLink, DatePipe, FormsModule],
  templateUrl: './meeting-list.component.html',
  styleUrl: './meeting-list.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MeetingListComponent implements OnInit {
  readonly meetingService = inject(MeetingService);
  readonly authService = inject(AuthService);
  readonly masterData = inject(MasterDataService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly destroyRef = inject(DestroyRef);

  readonly rooms = computed<ConferenceRoom[]>(
    () => this.meetingService.rooms?.() ?? []
  );
  readonly statusOptions = computed<MeetingStatusOption[]>(
    () =>
      this.masterData.meetingStatusOptions?.() ??
      this.masterData.meetingStatuses().map((code) => ({ code, label: code }))
  );

  readonly roomFilter = signal<string>('ALL');
  readonly statusFilter = signal<string>('ALL');
  readonly dateFilter = signal<string>('');
  readonly now = signal<number>(Date.now());

  readonly actionBusyId = signal<string | null>(null);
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

  private readonly indexedMeetings = computed(() => {
    const tz = this.masterData.timezone();
    return this.meetingService
      .meetings()
      .map((meeting) => ({
        meeting,
        fromMs: Date.parse(meeting.fromTime),
        createdMs: Date.parse(meeting.createdAt),
        istDateKey: formatIstDateKey(meeting.fromTime, tz),
      }))
      .sort((a, b) => b.fromMs - a.fromMs || b.createdMs - a.createdMs);
  });

  readonly filteredMeetings = computed<Meeting[]>(() => {
    const room = this.roomFilter();
    const status = this.statusFilter();
    const date = this.dateFilter();

    return this.indexedMeetings()
      .filter((entry) => {
        if (room !== 'ALL' && entry.meeting.roomId !== room) {
          return false;
        }
        if (status !== 'ALL' && entry.meeting.status !== status) {
          return false;
        }
        if (date && entry.istDateKey !== date) {
          return false;
        }
        return true;
      })
      .map((entry) => entry.meeting);
  });

  private readonly pagination = createPagination(
    this.filteredMeetings,
    this.masterData.defaultMeetingsPageSize()
  );
  readonly pageSizeOptions = computed(
    () => this.masterData.pageSizeOptions?.() ?? this.pagination.pageSizeOptions
  );

  getStatusLabel(status: string): string {
    return (
      this.masterData.getStatusLabel?.(status) ??
      this.statusOptions().find((s) => s.code === status)?.label ??
      status
    );
  }
  readonly pageSize = this.pagination.pageSize;
  readonly currentPage = this.pagination.currentPage;
  readonly totalPages = this.pagination.totalPages;
  readonly safeCurrentPage = this.pagination.safeCurrentPage;
  readonly paginatedMeetings = this.pagination.paginatedItems;
  readonly paginationRange = this.pagination.range;
  readonly visiblePages = this.pagination.visiblePages;

  ngOnInit(): void {
    void this.masterData.load();
    this.meetingService.getMeetings().subscribe({ error: () => undefined });
  }

  onRefresh(): void {
    this.meetingService
      .getMeetings({ force: true })
      .subscribe({ error: () => undefined });
  }

  getRoomName(roomId: string): string {
    return this.rooms().find((r) => r.id === roomId)?.name ?? roomId;
  }

  canEdit(meeting: Meeting): boolean {
    return canEditMeeting(
      meeting,
      this.authService.currentUser()?.id,
      this.authService.isSuperAdmin()
    );
  }

  canSeeEditOption(meeting: Meeting): boolean {
    if (this.authService.isSuperAdmin()) {
      return true;
    }
    const userId = this.authService.currentUser()?.id;
    return !!userId && meeting.userId === userId;
  }

  canCancel(meeting: Meeting): boolean {
    return canCancelMeeting(
      meeting,
      this.authService.currentUser()?.id,
      this.authService.isSuperAdmin(),
      this.now()
    );
  }

  canSeeCancelOption(meeting: Meeting): boolean {
    if (meeting.status === 'CANCELLED' || meeting.status === 'REJECTED') {
      return false;
    }
    return this.canSeeEditOption(meeting);
  }

  canDelete(meeting: Meeting): boolean {
    return canDeleteMeeting(
      meeting,
      this.authService.currentUser()?.id,
      this.authService.isSuperAdmin()
    );
  }

  async onCancelMeeting(meeting: Meeting): Promise<void> {
    if (!this.canCancel(meeting) || this.actionBusyId() !== null) {
      return;
    }

    const confirmed = await this.confirmDialog.confirm({
      title: 'Cancel Meeting Request',
      message: `Are you sure you want to cancel "${meeting.projectName}"? It will remain in history and release room availability.`,
      confirmLabel: 'Cancel Meeting',
      cancelLabel: 'Keep Booking',
      variant: 'warning',
    });

    if (!confirmed) {
      return;
    }

    this.actionBusyId.set(meeting.id);
    this.meetingService.cancelMeeting(meeting.id).subscribe({
      next: () => {
        this.actionBusyId.set(null);
        this.feedback.show(
          'success',
          `Meeting "${meeting.projectName}" was cancelled.`
        );
      },
      error: (err) => {
        this.actionBusyId.set(null);
        this.feedback.show('error', err.message || 'Unable to cancel meeting.');
      },
    });
  }

  async onDeleteMeeting(meeting: Meeting): Promise<void> {
    if (!this.canDelete(meeting) || this.actionBusyId() !== null) {
      return;
    }

    const confirmed = await this.confirmDialog.confirm({
      title: 'Delete Meeting',
      message: `Are you sure you want to delete "${meeting.projectName}"? It will be removed from active schedules while preserving audit history.`,
      confirmLabel: 'Delete Meeting',
      cancelLabel: 'Cancel',
      variant: 'danger',
    });

    if (!confirmed) {
      return;
    }

    this.actionBusyId.set(meeting.id);
    this.meetingService.deleteMeeting(meeting.id).subscribe({
      next: () => {
        this.actionBusyId.set(null);
        this.feedback.show(
          'success',
          `Meeting "${meeting.projectName}" was deleted.`
        );
      },
      error: (err) => {
        this.actionBusyId.set(null);
        this.feedback.show('error', err.message || 'Unable to delete meeting.');
      },
    });
  }

  onExportExcel(): void {
    const list = this.filteredMeetings();
    if (list.length === 0) {
      this.feedback.show(
        'error',
        'No meetings match the current filters to export.'
      );
      return;
    }

    const filename = downloadMeetingsExcel(list, this.rooms(), {
      roomFilter: this.roomFilter(),
      statusFilter: this.statusFilter(),
      dateFilter: this.dateFilter(),
      timezone: this.masterData.timezone(),
      timezoneOffset: this.masterData.timezoneOffset(),
      timezoneLabel: this.masterData.timezoneLabel(),
      filePrefix: this.masterData.exportFilePrefix(),
    });
    this.feedback.show(
      'success',
      `Exported ${list.length} meeting(s) to ${filename}.`
    );
  }

  onRoomFilterChange(value: string): void {
    this.roomFilter.set(value);
    this.pagination.resetPage();
  }

  onStatusFilterChange(value: string): void {
    this.statusFilter.set(value);
    this.pagination.resetPage();
  }

  onDateFilterChange(value: string): void {
    this.dateFilter.set(value);
    this.pagination.resetPage();
  }

  onPageSizeChange(size: number | string): void {
    this.pagination.setPageSize(size);
  }

  goToPage(page: number): void {
    this.pagination.goToPage(page);
  }

  resetFilters(): void {
    this.roomFilter.set('ALL');
    this.statusFilter.set('ALL');
    this.dateFilter.set('');
    this.pagination.resetPage();
  }
}
