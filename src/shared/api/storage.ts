import type { Annotation, StudyDocument, User } from "../types";
import { studyDatabase } from "./indexedDb";
import { ApiError } from "./errors";

export interface StoredUser extends User {
  passwordDigest: string;
}
export interface StoredDocument extends StudyDocument {
  sourceUrl?: string;
}
export interface DatabaseState {
  users: StoredUser[];
  documents: StoredDocument[];
  annotations: Annotation[];
  progress: Record<string, number>;
}

const database = studyDatabase<DatabaseState>("studymark-demo-v1");

export function writeState<T>(
  change: (
    state: DatabaseState | undefined,
    files: IDBObjectStore,
  ) => { state: DatabaseState; result: T },
) {
  return database.write("state", change);
}

export async function readState(): Promise<DatabaseState> {
  const state = await database.state("state");
  if (!state)
    throw new ApiError("Demo data has not been initialized.", "STORAGE_ERROR");
  return state;
}

export const readFile = (id: string) => database.file(id);
export const resetStorageForTests = database.reset;
