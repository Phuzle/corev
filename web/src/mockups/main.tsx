import { ThemeProvider } from "next-themes";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "../index.css";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { MockApp } from "./app";
import { PaletteStyle } from "./brand/palettes";
import { NavProvider, urlTheme } from "./lib/nav";

function Root() {
  const [forced, setForced] = useState(urlTheme);
  useEffect(() => {
    const on = () => setForced(urlTheme());
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem forcedTheme={forced} storageKey="corev-mockups-theme" disableTransitionOnChange>
      <TooltipProvider delayDuration={200}>
        <NavProvider>
          <PaletteStyle />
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
