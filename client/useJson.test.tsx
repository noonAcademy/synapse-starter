// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useJson } from './useJson';
import { useView } from './useView';

function jsonResponse(ok: boolean, body: unknown, status = ok ? 200 : 503) {
  return {
    ok,
    status,
    headers: { get: () => 'application/json' },
    json: async () => body,
  };
}

describe('retryable JSON loaders', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps a stable retry action and repeats the same request after an error', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(false, {}, 503))
      .mockResolvedValueOnce(jsonResponse(true, { value: 42 }));
    vi.stubGlobal('fetch', fetch);
    const { result } = renderHook(() => useJson<{ value: number }>('/__synapse/example'));
    await waitFor(() => expect(result.current.status).toBe('error'));
    const retry = result.current.retry;
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.retry).toBe(retry);
    expect(fetch).toHaveBeenNthCalledWith(1, '/__synapse/example');
    expect(fetch).toHaveBeenNthCalledWith(2, '/__synapse/example');
  });

  it('exposes the same retry contract through useView', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(false, {}, 500)));
    const { result } = renderHook(() => useView('courses-by-type'));
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(typeof result.current.retry).toBe('function');
  });
});
