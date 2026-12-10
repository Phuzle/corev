// Official brand marks that Simple Icons doesn't carry. Each SVG here comes
// unmodified (XML prolog, comments, editor attributes and fixed root sizes
// removed) from the company's own brand page or official icon set; SOURCES.md
// lists the URL, date and usage rules.
// A mark without `src` has no official SVG yet: BrandIcon shows a lucide fallback.
import awsSvg from "./aws.svg";
import awsDarkSvg from "./aws-dark.svg";
import azureSvg from "./azure.svg";
import azuredevopsSvg from "./azuredevops.svg";
import bedrockSvg from "./bedrock.svg";
import cerebrasSvg from "./cerebras.svg";
import csharpSvg from "./csharp.svg";
import entraSvg from "./entra.svg";
import microsoftSvg from "./microsoft.svg";
import microsoftteamsSvg from "./microsoftteams.svg";
import openaiSvg from "./openai.svg";
import openaiDarkSvg from "./openai-dark.svg";
import togetheraiSvg from "./togetherai.svg";
import vertexaiSvg from "./vertexai.svg";
import vscodeSvg from "./vscode.svg";

export type OfficialBrandId =
  | "openai"
  | "groq"
  | "aws"
  | "bedrock"
  | "microsoft"
  | "azure"
  | "azuredevops"
  | "slack"
  | "microsoftteams"
  | "entra"
  | "togetherai"
  | "fireworks"
  | "cerebras"
  | "xai"
  | "vertexai"
  | "csharp"
  | "vscode";

/** What the product is; picks the lucide fallback while a mark is missing. */
export type BrandKind = "model" | "cloud" | "chat" | "identity" | "devops" | "language" | "editor";

export interface OfficialMark {
  title: string;
  kind: BrandKind;
  /** Vite asset URL of the official SVG. */
  src?: string;
  /** A second file for dark backgrounds, when the brand ships one. */
  srcDark?: string;
  /** Single-colour mark: drawn in currentColor so it follows the text colour and dark mode. */
  mono?: boolean;
}

export const officialBrands: Record<OfficialBrandId, OfficialMark> = {
  openai: { title: "OpenAI", kind: "model", src: openaiSvg, srcDark: openaiDarkSvg, mono: true },
  // No SVG: Groq's trademark policy bars its logos in UI without a licence (see SOURCES.md).
  groq: { title: "Groq", kind: "model" },
  aws: { title: "AWS", kind: "cloud", src: awsSvg, srcDark: awsDarkSvg },
  bedrock: { title: "Amazon Bedrock", kind: "model", src: bedrockSvg },
  microsoft: { title: "Microsoft", kind: "identity", src: microsoftSvg },
  azure: { title: "Microsoft Azure", kind: "cloud", src: azureSvg },
  azuredevops: { title: "Azure DevOps", kind: "devops", src: azuredevopsSvg },
  // No SVG: Slack's logos sit in a JS-only Salesforce asset library (see SOURCES.md).
  slack: { title: "Slack", kind: "chat" },
  microsoftteams: { title: "Microsoft Teams", kind: "chat", src: microsoftteamsSvg },
  entra: { title: "Microsoft Entra ID", kind: "identity", src: entraSvg },
  togetherai: { title: "Together AI", kind: "model", src: togetheraiSvg },
  // No SVG: Fireworks AI publishes no brand or press kit (see SOURCES.md).
  fireworks: { title: "Fireworks AI", kind: "model" },
  cerebras: { title: "Cerebras", kind: "model", src: cerebrasSvg },
  // No SVG: xAI's brand page is behind a bot check (see SOURCES.md).
  xai: { title: "xAI", kind: "model" },
  vertexai: { title: "Vertex AI", kind: "model", src: vertexaiSvg },
  csharp: { title: "C#", kind: "language", src: csharpSvg },
  vscode: { title: "Visual Studio Code", kind: "editor", src: vscodeSvg },
};
