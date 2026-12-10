import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "next-themes";
import { useEffect } from "react";
import { toast } from "sonner";
import { AppSidebar } from "@/components/app-sidebar";
import { BundleBar } from "@/components/bundle-bar";
import { CommandBar } from "@/components/command-bar";
import { HomeView } from "@/components/home-view";
import { ListView } from "@/components/list-view";
import { ReviewView } from "@/components/review-view";
import { SettingsView } from "@/components/settings-view";
import { Separator } from "@/components/ui/separator";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AppStateProvider, useApp } from "@/lib/state";

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } });

function Main() {
  const { route } = useApp();

  // Back from installing the GitHub App.
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    if (q.get("app") === "installed") {
      toast.success("GitHub App installed", { description: "Reviews in this workspace now post as the app." });
      history.replaceState(null, "", location.pathname + "#/settings/github");
      dispatchEvent(new HashChangeEvent("hashchange"));
    }
  }, []);

  return (
    <SidebarInset>
      <header className="sticky top-0 z-10 flex h-14 shrink-0 items-center gap-2 border-b bg-background/80 px-4 backdrop-blur">
        <SidebarTrigger className="-ml-1" />
        <Separator orientation="vertical" className="mr-2 data-[orientation=vertical]:h-4" />
        <CommandBar />
      </header>
      <div className="flex-1 p-4 pb-28 md:p-6 md:pb-28">
        {route.name === "home" && <HomeView />}
        {route.name === "list" && <ListView provider={route.provider} list={route.list} />}
        {route.name === "review" && <ReviewView id={route.id} />}
        {route.name === "settings" && <SettingsView tab={route.tab} />}
      </div>
      <BundleBar />
    </SidebarInset>
  );
}

export default function App() {
  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <AppStateProvider>
            <SidebarProvider>
              <AppSidebar />
              <Main />
            </SidebarProvider>
            <Toaster richColors position="bottom-right" />
          </AppStateProvider>
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
