import { Injectable, computed, inject, signal } from '@angular/core';
import { RealtimeChannel } from '@supabase/supabase-js';
import { AppNotification, NotificationType } from '../models/notification.model';
import { AuthService } from './auth.service';
import { MasterDataService } from './master-data.service';
import { SupabaseService } from './supabase.service';

interface NotificationRow {
  id: string;
  recipient_id: string;
  meeting_id: string;
  title: string;
  message: string;
  type: NotificationType;
  is_read: boolean;
  created_at: string;
}

@Injectable({
  providedIn: 'root',
})
export class NotificationService {
  private readonly supabase = inject(SupabaseService);
  private readonly authService = inject(AuthService);
  private readonly masterData = inject(MasterDataService);

  readonly notifications = signal<AppNotification[]>([]);
  readonly loading = signal<boolean>(false);
  readonly error = signal<string | null>(null);
  readonly actionError = signal<string | null>(null);

  readonly unreadCount = computed(
    () => this.notifications().filter((n) => !n.isRead).length
  );

  private channel: RealtimeChannel | null = null;
  private subscribedUserId: string | null = null;
  private loadRequest: Promise<void> | null = null;
  private loadUserId: string | null = null;
  private loadGeneration = 0;
  private realtimeRevision = 0;
  private readonly realtimeChanges = new Map<
    string,
    { revision: number; notification: AppNotification | null }
  >();

  loadNotifications(): Promise<void> {
    const userId = this.authService.currentUser()?.id;
    if (!userId) {
      this.clear();
      return Promise.resolve();
    }

    if (this.loadRequest && this.loadUserId === userId) {
      return this.loadRequest;
    }

    const generation = ++this.loadGeneration;
    const revisionAtStart = this.realtimeRevision;
    this.loadUserId = userId;
    this.loading.set(true);
    this.error.set(null);
    this.actionError.set(null);

    const request = this.fetchNotifications(
      userId,
      generation,
      revisionAtStart
    );
    this.loadRequest = request;
    return request;
  }

  private async fetchNotifications(
    userId: string,
    generation: number,
    revisionAtStart: number
  ): Promise<void> {
    try {
      const limit = this.masterData.notificationsFetchLimit();
      const { data, error } = await this.supabase.client
        .from('notifications')
        .select('id, recipient_id, meeting_id, title, message, type, is_read, created_at')
        .eq('recipient_id', userId)
        .order('created_at', { ascending: false })
        .limit(limit);

      if (!this.isCurrentLoad(userId, generation)) {
        return;
      }

      if (error) {
        this.error.set(error.message);
        return;
      }

      const mapped = ((data ?? []) as NotificationRow[]).map((row) =>
        this.mapRow(row)
      );
      this.notifications.set(
        this.mergeRealtimeChanges(mapped, revisionAtStart, limit)
      );
    } catch {
      if (this.isCurrentLoad(userId, generation)) {
        this.error.set('Unable to load notifications.');
      }
    } finally {
      if (generation === this.loadGeneration) {
        this.loading.set(false);
        this.loadRequest = null;
        this.loadUserId = null;
      }
    }
  }

  private mergeRealtimeChanges(
    loaded: AppNotification[],
    revisionAtStart: number,
    limit: number
  ): AppNotification[] {
    const notifications = new Map(loaded.map((item) => [item.id, item]));
    for (const [id, change] of this.realtimeChanges) {
      if (change.revision <= revisionAtStart) {
        continue;
      }
      if (change.notification) {
        notifications.set(id, change.notification);
      } else {
        notifications.delete(id);
      }
    }

    this.realtimeChanges.clear();
    return [...notifications.values()]
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      )
      .slice(0, limit);
  }

  private recordRealtimeChange(
    id: string,
    notification: AppNotification | null
  ): void {
    if (!this.loading()) {
      return;
    }
    this.realtimeRevision++;
    this.realtimeChanges.set(id, {
      revision: this.realtimeRevision,
      notification,
    });
  }

  private isCurrentLoad(userId: string, generation: number): boolean {
    return (
      generation === this.loadGeneration &&
      this.authService.currentUser()?.id === userId
    );
  }

  subscribeToRealtime(): void {
    const userId = this.authService.currentUser()?.id;
    if (!userId) {
      return;
    }
    if (this.channel && this.subscribedUserId === userId) {
      return;
    }

    const previousUserId = this.subscribedUserId;
    this.unsubscribe();
    if (previousUserId && previousUserId !== userId) {
      this.loadGeneration++;
      this.loadRequest = null;
      this.loadUserId = null;
      this.loading.set(false);
      this.notifications.set([]);
      this.error.set(null);
      this.actionError.set(null);
      this.realtimeChanges.clear();
    }
    this.subscribedUserId = userId;

    this.channel = this.supabase.client
      .channel(`notifications:${userId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'notifications',
          filter: `recipient_id=eq.${userId}`,
        },
        (payload) => {
          if (this.authService.currentUser()?.id !== userId) {
            return;
          }

          if (payload.eventType === 'INSERT' && payload.new) {
            const incoming = this.mapRow(payload.new as NotificationRow);
            this.recordRealtimeChange(incoming.id, incoming);
            const maxItems = this.masterData.notificationsFetchLimit();
            this.notifications.update((current) => {
              const filtered = current.filter((n) => n.id !== incoming.id);
              return [incoming, ...filtered].slice(0, maxItems);
            });
            return;
          }
          if (payload.eventType === 'UPDATE' && payload.new) {
            const updated = this.mapRow(payload.new as NotificationRow);
            this.recordRealtimeChange(updated.id, updated);
            this.notifications.update((current) =>
              current.map((n) => (n.id === updated.id ? updated : n))
            );
            return;
          }
          if (payload.eventType === 'DELETE') {
            const deletedId = (payload.old as { id?: string } | null)?.id;
            if (deletedId) {
              this.recordRealtimeChange(deletedId, null);
              this.notifications.update((current) =>
                current.filter((n) => n.id !== deletedId)
              );
              return;
            }
          }
          void this.loadNotifications();
        }
      )
      .subscribe();
  }

  async markAsRead(id: string): Promise<void> {
    this.actionError.set(null);
    try {
      const { error } = await this.supabase.client
        .from('notifications')
        .update({ is_read: true })
        .eq('id', id);

      if (error) {
        this.actionError.set(error.message);
        return;
      }

      this.notifications.update((list) =>
        list.map((n) => (n.id === id ? { ...n, isRead: true } : n))
      );
    } catch {
      this.actionError.set('Unable to mark notification as read.');
    }
  }

  async markAllAsRead(): Promise<void> {
    const userId = this.authService.currentUser()?.id;
    if (!userId || this.unreadCount() === 0) {
      return;
    }

    this.actionError.set(null);
    try {
      const { error } = await this.supabase.client
        .from('notifications')
        .update({ is_read: true })
        .eq('recipient_id', userId)
        .eq('is_read', false);

      if (error) {
        this.actionError.set(error.message);
        return;
      }

      this.notifications.update((list) =>
        list.map((n) => ({ ...n, isRead: true }))
      );
    } catch {
      this.actionError.set('Unable to mark notifications as read.');
    }
  }

  unsubscribe(): void {
    if (this.channel) {
      void this.supabase.client.removeChannel(this.channel);
      this.channel = null;
      this.subscribedUserId = null;
    }
  }

  clear(): void {
    this.loadGeneration++;
    this.loadRequest = null;
    this.loadUserId = null;
    this.loading.set(false);
    this.unsubscribe();
    this.notifications.set([]);
    this.error.set(null);
    this.actionError.set(null);
    this.realtimeChanges.clear();
  }

  private mapRow(row: NotificationRow): AppNotification {
    return {
      id: row.id,
      recipientId: row.recipient_id,
      meetingId: row.meeting_id,
      title: row.title,
      message: row.message,
      type: row.type,
      isRead: row.is_read,
      createdAt: row.created_at,
    };
  }
}
