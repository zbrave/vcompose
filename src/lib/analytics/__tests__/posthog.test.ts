import { describe, it, expect, vi, beforeEach } from 'vitest';

describe('isAnalyticsEnabled', () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('returns false when VITE_POSTHOG_KEY is not set', async () => {
    vi.stubEnv('VITE_POSTHOG_KEY', '');
    const { isAnalyticsEnabled } = await import('../posthog');
    expect(isAnalyticsEnabled()).toBe(false);
  });

  it('returns true when VITE_POSTHOG_KEY is set', async () => {
    vi.stubEnv('VITE_POSTHOG_KEY', 'phc_test123');
    const { isAnalyticsEnabled } = await import('../posthog');
    expect(isAnalyticsEnabled()).toBe(true);
  });
});

describe('exception noise filter', () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
    vi.doUnmock('posthog-js');
  });

  const exceptionEvent = (type: string, value: string) =>
    ({
      uuid: 'test-uuid',
      event: '$exception',
      properties: {
        $exception_list: [{ type, value, mechanism: { handled: false, synthetic: true } }],
      },
    }) as never;

  it('drops ResizeObserver loop warnings', async () => {
    const { shouldDropException, filterEvent } = await import('../posthog');
    const completed = exceptionEvent(
      'Error',
      'ResizeObserver loop completed with undelivered notifications.',
    );
    const limit = exceptionEvent('Error', 'ResizeObserver loop limit exceeded');
    expect(shouldDropException(completed)).toBe(true);
    expect(shouldDropException(limit)).toBe(true);
    expect(filterEvent(completed)).toBeNull();
  });

  it('drops the legacy $exception_message form', async () => {
    const { shouldDropException } = await import('../posthog');
    const legacy = {
      uuid: 'test-uuid',
      event: '$exception',
      properties: { $exception_message: 'ResizeObserver loop limit exceeded' },
    } as never;
    expect(shouldDropException(legacy)).toBe(true);
  });

  it('keeps real exceptions and non-exception events', async () => {
    const { shouldDropException, filterEvent } = await import('../posthog');
    const typeError = exceptionEvent(
      'TypeError',
      "Cannot read properties of null (reading 'image')",
    );
    const pageview = {
      uuid: 'test-uuid',
      event: '$pageview',
      properties: { title: 'ResizeObserver loop' },
    } as never;
    expect(shouldDropException(typeError)).toBe(false);
    expect(filterEvent(typeError)).toBe(typeError);
    expect(shouldDropException(pageview)).toBe(false);
    expect(shouldDropException(null)).toBe(false);
  });

  it('registers the filter as before_send when PostHog is initialised', async () => {
    const init = vi.fn();
    vi.doMock('posthog-js', () => ({ default: { init, debug: vi.fn() } }));
    vi.stubEnv('VITE_POSTHOG_KEY', 'phc_test123');
    const { initPostHog, filterEvent } = await import('../posthog');
    initPostHog();
    expect(init).toHaveBeenCalledTimes(1);
    expect(init.mock.calls[0][1].before_send).toBe(filterEvent);
    expect(init.mock.calls[0][1].capture_exceptions).toBe(true);
  });
});
