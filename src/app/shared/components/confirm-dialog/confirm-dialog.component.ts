import {
  ChangeDetectionStrategy,
  Component,
  HostListener,
  inject,
} from '@angular/core';
import { ConfirmDialogService } from '../../../core/services/confirm-dialog.service';

@Component({
  selector: 'app-confirm-dialog',
  standalone: true,
  template: `
    @if (dialogService.activeDialog(); as dialog) {
      <div
        class="confirm-backdrop"
        (click)="dialogService.respond(false)"
      >
        <div
          class="confirm-card"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="confirm-dialog-title"
          aria-describedby="confirm-dialog-desc"
          (click)="$event.stopPropagation()"
        >
          <h2 id="confirm-dialog-title" class="confirm-title">
            {{ dialog.title }}
          </h2>
          <p id="confirm-dialog-desc" class="confirm-message">
            {{ dialog.message }}
          </p>
          <div class="confirm-actions">
            <button
              type="button"
              class="btn btn-secondary"
              (click)="dialogService.respond(false)"
            >
              {{ dialog.cancelLabel }}
            </button>
            <button
              type="button"
              class="btn"
              [class.btn-danger]="dialog.variant === 'danger'"
              [class.btn-outline-warning]="dialog.variant === 'warning'"
              (click)="dialogService.respond(true)"
            >
              {{ dialog.confirmLabel }}
            </button>
          </div>
        </div>
      </div>
    }
  `,
  styles: [
    `
      .confirm-backdrop {
        position: fixed;
        inset: 0;
        z-index: 200;
        background-color: rgba(15, 23, 42, 0.48);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 1rem;
      }

      .confirm-card {
        width: 100%;
        max-width: 440px;
        background-color: var(--bg-card);
        border: 1px solid var(--border-color);
        border-radius: 12px;
        padding: 1.5rem;
        box-shadow: 0 18px 40px rgba(15, 23, 42, 0.22);
        display: flex;
        flex-direction: column;
        gap: 0.875rem;
      }

      .confirm-title {
        font-size: 1.125rem;
        font-weight: 700;
        color: var(--text-main);
      }

      .confirm-message {
        font-size: 0.9375rem;
        color: var(--text-muted);
        line-height: 1.5;
      }

      .confirm-actions {
        display: flex;
        justify-content: flex-end;
        gap: 0.75rem;
        margin-top: 0.5rem;
      }

      @media (max-width: 480px) {
        .confirm-actions {
          flex-direction: column-reverse;

          .btn {
            width: 100%;
            min-height: 44px;
          }
        }
      }
    `,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConfirmDialogComponent {
  readonly dialogService = inject(ConfirmDialogService);

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.dialogService.activeDialog()) {
      this.dialogService.respond(false);
    }
  }
}
