# Official brand marks: sources

These are marks that Simple Icons doesn't carry. Each comes from the company's own brand page or official icon set, from Brandfetch, or from an open icon set when the company publishes no usable file. They are registered in `index.ts` and rendered by `BrandIcon` (`web/src/components/brand-icon.tsx`).

Changes made to every file:
- Removed: the XML declaration, comments, editor export attributes (Adobe Illustrator's `data-name`, `id="Layer_1"`, `version`, `x`/`y`, `enable-background`, `xml:space`), unused `xmlns:xlink`, website CSS classes, and the root `width`/`height`.
- Untouched: paths, colours and `viewBox`. The exceptions are OpenAI, Slack and Fireworks AI, whose `viewBox` was cut to the symbol (see their rows).
- Checked: no file had scripts, `<metadata>`, `<foreignObject>`, event handlers or external `href`s.

A file's source doesn't change the brand's rules. A Brandfetch or icon-set copy is still covered by the brand's own trademark terms, listed in the last column.

## From the brand's own site (fetched 2026-12-10)

| Brand | File(s) | Source page | Direct file | Usage rules |
| --- | --- | --- | --- | --- |
| OpenAI | `openai.svg` (mono), `openai-dark.svg` | https://openai.com/brand/ | https://cdn.openai.com/brand/openai-logos.zip → `OpenAI-logos/SVGs/OAI_OpenAI-Blossom_Black.svg`, `OAI_OpenAI-Blossom_White.svg` | **Changed:** the `viewBox` is cut from `0 0 716 716` to the Blossom's bounds, `180.5 180.5 354.674 354.674`. The file's built-in clear space made the mark too small at icon size; the gap around it in each row now provides the clear space. Use only where it directly relates to OpenAI services; don't recolour, alter or add to the Blossom; keep its clear space; don't show it more prominently than your own marks. |
| Amazon Bedrock | `bedrock.svg` | https://aws.amazon.com/architecture/icons/ | https://d1.awsstatic.com/onedam/marketing-channels/website/public/shared/architecture-icon-release/Icon-package_07312026.5846e92413caa21490223536cc97f1269e44fa92.zip → `Architecture-Service-Icons_07312026/Arch_Artificial-Intelligence/16/Arch_Amazon-Bedrock_16.svg` | **Diagrams and docs only.** AWS allows these icons in architecture diagrams and materials such as whitepapers and presentations; other use needs a licence (https://aws.amazon.com/trademark-guidelines/); don't modify. |
| Microsoft | `microsoft.svg` | https://learn.microsoft.com/en-us/entra/identity-platform/howto-add-branding-in-apps | https://learn.microsoft.com/en-us/entra/identity-platform/media/howto-add-branding-in-apps/ms-symbollockup_mssymbol_19.svg | Use to show Microsoft sign-in (work or school, or personal accounts); don't alter the logo; don't show end users the Azure or Active Directory names. |
| Azure DevOps | `azuredevops.svg` | https://learn.microsoft.com/en-us/azure/architecture/icons/ | https://arch-center.azureedge.net/icons/Azure_Public_Service_Icons_V25.zip → `Icons/devops/10261-icon-service-Azure-DevOps.svg` | **Diagrams and docs only.** Microsoft permits these icons in architecture diagrams, training materials or documentation only; any other use needs Microsoft's permission; don't modify. |
| Microsoft Teams | `microsoftteams.svg` | Fluent UI Microsoft 365 product icons: https://github.com/microsoft/fluentui/blob/master/apps/public-docsite/src/pages/Styles/M365ProductIconsPage/docs/web/M365ProductIconsImplementation.md | https://res-1.cdn.office.net/files/fabric-cdn-prod_20251008.001/assets/brand-icons/product/svg/teams_48x1.svg | Subject to the Fluent UI assets licence (https://aka.ms/fluentui-assets-license); meant for linking your experience to Microsoft 365 endpoints; don't modify. |
| Microsoft Entra ID | `entra.svg` | https://learn.microsoft.com/en-us/entra/architecture/architecture-icons | https://download.microsoft.com/download/3/1/a/31a56038-856a-4489-88e4-ee5a1c4352be/Microsoft%20Entra%20architecture%20icons%20-%20Oct%202023.zip → `Microsoft Entra color icons SVG/Microsoft Entra ID color icon.svg` | **Diagrams and docs only.** Same terms as Azure DevOps (diagrams, training, documentation); don't modify. |
| Together AI | `togetherai.svg` | https://www.together.ai/brand | https://cdn.prod.website-files.com/69654e88dce9154b5f1206dd/69a6dad66e8b98c718262888_together-ai-logo-suite.zip → `Together AI Logo Suite/SVG/Color+Black/TogetherAI_Logo_021026_Logo.svg` | The brand page states no written rules; use the logo unmodified and only to refer to Together AI. |
| Cerebras | `cerebras.svg` | https://www.cerebras.ai/company/press-kit | https://cdn.sanity.io/files/e4qjo92p/production/047798c0db861ade2a18320e534c00f05883a180.zip ("Cerebras Logos") → `Cerebras C logo.svg` | The press kit states no written rules; use the logo unmodified and only to refer to Cerebras. |
| Vertex AI | `vertexai.svg` | https://cloud.google.com/icons | https://services.google.com/fh/files/misc/core-products-icons.zip → `Unique Icons/Vertex AI/SVG/VertexAI-512-color.svg` | Offered for diagrams and technical documentation about Google Cloud products; no other terms on the page; use unmodified and only to refer to Vertex AI. |
| C# | `csharp.svg` | https://github.com/dotnet/brand (`logo/language-icons`) | https://raw.githubusercontent.com/dotnet/brand/main/logo/language-icons/csharp-72.svg | Use to represent the C# language; don't alter it or add adornment; follow the .NET brand guidelines (the logo is copyright of the .NET authors). |
| Visual Studio Code | `vscode.svg` | https://code.visualstudio.com/brand | https://code.visualstudio.com/assets/branding/visual-studio-code-icons.zip → `visual-studio-code-icons/vscode.svg` | Use the blue icon (the white one only where contrast is too low); keep clear space of 25% of the "fish"; fine for referring or linking to VS Code; never to identify or promote your own product or imply a Microsoft association. |

## From Brandfetch (downloaded 2026-12-11)

These files were downloaded by hand from each brand's Brandfetch page as the brand's asset zip. The file column names the file inside the zip.

| Brand | File | Brandfetch page | File in the zip | Usage rules (the brand's own) |
| --- | --- | --- | --- | --- |
| Slack | `slack.svg` | https://brandfetch.com/slack.com (brand `idJ_HhtG0Z`) | `Slack/Slack_Symbol_4.svg` (four-colour symbol) | **Changed:** the `viewBox` is cut from `0 0 270 270` to the symbol's bounds, `73.6 73.6 122.8 122.8`. Slack's clear space made the symbol fill only 45% of the box, which was too small at icon size. By using the Slack marks you agree to Slack's brand guidelines, terms of service and policies; uses not covered by the guidelines need a support request with a mock-up; Slack can change or cancel the permission at any time (https://slack.com/media-kit). |
| xAI | `xai.svg` (mono) | https://brandfetch.com/x.ai (brand `iddjpnb3_W`) | `XAI/XAI_Logo_2.svg` (black mark from x.ai's site header) | xAI's brand guidelines (https://x.ai/legal/brand-guidelines) sit behind a Cloudflare bot check and weren't read. Use the mark unmodified and only to refer to xAI. |
| Fireworks AI | `fireworks.svg` | https://brandfetch.com/fireworks.ai (brand `idpf1iRAO4`) | `Fireworks_AI/Fireworks_AI_idR1onBNNz_0.svg` (logo with wordmark) | Fireworks publishes no brand page or rules. Use the symbol unmodified and only to refer to Fireworks AI. **Changed:** only the purple symbol path is kept, unchanged. The wordmark paths are dropped and the `viewBox` is cut from `0 0 215 24` to `0 0 47.058 24`. Brandfetch has no symbol-only SVG, and the full lockup is unreadable at icon size. |
| Groq | `groq.svg` | https://brandfetch.com/groq.com (brand `idxygbEPCQ`) | `Groq/Groq_idYugcx2il_3.svg` (orange tile with white bolt) | **Not cleared for release.** Groq's trademark policy (https://groq.com/trademark-policy, effective 2025-10-24) limits fair use to word marks ("no logos"). Logo use needs Groq's written permission (trademark-legal@groq.com). Get a licence, or drop the `src` in `index.ts` so the lucide fallback returns, before a release. |
| AWS | `aws.svg` (mono) | https://brandfetch.com/aws.com (brand `idVoqFQ-78`) | `Amazon_Web_Services/Amazon_Web_Services_Logo_2.svg` (squid-ink Smile logo) | AWS's trademark guidelines (https://aws.amazon.com/trademark-guidelines/) count the AWS Smile logo as an AWS Mark. The guidelines license only the "Powered by AWS" logo, and only to identify content or tools that use AWS; other logo use needs a written agreement with AWS. |
| Microsoft Azure | `azure.svg` | https://brandfetch.com/azure.com (brand `idgS27aNck`) | `Microsoft_Azure/Microsoft_Azure_Logo_12.svg` (Azure "A" icon) | Microsoft's Trademark and Brand Guidelines (https://www.microsoft.com/en-us/legal/intellectualproperty/trademarks) say many uses of its logos and product icons, Azure's included, "will require a license first"; don't modify. |
| SendGrid | `sendgrid.svg` | Brandfetch brand `idHHcfw5Qu` (SendGrid) | `SendGrid/SendGrid_Symbol_0.svg` (blue `#51A9E3` symbol; the other zip had the same paths in Twilio ink `#121C2D`) | **Permission needed before release.** Twilio's trademark page (https://www.twilio.com/en-us/legal/trademark, updated 2025-09-08) lists SENDGRID as a Twilio mark and says not to use Twilio's logos without express written permission; plain-text references are fine. Contact: trademark@twilio.com. |
| Postmark | `postmark.svg` | Brandfetch brand `iduRT_MsOS` (Postmark) | `Postmark/Postmark_id4H7tq5Y__1.svg` (yellow stamp with black P) | **Permission needed before release.** Postmark (ActiveCampaign) publishes no brand page (`/brand` and `/press` return 404). Its terms (https://postmarkapp.com/terms-of-service, effective 2024-12-10, section 8) license its logos only for talking to your own contacts and need prior written permission for anything else. |

## From open icon sets and project sites (fetched 2026-12-11)

The user picked these sources. Each open set's licence covers its own files, not the trademark, so the brand's own rule still applies.

| Brand | File | Source | Licence of the source | Usage rules (the brand's own) |
| --- | --- | --- | --- | --- |
| Qwen | `qwen.svg` | Lobe Icons: https://github.com/lobehub/lobe-icons/blob/7b99c6da401e58a966f9f6f3373b000be01b14ba/packages/static-svg/icons/qwen-color.svg | MIT (LobeHub's redraw) | No published logo rules found; use only to refer to Qwen. |
| vLLM | `vllm.svg` | Lobe Icons: https://github.com/lobehub/lobe-icons/blob/7b99c6da401e58a966f9f6f3373b000be01b14ba/packages/static-svg/icons/vllm-color.svg | MIT (LobeHub's redraw) | No published logo rules found; use only to refer to vLLM. |
| LocalAI | `localai.svg` | homarr-labs dashboard-icons: https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg/localai.svg | Apache-2.0 (the collection) | No published logo rules found; use only to refer to LocalAI. |
| Jan | `jan.svg` | jan.ai's own site logo: https://www.jan.ai/_next/static/media/logo-jan.db83c5f0.svg | Jan's own file | No published logo rules found; use only to refer to Jan. |
| llama.cpp | `llamacpp.svg` (mono) | ggml-org's official brand repo: https://github.com/ggml-org/llama-brand/blob/9e91eb167731ae69a3f2108b3b577b6baf32dede/logo/svg/icon/icon-light.svg | CC BY-NC 4.0, plus ggml-org's grant in `BRAND-USAGE.md` | ggml-org lets anyone, commercially too, reproduce the mark to identify or refer to llama.cpp, rendered in one colour if needed. Don't reshape or redraw it, combine it with other marks, put it on merchandise, or imply endorsement. Attribution: this row names the source repo, as the grant requires. |
| Playwright | `playwright.svg` | Pasted by the user from Streamline's "Svg Logos" set (https://streamlinehq.com) | Streamline's free-icon terms | Playwright is a Microsoft project; Microsoft's Trademark and Brand Guidelines apply. Use only to refer to Playwright. |
| KEDA | `keda.svg` | CNCF's official artwork repo: https://github.com/cncf/artwork/blob/2ccc6e6ad8d78c6c7bd10cd49dc64565c5d31995/projects/keda/icon/color/keda-icon-color.svg | Linux Foundation trademark usage guidelines (the repo's `LICENSE.md`) | Use the mark only to refer to KEDA accurately, without implying that the Linux Foundation or KEDA sponsors or endorses corev. |
| Mailjet | `mailjet.svg` | homarr-labs dashboard-icons: https://github.com/homarr-labs/dashboard-icons/blob/a3b1928ca23eb004d33577c7473474aeb0d58bef/svg/mailjet.svg (the user's link was the jsDelivr copy, same bytes) | Apache-2.0 (the collection; its README says marks belong to their owners and are shown for identification) | **Permission needed before release.** Mailjet is part of Sinch Email. Its terms (https://www.mailjet.com/legal/terms/, revised 2025-01-15, section 12) bar using the Sinch Email name or logo without prior written consent. No Mailjet brand page was found. |

Changes: the Qwen and vLLM files lost Lobe Icons' `width`, `height` and `style="flex:none;line-height:1"`, Jan's and llama.cpp's their root `width`/`height`, and Playwright its `id`, `width`, `height` and Streamline `<desc>`. KEDA lost its root `id="Warstwa_1"` and `data-name`, and Mailjet its root `xml:space`. LocalAI is unchanged.

## Rendering notes

- **OpenAI**: single colour, so it is `mono` and follows `currentColor`. Its `viewBox` is cropped to the Blossom, so it fills the box like a Simple Icons mark.
- **Slack**: four-colour, so it keeps its colours in both themes. Its `viewBox` is cropped to the symbol, so it fills the box like a Simple Icons mark.
- **AWS** and **xAI**: single-colour (squid ink and black), so they are `mono` and follow `currentColor` in light and dark. Both are wide (AWS 109:64, xAI 759:290), so they render shorter than a square icon.
- **Fireworks AI**: purple `#6720FF` in both themes, about 2:1 wide.
- **llama.cpp**: single colour (`#111111`; the brand ships a `#FAFAFA` copy for dark grounds), so it is `mono` and follows `currentColor`, as `BRAND-USAGE.md` allows.
- **Jan**: jan.ai's logo is a 1024 px PNG wrapped in an SVG, so the file is 110 KB and isn't a vector.
- **SendGrid**: blue in both themes. **Postmark**: a yellow stamp with a black P, the same in both themes. **Mailjet**: lavender `#9585F4` in both themes.
- **KEDA**: a vector mark with one small embedded PNG (`data:` URI, no external link) for the highlight; 25 KB.
- **LocalAI**: the navy triangle behind the llama is faint on dark backgrounds; the llama stays visible.
- **Cerebras**: the inner "c" of the C logo is black and the press kit has no dark-background SVG (only EPS and PNG), so the inner "c" disappears on dark backgrounds; the orange arcs stay visible.

## Gaps

- **Amazon SES** and **Microsoft 365** use the AWS and Microsoft marks.
- Three marks are licensed for diagrams and docs only: Amazon Bedrock, Azure DevOps and Microsoft Entra ID.

Alternatives checked on 2026-12-11 and not used:
- az-icons.com's Azure DevOps icon has the same paths as `azuredevops.svg`. Both come from Microsoft's Azure Architecture Icons set.
- az-icons.com's "entra-connect" is the icon for Entra Connect, a sync tool, not Entra ID. It comes from the same diagram-only set.
- Lobe Icons' Bedrock, Vertex AI and Cerebras are redraws that add nothing over the current files.
