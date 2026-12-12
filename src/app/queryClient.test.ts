import { onlineManager, type QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "./queryClient";

let previousOnline: boolean;
const clients: QueryClient[] = [];

beforeEach(() => {
  previousOnline = onlineManager.isOnline();
  onlineManager.setOnline(false);
});

afterEach(() => {
  for (const client of clients.splice(0)) {
    client.unmount();
    client.clear();
  }
  onlineManager.setOnline(previousOnline);
});

describe("offline query behavior", () => {
  it("lets the active adapter read saved PDFs and commit notes while offline", async () => {
    const client = createQueryClient();
    client.mount();
    clients.push(client);
    const read = vi.fn(async () => "saved PDF");
    const write = vi.fn(async (note: string) => note);
    const mutation = client
      .getMutationCache()
      .build(client, { mutationFn: write });

    await expect(
      client.fetchQuery({ queryKey: ["document"], queryFn: read }),
    ).resolves.toBe("saved PDF");
    await expect(mutation.execute("Offline note")).resolves.toBe(
      "Offline note",
    );
    expect(read).toHaveBeenCalledOnce();
    expect(write).toHaveBeenCalledOnce();
    expect(mutation.state.status).toBe("success");
  });
});
