// corev's public site: the home page, docs and built-in skills, as a static site.
import "../index.css";
import { ThemeProvider } from "next-themes";
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@/components/ui/tooltip";
import { DocsPage } from "./docs";
import { Home } from "./home";
import { Link, useHashScroll, useLocation } from "./router";
import { SkillPage, SkillsPage } from "./skills";

function Missing() {
  useEffect(() => {
    document.title = "Not found · corev";
  }, []);
  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="font-heading text-3xl font-semibold tracking-tight">Page not found</h1>
      <p className="text-muted-foreground">There's nothing at this address.</p>
      <Link href="/" className="font-medium text-primary underline-offset-4 hover:underline">
        Go to the home page
      </Link>
    </main>
  );
}

function HomeRoute() {
  useHashScroll("home");
  useEffect(() => {
    document.title = "corev: AI code review you run yourself";
  }, []);
  return <Home />;
}

function Site() {
  const { route } = useLocation();
  switch (route.page) {
    case "home":
      return <HomeRoute />;
    case "docs":
      return <DocsPage slug={route.slug} />;
    case "skills":
      return <SkillsPage />;
    case "skill":
      return <SkillPage name={route.name} />;
    default:
      return <Missing />;
  }
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      <TooltipProvider>
        <Site />
      </TooltipProvider>
    </ThemeProvider>
  </StrictMode>,
);
