import { Injectable, computed, inject, signal } from '@angular/core';
import { AuthChangeEvent, Session, User } from '@supabase/supabase-js';
import { UserProfile } from '../models/meeting.model';
import { withTimeout } from '../utils/async.util';
import { SupabaseService } from './supabase.service';

export interface AuthActionResult {
  success: boolean;
  needsEmailConfirmation?: boolean;
  error?: string;
}

export interface UpdateProfileOptions {
  removeAvatar?: boolean;
  maxPhotoSizeMb?: number;
}

export interface ProfilePhotoValidationResult {
  valid: boolean;
  extension?: 'png' | 'jpg' | 'webp';
  error?: string;
}

const PROFILE_PHOTO_BUCKET = 'profile-photos';
const DEFAULT_MAX_PROFILE_PHOTO_MB = 5;
const ALLOWED_PROFILE_PHOTO_EXTENSIONS: Record<string, 'png' | 'jpg' | 'webp'> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

/**
 * Validates profile photo type and size using an explicit MIME allowlist.
 */
export function validateProfilePhotoFile(
  file: File,
  maxSizeMb = DEFAULT_MAX_PROFILE_PHOTO_MB
): ProfilePhotoValidationResult {
  const safeMaxMb =
    Number.isFinite(maxSizeMb) && maxSizeMb > 0
      ? maxSizeMb
      : DEFAULT_MAX_PROFILE_PHOTO_MB;
  const maxBytes = safeMaxMb * 1024 * 1024;
  const extension = ALLOWED_PROFILE_PHOTO_EXTENSIONS[file.type];
  if (!extension) {
    return {
      valid: false,
      error: 'Please select a PNG, JPG, or WebP image.',
    };
  }
  if (file.size <= 0) {
    return {
      valid: false,
      error: 'Selected image file is empty.',
    };
  }
  if (file.size > maxBytes) {
    return {
      valid: false,
      error: `Profile photo must be smaller than ${safeMaxMb} MB.`,
    };
  }
  return { valid: true, extension };
}

/**
 * Extracts a storage object path inside the user's own profile-photos folder.
 */
export function extractOwnProfilePhotoPath(
  avatarUrl: string | null | undefined,
  userId: string
): string | null {
  if (!avatarUrl || !userId) {
    return null;
  }

  const marker = `/storage/v1/object/public/${PROFILE_PHOTO_BUCKET}/`;
  const markerIndex = avatarUrl.indexOf(marker);
  if (markerIndex === -1) {
    return null;
  }

  const rawPath = avatarUrl
    .slice(markerIndex + marker.length)
    .split('?')[0]
    .split('#')[0];

  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(rawPath);
  } catch {
    return null;
  }

  if (!decodedPath.startsWith(`${userId}/`) || decodedPath.includes('..')) {
    return null;
  }
  return decodedPath;
}

interface ProfileRow {
  id: string;
  full_name: string;
  email: string;
  role: 'EMPLOYEE' | 'SUPER_ADMIN';
  avatar_url?: string | null;
  created_at: string;
}

export function computeUserInitials(fullName: string | null | undefined): string {
  const tokens = (fullName ?? '')
    .trim()
    .split(/\s+/)
    .map((part) => part.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter((part) => part.length > 0);

  if (tokens.length === 0) {
    return 'U';
  }
  if (tokens.length === 1) {
    return tokens[0].charAt(0).toUpperCase();
  }
  return `${tokens[0].charAt(0)}${tokens[tokens.length - 1].charAt(0)}`.toUpperCase();
}

@Injectable({
  providedIn: 'root',
})
export class AuthService {
  private readonly supabase = inject(SupabaseService);

  readonly currentUser = signal<User | null>(null);
  readonly currentProfile = signal<UserProfile | null>(null);
  private readonly profileLoadedUserId = signal<string | null>(null);
  readonly userProfileLoaded = computed(() => {
    const user = this.currentUser();
    return user !== null && this.profileLoadedUserId() === user.id;
  });
  readonly loading = signal<boolean>(false);
  readonly isRecoveryMode = signal<boolean>(false);

  readonly isAuthenticated = computed(() => this.currentUser() !== null);
  readonly isSuperAdmin = computed(
    () => this.currentProfile()?.role === 'SUPER_ADMIN'
  );
  readonly displayName = computed(
    () =>
      this.currentProfile()?.fullName ||
      (this.currentUser()?.user_metadata?.['full_name'] as string | undefined) ||
      this.currentUser()?.email ||
      'User'
  );
  readonly userInitials = computed(
    () =>
      this.currentProfile()?.initials ||
      computeUserInitials(this.displayName())
  );

  private initPromise: Promise<void> | null = null;
  private authListenerRegistered = false;
  private readonly inFlightProfiles = new Map<
    string,
    Promise<UserProfile | null>
  >();

  private setCurrentUser(user: User | null): void {
    if (this.currentUser()?.id !== user?.id) {
      this.currentProfile.set(null);
      this.profileLoadedUserId.set(null);
    }
    this.currentUser.set(user);
  }

  /**
   * Hydrates the current auth session once at app boot and keeps signals synced.
   */
  initialize(): Promise<void> {
    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = this.hydrateSession();
    return this.initPromise;
  }

  private async hydrateSession(): Promise<void> {
    try {
      const sessionResult = await withTimeout(
        this.supabase.client.auth.getSession(),
        8000,
        null
      );
      if (sessionResult && !sessionResult.error && sessionResult.data.session?.user) {
        const user = sessionResult.data.session.user;
        this.setCurrentUser(user);
        await withTimeout(this.loadProfile(user.id), 8000, null);
      }
    } catch {
      this.setCurrentUser(null);
      this.currentProfile.set(null);
    } finally {
      if (!this.authListenerRegistered) {
        this.authListenerRegistered = true;
        this.supabase.client.auth.onAuthStateChange(
          (event: AuthChangeEvent, session: Session | null) => {
            if (event === 'PASSWORD_RECOVERY') {
              this.isRecoveryMode.set(true);
            }
            const user = session?.user ?? null;
            this.setCurrentUser(user);
            if (user) {
              if (
                (event === 'INITIAL_SESSION' || event === 'SIGNED_IN') &&
                this.currentProfile()?.id === user.id &&
                this.profileLoadedUserId() === user.id
              ) {
                return;
              }
              void this.loadProfile(user.id);
            } else {
              this.currentProfile.set(null);
              this.isRecoveryMode.set(false);
            }
          }
        );
      }
    }
  }

  async loadProfile(userId: string): Promise<UserProfile | null> {
    const inFlight = this.inFlightProfiles.get(userId);
    if (inFlight) {
      return inFlight;
    }

    const request = this.fetchProfile(userId).finally(() => {
      this.inFlightProfiles.delete(userId);
      if (this.currentUser()?.id === userId) {
        this.profileLoadedUserId.set(userId);
      }
    });
    this.inFlightProfiles.set(userId, request);
    return request;
  }

  private async fetchProfile(userId: string): Promise<UserProfile | null> {
    let { data, error } = await this.supabase.client
      .from('profiles')
      .select('id, full_name, email, role, avatar_url, created_at')
      .eq('id', userId)
      .maybeSingle();

    if (
      error &&
      (error.code === '42703' || error.message?.includes('avatar_url'))
    ) {
      const legacyResult = await this.supabase.client
        .from('profiles')
        .select('id, full_name, email, role, created_at')
        .eq('id', userId)
        .maybeSingle();
      data = legacyResult.data ? { ...legacyResult.data, avatar_url: null } : null;
      error = legacyResult.error;
    }

    if (error || !data) {
      return null;
    }

    const row = data as ProfileRow;
    const profile: UserProfile = {
      id: row.id,
      fullName: row.full_name,
      email: row.email,
      role: row.role,
      initials: computeUserInitials(row.full_name),
      avatarUrl: row.avatar_url ?? null,
      createdAt: row.created_at,
    };
    if (this.currentUser()?.id === userId) {
      this.currentProfile.set(profile);
    }
    return profile;
  }

  async updateProfile(
    fullName: string,
    avatarFile: File | null = null,
    options: UpdateProfileOptions = {}
  ): Promise<AuthActionResult> {
    const trimmedName = fullName.trim();
    if (trimmedName.length < 2 || trimmedName.length > 100) {
      return {
        success: false,
        error: 'Name must be between 2 and 100 characters.',
      };
    }

    const user = this.currentUser();
    if (!user) {
      return { success: false, error: 'You must be signed in.' };
    }

    const previousObjectPath = extractOwnProfilePhotoPath(
      this.currentProfile()?.avatarUrl,
      user.id
    );

    let validatedExtension: 'png' | 'jpg' | 'webp' | undefined;
    if (avatarFile) {
      const validation = validateProfilePhotoFile(
        avatarFile,
        options.maxPhotoSizeMb
      );
      if (!validation.valid) {
        return { success: false, error: validation.error };
      }
      validatedExtension = validation.extension;
    }

    this.loading.set(true);
    let uploadedObjectPath: string | null = null;
    try {
      let avatarUrl = options.removeAvatar
        ? null
        : (this.currentProfile()?.avatarUrl ?? null);

      if (avatarFile && validatedExtension) {
        uploadedObjectPath = `${user.id}/${crypto.randomUUID()}.${validatedExtension}`;
        const { error: uploadError } = await this.supabase.client.storage
          .from(PROFILE_PHOTO_BUCKET)
          .upload(uploadedObjectPath, avatarFile, {
            cacheControl: '3600',
            upsert: false,
            contentType: avatarFile.type,
          });

        if (uploadError) {
          const isMissingBucket =
            uploadError.message?.toLowerCase().includes('bucket not found');
          return {
            success: false,
            error: isMissingBucket
              ? 'Profile photo storage is not configured. Apply the profile photo Supabase migration, then try again.'
              : uploadError.message || 'Unable to upload profile photo.',
          };
        }

        avatarUrl = this.supabase.client.storage
          .from(PROFILE_PHOTO_BUCKET)
          .getPublicUrl(uploadedObjectPath).data.publicUrl;
      }

      const { data, error } = await this.supabase.client
        .from('profiles')
        .update({ full_name: trimmedName, avatar_url: avatarUrl })
        .eq('id', user.id)
        .select('id, full_name, email, role, avatar_url, created_at')
        .single();

      if (error || !data) {
        let message = error?.message || 'Unable to update profile.';
        if (uploadedObjectPath) {
          const { error: cleanupError } = await this.supabase.client.storage
            .from(PROFILE_PHOTO_BUCKET)
            .remove([uploadedObjectPath]);
          if (cleanupError) {
            message += ` Uploaded photo cleanup failed: ${cleanupError.message}`;
          }
        }
        return { success: false, error: message };
      }

      if (
        (avatarFile || options.removeAvatar) &&
        previousObjectPath &&
        previousObjectPath !== uploadedObjectPath &&
        this.supabase.client.storage
      ) {
        await this.supabase.client.storage
          .from(PROFILE_PHOTO_BUCKET)
          .remove([previousObjectPath])
          .catch(() => undefined);
      }

      const row = data as ProfileRow;
      this.currentProfile.set({
        id: row.id,
        fullName: row.full_name,
        email: row.email,
        role: row.role,
        initials: computeUserInitials(row.full_name),
        avatarUrl: row.avatar_url ?? null,
        createdAt: row.created_at,
      });

      return { success: true };
    } catch {
      return { success: false, error: 'Unable to update profile right now.' };
    } finally {
      this.loading.set(false);
    }
  }

  async signIn(email: string, password: string): Promise<AuthActionResult> {
    this.loading.set(true);

    try {
      const { data, error } =
        await this.supabase.client.auth.signInWithPassword({
          email: email.trim(),
          password,
        });

      if (error || !data.user) {
        const message =
          error?.message || 'Invalid email or password. Please try again.';
        return { success: false, error: message };
      }

      this.setCurrentUser(data.user);
      await this.loadProfile(data.user.id);
      return { success: true };
    } catch {
      const message = 'Unable to sign in right now. Please try again.';
      return { success: false, error: message };
    } finally {
      this.loading.set(false);
    }
  }

  async signUp(
    fullName: string,
    email: string,
    password: string
  ): Promise<AuthActionResult> {
    this.loading.set(true);

    try {
      const { data, error } = await this.supabase.client.auth.signUp({
        email: email.trim(),
        password,
        options: {
          data: {
            full_name: fullName.trim(),
          },
        },
      });

      if (error) {
        return { success: false, error: error.message };
      }

      if (data.session && data.user) {
        this.setCurrentUser(data.user);
        await this.loadProfile(data.user.id);
        return { success: true, needsEmailConfirmation: false };
      }

      return { success: true, needsEmailConfirmation: true };
    } catch {
      const message = 'Unable to create account right now. Please try again.';
      return { success: false, error: message };
    } finally {
      this.loading.set(false);
    }
  }

  async sendPasswordResetEmail(email: string): Promise<AuthActionResult> {
    this.loading.set(true);

    try {
      const normalizedEmail = email.trim().toLowerCase();
      const redirectTo =
        typeof window !== 'undefined'
          ? `${window.location.origin}/login?mode=reset`
          : undefined;

      const { error } = await this.supabase.client.auth.resetPasswordForEmail(
        normalizedEmail,
        redirectTo ? { redirectTo } : undefined
      );

      if (error) {
        if (
          error.status === 404 ||
          error.code === 'user_not_found' ||
          error.code === 'email_not_confirmed' ||
          /user (not found|does not exist)|email (not found|not confirmed)/i.test(
            error.message
          )
        ) {
          return { success: true };
        }
        return { success: false, error: error.message };
      }

      return { success: true };
    } catch {
      const message = 'Unable to send recovery email right now. Please try again.';
      return { success: false, error: message };
    } finally {
      this.loading.set(false);
    }
  }

  async updatePassword(newPassword: string): Promise<AuthActionResult> {
    this.loading.set(true);

    try {
      const { error } = await this.supabase.client.auth.updateUser({
        password: newPassword,
      });

      if (error) {
        return { success: false, error: error.message };
      }

      this.isRecoveryMode.set(false);
      return { success: true };
    } catch {
      const message = 'Unable to update password right now. Please try again.';
      return { success: false, error: message };
    } finally {
      this.loading.set(false);
    }
  }

  async signOut(): Promise<void> {
    this.setCurrentUser(null);
    this.currentProfile.set(null);
    this.profileLoadedUserId.set(null);
    this.isRecoveryMode.set(false);
    this.loading.set(false);

    // Scope logout to this browser tab's isolated session so sibling tabs
    // remain signed in and UI navigation to /login does not block on network RTT.
    void Promise.resolve(
      this.supabase.client.auth.signOut({ scope: 'local' })
    ).catch(() => undefined);
  }
}
