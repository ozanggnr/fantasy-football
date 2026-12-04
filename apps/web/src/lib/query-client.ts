import { QueryClient } from '@tanstack/react-query';
import { ApiError } from './api';

const STALE_MS = 15_000;

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: STALE_MS,
      // A 4xx will not fix itself; only network blips and 5xx are worth a retry.
      retry: (failureCount, error) => !(error instanceof ApiError && error.status < 500) && failureCount < 2,
      refetchOnWindowFocus: true,
    },
  },
});
