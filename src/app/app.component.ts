import { DOCUMENT } from '@angular/common';
import { FormsModule } from '@angular/forms';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import {
  NavigationEnd,
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
} from '@angular/router';
import { APP_NAV_ITEMS } from './core/config/navigation.config';
import { NavItem } from './core/models/meeting.model';
import {
  AuthService,
  computeUserInitials,
  validateProfilePhotoFile,
} from './core/services/auth.service';
import { MasterDataService } from './core/services/master-data.service';
import { MeetingService } from './core/services/meeting.service';
import { NotificationService } from './core/services/notification.service';
import { ProjectService } from './core/services/project.service';
import { ConfirmDialogComponent } from './shared/components/confirm-dialog/confirm-dialog.component';
import { NotificationCenterComponent } from './shared/components/notification-center/notification-center.component';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    FormsModule,
    NotificationCenterComponent,
    ConfirmDialogComponent,
  ],
  templateUrl: './app.component.html',
  styleUrl: './app.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.is-login-layout]': 'isLoginRoute()',
  },
})
export class AppComponent {
  readonly authService = inject(AuthService);
  private readonly notificationService = inject(NotificationService);
  private readonly meetingService = inject(MeetingService);
  private readonly projectService = inject(ProjectService);
  readonly masterData = inject(MasterDataService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly document = inject(DOCUMENT);

  readonly profileMenuWrapper =
    viewChild<ElementRef<HTMLElement>>('profileMenuWrapper');
  readonly profileTriggerBtn =
    viewChild<ElementRef<HTMLButtonElement>>('profileTriggerBtn');
  readonly profileLogoutBtn =
    viewChild<ElementRef<HTMLButtonElement>>('profileLogoutBtn');
  readonly sidebarToggleBtn =
    viewChild<ElementRef<HTMLButtonElement>>('sidebarToggleBtn');
  readonly profileModal =
    viewChild<ElementRef<HTMLElement>>('profileModal');
  readonly profileFullNameInput =
    viewChild<ElementRef<HTMLInputElement>>('profileFullNameInput');

  private readonly mobileQuery =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 959px)')
      : null;

  readonly isMobileViewport = signal<boolean>(this.mobileQuery?.matches ?? false);
  readonly sidebarOpen = signal<boolean>(!(this.mobileQuery?.matches ?? false));
  readonly profileMenuOpen = signal<boolean>(false);
  readonly profileEditOpen = signal<boolean>(false);
  readonly profileNameDraft = signal<string>('');
  readonly profilePhotoDraft = signal<File | null>(null);
  readonly profilePhotoPreview = signal<string>('');
  readonly profilePhotoRemoved = signal<boolean>(false);
  readonly profileSaving = signal<boolean>(false);
  readonly profileFeedback = signal<{ type: 'error'; text: string } | null>(null);
  readonly loggingOut = signal<boolean>(false);
  readonly isLoginRoute = signal<boolean>(this.isLoginPath(this.router.url));

  readonly sidebarNavItems = computed<NavItem[]>(() => {
    const role = this.authService.isSuperAdmin() ? 'SUPER_ADMIN' : 'EMPLOYEE';
    return APP_NAV_ITEMS.filter(
      (item) => !item.roles || item.roles.includes(role)
    );
  });

  constructor() {
    effect(() => {
      const userId = this.authService.currentUser()?.id;
      untracked(() => {
        if (userId) {
          const hasLookups =
            typeof (this.masterData as { lookups?: () => unknown[] }).lookups === 'function'
              ? (this.masterData as { lookups: () => unknown[] }).lookups().length > 0
              : false;
          if (!this.masterData.loaded() || !hasLookups) {
            void this.masterData.load(true);
          }
          this.notificationService.subscribeToRealtime();
          void this.notificationService.loadNotifications();
          void this.projectService.loadProjects();
          void this.meetingService.loadRooms();
          this.masterData.subscribeToRealtime();
          this.meetingService.subscribeToRealtime();
          this.projectService.subscribeToRealtime();
        } else {
          this.profileMenuOpen.set(false);
          this.masterData.clearLookups?.();
          this.notificationService.clear();
          this.meetingService.clear();
          this.projectService.clear();
        }
      });
    });

    const onViewportChange = (event: MediaQueryListEvent): void => {
      this.isMobileViewport.set(event.matches);
      this.sidebarOpen.set(!event.matches);
    };
    this.mobileQuery?.addEventListener?.('change', onViewportChange);

    const onPointerDown = (event: PointerEvent): void => {
      if (!this.profileMenuOpen()) {
        return;
      }
      const wrapper = this.profileMenuWrapper()?.nativeElement;
      if (wrapper && !wrapper.contains(event.target as Node)) {
        this.profileMenuOpen.set(false);
      }
    };

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') {
        return;
      }
      if (this.profileEditOpen()) {
        if (!this.profileSaving()) {
          this.closeProfileEditor();
          this.profileTriggerBtn()?.nativeElement.focus();
        }
        return;
      }
      if (this.profileMenuOpen()) {
        this.profileMenuOpen.set(false);
        this.profileTriggerBtn()?.nativeElement.focus();
        return;
      }
      if (this.isMobileViewport() && this.sidebarOpen()) {
        this.sidebarOpen.set(false);
        this.sidebarToggleBtn()?.nativeElement.focus();
      }
    };

    const onVisibilityChange = (): void => {
      if (
        this.document.visibilityState === 'visible' &&
        this.authService.isAuthenticated()
      ) {
        this.meetingService
          .getMeetings?.({ silent: true })
          ?.subscribe({ error: () => undefined });
      }
    };

    this.document.addEventListener('pointerdown', onPointerDown);
    this.document.addEventListener('keydown', onKeyDown);
    this.document.addEventListener('visibilitychange', onVisibilityChange);

    const onRouterEvent = this.router.events.subscribe((event) => {
      if (event instanceof NavigationEnd) {
        this.isLoginRoute.set(this.isLoginPath(event.urlAfterRedirects));
      }
    });

    this.destroyRef.onDestroy(() => {
      onRouterEvent.unsubscribe();
      this.mobileQuery?.removeEventListener?.('change', onViewportChange);
      this.document.removeEventListener('pointerdown', onPointerDown);
      this.document.removeEventListener('keydown', onKeyDown);
      this.document.removeEventListener('visibilitychange', onVisibilityChange);
      this.masterData.unsubscribeFromRealtime();
      this.notificationService.clear();
      this.meetingService.unsubscribeFromRealtime();
      this.projectService.unsubscribeFromRealtime();
    });
  }

  private isLoginPath(url: string): boolean {
    const cleanPath = url.split('?')[0].split('#')[0];
    return cleanPath === '/login';
  }

  getUserInitials(): string {
    return (
      this.authService.userInitials?.() ||
      computeUserInitials(this.authService.displayName())
    );
  }

  getUserEmail(): string {
    return (
      this.authService.currentProfile?.()?.email ||
      this.authService.currentUser?.()?.email ||
      ''
    );
  }

  toggleSidebar(): void {
    this.sidebarOpen.update((open) => !open);
  }

  closeSidebarOnMobile(): void {
    if (this.isMobileViewport()) {
      this.sidebarOpen.set(false);
    }
  }

  toggleProfileMenu(): void {
    this.profileMenuOpen.update((open) => !open);
  }

  onProfileTriggerKeydown(event: KeyboardEvent): void {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!this.profileMenuOpen()) {
        this.profileMenuOpen.set(true);
      }
      queueMicrotask(() => this.profileLogoutBtn()?.nativeElement.focus());
    }
  }

  getUserRoleLabel(): string {
    return this.authService.isSuperAdmin() ? 'Super Admin' : 'Employee';
  }

  getProfilePhotoUrl(): string {
    return this.authService.currentProfile?.()?.avatarUrl || '';
  }

  getModalProfilePhotoUrl(): string {
    if (this.profilePhotoRemoved()) {
      return '';
    }
    return this.profilePhotoPreview() || this.getProfilePhotoUrl();
  }

  hasModalProfilePhoto(): boolean {
    return Boolean(this.profilePhotoDraft() || (!this.profilePhotoRemoved() && this.getProfilePhotoUrl()));
  }

  openProfileEditor(): void {
    this.profileMenuOpen.set(false);
    this.revokePreviewUrl();
    this.profileNameDraft.set(this.authService.displayName());
    this.profilePhotoDraft.set(null);
    this.profilePhotoRemoved.set(false);
    this.profileFeedback.set(null);
    this.profileEditOpen.set(true);
    queueMicrotask(() => this.profileFullNameInput()?.nativeElement.focus());
  }

  closeProfileEditor(): void {
    if (this.profileSaving()) {
      return;
    }
    const wasOpen = this.profileEditOpen();
    this.revokePreviewUrl();
    this.profilePhotoDraft.set(null);
    this.profilePhotoRemoved.set(false);
    this.profileFeedback.set(null);
    this.profileEditOpen.set(false);
    if (wasOpen) {
      queueMicrotask(() => this.profileTriggerBtn()?.nativeElement.focus());
    }
  }

  onProfileModalKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Tab') {
      return;
    }
    const container = this.profileModal()?.nativeElement;
    if (!container) {
      return;
    }
    const focusables = Array.from(
      container.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
    );
    if (focusables.length === 0) {
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = this.document.activeElement;
    if (event.shiftKey && (active === first || !container.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  onProfilePhotoSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0] ?? null;
    if (!file) {
      return;
    }
    const validation = validateProfilePhotoFile(
      file,
      this.masterData.maxProfilePhotoMb?.() ?? 5
    );
    if (!validation.valid) {
      this.profileFeedback.set({
        type: 'error',
        text: validation.error || 'Invalid profile photo.',
      });
      input.value = '';
      return;
    }
    this.revokePreviewUrl();
    this.profilePhotoRemoved.set(false);
    this.profilePhotoDraft.set(file);
    this.profilePhotoPreview.set(URL.createObjectURL(file));
    this.profileFeedback.set(null);
  }

  removeSelectedProfilePhoto(input?: HTMLInputElement): void {
    this.revokePreviewUrl();
    this.profilePhotoDraft.set(null);
    this.profilePhotoRemoved.set(true);
    this.profileFeedback.set(null);
    if (input) {
      input.value = '';
    }
  }

  async saveProfile(): Promise<void> {
    if (this.profileSaving()) {
      return;
    }
    this.profileSaving.set(true);
    try {
      const result = await this.authService.updateProfile(
        this.profileNameDraft(),
        this.profilePhotoDraft(),
        {
          removeAvatar:
            this.profilePhotoRemoved() && !this.profilePhotoDraft(),
          maxPhotoSizeMb: this.masterData.maxProfilePhotoMb?.() ?? 5,
        }
      );
      if (!result.success) {
        this.profileFeedback.set({
          type: 'error',
          text: result.error || 'Unable to update profile.',
        });
        return;
      }
      this.revokePreviewUrl();
      this.profilePhotoDraft.set(null);
      this.profilePhotoRemoved.set(false);
      this.profileEditOpen.set(false);
      queueMicrotask(() => this.profileTriggerBtn()?.nativeElement.focus());
    } finally {
      this.profileSaving.set(false);
    }
  }

  private revokePreviewUrl(): void {
    const preview = this.profilePhotoPreview();
    if (preview) {
      URL.revokeObjectURL(preview);
      this.profilePhotoPreview.set('');
    }
  }

  async onLogout(): Promise<void> {
    if (this.loggingOut()) {
      return;
    }

    this.loggingOut.set(true);
    this.profileMenuOpen.set(false);
    if (this.isMobileViewport()) {
      this.sidebarOpen.set(false);
    }

    try {
      this.masterData.clearLookups?.();
      this.notificationService.clear();
      this.meetingService.clear();
      this.projectService.clear();
      await this.authService.signOut();
      await this.router.navigate(['/login']);
    } finally {
      this.loggingOut.set(false);
    }
  }
}
