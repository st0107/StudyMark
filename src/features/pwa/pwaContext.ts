import { createContext, useContext } from "react";

export interface PwaContextValue {
  installed: boolean;
  canInstall: boolean;
  installing: boolean;
  installMessage: string;
  installError: string;
  online: boolean;
  offlineReady: boolean;
  registrationError: string;
  updateAvailable: boolean;
  updateDismissed: boolean;
  updating: boolean;
  updateError: string;
  install: () => Promise<void>;
  applyUpdate: () => Promise<void>;
  dismissUpdate: () => void;
}

export const PwaContext = createContext<PwaContextValue | null>(null);

export function usePwa() {
  const value = useContext(PwaContext);
  if (!value) throw new Error("usePwa requires PwaProvider");
  return value;
}
