import { Injectable, computed, inject, signal } from '@angular/core';
import { RealtimeChannel } from '@supabase/supabase-js';
import {
  Observable,
  catchError,
  defer,
  finalize,
  of,
  shareReplay,
  throwError,
} from 'rxjs';
import {
  AvailabilityResult,
  ConferenceRoom,
  CreateMeetingRequest,
  DashboardSummary,
  Meeting,
  MeetingStatus,
  UpdateMeetingRequest,
} from '../models/meeting.model';
import { checkMeetingAvailability } from '../utils/availability.util';
import { createDebouncedTask } from '../utils/async.util';
import { AuthService } from './auth.service';
import { MasterDataService } from './master-data.service';
import { SupabaseService } from './supabase.service';

interface MeetingRow {
  id: string;
  room_id: string;
  user_id: string;
  requester_name?: string | null;
  project_name: string;
  lead_name: string;
  description: string;
  from_time: string;
  to_time: string;
  status: MeetingStatus;
  rejection_reason: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
  profiles?: { full_name: string } | { full_name: string }[] | null;
}

interface RoomRow {
  id: string;
  name: string;
  is_active?: boolean;
  capacity?: number | null;
}

export interface GetMeetingsOptions {
  silent?: boolean;
  force?: boolean;
  lookbackDays?: number;
  includeAllPending?: boolean;
}

export interface ServerAvailabilityResult extends AvailabilityResult {
  pendingOverlapCount: number;
}

const LEGACY_MEETING_SELECT =
  'id, room_id, user_id, project_name, lead_name, description, from_time, to_time, status, rejection_reason, reviewed_by, reviewed_at, created_at, updated_at, profiles:user_id(full_name)';
const MEETING_SELECT =
  'id, room_id, user_id, requester_name, project_name, lead_name, description, from_time, to_time, status, rejection_reason, reviewed_by, reviewed_at, created_at, updated_at, profiles:user_id(full_name)';
const MEETINGS_CACHE_TTL_MS = 15_000;

@Injectable({
  providedIn: 'root',
})
export class MeetingService {
  private readonly supabase = inject(SupabaseService);
  private readonly authService = inject(AuthService);
  private readonly masterData = inject(MasterDataService);

  readonly rooms = signal<ConferenceRoom[]>([]);
  readonly activeRooms = computed<ConferenceRoom[]>(() =>
    this.rooms().filter((r) => r.isActive !== false)
  );
  readonly meetings = signal<Meeting[]>([]);
  readonly dashboardSummary = signal<DashboardSummary | null>(null);
  readonly loading = signal<boolean>(false);
  readonly error = signal<string | null>(null);
  readonly roomsError = signal<string | null>(null);
  readonly roomsLoading = signal<boolean>(false);

  private realtimeChannel: RealtimeChannel | null = null;
  private roomsLoaded = false;
  private inFlightRooms: Promise<ConferenceRoom[]> | null = null;
  private inFlightSummary: Promise<DashboardSummary | null> | null = null;
  private inFlightMeetings$: Observable<Meeting[]> | null = null;
  private inFlightMeetingsLookback: number | null = null;
  private inFlightIncludeAllPending = false;
  private meetingsLoadedAt = 0;
  private loadedLookbackDays: number | null = null;
  private loadedIncludeAllPending = false;
  private meetingsLoadGeneration = 0;
  private selectRequesterNameColumn = true;
  private readonly realtimeMeetingRefresh = createDebouncedTask(() => {
    void this.loadDashboardSummary();
    this.getMeetings({ silent: true, force: true }).subscribe({
      error: () => undefined,
    });
  }, 250);
  private readonly realtimeRoomRefresh = createDebouncedTask(() => {
    void this.loadRooms(true);
  }, 250);

  checkAvailability(
    roomId: string,
    fromTime: string,
    toTime: string,
    editingMeetingId?: string,
    meetingsList?: Meeting[]
  ): AvailabilityResult {
    const list = meetingsList ?? this.meetings();
    return checkMeetingAvailability(
      roomId,
      fromTime,
      toTime,
      list,
      editingMeetingId
    );
  }

  async checkAvailabilityServer(
    roomId: string,
    fromTime: string,
    toTime: string,
    editingMeetingId?: string
  ): Promise<ServerAvailabilityResult> {
    const { data, error } = await this.supabase.client.rpc(
      'check_room_availability',
      {
        p_room_id: roomId,
        p_from_time: fromTime,
        p_to_time: toTime,
        p_exclude_meeting_id: editingMeetingId ?? null,
      }
    );

    if (error || !data) {
      const local = this.checkAvailability(
        roomId,
        fromTime,
        toTime,
        editingMeetingId
      );
      return { ...local, pendingOverlapCount: 0 };
    }

    const res = data as {
      status: 'AVAILABLE' | 'UNAVAILABLE';
      conflictingMeeting?: {
        id: string;
        projectName: string;
        leadName: string;
        fromTime: string;
        toTime: string;
      } | null;
      pendingOverlapCount?: number;
    };

    return {
      status: res.status,
      conflictingMeeting: res.conflictingMeeting
        ? {
            id: res.conflictingMeeting.id,
            roomId,
            projectName: res.conflictingMeeting.projectName,
            leadName: res.conflictingMeeting.leadName,
            fromTime: res.conflictingMeeting.fromTime,
            toTime: res.conflictingMeeting.toTime,
            description: '',
            status: 'CONFIRMED',
            createdAt: '',
            updatedAt: '',
          }
        : undefined,
      pendingOverlapCount: res.pendingOverlapCount ?? 0,
    };
  }

  async loadRooms(force = false): Promise<ConferenceRoom[]> {
    if (this.roomsLoaded && !force) {
      return this.rooms();
    }
    if (this.inFlightRooms && !force) {
      return this.inFlightRooms;
    }

    const request = this.fetchRooms().finally(() => {
      this.inFlightRooms = null;
    });
    this.inFlightRooms = request;
    return request;
  }

  private async fetchRooms(): Promise<ConferenceRoom[]> {
    this.roomsError.set(null);
    this.roomsLoading.set(true);
    try {
      const { data, error } = await this.supabase.client
        .from('rooms')
        .select('id, name, is_active, capacity')
        .order('id', { ascending: true });

      if (error) {
        this.roomsError.set(error.message || 'Unable to load conference rooms.');
        return this.rooms();
      }
      if (!data) {
        this.roomsError.set('Supabase returned no room data.');
        return this.rooms();
      }

      const mapped = (data as RoomRow[]).map((r) => ({
        id: r.id,
        name: r.name,
        isActive: r.is_active ?? true,
        capacity: r.capacity ?? null,
      }));
      this.rooms.set(mapped);
      this.roomsLoaded = true;
    } catch (error: unknown) {
      this.roomsError.set(
        error instanceof Error && error.message
          ? error.message
          : 'Unable to load conference rooms.'
      );
    } finally {
      this.roomsLoading.set(false);
    }

    return this.rooms();
  }

  async addRoom(
    rawName: string,
    capacity?: number | null
  ): Promise<ConferenceRoom | null> {
    const name = rawName.trim();
    if (name.length < 2 || name.length > 100) {
      this.error.set('Room name must be between 2 and 100 characters.');
      return null;
    }

    const id = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (!id) {
      this.error.set('Room name must include letters or numbers.');
      return null;
    }

    const { data, error } = await this.supabase.client
      .from('rooms')
      .insert({
        id,
        name,
        is_active: true,
        capacity: capacity && capacity > 0 ? Math.floor(capacity) : null,
      })
      .select('id, name, is_active, capacity')
      .single();

    if (error || !data) {
      this.error.set(error?.message || 'Unable to add conference room.');
      return null;
    }

    const row = data as RoomRow;
    const created: ConferenceRoom = {
      id: row.id,
      name: row.name,
      isActive: row.is_active ?? true,
      capacity: row.capacity ?? null,
    };
    this.rooms.update((current) => [...current, created]);
    return created;
  }

  async toggleRoomActive(id: string, isActive: boolean): Promise<boolean> {
    const { error } = await this.supabase.client
      .from('rooms')
      .update({ is_active: isActive })
      .eq('id', id);

    if (error) {
      this.error.set(error.message || 'Unable to update room status.');
      return false;
    }

    this.rooms.update((current) =>
      current.map((r) => (r.id === id ? { ...r, isActive } : r))
    );
    return true;
  }

  async loadDashboardSummary(): Promise<DashboardSummary | null> {
    if (this.inFlightSummary) {
      return this.inFlightSummary;
    }

    this.inFlightSummary = this.fetchDashboardSummary().finally(() => {
      this.inFlightSummary = null;
    });
    return this.inFlightSummary;
  }

  private async fetchDashboardSummary(): Promise<DashboardSummary | null> {
    try {
      const { data, error } = await this.supabase.client.rpc(
        'get_dashboard_summary'
      );
      if (!error && data) {
        const summary = data as DashboardSummary;
        this.dashboardSummary.set(summary);
        return summary;
      }
    } catch {
      // Fallback handled by DashboardComponent signals
    }
    return this.dashboardSummary();
  }

  subscribeToRealtime(): void {
    if (this.realtimeChannel) {
      return;
    }

    this.realtimeChannel = this.supabase.client
      .channel('public:meetings')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'meetings' },
        (payload) => {
          if (payload.eventType === 'DELETE') {
            const deletedId = (payload.old as { id?: string } | null)?.id;
            if (deletedId) {
              this.meetings.update((current) =>
                current.filter((m) => m.id !== deletedId)
              );
              void this.loadDashboardSummary();
              return;
            }
          }
          if (payload.eventType === 'UPDATE') {
            const updatedRow = payload.new as { id?: string; deleted_at?: string | null } | null;
            if (updatedRow?.id && updatedRow.deleted_at) {
              this.meetings.update((current) =>
                current.filter((m) => m.id !== updatedRow.id)
              );
              void this.loadDashboardSummary();
              return;
            }
          }
          this.realtimeMeetingRefresh.trigger();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'rooms' },
        () => {
          this.realtimeRoomRefresh.trigger();
        }
      )
      .subscribe();
  }

  unsubscribeFromRealtime(): void {
    this.realtimeMeetingRefresh.cancel();
    this.realtimeRoomRefresh.cancel();
    if (this.realtimeChannel) {
      void this.supabase.client.removeChannel(this.realtimeChannel);
      this.realtimeChannel = null;
    }
  }

  getMeetings(options: GetMeetingsOptions = {}): Observable<Meeting[]> {
    const silent = options.silent ?? false;
    const force = options.force ?? false;
    const lookbackDays =
      options.lookbackDays ?? this.masterData.meetingsLookbackDays();
    const includeAllPending =
      options.includeAllPending ?? this.loadedIncludeAllPending;
    const fetchLimit = this.masterData.meetingsFetchLimit();
    const cacheCoversPending =
      !includeAllPending || this.loadedIncludeAllPending;

    if (
      !silent &&
      !force &&
      this.meetingsLoadedAt > 0 &&
      this.loadedLookbackDays === lookbackDays &&
      cacheCoversPending &&
      Date.now() - this.meetingsLoadedAt < MEETINGS_CACHE_TTL_MS
    ) {
      void this.loadRooms();
      return of(this.meetings());
    }

    if (
      !force &&
      this.inFlightMeetings$ &&
      this.inFlightMeetingsLookback === lookbackDays &&
      (!includeAllPending || this.inFlightIncludeAllPending)
    ) {
      return this.inFlightMeetings$;
    }

    const generation = ++this.meetingsLoadGeneration;

    if (!silent) {
      this.loading.set(true);
      this.error.set(null);
    }

    const request$ = defer(async () => {
      void this.loadRooms();

      const cutoff =
        lookbackDays > 0
          ? new Date(
              Date.now() - lookbackDays * 24 * 60 * 60 * 1000
            ).toISOString()
          : null;
      const rows = await this.fetchMeetingsPages(
        cutoff,
        fetchLimit,
        includeAllPending
      );

      const mapped = rows.map((row) => this.mapRowToMeeting(row));
      if (generation === this.meetingsLoadGeneration) {
        this.meetings.set(mapped);
        this.meetingsLoadedAt = Date.now();
        this.loadedLookbackDays = lookbackDays;
        this.loadedIncludeAllPending = includeAllPending;
        return mapped;
      }
      return this.meetings().length > 0 ? this.meetings() : mapped;
    }).pipe(
      catchError((err: unknown) => {
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Unable to load meetings. Please try again.';
        if (!silent) {
          this.error.set(message);
        }
        return throwError(() => new Error(message));
      }),
      finalize(() => {
        if (!silent) {
          this.loading.set(false);
        }
        if (this.inFlightMeetings$ === request$) {
          this.inFlightMeetings$ = null;
          this.inFlightMeetingsLookback = null;
          this.inFlightIncludeAllPending = false;
        }
      }),
      shareReplay(1)
    );

    if (!force) {
      this.inFlightMeetings$ = request$;
      this.inFlightMeetingsLookback = lookbackDays;
      this.inFlightIncludeAllPending = includeAllPending;
    }

    return request$;
  }

  private async fetchMeetingsPages(
    cutoff: string | null,
    fetchLimit: number,
    includeAllPending = false
  ): Promise<MeetingRow[]> {
    const rows: MeetingRow[] = [];
    let offset = 0;

    while (true) {
      const { data, error } = await this.runWithRequesterFallback<MeetingRow[]>(
        (selectCols) => {
          let query = this.supabase.client.from('meetings').select(selectCols);
          if (cutoff) {
            query = includeAllPending
              ? query.or(`from_time.gte.${cutoff},status.eq.PENDING`)
              : query.gte('from_time', cutoff);
          }
          return query
            .order('from_time', { ascending: false })
            .range(offset, offset + fetchLimit - 1);
        }
      );

      if (error) {
        throw new Error(error.message);
      }

      const page = data ?? [];
      rows.push(...page);
      if (page.length < fetchLimit) {
        break;
      }
      offset += fetchLimit;
    }

    return rows;
  }

  private async runWithRequesterFallback<T>(
    execute: (selectCols: string) => PromiseLike<{
      data: unknown;
      error: { code?: string; message?: string } | null;
    }>
  ): Promise<{
    data: T | null;
    error: { code?: string; message?: string } | null;
  }> {
    let { data, error } = await execute(this.activeMeetingSelect());
    if (error && this.isMissingRequesterNameError(error)) {
      this.selectRequesterNameColumn = false;
      const legacy = await execute(LEGACY_MEETING_SELECT);
      data = legacy.data;
      error = legacy.error;
    }
    return { data: (data ?? null) as T | null, error };
  }

  private activeMeetingSelect(): string {
    return this.selectRequesterNameColumn ? MEETING_SELECT : LEGACY_MEETING_SELECT;
  }

  private isMissingRequesterNameError(
    error: { code?: string; message?: string } | null
  ): boolean {
    if (!error || !this.selectRequesterNameColumn) {
      return false;
    }
    return (
      error.code === '42703' ||
      Boolean(error.message?.includes('requester_name'))
    );
  }

  getMeetingById(id: string): Observable<Meeting> {
    return this.runLoadingRequest(
      async () => {
        const { data, error } = await this.runWithRequesterFallback<MeetingRow>(
          (selectCols) =>
            this.supabase.client
              .from('meetings')
              .select(selectCols)
              .eq('id', id)
              .single()
        );

        if (error || !data) {
          throw new Error(error?.message || 'Unable to load meeting details.');
        }

        return this.mapRowToMeeting(data);
      },
      'Unable to load meeting details. Please try again.'
    );
  }

  createMeeting(request: CreateMeetingRequest): Observable<Meeting> {
    return this.runLoadingRequest(async () => {
      const userId =
        this.authService.currentUser()?.id ??
        (await this.supabase.client.auth.getUser()).data.user?.id;

      if (!userId) {
        throw new Error('You must be signed in to submit a booking request.');
      }

      const payload = {
        room_id: request.roomId,
        user_id: userId,
        project_name: request.projectName.trim(),
        lead_name: request.leadName.trim(),
        description: request.description.trim(),
        from_time: request.fromTime,
        to_time: request.toTime,
        status: request.status ?? ('PENDING' as MeetingStatus),
      };

      const { data, error } = await this.runWithRequesterFallback<MeetingRow>(
        (selectCols) =>
          this.supabase.client
            .from('meetings')
            .insert(payload)
            .select(selectCols)
            .single()
      );

      if (error || !data) {
        throw new Error(
          this.translateDbError(
            error,
            'Unable to submit the meeting request. Please try again.'
          )
        );
      }

      const created = this.mapRowToMeeting(data);
      this.meetings.update((current) => [created, ...current]);
      void this.loadDashboardSummary();
      return created;
    }, 'Unable to schedule the meeting. Please try again.');
  }

  updateMeeting(id: string, request: UpdateMeetingRequest): Observable<Meeting> {
    return this.runLoadingRequest(async () => {
      const payload: Record<string, unknown> = {
        room_id: request.roomId,
        project_name: request.projectName.trim(),
        lead_name: request.leadName.trim(),
        description: request.description.trim(),
        from_time: request.fromTime,
        to_time: request.toTime,
      };

      if (request.status) {
        payload['status'] = request.status;
      }

      const { data, error } = await this.runWithRequesterFallback<MeetingRow>(
        (selectCols) =>
          this.supabase.client
            .from('meetings')
            .update(payload)
            .eq('id', id)
            .select(selectCols)
            .single()
      );

      if (error || !data) {
        throw new Error(
          this.translateDbError(
            error,
            'Unable to update the meeting. Please try again.'
          )
        );
      }

      const updated = this.mapRowToMeeting(data);
      this.meetings.update((current) =>
        current.map((m) => (m.id === id ? updated : m))
      );
      void this.loadDashboardSummary();
      return updated;
    }, 'Unable to update the meeting. Please try again.');
  }

  approveMeeting(id: string): Observable<Meeting> {
    return this.updateMeetingStatus(
      id,
      { status: 'CONFIRMED', rejection_reason: null },
      'Unable to approve this meeting request.'
    );
  }

  rejectMeeting(id: string, rejectionReason?: string): Observable<Meeting> {
    const cleanReason = rejectionReason?.trim() || null;
    return this.updateMeetingStatus(
      id,
      { status: 'REJECTED', rejection_reason: cleanReason },
      'Unable to reject this meeting request.'
    );
  }

  cancelMeeting(id: string): Observable<Meeting> {
    return this.updateMeetingStatus(
      id,
      { status: 'CANCELLED' },
      'Unable to cancel the meeting. Please try again.'
    );
  }

  deleteMeeting(id: string): Observable<void> {
    return this.runLoadingRequest(async () => {
      const { error } = await this.supabase.client.rpc('soft_delete_meeting', {
        p_meeting_id: id,
      });

      if (error) {
        throw new Error(
          this.translateDbError(
            error,
            'Unable to delete the meeting. Please try again.'
          )
        );
      }
      this.meetings.update((current) => current.filter((m) => m.id !== id));
      void this.loadDashboardSummary();
    }, 'Unable to delete the meeting. Please try again.');
  }

  clear(): void {
    this.unsubscribeFromRealtime();
    this.meetings.set([]);
    this.dashboardSummary.set(null);
    this.error.set(null);
    this.roomsLoaded = false;
    this.inFlightRooms = null;
    this.inFlightSummary = null;
    this.inFlightMeetings$ = null;
    this.inFlightMeetingsLookback = null;
    this.inFlightIncludeAllPending = false;
    this.meetingsLoadedAt = 0;
    this.loadedLookbackDays = null;
    this.loadedIncludeAllPending = false;
    this.meetingsLoadGeneration++;
    this.rooms.set([]);
    this.roomsError.set(null);
    this.roomsLoading.set(false);
  }

  private updateMeetingStatus(
    id: string,
    patch: Record<string, unknown>,
    fallbackMessage: string
  ): Observable<Meeting> {
    return this.runLoadingRequest(async () => {
      const { data, error } = await this.runWithRequesterFallback<MeetingRow>(
        (selectCols) =>
          this.supabase.client
            .from('meetings')
            .update(patch)
            .eq('id', id)
            .select(selectCols)
            .single()
      );

      if (error || !data) {
        throw new Error(this.translateDbError(error, fallbackMessage));
      }

      const updated = this.mapRowToMeeting(data);
      this.meetings.update((current) =>
        current.map((m) => (m.id === id ? updated : m))
      );
      void this.loadDashboardSummary();
      return updated;
    }, fallbackMessage);
  }

  private runLoadingRequest<T>(
    task: () => Promise<T>,
    fallbackMessage: string
  ): Observable<T> {
    this.loading.set(true);
    this.error.set(null);

    return defer(task).pipe(
      catchError((err: unknown) => {
        const message =
          err instanceof Error && err.message ? err.message : fallbackMessage;
        this.error.set(message);
        return throwError(() => new Error(message));
      }),
      finalize(() => {
        this.loading.set(false);
      })
    );
  }

  private mapRowToMeeting(row: MeetingRow): Meeting {
    const profileObj = Array.isArray(row.profiles)
      ? row.profiles[0]
      : row.profiles;

    return {
      id: row.id,
      roomId: row.room_id,
      userId: row.user_id,
      requesterName:
        row.requester_name?.trim() || profileObj?.full_name || row.lead_name,
      projectName: row.project_name,
      fromTime: row.from_time,
      toTime: row.to_time,
      description: row.description,
      leadName: row.lead_name,
      status: row.status,
      rejectionReason: row.rejection_reason,
      reviewedBy: row.reviewed_by,
      reviewedAt: row.reviewed_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private translateDbError(
    error: { code?: string; message?: string } | null,
    fallback: string
  ): string {
    if (!error) return fallback;
    if (error.code === '23P01') {
      return 'Booking conflict: another CONFIRMED meeting already occupies this room and time window.';
    }
    return error.message || fallback;
  }
}
