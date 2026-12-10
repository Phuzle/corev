# Official brand marks: sources

Marks that Simple Icons doesn't carry, taken from each company's own brand page or official icon set. Registered in `index.ts` and rendered by `BrandIcon` (`web/src/components/brand-icon.tsx`).

Changes made to every file: XML declaration, comments, Adobe Illustrator `data-name` attributes and the root `width`/`height` removed. Paths, colours and `viewBox` are untouched. No file had scripts, `<metadata>`, `<foreignObject>`, event handlers or external `href`s.

All fetched 2026-12-10.

| Brand | File(s) | Source page | Direct file | Usage rules |
| --- | --- | --- | --- | --- |
| OpenAI | `openai.svg` (mono), `openai-dark.svg` | https://openai.com/brand/ | https://cdn.openai.com/brand/openai-logos.zip → `OpenAI-logos/SVGs/OAI_OpenAI-Blossom_Black.svg`, `OAI_OpenAI-Blossom_White.svg` | Use only where it directly relates to OpenAI services; don't recolour, alter or add to the Blossom; keep its clear space; don't show it more prominently than your own marks. |
| AWS | `aws.svg`, `aws-dark.svg` | https://aws.amazon.com/architecture/icons/ | https://d1.awsstatic.com/onedam/marketing-channels/website/public/shared/architecture-icon-release/Icon-package_07312026.5846e92413caa21490223536cc97f1269e44fa92.zip → `Architecture-Group-Icons_07312026/AWS-Cloud-logo_32.svg`, `AWS-Cloud-logo_32_Dark.svg` | AWS allows the icons for architecture diagrams and materials such as whitepapers and presentations; other use of the AWS Smile logo needs a licence (https://aws.amazon.com/trademark-guidelines/); don't modify. |
| Amazon Bedrock | `bedrock.svg` | https://aws.amazon.com/architecture/icons/ | Same zip → `Architecture-Service-Icons_07312026/Arch_Artificial-Intelligence/16/Arch_Amazon-Bedrock_16.svg` | Same as AWS. |
| Microsoft | `microsoft.svg` | https://learn.microsoft.com/en-us/entra/identity-platform/howto-add-branding-in-apps | https://learn.microsoft.com/en-us/entra/identity-platform/media/howto-add-branding-in-apps/ms-symbollockup_mssymbol_19.svg | Use to show Microsoft sign-in (work or school, or personal accounts); don't alter the logo; don't show end users the Azure or Active Directory names. |
| Microsoft Azure | `azure.svg` | https://learn.microsoft.com/en-us/azure/architecture/icons/ | https://arch-center.azureedge.net/icons/Azure_Public_Service_Icons_V25.zip → `Icons/other/10018-icon-service-Azure-A.svg` | Microsoft permits these icons in architecture diagrams, training materials or documentation only; any other use needs Microsoft's permission; don't modify. |
| Azure DevOps | `azuredevops.svg` | https://learn.microsoft.com/en-us/azure/architecture/icons/ | Same zip → `Icons/devops/10261-icon-service-Azure-DevOps.svg` | Same as Azure. |
| Microsoft Teams | `microsoftteams.svg` | Fluent UI Microsoft 365 product icons: https://github.com/microsoft/fluentui/blob/master/apps/public-docsite/src/pages/Styles/M365ProductIconsPage/docs/web/M365ProductIconsImplementation.md | https://res-1.cdn.office.net/files/fabric-cdn-prod_20251008.001/assets/brand-icons/product/svg/teams_48x1.svg | Subject to the Fluent UI assets licence (https://aka.ms/fluentui-assets-license); meant for linking your experience to Microsoft 365 endpoints; don't modify. |
| Microsoft Entra ID | `entra.svg` | https://learn.microsoft.com/en-us/entra/architecture/architecture-icons | https://download.microsoft.com/download/3/1/a/31a56038-856a-4489-88e4-ee5a1c4352be/Microsoft%20Entra%20architecture%20icons%20-%20Oct%202023.zip → `Microsoft Entra color icons SVG/Microsoft Entra ID color icon.svg` | Same terms as Azure (diagrams, training, documentation); don't modify. |
| Together AI | `togetherai.svg` | https://www.together.ai/brand | https://cdn.prod.website-files.com/69654e88dce9154b5f1206dd/69a6dad66e8b98c718262888_together-ai-logo-suite.zip → `Together AI Logo Suite/SVG/Color+Black/TogetherAI_Logo_021026_Logo.svg` | The brand page states no written rules; use the logo unmodified and only to refer to Together AI. |
| Cerebras | `cerebras.svg` | https://www.cerebras.ai/company/press-kit | https://cdn.sanity.io/files/e4qjo92p/production/047798c0db861ade2a18320e534c00f05883a180.zip ("Cerebras Logos") → `Cerebras C logo.svg` | The press kit states no written rules; use the logo unmodified and only to refer to Cerebras. |
| Vertex AI | `vertexai.svg` | https://cloud.google.com/icons | https://services.google.com/fh/files/misc/core-products-icons.zip → `Unique Icons/Vertex AI/SVG/VertexAI-512-color.svg` | Offered for diagrams and technical documentation about Google Cloud products; no other terms on the page; use unmodified and only to refer to Vertex AI. |
| C# | `csharp.svg` | https://github.com/dotnet/brand (`logo/language-icons`) | https://raw.githubusercontent.com/dotnet/brand/main/logo/language-icons/csharp-72.svg | Use to represent the C# language; don't alter it or add adornment; follow the .NET brand guidelines (the logo is copyright of the .NET authors). |
| Visual Studio Code | `vscode.svg` | https://code.visualstudio.com/brand | https://code.visualstudio.com/assets/branding/visual-studio-code-icons.zip → `visual-studio-code-icons/vscode.svg` | Use the blue icon (the white one only where contrast is too low); keep clear space of 25% of the "fish"; fine for referring or linking to VS Code; never to identify or promote your own product or imply a Microsoft association. |

## Rendering notes

- **OpenAI**: the Blossom file carries OpenAI's clear space inside its `viewBox`, so the mark fills only about half the box (about 8 px at `size-4`). Single colour, so it is `mono` and follows `currentColor`.
- **AWS**: the AWS Architecture Icons package has no bare AWS Smile logo; `aws.svg` is its "AWS Cloud" group icon (the Smile logo on a squid-ink tile), and `aws-dark.svg` is the package's dark-mode version (white tile).
- **Cerebras**: the inner "c" of the C logo is black and the press kit has no dark-background SVG (only EPS and PNG), so the inner "c" disappears on dark backgrounds; the orange arcs stay visible.

## Gaps

These ids have no `src`, so `BrandIcon` shows the lucide fallback from `kindFallback`.

| Brand | Why there's no official SVG | Fallback |
| --- | --- | --- |
| Groq | Groq's trademark policy (https://groq.com/trademark-policy, effective 2025-10-24) limits fair use to word marks and bars Groq logos in UI without a licence; brand assets come only on request to trademark-legal@groq.com. The old brand-guidelines page (https://groq.com/brand-guidelines) returns 404. The "Powered by Groq" badge (https://console.groq.com/docs/badge) is a wide wordmark lockup for apps built on Groq, not a product mark. | `Bot` (model) |
| Slack | https://slack.com/media-kit links its logos to a Salesforce asset library (https://salesforce.widencollective.com/c/yn6bxnam) whose gallery and downloads load only through JavaScript. The brand centre (https://brand.slackhq.com/) returns 404, and the media kit page has only a PNG preview. | `MessageSquare` (chat) |
| Fireworks AI | fireworks.ai has no brand, press or media-kit page (`/brand` and `/press` return 404; https://fireworks.ai/newsroom has no assets). Only the site's own favicon exists, which isn't a brand-kit download. | `Bot` (model) |
| xAI | The brand guidelines page (https://x.ai/legal/brand-guidelines) and `x.ai/brand` answer non-browser clients with a Cloudflare bot check (HTTP 403), and no direct asset URL is published elsewhere. | `Bot` (model) |
