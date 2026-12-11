// Official brand marks that Simple Icons doesn't carry. Each SVG here comes
// unmodified (XML prolog, comments, editor attributes and fixed root sizes
// removed) from the company's own brand page, its official icon set,
// Brandfetch or an open icon set; SOURCES.md lists the URL, date and usage rules.
// A mark without `src` has no official SVG yet: BrandIcon shows a lucide fallback.
import awsSvg from "./aws.svg";
import azureSvg from "./azure.svg";
import azuredevopsSvg from "./azuredevops.svg";
import bedrockSvg from "./bedrock.svg";
import cerebrasSvg from "./cerebras.svg";
import csharpSvg from "./csharp.svg";
import entraSvg from "./entra.svg";
import fireworksSvg from "./fireworks.svg";
import groqSvg from "./groq.svg";
import kedaSvg from "./keda.svg";
import janSvg from "./jan.svg";
import llamacppSvg from "./llamacpp.svg";
import mailjetSvg from "./mailjet.svg";
import localaiSvg from "./localai.svg";
import microsoftSvg from "./microsoft.svg";
import microsoftteamsSvg from "./microsoftteams.svg";
import openaiSvg from "./openai.svg";
import openaiDarkSvg from "./openai-dark.svg";
import playwrightSvg from "./playwright.svg";
import postmarkSvg from "./postmark.svg";
import qwenSvg from "./qwen.svg";
import sendgridSvg from "./sendgrid.svg";
import slackSvg from "./slack.svg";
import togetheraiSvg from "./togetherai.svg";
import vertexaiSvg from "./vertexai.svg";
import vllmSvg from "./vllm.svg";
import vscodeSvg from "./vscode.svg";
import xaiSvg from "./xai.svg";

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
  | "qwen"
  | "vllm"
  | "localai"
  | "jan"
  | "llamacpp"
  | "playwright"
  | "keda"
  | "postmark"
  | "sendgrid"
  | "mailjet"
  | "csharp"
  | "vscode";

/** What the product is; picks the lucide fallback while a mark is missing. */
export type BrandKind = "model" | "cloud" | "chat" | "identity" | "devops" | "language" | "editor" | "email";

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
  // Groq's trademark policy bars its logos in UI without a licence: clear it before a release (see SOURCES.md).
  groq: { title: "Groq", kind: "model", src: groqSvg },
  aws: { title: "AWS", kind: "cloud", src: awsSvg, mono: true },
  bedrock: { title: "Amazon Bedrock", kind: "model", src: bedrockSvg },
  microsoft: { title: "Microsoft", kind: "identity", src: microsoftSvg },
  azure: { title: "Microsoft Azure", kind: "cloud", src: azureSvg },
  azuredevops: { title: "Azure DevOps", kind: "devops", src: azuredevopsSvg },
  slack: { title: "Slack", kind: "chat", src: slackSvg },
  microsoftteams: { title: "Microsoft Teams", kind: "chat", src: microsoftteamsSvg },
  entra: { title: "Microsoft Entra ID", kind: "identity", src: entraSvg },
  togetherai: { title: "Together AI", kind: "model", src: togetheraiSvg },
  fireworks: { title: "Fireworks AI", kind: "model", src: fireworksSvg },
  cerebras: { title: "Cerebras", kind: "model", src: cerebrasSvg },
  xai: { title: "xAI", kind: "model", src: xaiSvg, mono: true },
  vertexai: { title: "Vertex AI", kind: "model", src: vertexaiSvg },
  qwen: { title: "Qwen", kind: "model", src: qwenSvg },
  vllm: { title: "vLLM", kind: "model", src: vllmSvg },
  localai: { title: "LocalAI", kind: "model", src: localaiSvg },
  jan: { title: "Jan", kind: "model", src: janSvg },
  llamacpp: { title: "llama.cpp", kind: "model", src: llamacppSvg, mono: true },
  playwright: { title: "Playwright", kind: "devops", src: playwrightSvg },
  keda: { title: "KEDA", kind: "devops", src: kedaSvg },
  postmark: { title: "Postmark", kind: "email", src: postmarkSvg },
  sendgrid: { title: "SendGrid", kind: "email", src: sendgridSvg },
  mailjet: { title: "Mailjet", kind: "email", src: mailjetSvg },
  csharp: { title: "C#", kind: "language", src: csharpSvg },
  vscode: { title: "Visual Studio Code", kind: "editor", src: vscodeSvg },
};
