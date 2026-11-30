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

function clientFor(localApi: boolean) {
  const client = createQueryClient(localApi);
  client.mount();
  clients.push(client);
  return client;
}

describe("offline query behavior", () => {
  it("reads local data and commits local mutations while offline", async () => {
    const client = clientFor(true);
    const read = vi.fn(async () => "saved PDF");
    const write = vi.fn(async (note: string) => note);
    const mutation = client
      .getMutationCache()
      .build(client, { mutationFn: write });

    await expect(
      client.fetchQuery({ queryKey: ["local-document"], queryFn: read }),
    ).resolves.toBe("saved PDF");
    await expect(mutation.execute("Offline note")).resolves.toBe(
      "Offline note",
    );

    expect(read).toHaveBeenCalledOnce();
    expect(write).toHaveBeenCalledWith("Offline note", expect.anything());
    expect(mutation.state.status).toBe("success");
  });

  it("pauses HTTP reads and writes until the connection returns", async () => {
    const client = clientFor(false);
    const read = vi.fn(async () => "server PDF");
    const write = vi.fn(async (note: string) => note);
    const mutation = client
      .getMutationCache()
      .build(client, { mutationFn: write });
    const query = client.fetchQuery({
      queryKey: ["server-document"],
      queryFn: read,
    });
    const saving = mutation.execute("Server note");

    try {
      await vi.waitFor(() => {
        expect(client.getQueryState(["server-document"])?.fetchStatus).toBe(
          "paused",
        );
        expect(mutation.state.isPaused).toBe(true);
      });
      expect(read).not.toHaveBeenCalled();
      expect(write).not.toHaveBeenCalled();
    } finally {
      // Settle the operations even if an assertion fails, leaving no paused work.
      onlineManager.setOnline(true);
      await Promise.all([query, saving]);
    }

    expect(read).toHaveBeenCalledOnce();
    expect(write).toHaveBeenCalledOnce();
    expect(mutation.state.status).toBe("success");
  });
});
