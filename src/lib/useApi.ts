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
  const [state, setState] = useState<State<T>>({
    data: null,
    error: null,
    loading: Boolean(path),
  });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!path) {
      setState({ data: null, error: null, loading: false });
      return;
    }
    let cancelled = false;
    setState((prev) => ({ ...prev, loading: true, error: null }));

    apiGet<T>(path)
      .then((data) => {
        if (!cancelled) setState({ data, error: null, loading: false });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message =
          err instanceof RequestError ? err.message : "Could not load data.";
        setState({ data: null, error: message, loading: false });
      });

    return () => {
      cancelled = true;
    };
  }, [path, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);

  return { ...state, reload };
}
