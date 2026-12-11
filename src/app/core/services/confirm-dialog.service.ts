import { Injectable, signal } from '@angular/core';

export interface ConfirmDialogOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'warning' | 'danger';
}

export interface ActiveConfirmDialog extends Required<ConfirmDialogOptions> {
  resolve: (confirmed: boolean) => void;
}

@Injectable({
  providedIn: 'root',
})
export class ConfirmDialogService {
  readonly activeDialog = signal<ActiveConfirmDialog | null>(null);

  confirm(options: ConfirmDialogOptions): Promise<boolean> {
    const previous = this.activeDialog();
    if (previous) {
      previous.resolve(false);
    }

    return new Promise<boolean>((resolve) => {
      this.activeDialog.set({
        title: options.title,
        message: options.message,
        confirmLabel: options.confirmLabel ?? 'Confirm',
        cancelLabel: options.cancelLabel ?? 'Keep',
        variant: options.variant ?? 'warning',
        resolve,
      });
    });
  }

  respond(confirmed: boolean): void {
    const current = this.activeDialog();
    if (!current) {
      return;
    }
    this.activeDialog.set(null);
    current.resolve(confirmed);
  }
}
