import posthog from 'posthog-js';
import type { CaptureResult } from 'posthog-js';

const POSTHOG_KEY = import.meta.env.VITE_POSTHOG_KEY as string | undefined;
const POSTHOG_HOST = (import.meta.env.VITE_POSTHOG_HOST as string) || 'https://us.i.posthog.com';

// Browser noise that is reported through window.onerror but is never actionable.
// Add further patterns here (one place for every known-noise filter).
const IGNORED_EXCEPTION_PATTERNS: RegExp[] = [
  // "ResizeObserver loop completed with undelivered notifications." /
  // "ResizeObserver loop limit exceeded": a benign layout notice, not an error.
  /ResizeObserver loop/i,
];

function exceptionMessages(properties: Record<string, unknown>): string[] {
  const messages: string[] = [];
  const list = properties.$exception_list;
  if (Array.isArray(list)) {
    for (const entry of list) {
      if (entry && typeof entry === 'object') {
        const { value, type } = entry as { value?: unknown; type?: unknown };
        if (typeof value === 'string') messages.push(value);
        if (typeof type === 'string') messages.push(type);
      }
    }
  }
  // Legacy property used by older SDK versions
  if (typeof properties.$exception_message === 'string') {
    messages.push(properties.$exception_message);
  }
  return messages;
}

/** True for `$exception` events that are known browser noise and should not be sent. */
export function shouldDropException(event: CaptureResult | null): boolean {
  if (!event || event.event !== '$exception') return false;
  const messages = exceptionMessages((event.properties ?? {}) as Record<string, unknown>);
  return messages.some((msg) => IGNORED_EXCEPTION_PATTERNS.some((re) => re.test(msg)));
}

export function filterEvent(event: CaptureResult | null): CaptureResult | null {
  return shouldDropException(event) ? null : event;
}

export function initPostHog(): void {
  if (!POSTHOG_KEY) return;

  posthog.init(POSTHOG_KEY, {
    api_host: POSTHOG_HOST,
    capture_pageview: false,
    autocapture: true,
    capture_exceptions: true,
    before_send: filterEvent,
    session_recording: {
      maskAllInputs: true,
    },
  });

  if (import.meta.env.DEV) {
    posthog.debug();
  }
}

export function isAnalyticsEnabled(): boolean {
  return Boolean(POSTHOG_KEY);
}
