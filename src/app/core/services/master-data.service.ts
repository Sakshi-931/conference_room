import { Injectable, computed, inject, signal } from '@angular/core';
import { RealtimeChannel } from '@supabase/supabase-js';
import {
  MasterLookupItem,
  MeetingStatus,
  MeetingStatusOption,
} from '../models/meeting.model';
import { createDebouncedTask } from '../utils/async.util';
import { SupabaseService } from './supabase.service';

export function normalizeLookupCode(rawLabel: string): string {
  return rawLabel
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function validateAppSettingValue(
  key: string,
  rawValue: string
): string | null {
  const value = rawValue.trim();
  if (!value) {
    return 'Setting value cannot be empty.';
  }

  if (key === 'timezone') {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: value }).format();
    } catch {
      return 'Enter a valid IANA timezone, such as Asia/Kolkata.';
    }
  }

  if (
    key === 'timezone_offset' &&
    !/^[+-](?:0\d|1[0-3]):[0-5]\d$|^[+-]14:00$/.test(value)
  ) {
    return 'Timezone offset must use the ±HH:MM format.';
  }

  if (
    key === 'allowed_email_domain' &&
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(value)
  ) {
    return 'Enter a valid email domain without the @ symbol.';
  }

  if (key === 'page_size_options') {
    const items = value.split(',').map((part) => Number(part.trim()));
    if (
      items.length === 0 ||
      items.some((n) => !Number.isSafeInteger(n) || n <= 0)
    ) {
      return 'Page size options must be comma-separated positive whole numbers.';
    }
    return null;
  }

  if (key.endsWith('_mb')) {
    const mb = Number(value);
    if (!Number.isSafeInteger(mb) || mb <= 0 || mb > 50) {
      return 'Size limit in MB must be a whole number between 1 and 50.';
    }
  } else if (key.endsWith('_days')) {
    const days = Number(value);
    if (!Number.isInteger(days) || days < 0) {
      return 'Day settings must be a whole number greater than or equal to zero.';
    }
  } else if (
    key.endsWith('_limit') ||
    key.includes('_page_size') ||
    key.endsWith('_duration_ms') ||
    key.endsWith('_refresh_ms')
  ) {
    const count = Number(value);
    if (!Number.isSafeInteger(count) || count <= 0) {
      return 'This setting must be a positive whole number.';
    }
  }

  return null;
}

interface MasterLookupRow {
  id: string;
  category: string;
  code: string;
  label: string;
  sort_order: number;
  is_active: boolean;
  metadata: Record<string, unknown> | null;
}

export interface AppSettingItem {
  key: string;
  value: string;
  description: string | null;
}

export interface MeetingTypeOption {
  code: string;
  label: string;
  requiresCustomReason: boolean;
}

/**
 * Loads and manages backend master lookup options and application settings
 * from Supabase (`public.master_lookups` and `public.app_settings`).
 */
@Injectable({
  providedIn: 'root',
})
export class MasterDataService {
  private readonly supabase = inject(SupabaseService);

  readonly lookups = signal<MasterLookupItem[]>([]);
  readonly settingsList = signal<AppSettingItem[]>([]);
  readonly settings = computed<Record<string, string>>(() => {
    const record: Record<string, string> = {};
    for (const item of this.settingsList()) {
      record[item.key] = item.value;
    }
    return record;
  });
  readonly loading = signal<boolean>(false);
  readonly error = signal<string | null>(null);
  readonly loaded = signal<boolean>(false);

  private inFlightLoad: Promise<void> | null = null;
  private channel: RealtimeChannel | null = null;
  private readonly realtimeRefresh = createDebouncedTask(() => {
    void this.load(true);
  }, 250);

  readonly allMeetingTypes = computed<MasterLookupItem[]>(() =>
    this.lookups()
      .filter((item) => item.category === 'MEETING_TYPE')
      .sort((a, b) => a.sortOrder - b.sortOrder)
  );

  readonly meetingTypes = computed<MeetingTypeOption[]>(() =>
    this.allMeetingTypes()
      .filter((item) => item.isActive)
      .map((item) => ({
        code: item.code,
        label: item.label,
        requiresCustomReason: Boolean(item.metadata?.['requires_custom_reason']),
      }))
  );

  readonly meetingStatusOptions = computed<MeetingStatusOption[]>(() =>
    this.lookups()
      .filter((item) => item.category === 'MEETING_STATUS' && item.isActive)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((item) => ({
        code: item.code as MeetingStatus,
        label: item.label || item.code,
      }))
  );

  readonly meetingStatuses = computed<MeetingStatus[]>(() =>
    this.meetingStatusOptions().map((item) => item.code)
  );

  getStatusLabel(status: MeetingStatus | string): string {
    return (
      this.meetingStatusOptions().find((item) => item.code === status)?.label ??
      status
    );
  }

  readonly allowedEmailDomain = computed<string>(
    () => (this.settings()['allowed_email_domain'] ?? '').trim().toLowerCase()
  );

  readonly timezone = computed<string>(
    () => this.settings()['timezone'] || 'Asia/Kolkata'
  );

  readonly timezoneOffset = computed<string>(
    () => this.settings()['timezone_offset'] || '+05:30'
  );

  readonly timezoneLabel = computed<string>(
    () => this.settings()['timezone_label'] || 'IST'
  );

  readonly datePipeTimezone = computed<string>(() =>
    this.timezoneOffset().replace(':', '')
  );

  readonly appTitle = computed<string>(
    () => this.settings()['app_title'] || 'Conference Room Scheduler'
  );

  readonly footerText = computed<string>(
    () => this.settings()['footer_text'] || '@ 2026 All Rights are reserved'
  );

  readonly exportFilePrefix = computed<string>(
    () => this.settings()['export_file_prefix'] || 'conference-meetings'
  );

  readonly meetingsLookbackDays = computed<number>(() =>
    this.readNonNegativeInt('meetings_lookback_days', 0)
  );

  readonly meetingsFetchLimit = computed<number>(() =>
    this.readPositiveInt('meetings_fetch_limit', 500)
  );

  readonly notificationsFetchLimit = computed<number>(() =>
    this.readPositiveInt('notifications_fetch_limit', 30)
  );

  readonly defaultMeetingsPageSize = computed<number>(() =>
    this.readPositiveInt('default_page_size_meetings', 10)
  );

  readonly defaultAdminDecisionsPageSize = computed<number>(() =>
    this.readPositiveInt('default_page_size_admin_decisions', 5)
  );

  readonly feedbackDurationMs = computed<number>(() =>
    this.readPositiveInt('feedback_duration_ms', 4500)
  );

  readonly liveClockRefreshMs = computed<number>(() =>
    this.readPositiveInt('live_clock_refresh_ms', 30_000)
  );

  readonly maxProfilePhotoMb = computed<number>(() =>
    this.readPositiveInt('max_profile_photo_mb', 5)
  );

  readonly pageSizeOptions = computed<readonly number[]>(() => {
    const raw = (this.settings()['page_size_options'] ?? '').trim();
    if (!raw) {
      return [5, 10, 20, 50];
    }
    const parsed = Array.from(
      new Set(
        raw
          .split(',')
          .map((part) => Number(part.trim()))
          .filter((n) => Number.isSafeInteger(n) && n > 0)
      )
    ).sort((a, b) => a - b);
    return parsed.length > 0 ? parsed : [5, 10, 20, 50];
  });

  clearLookups(): void {
    this.lookups.set([]);
  }

  load(force = false): Promise<void> {
    if (this.loaded() && !force) {
      return Promise.resolve();
    }
    if (this.inFlightLoad && !force) {
      return this.inFlightLoad;
    }

    const request = this.fetchAll().finally(() => {
      this.inFlightLoad = null;
    });
    this.inFlightLoad = request;
    return request;
  }

  async addMeetingType(
    rawLabel: string,
    requiresCustomReason = false
  ): Promise<MasterLookupItem | null> {
    const label = rawLabel.trim();
    if (label.length < 2 || label.length > 100) {
      this.error.set('Meeting type label must be between 2 and 100 characters.');
      return null;
    }

    this.error.set(null);
    const nextOrder =
      this.allMeetingTypes().reduce(
        (max, item) => Math.max(max, item.sortOrder),
        0
      ) + 1;

    const code = normalizeLookupCode(label) || label.toUpperCase();
    const { data, error } = await this.supabase.client
      .from('master_lookups')
      .insert({
        category: 'MEETING_TYPE',
        code,
        label,
        sort_order: nextOrder,
        is_active: true,
        metadata: requiresCustomReason ? { requires_custom_reason: true } : {},
      })
      .select('id, category, code, label, sort_order, is_active, metadata')
      .single();

    if (error || !data) {
      this.error.set(error?.message || 'Unable to add meeting type.');
      return null;
    }

    const created = this.mapLookupRow(data as MasterLookupRow);
    this.lookups.update((current) => [...current, created]);
    return created;
  }

  async toggleLookupActive(id: string, isActive: boolean): Promise<boolean> {
    this.error.set(null);
    const { error } = await this.supabase.client
      .from('master_lookups')
      .update({ is_active: isActive })
      .eq('id', id);

    if (error) {
      this.error.set(error.message || 'Unable to update lookup status.');
      return false;
    }

    this.lookups.update((current) =>
      current.map((item) => (item.id === id ? { ...item, isActive } : item))
    );
    return true;
  }

  async updateAppSetting(key: string, rawValue: string): Promise<boolean> {
    const value = rawValue.trim();
    const validationError = validateAppSettingValue(key, value);
    if (validationError) {
      this.error.set(validationError);
      return false;
    }

    this.error.set(null);
    const { error } = await this.supabase.client
      .from('app_settings')
      .update({ value })
      .eq('key', key);

    if (error) {
      this.error.set(error.message || 'Unable to update setting.');
      return false;
    }

    this.settingsList.update((current) =>
      current.map((s) => (s.key === key ? { ...s, value } : s))
    );
    return true;
  }

  private async hasAuthenticatedSession(): Promise<boolean> {
    const auth = this.supabase.client.auth;
    if (!auth || typeof auth.getSession !== 'function') {
      return true;
    }
    try {
      const { data, error } = await auth.getSession();
      return !error && Boolean(data?.session?.user);
    } catch {
      return false;
    }
  }

  private async fetchAll(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    this.loaded.set(false);

    try {
      const isAuthenticated = await this.hasAuthenticatedSession();
      const settingsPromise = this.supabase.client
        .from('app_settings')
        .select('key, value, description')
        .order('key', { ascending: true });

      const lookupsPromise = isAuthenticated
        ? this.supabase.client
            .from('master_lookups')
            .select('id, category, code, label, sort_order, is_active, metadata')
            .order('sort_order', { ascending: true })
        : Promise.resolve({ data: null, error: null });

      const [lookupsRes, settingsRes] = await Promise.all([
        lookupsPromise,
        settingsPromise,
      ]);
      let hasLoadError = false;

      if (!isAuthenticated) {
        this.lookups.set([]);
      } else if (lookupsRes.error) {
        this.error.set(lookupsRes.error.message);
        hasLoadError = true;
      } else if (lookupsRes.data) {
        const mapped = (lookupsRes.data as MasterLookupRow[]).map((row) =>
          this.mapLookupRow(row)
        );
        this.lookups.set(mapped);
      }

      if (settingsRes.error) {
        this.error.set(settingsRes.error.message);
        hasLoadError = true;
      } else if (settingsRes.data) {
        this.settingsList.set(settingsRes.data as AppSettingItem[]);
      }

      this.loaded.set(!hasLoadError);
    } catch {
      this.error.set('Unable to load master configuration from Supabase.');
    } finally {
      this.loading.set(false);
    }
  }

  subscribeToRealtime(): void {
    if (this.channel) {
      return;
    }

    this.channel = this.supabase.client
      .channel('public:master_config')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'master_lookups' },
        () => {
          this.realtimeRefresh.trigger();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'app_settings' },
        () => {
          this.realtimeRefresh.trigger();
        }
      )
      .subscribe();
  }

  unsubscribeFromRealtime(): void {
    this.realtimeRefresh.cancel();
    if (this.channel) {
      void this.supabase.client.removeChannel(this.channel);
      this.channel = null;
    }
  }

  private mapLookupRow(row: MasterLookupRow): MasterLookupItem {
    return {
      id: row.id,
      category: row.category,
      code: row.code,
      label: row.label,
      sortOrder: row.sort_order,
      isActive: row.is_active,
      metadata: row.metadata ?? {},
    };
  }

  private readPositiveInt(key: string, fallback: number): number {
    const raw = Number(this.settings()[key]);
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : fallback;
  }

  private readNonNegativeInt(key: string, fallback: number): number {
    const raw = Number(this.settings()[key]);
    return Number.isInteger(raw) && raw >= 0 ? raw : fallback;
  }
}
