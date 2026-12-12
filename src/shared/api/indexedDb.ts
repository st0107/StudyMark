import { ApiError } from "./errors";

export function studyDatabase<State>(name: string) {
  let connection: Promise<IDBDatabase> | undefined;

  function open() {
    if (!connection) {
      connection = new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(name, 1);
        request.onupgradeneeded = () => {
          request.result.createObjectStore("data");
          request.result.createObjectStore("files");
        };
        request.onsuccess = () => {
          const db = request.result;
          db.onversionchange = () => {
            db.close();
            connection = undefined;
          };
          resolve(db);
        };
        request.onerror = () =>
          reject(
            new ApiError(
              "Could not open browser storage.",
              "STORAGE_UNAVAILABLE",
            ),
          );
        request.onblocked = () =>
          reject(
            new ApiError(
              "Close other StudyMark tabs and try again.",
              "STORAGE_BLOCKED",
            ),
          );
      });
      connection.catch(() => {
        connection = undefined;
      });
    }
    return connection;
  }

  async function read<T>(
    store: "data" | "files",
    key: IDBValidKey,
  ): Promise<T | undefined> {
    const db = await open();
    return new Promise((resolve, reject) => {
      const request = db.transaction(store).objectStore(store).get(key);
      request.onsuccess = () => resolve(request.result as T | undefined);
      request.onerror = () =>
        reject(
          new ApiError("Could not read browser storage.", "STORAGE_ERROR"),
        );
    });
  }

  async function write<T>(
    key: string,
    change: (
      state: State | undefined,
      files: IDBObjectStore,
    ) => { state: State; result: T },
  ): Promise<T> {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(["data", "files"], "readwrite");
      const data = tx.objectStore("data");
      const get = data.get(key);
      let result: T;
      let failure: unknown;
      get.onsuccess = () => {
        try {
          const changed = change(
            get.result as State | undefined,
            tx.objectStore("files"),
          );
          result = changed.result;
          data.put(changed.state, key);
        } catch (error) {
          failure = error;
          tx.abort();
        }
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () =>
        reject(
          failure ??
            new ApiError(
              "Could not save your changes. Browser storage may be full.",
              "STORAGE_ERROR",
            ),
        );
    });
  }

  async function reset() {
    if (connection) (await connection).close();
    connection = undefined;
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }

  return {
    state: (key: string) => read<State>("data", key),
    file: (key: IDBValidKey) => read<Blob>("files", key),
    write,
    reset,
  };
}
