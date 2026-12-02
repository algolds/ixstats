"use client";

import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { currentChangeGroup } from "~/lib/maps/editor/change-group";
import { currentMapPreviewToken } from "~/lib/maps/editor/preview-token";
import { httpBatchStreamLink, loggerLink } from "@trpc/client";
import { createTRPCReact } from "@trpc/react-query";
import { type inferRouterInputs, type inferRouterOutputs } from "@trpc/server";
import { useEffect, useState } from "react";
import { clientTransformer } from "./client-transformer";

import { type AppRouter } from "~/server/api/root";
import { createQueryClient } from "./query-client";
import { useAuth } from "~/context/auth-context";
import { syncPlayAsCookie } from "~/lib/auth/play-as-cookie";

let clientQueryClientSingleton: QueryClient | undefined = undefined;
const getQueryClient = () => {
  if (typeof window === "undefined") {
    // Server: always make a new query client
    return createQueryClient();
  }
  // Browser: use singleton pattern to keep the same query client
  clientQueryClientSingleton ??= createQueryClient();

  return clientQueryClientSingleton;
};

export const api = createTRPCReact<AppRouter>();

/**
 * Inference helper for inputs.
 *
 * @example type HelloInput = RouterInputs['example']['hello']
 */
export type RouterInputs = inferRouterInputs<AppRouter>;

/**
 * Inference helper for outputs.
 *
 * @example type HelloOutput = RouterOutputs['example']['hello']
 */
export type RouterOutputs = inferRouterOutputs<AppRouter>;

export function TRPCReactProvider(props: { children: React.ReactNode }) {
  const queryClient = getQueryClient();
  const { getToken } = useAuth();

  const [trpcClient] = useState(() =>
    api.createClient({
      links: [
        loggerLink({
          enabled: (op) => {
            // Disable all logging in development to reduce console noise
            // Only log actual errors in production
            if (process.env.NODE_ENV !== "production") return false;

            // Only log errors in production
            const isError = op.direction === "down" && op.result instanceof Error;
            if (!isError) return false;

            // Suppress known noisy errors
            const path = "path" in op ? (op as any).path : undefined;
            if (typeof path === "string") {
              // Suppress analytics errors
              if (path.startsWith("unifiedIntelligence.getAnalytics")) {
                return false;
              }
            }

            return true;
          },
        }),
        httpBatchStreamLink({
          transformer: clientTransformer,
          url: getBaseUrl() + "/api/trpc",
          headers: async () => {
            const headers: Record<string, string> = {
              "x-trpc-source": "nextjs-react",
            };

            // Add Clerk authentication token
            if (getToken) {
              const token = await getToken();
              if (token) {
                headers["authorization"] = `Bearer ${token}`;
              }
            }

            // Impersonation header injection
            if (typeof window !== "undefined") {
              const playAsUser = localStorage.getItem("ixstats.play_as_user");
              if (playAsUser) {
                headers["x-play-as-user"] = playAsUser;
              }
            }

            const group = currentChangeGroup();
            if (group) headers["x-map-change-group"] = group;
            const preview = currentMapPreviewToken();
            if (preview) headers["x-map-preview-token"] = preview;

            return headers;
          },
        }),
      ],
    })
  );

  // Mounted on every page: keeps the server-visible play-as cookie in line with localStorage once per load.
  useEffect(syncPlayAsCookie, []);

  return (
    <QueryClientProvider client={queryClient}>
      <api.Provider client={trpcClient} queryClient={queryClient}>
        {props.children}
      </api.Provider>
    </QueryClientProvider>
  );
}

function getBaseUrl() {
  // Use NEXT_PUBLIC_BASE_PATH from environment or BASE_PATH, fallback to empty string
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH || process.env.BASE_PATH || "";

  if (typeof window !== "undefined") return window.location.origin + basePath;
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}${basePath}`;
  // Server-side: always use localhost to call our own server directly
  // This ensures IxWorld (port 3002) and IxStats (port 3550) are fully independent
  return `http://localhost:${process.env.PORT ?? 3000}${basePath}`;
}
