import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import { AuthProvider } from "./features/auth/AuthProvider";
import { AppRoutes } from "./app/routes";
import { RouteFocusProvider } from "./app/routes/PageHeading";
import { ErrorBoundary } from "./shared/ui/ErrorBoundary";
import { createQueryClient } from "./app/queryClient";
import { PwaProvider } from "./features/pwa/PwaProvider";
import { PwaUpdateNotice } from "./features/pwa/PwaControls";
import "./app/styles.css";

const queryClient = createQueryClient();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <PwaProvider>
            <AuthProvider>
              <RouteFocusProvider>
                <AppRoutes />
              </RouteFocusProvider>
            </AuthProvider>
            <PwaUpdateNotice />
          </PwaProvider>
        </BrowserRouter>
      </QueryClientProvider>
    </ErrorBoundary>
  </React.StrictMode>,
);
