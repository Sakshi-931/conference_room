import { createDebouncedTask, withTimeout } from './async.util';

describe('async.util', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('withTimeout resolves with the inner value when completed before the deadline', async () => {
    const promise = withTimeout(Promise.resolve('ready'), 1000, 'fallback');
    await expect(promise).resolves.toBe('ready');
  });

  it('withTimeout resolves to fallback if a pending promise stalls past timeoutMs', async () => {
    const never = new Promise<string>(() => undefined);
    const resultPromise = withTimeout(never, 500, 'fallback');

    await vi.advanceTimersByTimeAsync(500);
    await expect(resultPromise).resolves.toBe('fallback');
  });

  it('createDebouncedTask coalesces rapid triggers and cancels cleanly', () => {
    const task = vi.fn();
    const debounced = createDebouncedTask(task, 250);

    debounced.trigger();
    debounced.trigger();
    debounced.trigger();

    vi.advanceTimersByTime(249);
    expect(task).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(task).toHaveBeenCalledTimes(1);

    debounced.trigger();
    debounced.cancel();
    vi.advanceTimersByTime(300);
    expect(task).toHaveBeenCalledTimes(1);
  });
});
