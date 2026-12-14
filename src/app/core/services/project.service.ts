import { Injectable, computed, inject, signal } from '@angular/core';
import { RealtimeChannel } from '@supabase/supabase-js';
import { RunningProject } from '../models/meeting.model';
import { createDebouncedTask } from '../utils/async.util';
import { AuthService } from './auth.service';
import { SupabaseService } from './supabase.service';

interface ProjectRow {
  id: string;
  name: string;
  is_active?: boolean;
  created_at: string;
}

@Injectable({
  providedIn: 'root',
})
export class ProjectService {
  private readonly supabase = inject(SupabaseService);
  private readonly authService = inject(AuthService);

  readonly allProjects = signal<RunningProject[]>([]);
  readonly projects = computed<RunningProject[]>(() =>
    this.allProjects().filter((p) => p.isActive !== false)
  );
  readonly loading = signal<boolean>(false);
  readonly error = signal<string | null>(null);

  private channel: RealtimeChannel | null = null;
  private projectsLoaded = false;
  private inFlightLoad: Promise<RunningProject[]> | null = null;
  private readonly realtimeRefresh = createDebouncedTask(() => {
    void this.loadProjects(true);
  }, 250);

  async loadProjects(silentOrForce = false): Promise<RunningProject[]> {
    const force = silentOrForce;
    if (this.projectsLoaded && !force) {
      return this.allProjects();
    }
    if (this.inFlightLoad && !force) {
      return this.inFlightLoad;
    }

    const request = this.fetchProjects(silentOrForce).finally(() => {
      if (this.inFlightLoad === request) {
        this.inFlightLoad = null;
      }
    });
    this.inFlightLoad = request;
    return request;
  }

  private async fetchProjects(silent = false): Promise<RunningProject[]> {
    if (!silent) {
      this.loading.set(true);
      this.error.set(null);
    }

    try {
      const { data, error } = await this.supabase.client
        .from('projects')
        .select('id, name, is_active, created_at')
        .order('created_at', { ascending: true });

      if (error) {
        if (!silent) {
          this.error.set(error.message || 'Unable to load running projects.');
        }
        return this.allProjects();
      }

      const mapped = ((data ?? []) as ProjectRow[]).map((row) =>
        this.mapRow(row)
      );
      this.allProjects.set(mapped);
      this.projectsLoaded = true;
      return mapped;
    } catch {
      if (!silent) {
        this.error.set('Unable to load running projects.');
      }
      return this.allProjects();
    } finally {
      if (!silent) {
        this.loading.set(false);
      }
    }
  }

  async addProject(rawName: string): Promise<RunningProject | null> {
    const cleanName = rawName.trim();
    if (cleanName.length < 3 || cleanName.length > 100) {
      this.error.set('Project name must be between 3 and 100 characters.');
      return null;
    }

    this.loading.set(true);
    this.error.set(null);

    try {
      const userId = this.authService.currentUser()?.id ?? null;
      const { data, error } = await this.supabase.client
        .from('projects')
        .insert({
          name: cleanName,
          created_by: userId,
          is_active: true,
        })
        .select('id, name, is_active, created_at')
        .single();

      if (error || !data) {
        const message =
          error?.code === '23505'
            ? 'This project is already in the running projects list.'
            : error?.message || 'Unable to add running project.';
        this.error.set(message);
        return null;
      }

      const created = this.mapRow(data as ProjectRow);
      this.allProjects.update((current) => {
        const filtered = current.filter((p) => p.id !== created.id);
        return [...filtered, created];
      });
      return created;
    } catch {
      this.error.set('Unable to add running project.');
      return null;
    } finally {
      this.loading.set(false);
    }
  }

  async toggleProjectActive(id: string, isActive: boolean): Promise<boolean> {
    this.loading.set(true);
    this.error.set(null);

    try {
      const { error } = await this.supabase.client
        .from('projects')
        .update({ is_active: isActive })
        .eq('id', id);

      if (error) {
        this.error.set(error.message || 'Unable to update project status.');
        return false;
      }

      this.allProjects.update((current) =>
        current.map((p) => (p.id === id ? { ...p, isActive } : p))
      );
      return true;
    } catch {
      this.error.set('Unable to update project status.');
      return false;
    } finally {
      this.loading.set(false);
    }
  }

  async removeProject(id: string): Promise<boolean> {
    this.loading.set(true);
    this.error.set(null);

    try {
      const { error } = await this.supabase.client
        .from('projects')
        .delete()
        .eq('id', id);

      if (error) {
        this.error.set(error.message || 'Unable to remove running project.');
        return false;
      }

      this.allProjects.update((current) => current.filter((p) => p.id !== id));
      return true;
    } catch {
      this.error.set('Unable to remove running project.');
      return false;
    } finally {
      this.loading.set(false);
    }
  }

  subscribeToRealtime(): void {
    if (this.channel) {
      return;
    }

    this.channel = this.supabase.client
      .channel('public:projects')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'projects' },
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

  clear(): void {
    this.unsubscribeFromRealtime();
    this.projectsLoaded = false;
    this.inFlightLoad = null;
    this.allProjects.set([]);
    this.error.set(null);
  }

  private mapRow(row: ProjectRow): RunningProject {
    return {
      id: row.id,
      name: row.name,
      isActive: row.is_active ?? true,
      createdAt: row.created_at,
    };
  }
}
