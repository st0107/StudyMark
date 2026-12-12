import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { offlineClient, errorMessage } from "../../shared/api";
import { useAuth } from "../auth/AuthProvider";

export function OfflineSyncStatus() {
  const { user } = useAuth();
  const userId = user?.id;
  const queries = useQueryClient();
  type Pending = Awaited<
    ReturnType<NonNullable<typeof offlineClient>["status"]>
  >;
  const [status, setStatus] = useState<
    Pending & { owner: string; syncing: boolean }
  >({
    owner: "",
    count: 0,
    error: "",
    syncing: false,
    conflict: undefined,
  });

  useEffect(() => {
    const client = offlineClient;
    if (!client || !userId) return;
    let disposed = false;
    let busy = false;
    let again = false;
    let timer: number | undefined;
    let delay = 2000;
    const refreshQueries = () =>
      void queries.invalidateQueries({
        predicate: (q) =>
          q.queryKey[1] === userId && q.queryKey[0] !== "document-content",
      });
    const schedule = (ms: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void run(), ms);
    };
    async function run() {
      if (!client || !userId || disposed) return;
      if (busy) {
        again = true;
        return;
      }
      busy = true;
      try {
        const pending = await client.status(userId);
        if (disposed) return;
        const syncing = pending.count > 0 && navigator.onLine;
        setStatus({ ...pending, owner: userId, syncing });
        if (!syncing) return;
        const synced = await client.sync();
        if (disposed) return;
        const settled = await client.status(userId);
        if (disposed) return;
        setStatus({ ...settled, owner: userId, syncing: false });
        delay = 2000;
        if (synced) refreshQueries();
      } catch (error) {
        if (disposed) return;
        setStatus((previous) => ({
          ...previous,
          owner: userId,
          syncing: false,
          error: errorMessage(error),
        }));
        if (navigator.onLine) {
          schedule(delay);
          delay = Math.min(60000, delay * 2);
        }
      } finally {
        busy = false;
        if (again && !disposed) {
          again = false;
          schedule(0);
        }
      }
    }
    const wake = () => schedule(0);
    const visible = () => {
      if (document.visibilityState === "visible") wake();
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key !== client.changeKey) return;
      if (event.newValue?.startsWith("synced:")) refreshQueries();
      wake();
    };
    wake();
    window.addEventListener("online", wake);
    window.addEventListener("offline", wake);
    window.addEventListener(client.changeKey, wake);
    window.addEventListener("storage", onStorage);
    document.addEventListener("visibilitychange", visible);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      window.removeEventListener("online", wake);
      window.removeEventListener("offline", wake);
      window.removeEventListener(client.changeKey, wake);
      window.removeEventListener("storage", onStorage);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [queries, userId]);

  if (status.owner !== userId || (!status.count && !status.error)) return null;
  const handleError = (error: unknown) =>
    setStatus((previous) => ({ ...previous, error: errorMessage(error) }));
  const resolveConflict = async (keepLocal: boolean) => {
    if (!status.conflict || !offlineClient) return;
    await offlineClient.resolveConflict(status.conflict.key, keepLocal);
    await queries.invalidateQueries({
      predicate: (q) =>
        q.queryKey[1] === userId && q.queryKey[0] !== "document-content",
    });
  };
  return (
    <div className="offline-sync-status" role="status">
      {status.count > 0 && (
        <span>
          {status.syncing ? "Syncing" : "Saved on this device · pending sync"} ·{" "}
          {status.count} {status.count === 1 ? "change" : "changes"}
        </span>
      )}
      {status.error && <span>{status.error}</span>}
      {status.conflict ? (
        <>
          <span>
            On the server · {status.conflict.server || "(empty note)"}
          </span>
          <span>
            On this device · {status.conflict.local || "(empty note)"}
          </span>
          <button
            type="button"
            onClick={() => void resolveConflict(true).catch(handleError)}
          >
            Keep my edit
          </button>
          <button
            type="button"
            onClick={() => void resolveConflict(false).catch(handleError)}
          >
            Use server version
          </button>
        </>
      ) : (
        status.error &&
        navigator.onLine && (
          <button
            type="button"
            onClick={() => void offlineClient?.retry().catch(handleError)}
          >
            Retry sync
          </button>
        )
      )}
    </div>
  );
}
