import { DestroyRef, signal } from '@angular/core';

export interface FeedbackMessage {
  type: 'success' | 'error';
  text: string;
}

/**
 * Creates a signal-backed feedback message controller that resets any
 * prior timeout before scheduling a new one and cleans up on destroy.
 */
export function createAutoClearFeedback(
  destroyRef: DestroyRef,
  durationMs = 4500
) {
  const message = signal<FeedbackMessage | null>(null);
  let timerId: ReturnType<typeof setTimeout> | null = null;

  const clearTimer = (): void => {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
  };

  destroyRef.onDestroy(clearTimer);

  const show = (type: 'success' | 'error', text: string): void => {
    clearTimer();
    message.set({ type, text });
    timerId = setTimeout(() => {
      message.set(null);
      timerId = null;
    }, durationMs);
  };

  return {
    message: message.asReadonly(),
    show,
  };
}
