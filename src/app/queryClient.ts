import { QueryClient } from "@tanstack/react-query";

export function createQueryClient() {
  // Both adapters can read and commit to IndexedDB without a network connection.
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: 1,
        refetchOnWindowFocus: true,
        refetchOnReconnect: true,
        networkMode: "always",
      },
      mutations: { retry: false, networkMode: "always" },
    },
  });
}
