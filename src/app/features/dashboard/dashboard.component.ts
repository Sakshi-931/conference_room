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
import { ConferenceRoom, Meeting } from '../../core/models/meeting.model';
import { AuthService } from '../../core/services/auth.service';
import { MasterDataService } from '../../core/services/master-data.service';
import { MeetingService } from '../../core/services/meeting.service';

export interface RoomDashboardStatus {
  roomId: string;
  roomName: string;
  isAvailable: boolean;
  activeMeeting?: Meeting;
  nextMeeting?: Meeting;
}

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [RouterLink, DatePipe],
  templateUrl: './dashboard.component.html',
  styleUrl: './dashboard.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardComponent implements OnInit {
  readonly meetingService = inject(MeetingService);
  readonly authService = inject(AuthService);
  readonly masterData = inject(MasterDataService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly now = signal<number>(Date.now());

  readonly rooms = computed<ConferenceRoom[]>(
    () => this.meetingService.activeRooms?.() ?? this.meetingService.rooms?.() ?? []
  );

  constructor() {
    const timer = setInterval(() => {
      this.now.set(Date.now());
    }, this.masterData.liveClockRefreshMs());
    this.destroyRef.onDestroy(() => clearInterval(timer));
  }

  readonly totalMeetings = computed(
    () =>
      this.meetingService.dashboardSummary?.()?.totalCount ??
      this.meetingService.meetings().length
  );

  readonly upcomingMeetings = computed(() => {
    const summary = this.meetingService.dashboardSummary?.();
    if (summary) {
      return summary.upcomingConfirmedCount;
    }
    const currentNow = this.now();
    return this.meetingService
      .meetings()
      .filter(
        (m) =>
          m.status === 'CONFIRMED' && new Date(m.toTime).getTime() > currentNow
      ).length;
  });

  readonly pendingMeetings = computed(
    () =>
      this.meetingService.dashboardSummary?.()?.pendingCount ??
      this.meetingService.meetings().filter((m) => m.status === 'PENDING').length
  );

  readonly confirmedMeetings = computed(
    () =>
      this.meetingService.dashboardSummary?.()?.confirmedCount ??
      this.meetingService.meetings().filter((m) => m.status === 'CONFIRMED').length
  );

  readonly cancelledMeetings = computed(
    () =>
      this.meetingService.dashboardSummary?.()?.cancelledOrRejectedCount ??
      this.meetingService
        .meetings()
        .filter((m) => m.status === 'CANCELLED' || m.status === 'REJECTED').length
  );

  private readonly confirmedByRoom = computed(() => {
    const byRoom = new Map<
      string,
      Array<{ meeting: Meeting; startMs: number; endMs: number }>
    >();

    for (const meeting of this.meetingService.meetings()) {
      if (meeting.status !== 'CONFIRMED') {
        continue;
      }
      const entry = {
        meeting,
        startMs: Date.parse(meeting.fromTime),
        endMs: Date.parse(meeting.toTime),
      };
      const existing = byRoom.get(meeting.roomId);
      if (existing) {
        existing.push(entry);
      } else {
        byRoom.set(meeting.roomId, [entry]);
      }
    }

    for (const entries of byRoom.values()) {
      entries.sort((a, b) => a.startMs - b.startMs);
    }

    return byRoom;
  });

  readonly roomStatuses = computed<RoomDashboardStatus[]>(() => {
    const currentNow = this.now();
    const byRoom = this.confirmedByRoom();

    return this.rooms().map((room) => {
      const entries = byRoom.get(room.id) ?? [];
      const activeEntry = entries.find(
        (entry) => entry.startMs <= currentNow && entry.endMs > currentNow
      );
      const nextEntry = entries.find((entry) => entry.startMs > currentNow);

      return {
        roomId: room.id,
        roomName: room.name,
        isAvailable: !activeEntry,
        activeMeeting: activeEntry?.meeting,
        nextMeeting: nextEntry?.meeting,
      };
    });
  });

  ngOnInit(): void {
    void this.meetingService.loadDashboardSummary?.();
    this.meetingService.getMeetings().subscribe({
      error: () => {
        // Handled in meetingService.error signal
      },
    });
  }
}
