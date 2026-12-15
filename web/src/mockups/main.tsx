import { ThemeProvider } from "next-themes";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "../index.css";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { MockApp } from "./app";
import { AccentSync } from "./lib/appearance";
import { NavProvider, urlTheme } from "./lib/nav";

function Root() {
  const [forced, setForced] = useState(urlTheme);
  useEffect(() => {
    const on = () => setForced(urlTheme());
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem forcedTheme={forced} storageKey="corev-mockups-theme" disableTransitionOnChange scriptProps={{ type: "application/json" }}>
      <TooltipProvider delayDuration={200}>
        <NavProvider>
          <AccentSync />
          <MockApp />
          <Toaster position="top-center" />
        </NavProvider>
      </TooltipProvider>
    </ThemeProvider>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
