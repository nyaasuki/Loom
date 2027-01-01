import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./app.css";
import { ApiError } from "./lib/api.ts";
import { router } from "./routes";
import { ToastProvider } from "./components/ui/toast";

const client = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: (failures, error) => failures < 2 && !(error instanceof ApiError && error.status < 500),
    },
  },
});

function start() {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
}

// Big numbers are drawn from this font, so the first page waits for it, but not for long.
const font = document.fonts.load('700 80px "Geist Variable"', "$0123456789.,Loom").catch(() => undefined);
void Promise.race([font, new Promise((done) => setTimeout(done, 1500))]).then(start);
