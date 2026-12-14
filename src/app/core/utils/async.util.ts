/**
 * Races a promise against a deadline and cleans up the timer so startup
 * initialization cannot hang indefinitely when the network is unreachable.
 */
export function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  fallback: T
): Promise<T> {
  if (timeoutMs <= 0) {
    return promise;
  }

  let timerId: ReturnType<typeof setTimeout> | null = null;
  return new Promise<T>((resolve) => {
    timerId = setTimeout(() => {
      timerId = null;
      resolve(fallback);
    }, timeoutMs);

    promise
      .then((value) => resolve(value))
      .catch(() => resolve(fallback))
      .finally(() => {
        if (timerId !== null) {
          clearTimeout(timerId);
          timerId = null;
        }
      });
  });
}

/**
 * Coalesces rapid consecutive triggers (such as burst Realtime events)
 * into a single delayed invocation with explicit cancellation support.
 */
export function createDebouncedTask(task: () => void, delayMs = 250) {
  let timerId: ReturnType<typeof setTimeout> | null = null;

  const cancel = (): void => {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
  };

  const trigger = (): void => {
    cancel();
    timerId = setTimeout(() => {
      timerId = null;
      task();
    }, delayMs);
  };

  return { trigger, cancel };
}
