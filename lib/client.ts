'use client';
import { useCallback, useEffect, useRef, useState } from 'react';

export class ApiError extends Error {
  constructor(message: string, public status: number, public fields: Record<string, string> = {}) {
    super(message);
  }
}

/** Calls one of our API routes. A body makes it a POST. */
export async function api<T>(url: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError('Could not reach the server. Check your connection and try again.', 0);
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ApiError(data?.error?.message ?? 'Something went wrong. Try again.', response.status, data?.error?.fields);
  }
  return data as T;
}

/**
 * Loads `url` now and again every few seconds. Pauses while the tab is hidden and
 * catches up as soon as it is visible. A null url turns it off.
 */
export function usePolling<T>(url: string | null, intervalMs = 2500) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const latest = useRef(0);

  const refresh = useCallback(async () => {
    if (!url) return;
    const request = ++latest.current;
    try {
      const result = await api<T>(url);
      if (request !== latest.current) return; // a newer request has started
      setData(result);
      setUpdatedAt(new Date());
      setError(null);
    } catch (cause) {
      if (request === latest.current) setError(cause as ApiError);
    }
  }, [url]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const loop = async () => {
      if (!document.hidden) await refresh();
      if (!stopped) timer = setTimeout(loop, intervalMs);
    };
    loop();
    const onVisible = () => { if (!document.hidden) refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      latest.current++;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh, intervalMs]);

  return { data, error, updatedAt, refresh };
}
