import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { signal } from '@angular/core';
import { AppComponent } from './app.component';
import { routes } from './app.routes';
import { AuthService } from './core/services/auth.service';
import { MasterDataService } from './core/services/master-data.service';
import { MeetingService } from './core/services/meeting.service';
import { NotificationService } from './core/services/notification.service';
import { ProjectService } from './core/services/project.service';

describe('AppComponent', () => {
  let authMock: {
    isAuthenticated: ReturnType<typeof signal<boolean>>;
    userProfileLoaded: ReturnType<typeof signal<boolean>>;
    isSuperAdmin: ReturnType<typeof signal<boolean>>;
    displayName: ReturnType<typeof signal<string>>;
    userInitials: ReturnType<typeof signal<string>>;
    currentProfile: ReturnType<typeof signal<{ email: string } | null>>;
    currentUser: ReturnType<typeof signal<{ id: string; email: string } | null>>;
    initialize: ReturnType<typeof vi.fn>;
    signOut: ReturnType<typeof vi.fn>;
  };

  let notificationMock: {
    notifications: ReturnType<typeof signal>;
    unreadCount: ReturnType<typeof signal<number>>;
    loading: ReturnType<typeof signal<boolean>>;
    error: ReturnType<typeof signal<string | null>>;
    loadNotifications: ReturnType<typeof vi.fn>;
    subscribeToRealtime: ReturnType<typeof vi.fn>;
    clear: ReturnType<typeof vi.fn>;
  };

  let meetingMock: {
    loadRooms: ReturnType<typeof vi.fn>;
    subscribeToRealtime: ReturnType<typeof vi.fn>;
    unsubscribeFromRealtime: ReturnType<typeof vi.fn>;
    clear: ReturnType<typeof vi.fn>;
  };

  let masterDataMock: {
    appTitle: ReturnType<typeof signal<string>>;
    footerText: ReturnType<typeof signal<string>>;
    loaded: ReturnType<typeof signal<boolean>>;
    load: ReturnType<typeof vi.fn>;
    clearLookups: ReturnType<typeof vi.fn>;
    subscribeToRealtime: ReturnType<typeof vi.fn>;
    unsubscribeFromRealtime: ReturnType<typeof vi.fn>;
  };

  let projectMock: {
    loadProjects: ReturnType<typeof vi.fn>;
    subscribeToRealtime: ReturnType<typeof vi.fn>;
    unsubscribeFromRealtime: ReturnType<typeof vi.fn>;
    clear: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    authMock = {
      isAuthenticated: signal(true),
      userProfileLoaded: signal(true),
      isSuperAdmin: signal(false),
      displayName: signal('Sakshi Khankar'),
      userInitials: signal('SK'),
      currentProfile: signal({ email: 'sakshik@techvgi.com' }),
      currentUser: signal({ id: 'user-1', email: 'sakshik@techvgi.com' }),
      initialize: vi.fn().mockResolvedValue(undefined),
      signOut: vi.fn().mockImplementation(async () => {
        authMock.isAuthenticated.set(false);
      }),
    };

    notificationMock = {
      notifications: signal([]),
      unreadCount: signal(0),
      loading: signal(false),
      error: signal(null),
      loadNotifications: vi.fn().mockResolvedValue(undefined),
      subscribeToRealtime: vi.fn(),
      clear: vi.fn(),
    };

    meetingMock = {
      loadRooms: vi.fn().mockResolvedValue([]),
      subscribeToRealtime: vi.fn(),
      unsubscribeFromRealtime: vi.fn(),
      clear: vi.fn(),
    };

    masterDataMock = {
      appTitle: signal('Conference Room Scheduler'),
      footerText: signal('@ 2026 All Rights are reserved'),
      loaded: signal(false),
      load: vi.fn().mockResolvedValue(undefined),
      clearLookups: vi.fn(),
      subscribeToRealtime: vi.fn(),
      unsubscribeFromRealtime: vi.fn(),
    };

    projectMock = {
      loadProjects: vi.fn().mockResolvedValue([]),
      subscribeToRealtime: vi.fn(),
      unsubscribeFromRealtime: vi.fn(),
      clear: vi.fn(),
    };

    await TestBed.configureTestingModule({
      imports: [AppComponent],
      providers: [
        provideRouter(routes),
        { provide: AuthService, useValue: authMock },
        { provide: NotificationService, useValue: notificationMock },
        { provide: MeetingService, useValue: meetingMock },
        { provide: ProjectService, useValue: projectMock },
        { provide: MasterDataService, useValue: masterDataMock },
      ],
    }).compileComponents();
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(AppComponent);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('should render topbar project title, hamburger toggle, profile initials, and employee sidebar links', () => {
    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;

    expect(compiled.querySelector('.brand-title')?.textContent?.trim()).toBe(
      'Conference Room Scheduler'
    );
    expect(compiled.querySelector('#sidebar-toggle-btn')).toBeTruthy();
    expect(compiled.querySelector('.avatar-circle')?.textContent?.trim()).toBe('SK');

    const navLinks = Array.from(
      compiled.querySelectorAll('#app-sidebar .nav-list a')
    ).map((el) => el.textContent?.trim());

    expect(navLinks).toEqual(['Dashboard', 'Meetings', 'Schedule Meeting']);
    expect(navLinks).not.toContain('Admin Queue');
    expect(
      compiled.querySelector('#app-sidebar .sidebar-footer .sidebar-logout-btn')?.textContent?.trim()
    ).toBe('Logout');
  });

  it('should render Admin Queue sidebar link when signed in as SUPER_ADMIN', () => {
    authMock.isSuperAdmin.set(true);

    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;
    const navLinks = Array.from(
      compiled.querySelectorAll('#app-sidebar .nav-list a')
    ).map((el) => el.textContent?.trim());

    expect(navLinks).toContain('Admin Queue');
  });

  it('should hide the app header and sidebar until the signed-in user profile is loaded', () => {
    authMock.userProfileLoaded.set(false);

    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;

    expect(compiled.querySelector('.app-header')).toBeNull();
    expect(compiled.querySelector('#app-sidebar')).toBeNull();

    authMock.userProfileLoaded.set(true);
    fixture.detectChanges();

    expect(compiled.querySelector('.app-header')).toBeTruthy();
    expect(compiled.querySelector('#app-sidebar')).toBeTruthy();
  });

  it('should resubscribe notifications when the active user changes', () => {
    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    expect(notificationMock.subscribeToRealtime).toHaveBeenCalledTimes(1);

    authMock.currentUser.set({
      id: 'user-2',
      email: 'another@techvgi.com',
    });
    fixture.detectChanges();

    expect(notificationMock.subscribeToRealtime).toHaveBeenCalledTimes(2);
    expect(notificationMock.loadNotifications).toHaveBeenCalledTimes(2);
  });

  it('should not rerun the auth effect when master data loading state changes', () => {
    masterDataMock.load.mockImplementation(() => {
      masterDataMock.loaded();
      return Promise.resolve();
    });

    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    expect(masterDataMock.load).toHaveBeenCalledTimes(1);

    masterDataMock.loaded.set(true);
    fixture.detectChanges();

    expect(masterDataMock.load).toHaveBeenCalledTimes(1);
    fixture.destroy();
  });

  it('should toggle sidebar with hamburger and reveal profile logout menu on avatar click', async () => {
    const router = TestBed.inject(Router);
    const navigateSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;
    const app = fixture.componentInstance;

    const initialOpen = app.sidebarOpen();
    (compiled.querySelector('#sidebar-toggle-btn') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(app.sidebarOpen()).toBe(!initialOpen);

    expect(compiled.querySelector('#profile-menu-popover')).toBeNull();
    (compiled.querySelector('#profile-menu-trigger') as HTMLButtonElement).click();
    fixture.detectChanges();

    const logoutBtn = compiled.querySelector(
      '#profile-menu-popover .profile-logout-btn'
    ) as HTMLButtonElement;
    expect(logoutBtn).toBeTruthy();
    expect(logoutBtn.textContent?.trim()).toBe('Logout');

    logoutBtn.click();
    await fixture.whenStable();
    expect(masterDataMock.clearLookups).toHaveBeenCalled();
    expect(authMock.signOut).toHaveBeenCalled();
    expect(navigateSpy).toHaveBeenCalledWith(['/login']);
  });

  it('should render router outlet inside main container and footer', () => {
    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('main router-outlet')).toBeTruthy();
    const footerText = compiled
      .querySelector('footer.app-footer')
      ?.textContent?.trim();
    expect(footerText).toContain('@ 2026 All Rights are reserved');
  });
});
