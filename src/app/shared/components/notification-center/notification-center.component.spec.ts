import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { signal } from '@angular/core';
import { NotificationCenterComponent } from './notification-center.component';
import { AppNotification } from '../../../core/models/notification.model';
import { AuthService } from '../../../core/services/auth.service';
import { MasterDataService } from '../../../core/services/master-data.service';
import { NotificationService } from '../../../core/services/notification.service';

describe('NotificationCenterComponent', () => {
  let component: NotificationCenterComponent;
  let fixture: ComponentFixture<NotificationCenterComponent>;
  let notificationMock: {
    notifications: ReturnType<typeof signal<AppNotification[]>>;
    unreadCount: ReturnType<typeof signal<number>>;
    loading: ReturnType<typeof signal<boolean>>;
    error: ReturnType<typeof signal<string | null>>;
    actionError: ReturnType<typeof signal<string | null>>;
    loadNotifications: ReturnType<typeof vi.fn>;
    markAsRead: ReturnType<typeof vi.fn>;
    markAllAsRead: ReturnType<typeof vi.fn>;
  };
  let router: Router;

  const sampleNotification: AppNotification = {
    id: 'n-1',
    recipientId: 'user-1',
    meetingId: 'm-1',
    title: 'Booking Request Approved',
    message: 'Your booking in Conference Room was accepted.',
    type: 'REQUEST_APPROVED',
    isRead: false,
    createdAt: '2026-12-05T10:00:00Z',
  };

  beforeEach(async () => {
    notificationMock = {
      notifications: signal([sampleNotification]),
      unreadCount: signal(1),
      loading: signal(false),
      error: signal(null),
      actionError: signal(null),
      loadNotifications: vi.fn().mockResolvedValue(undefined),
      markAsRead: vi.fn().mockResolvedValue(undefined),
      markAllAsRead: vi.fn().mockResolvedValue(undefined),
    };

    await TestBed.configureTestingModule({
      imports: [NotificationCenterComponent],
      providers: [
        provideRouter([]),
        { provide: NotificationService, useValue: notificationMock },
        {
          provide: AuthService,
          useValue: {
            isSuperAdmin: signal(false),
          },
        },
        {
          provide: MasterDataService,
          useValue: {
            timezoneLabel: signal('IST'),
            timezoneOffset: signal('+05:30'),
            datePipeTimezone: signal('+0530'),
          },
        },
      ],
    }).compileComponents();

    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);

    fixture = TestBed.createComponent(NotificationCenterComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should render unread badge count', () => {
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('.unread-badge')?.textContent?.trim()).toBe(
      '1'
    );
  });

  it('should show only the bell icon and keep the unread count separate', () => {
    const compiled = fixture.nativeElement as HTMLElement;
    const trigger = compiled.querySelector('.notif-trigger');

    expect(trigger?.textContent).not.toContain('Alerts');
    expect(trigger?.querySelector('.bell-icon svg')).toBeTruthy();
    expect(trigger?.querySelector('.unread-badge')?.textContent?.trim()).toBe(
      '1'
    );
  });

  it('should refresh notifications when opening and not when closing the panel', () => {
    component.togglePanel(new MouseEvent('click'));
    expect(component.isOpen()).toBe(true);
    expect(notificationMock.loadNotifications).toHaveBeenCalledTimes(1);

    component.togglePanel(new MouseEvent('click'));
    expect(component.isOpen()).toBe(false);
    expect(notificationMock.loadNotifications).toHaveBeenCalledTimes(1);
  });

  it('should keep notifications visible when marking one as read fails', () => {
    notificationMock.actionError.set('Permission denied');
    component.isOpen.set(true);
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('Permission denied');
    expect(compiled.querySelector('.notif-item')).toBeTruthy();
  });

  it('should provide a retry control when notification loading fails', () => {
    notificationMock.error.set('Network unavailable');
    component.isOpen.set(true);
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    const retryButton = compiled.querySelector(
      '.retry-load-btn'
    ) as HTMLButtonElement;
    expect(retryButton).toBeTruthy();
    retryButton.click();
    expect(notificationMock.loadNotifications).toHaveBeenCalledTimes(1);
  });

  it('should mark notification read and navigate on click', async () => {
    await component.onNotificationClick(sampleNotification);
    expect(notificationMock.markAsRead).toHaveBeenCalledWith('n-1');
    expect(router.navigate).toHaveBeenCalledWith(['/meetings', 'm-1']);
  });

  it('should navigate before a slow mark-as-read request completes', async () => {
    let finishMarkAsRead!: () => void;
    notificationMock.markAsRead.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finishMarkAsRead = resolve;
      })
    );

    const navigation = component.onNotificationClick(sampleNotification);

    expect(router.navigate).toHaveBeenCalledWith(['/meetings', 'm-1']);
    finishMarkAsRead();
    await navigation;
  });

  it('should close panel on Escape and restore focus to the trigger button', async () => {
    const trigger = (fixture.nativeElement as HTMLElement).querySelector(
      '.notif-trigger'
    ) as HTMLButtonElement;
    const focusSpy = vi.spyOn(trigger, 'focus');

    component.togglePanel(new MouseEvent('click'));
    expect(component.isOpen()).toBe(true);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await Promise.resolve();

    expect(component.isOpen()).toBe(false);
    expect(focusSpy).toHaveBeenCalled();
  });
});
