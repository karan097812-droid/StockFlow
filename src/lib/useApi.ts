"use client";

import { useCallback, useEffect, useState } from "react";
import { apiGet, RequestError } from "@/lib/client";

type State<T> = {
  data: T | null;
  error: string | null;
  loading: boolean;
};

/**
 * Minimal data hook: re-fetches whenever `path` changes, and can be reloaded
 * manually after a mutation. Errors keep the last loaded data out of view so
 * pages can show a proper error state.
 */
export function useApi<T>(path: string | null): State<T> & { reload: () => void } {
  const [state, setState] = useState<State<T> & { path: string | null }>({
    path,
    data: null,
    error: null,
    loading: Boolean(path),
  });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!path) {
      return;
    }
    let cancelled = false;
    apiGet<T>(path)
      .then((data) => {
        if (!cancelled) setState({ path, data, error: null, loading: false });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message =
          err instanceof RequestError ? err.message : "Could not load data.";
        setState({ path, data: null, error: message, loading: false });
      });

    return () => {
      cancelled = true;
    };
  }, [path, tick]);

  const reload = useCallback(() => {
    setState((prev) => ({ ...prev, loading: true, error: null }));
    setTick((t) => t + 1);
  }, []);

  const visibleState =
    state.path === path
      ? state
      : { data: null, error: null, loading: Boolean(path) };
  return { ...visibleState, reload };
}
