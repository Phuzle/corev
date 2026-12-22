// Source marks and small helpers shared by Sources, Browse, the install review and the library.
import type { SourceType } from "@shared/skill-sources";
import { cn } from "cn";
import { FileArchive, Globe, type LucideIcon, Server } from "lucide-react";
import { type BrandId, BrandIcon, brandTitle } from "@/components/brand-icon";
import { Badge } from "@/components/ui/badge";

function hostBrand(url: string): BrandId | undefined {
  const host = urlHost(url);
  if (/github/i.test(host)) return "github";
  if (/gitlab/i.test(host)) return "gitlab";
  if (/bitbucket/i.test(host)) return "bitbucket";
  if (/codeberg/i.test(host)) return "codeberg";
  if (/gitea/i.test(host)) return "gitea";
  if (/dev\.azure\.com|visualstudio\.com/i.test(host)) return "azuredevops";
  return undefined;
}

/** Host part of an https or ssh URL: git@github.acme.dev:platform/x.git → github.acme.dev */
export function urlHost(url: string) {
  return url
    .trim()
    .replace(/^[a-z]+:\/\//i, "")
    .replace(/^[^@/]+@/, "")
    .split(/[/:]/)[0]!;
}

/** A git URL's host mark: the brand when there is one, else the fallback. */
export function GitHostIcon({ url, tone, fallback = Globe, className }: { url: string; tone?: "color" | "mono"; fallback?: LucideIcon; className?: string }) {
  const brand = hostBrand(url);
  return <BrandIcon brand={brand} tone={tone} fallback={fallback} title={brand && brandTitle(brand)} className={className} />;
}

/** A source's mark: a private server is always Server; a git repo shows its host's brand, or Server / Globe. */
export function SourceMark({ source, tone, className }: { source: { url: string; type: SourceType; private?: boolean }; tone?: "color" | "mono"; className?: string }) {
  if (source.type === "server") return <Server className={cn("shrink-0", className)} aria-label="Private server" />;
  const brand = hostBrand(source.url);
  return (
    <BrandIcon
      brand={brand}
      tone={tone}
      fallback={source.private ? Server : Globe}
      title={brand ? brandTitle(brand) : source.private ? "Private git server" : "Git server"}
      className={className}
    />
  );
}

/** A source's mark in a small tile. */
export function SourceTile({ source, className }: { source: { url: string; type: SourceType; private?: boolean }; className?: string }) {
  return (
    <span className={cn("inline-flex size-7 shrink-0 items-center justify-center rounded-md border bg-background", className)}>
      <SourceMark source={source} />
    </span>
  );
}

/** A skill's source as a badge. */
export function SourceChip({ name, kind, url, className }: { name: string; kind: "git" | "server" | "zip"; url?: string; className?: string }) {
  return (
    <Badge variant="secondary" className={cn("max-w-full gap-1 font-normal", className)}>
      {kind === "server" && <Server />}
      {kind === "zip" && <FileArchive />}
      {kind === "git" && <SourceMark source={{ url: url ?? "", type: "git" }} tone="mono" />}
      <span className="truncate font-mono text-xs">{name}</span>
    </Badge>
  );
}

export const initials = (name: string) =>
  name
    .split(/[-/\s.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");

export const isSsh = (url: string) => /^(ssh:\/\/|[\w.-]+@[\w.-]+:)/.test(url.trim());

/** Problems with a URL before anything is fetched. Plain http, other schemes and passwords in the URL are refused. */
export function urlProblem(url: string, kind: SourceType): string | null {
  const u = url.trim();
  if (!u) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\/[^/@\s]*:[^/@\s]*@/i.test(u)) return "Take the password out of the URL. Use a sign-in option below instead.";
  if (kind === "server") {
    if (/^http:\/\//i.test(u)) return "Use https. corev doesn't fetch skills over plain http.";
    if (!/^https:\/\//i.test(u)) return "Give the https URL of the server's index.json.";
    return null;
  }
  if (/^http:\/\//i.test(u)) return "Use https or ssh. corev doesn't clone over plain http.";
  if (/^(git|file|ftp):\/\//i.test(u) || u.startsWith("/") || u.startsWith(".")) return "Only https and ssh URLs can be cloned.";
  return null;
}

const kebab = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/**
 * A source's name, made from its URL: the repo for git, the host for a server. It becomes the
 * first part of each skill's name (name/skill), so it's kebab-case and short.
 */
export function sourceName(url: string, type: SourceType): string {
  const u = url.trim();
  if (type === "server") {
    const labels = urlHost(u).split(".");
    return kebab(labels.length > 2 ? labels.slice(0, -1).join("-") : labels[0] ?? "").slice(0, 39).replace(/-+$/, "") || "source";
  }
  const path = u
    .replace(/^[a-z]+:\/\//i, "")
    .replace(/^[^@/]+@/, "")
    .replace(/\.git$/, "")
    .replace(/\/$/, "");
  const parts = path.split(/[/:]/).filter(Boolean);
  return kebab(parts.at(-1) ?? "").slice(0, 39).replace(/-+$/, "") || "source";
}
