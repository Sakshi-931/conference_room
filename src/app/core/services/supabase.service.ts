import { Injectable } from '@angular/core';
import { SupabaseClient, createClient } from '@supabase/supabase-js';
import { environment } from '../../../environments/environment';

const TAB_ID_STORAGE_KEY = 'conference-room-tab-id';

/**
 * Generates or retrieves a per-tab identifier stored in sessionStorage
 * so each browser tab keeps an isolated auth session and BroadcastChannel.
 */
export function resolveTabStorageKey(storage?: Storage): string {
  if (!storage) {
    return 'sb-conference-room-auth';
  }

  let tabId = storage.getItem(TAB_ID_STORAGE_KEY);
  if (!tabId) {
    tabId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    storage.setItem(TAB_ID_STORAGE_KEY, tabId);
  }

  return `sb-conference-room-tab-${tabId}`;
}

/**
 * Provides a shared Supabase client scoped per browser tab via sessionStorage.
 */
@Injectable({
  providedIn: 'root',
})
export class SupabaseService {
  private readonly sessionStorageRef =
    typeof window !== 'undefined' ? window.sessionStorage : undefined;

  readonly client: SupabaseClient = createClient(
    environment.supabaseUrl,
    environment.supabasePublishableKey,
    {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storage: this.sessionStorageRef,
        storageKey: resolveTabStorageKey(this.sessionStorageRef),
      },
    }
  );
}
