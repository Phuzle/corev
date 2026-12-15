import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { ThemeProvider } from "next-themes";
import { useEffect, useState } from "react";
import { Toaster } from "@/components/ui/sonner";
import { Spinner } from "@/components/ui/spinner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AccentSync } from "@/lib/appearance";
import { ApiError } from "@/lib/client";
import { EnterpriseSignIn, enterpriseMode, leaveSignInUrls } from "@/enterprise/signin/gate";
import { metaQuery } from "./meta";
import { makeRouter } from "./router";
import { UnlockScreen } from "./unlock";

const qc = new QueryClient({
  defaultOptions: {
    queries: { retry: (n, err) => n < 1 && !(err instanceof ApiError && err.status < 500), refetchOnWindowFocus: false },
  },
});

/** With a passphrase set, nothing shows until this browser unlocks corev. */
function Gate() {
  const client = useQueryClient();
  const [router] = useState(() => makeRouter(client));
  const meta = useQuery(metaQuery);
  useEffect(() => {
    const on = () => void client.invalidateQueries({ queryKey: ["meta"] });
    addEventListener("corev:locked", on);
    return () => removeEventListener("corev:locked", on);
  }, [client]);

  if (!meta.data) {
    return (
      <main className="flex min-h-svh items-center justify-center text-sm text-muted-foreground">
        {meta.error ? `corev isn't answering: ${meta.error.message}` : <Spinner aria-label="Loading" />}
      </main>
    );
  }
  if (meta.data.edition === "enterprise") {
    const mode = enterpriseMode(meta.data);
    if (mode) return <EnterpriseSignIn mode={mode} />;
    leaveSignInUrls(meta.data);
  }
  if (meta.data.vault.passphrase && (!meta.data.vault.signed_in || meta.data.vault.locked)) return <UnlockScreen meta={meta.data} />;
  return <RouterProvider router={router} />;
}

export function App() {
  return (
    // next-themes renders an inline <script> meant for server rendering. React never runs scripts it renders
    // on the client and logs "Encountered a script tag" for each; a data block (non-JS type) is skipped.
    // The theme class is set by ThemeProvider's effect, as before.
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange scriptProps={{ type: "application/json" }}>
      <QueryClientProvider client={qc}>
        <TooltipProvider delayDuration={200}>
          <AccentSync />
          <Gate />
          <Toaster richColors position="bottom-right" />
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
