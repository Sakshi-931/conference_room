import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { Router } from '@angular/router';
import { AppNotification } from '../../../core/models/notification.model';
import { AuthService } from '../../../core/services/auth.service';
import { MasterDataService } from '../../../core/services/master-data.service';
import { NotificationService } from '../../../core/services/notification.service';

@Component({
  selector: 'app-notification-center',
  standalone: true,
  imports: [DatePipe],
  templateUrl: './notification-center.component.html',
  styleUrl: './notification-center.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NotificationCenterComponent {
  readonly notificationService = inject(NotificationService);
  readonly masterData = inject(MasterDataService);
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);

  readonly notifTriggerBtn =
    viewChild<ElementRef<HTMLButtonElement>>('notifTrigger');
  readonly isOpen = signal<boolean>(false);

  togglePanel(event: MouseEvent): void {
    event.stopPropagation();
    const shouldOpen = !this.isOpen();
    this.isOpen.set(shouldOpen);
    if (shouldOpen) {
      void this.notificationService.loadNotifications();
    }
  }

  retryLoad(): void {
    void this.notificationService.loadNotifications();
  }

  closePanel(restoreFocus = false): void {
    if (!this.isOpen()) {
      return;
    }
    this.isOpen.set(false);
    if (restoreFocus) {
      queueMicrotask(() => this.notifTriggerBtn()?.nativeElement.focus());
    }
  }

  async onNotificationClick(item: AppNotification): Promise<void> {
    if (!item.isRead) {
      void this.notificationService.markAsRead(item.id);
    }

    this.closePanel();

    if (
      item.type === 'REQUEST_SUBMITTED' &&
      this.authService.isSuperAdmin()
    ) {
      await this.router.navigate(['/admin/approvals']);
      return;
    }

    await this.router.navigate(['/meetings', item.meetingId]);
  }

  async onMarkAllRead(): Promise<void> {
    await this.notificationService.markAllAsRead();
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.isOpen()) {
      this.closePanel(true);
    }
  }
}
