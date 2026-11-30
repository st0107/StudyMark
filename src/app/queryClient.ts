import { QueryClient } from "@tanstack/react-query";
import { isMockApi } from "../shared/api";

export function createQueryClient(localApi = isMockApi) {
  // IndexedDB reads and writes must keep working when the device is offline.
  const networkMode = localApi ? "always" : "online";
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: 1,
        refetchOnWindowFocus: true,
        networkMode,
      },
      mutations: { retry: false, networkMode },
    },
  });
}
