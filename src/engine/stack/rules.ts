import type { LanguageId } from "../languages";
import type { RuleFileKind, TechKind, TechTag } from "./types";

// What stack recognition looks for. Adding a framework or tool is one line.
//
// A rule matches a package when any of these hits:
//   deps   "<ecosystem>:<name>" from its manifests; a trailing * matches a prefix.
//          Ecosystems: npm jsr denox go pypi cargo gem maven gradle-plugin composer
//          nuget swift hex, plus pm (package.json packageManager), engine (engines),
//          run (script commands: "run:vitest", "run:bun test"), tool (pyproject
//          [tool.x] tables) and image (container images in Dockerfiles and compose).
//   files  globs over the repo's paths (skills.ts semantics: no slash matches the
//          base name anywhere), credited to the nearest package folder.
//   code   patterns in the few source files read for sniffing (see SNIFF_CODE).
//   langs  files of these languages (Kubernetes manifests have no fixed name).
// `brand` is a BrandIcon id from web/src/components/brand-icon.tsx.

export interface TechRule {
  id: string;
  label: string;
  kind: TechKind;
  brand?: string;
  tags?: TechTag[];
  deps?: string[];
  files?: string[];
  code?: RegExp[];
  /** Files of these languages, as detectLanguage sees them (with sniffed content). */
  langs?: LanguageId[];
}

export const TECH_RULES: TechRule[] = [
  // Runtimes
  { id: "nodejs", label: "Node.js", kind: "runtime", brand: "nodedotjs", deps: ["engine:node", "image:node"], files: [".nvmrc", ".node-version"] },
  { id: "bun", label: "Bun", kind: "runtime", brand: "bun", deps: ["npm:@types/bun", "npm:bun-types", "engine:bun", "image:bun"], files: ["bunfig.toml"] },
  { id: "deno", label: "Deno", kind: "runtime", brand: "deno", files: ["deno.json", "deno.jsonc", "deno.lock"] },
  { id: "dotnet", label: ".NET", kind: "runtime", brand: "dotnet", files: ["*.csproj", "*.fsproj", "*.sln"] },

  // Package managers
  { id: "npm", label: "npm", kind: "package-manager", brand: "npm", deps: ["pm:npm"], files: ["package-lock.json", "npm-shrinkwrap.json"] },
  { id: "pnpm", label: "pnpm", kind: "package-manager", deps: ["pm:pnpm"], files: ["pnpm-lock.yaml", "pnpm-workspace.yaml"] },
  { id: "yarn", label: "Yarn", kind: "package-manager", deps: ["pm:yarn"], files: ["yarn.lock", ".yarnrc.yml"] },
  { id: "bun-install", label: "bun install", kind: "package-manager", brand: "bun", deps: ["pm:bun"], files: ["bun.lock", "bun.lockb"] },
  { id: "pip", label: "pip", kind: "package-manager", brand: "python", files: ["requirements*.txt", "requirements/*.txt"] },
  { id: "poetry", label: "Poetry", kind: "package-manager", deps: ["tool:poetry"], files: ["poetry.lock"] },
  { id: "uv", label: "uv", kind: "package-manager", deps: ["tool:uv"], files: ["uv.lock"] },
  { id: "pipenv", label: "Pipenv", kind: "package-manager", files: ["Pipfile", "Pipfile.lock"] },
  { id: "pdm", label: "PDM", kind: "package-manager", deps: ["tool:pdm"], files: ["pdm.lock"] },
  { id: "go-modules", label: "Go modules", kind: "package-manager", brand: "go", files: ["go.mod"] },
  { id: "cargo", label: "Cargo", kind: "package-manager", brand: "rust", files: ["Cargo.toml"] },
  { id: "bundler", label: "Bundler", kind: "package-manager", brand: "ruby", files: ["Gemfile", "Gemfile.lock"] },
  { id: "composer", label: "Composer", kind: "package-manager", brand: "php", files: ["composer.json"] },
  { id: "nuget", label: "NuGet", kind: "package-manager", brand: "dotnet", files: ["*.csproj", "packages.lock.json", "Directory.Packages.props"] },
  { id: "swiftpm", label: "Swift Package Manager", kind: "package-manager", brand: "swift", files: ["Package.swift"] },
  { id: "cocoapods", label: "CocoaPods", kind: "package-manager", files: ["Podfile"] },
  { id: "mix", label: "Mix", kind: "package-manager", brand: "elixir", files: ["mix.exs"] },

  // Build tools and monorepo tooling
  { id: "vite", label: "Vite", kind: "build", brand: "vite", deps: ["npm:vite"], files: ["vite.config.*"] },
  { id: "webpack", label: "webpack", kind: "build", deps: ["npm:webpack"], files: ["webpack.config.*"] },
  { id: "rollup", label: "Rollup", kind: "build", deps: ["npm:rollup"], files: ["rollup.config.*"] },
  { id: "esbuild", label: "esbuild", kind: "build", deps: ["npm:esbuild"] },
  { id: "tsup", label: "tsup", kind: "build", deps: ["npm:tsup"], files: ["tsup.config.*"] },
  { id: "parcel", label: "Parcel", kind: "build", deps: ["npm:parcel"] },
  { id: "turborepo", label: "Turborepo", kind: "build", brand: "turborepo", deps: ["npm:turbo"], files: ["turbo.json"] },
  { id: "nx", label: "Nx", kind: "build", deps: ["npm:nx"], files: ["nx.json"] },
  { id: "lerna", label: "Lerna", kind: "build", deps: ["npm:lerna"], files: ["lerna.json"] },
  { id: "changesets", label: "Changesets", kind: "build", deps: ["npm:@changesets/cli"], files: [".changeset/config.json"] },
  { id: "maven", label: "Maven", kind: "build", brand: "java", files: ["pom.xml"] },
  { id: "gradle", label: "Gradle", kind: "build", files: ["build.gradle", "build.gradle.kts", "settings.gradle", "settings.gradle.kts", "gradlew"] },
  { id: "make", label: "Make", kind: "build", files: ["Makefile", "GNUmakefile"] },
  { id: "cmake", label: "CMake", kind: "build", files: ["CMakeLists.txt"] },
  { id: "bazel", label: "Bazel", kind: "build", files: ["MODULE.bazel", "WORKSPACE", "WORKSPACE.bazel", "BUILD.bazel"] },
  { id: "meson", label: "Meson", kind: "build", files: ["meson.build"] },
  { id: "just", label: "just", kind: "build", files: ["justfile", ".justfile"] },
  { id: "nix", label: "Nix", kind: "build", files: ["flake.nix", "shell.nix", "default.nix"] },
  { id: "hatch", label: "Hatch", kind: "build", deps: ["pypi:hatchling", "tool:hatch"] },
  { id: "setuptools", label: "setuptools", kind: "build", deps: ["pypi:setuptools"], files: ["setup.py"] },

  // JavaScript and TypeScript frameworks and libraries
  { id: "react", label: "React", kind: "framework", brand: "react", tags: ["ui"], deps: ["npm:react"] },
  { id: "nextjs", label: "Next.js", kind: "framework", brand: "nextdotjs", tags: ["ui", "api"], deps: ["npm:next"], files: ["next.config.*"] },
  { id: "remix", label: "Remix", kind: "framework", tags: ["ui", "api"], deps: ["npm:@remix-run/*"] },
  { id: "vue", label: "Vue", kind: "framework", brand: "vue", tags: ["ui"], deps: ["npm:vue"] },
  { id: "nuxt", label: "Nuxt", kind: "framework", tags: ["ui", "api"], deps: ["npm:nuxt"], files: ["nuxt.config.*"] },
  { id: "svelte", label: "Svelte", kind: "framework", brand: "svelte", tags: ["ui"], deps: ["npm:svelte"] },
  { id: "sveltekit", label: "SvelteKit", kind: "framework", brand: "svelte", tags: ["ui", "api"], deps: ["npm:@sveltejs/kit"] },
  { id: "angular", label: "Angular", kind: "framework", tags: ["ui"], deps: ["npm:@angular/core"], files: ["angular.json"] },
  { id: "solid", label: "Solid", kind: "framework", tags: ["ui"], deps: ["npm:solid-js"] },
  { id: "astro", label: "Astro", kind: "framework", tags: ["ui"], deps: ["npm:astro"], files: ["astro.config.*"] },
  { id: "react-native", label: "React Native", kind: "framework", brand: "react", tags: ["ui"], deps: ["npm:react-native"] },
  { id: "expo", label: "Expo", kind: "framework", tags: ["ui"], deps: ["npm:expo"] },
  { id: "electron", label: "Electron", kind: "framework", tags: ["ui"], deps: ["npm:electron"] },
  { id: "express", label: "Express", kind: "framework", tags: ["api"], deps: ["npm:express"] },
  { id: "fastify", label: "Fastify", kind: "framework", tags: ["api"], deps: ["npm:fastify"] },
  { id: "koa", label: "Koa", kind: "framework", tags: ["api"], deps: ["npm:koa"] },
  { id: "hono", label: "Hono", kind: "framework", brand: "hono", tags: ["api"], deps: ["npm:hono", "jsr:@hono/hono"] },
  { id: "nestjs", label: "NestJS", kind: "framework", tags: ["api"], deps: ["npm:@nestjs/core"], files: ["nest-cli.json"] },
  { id: "fresh", label: "Fresh", kind: "framework", tags: ["ui", "api"], deps: ["jsr:@fresh/core", "denox:fresh"] },
  { id: "trpc", label: "tRPC", kind: "library", tags: ["api"], deps: ["npm:@trpc/server"] },
  { id: "graphql", label: "GraphQL", kind: "library", brand: "graphql", tags: ["api"], deps: ["npm:graphql", "npm:@apollo/server", "pypi:graphene", "pypi:strawberry-graphql", "go:github.com/99designs/gqlgen*", "gem:graphql"], files: ["*.graphql", "*.gql"] },
  { id: "tailwindcss", label: "Tailwind CSS", kind: "library", brand: "tailwindcss", tags: ["ui"], deps: ["npm:tailwindcss"], files: ["tailwind.config.*"] },
  { id: "radix-ui", label: "Radix UI", kind: "library", brand: "radixui", tags: ["ui"], deps: ["npm:radix-ui", "npm:@radix-ui/*"] },
  { id: "tanstack-query", label: "TanStack Query", kind: "library", brand: "reactquery", deps: ["npm:@tanstack/react-query", "npm:@tanstack/vue-query"] },
  { id: "redux", label: "Redux", kind: "library", tags: ["statechart"], deps: ["npm:redux", "npm:@reduxjs/toolkit"] },
  { id: "zustand", label: "Zustand", kind: "library", tags: ["statechart"], deps: ["npm:zustand"] },
  { id: "xstate", label: "XState", kind: "library", brand: "xstate", tags: ["statechart"], deps: ["npm:xstate", "npm:@xstate/*"] },
  { id: "zod", label: "Zod", kind: "library", brand: "zod", deps: ["npm:zod"] },
  { id: "storybook", label: "Storybook", kind: "library", brand: "storybook", tags: ["ui"], deps: ["npm:storybook", "npm:@storybook/*"], files: [".storybook/main.*"] },

  // Python
  { id: "django", label: "Django", kind: "framework", brand: "django", tags: ["api", "data"], deps: ["pypi:django"], files: ["manage.py"] },
  { id: "django-rest-framework", label: "Django REST framework", kind: "library", brand: "django", tags: ["api"], deps: ["pypi:djangorestframework"] },
  { id: "flask", label: "Flask", kind: "framework", tags: ["api"], deps: ["pypi:flask"] },
  { id: "fastapi", label: "FastAPI", kind: "framework", tags: ["api"], deps: ["pypi:fastapi"] },
  { id: "pydantic", label: "Pydantic", kind: "library", deps: ["pypi:pydantic"] },
  { id: "celery", label: "Celery", kind: "library", tags: ["async"], deps: ["pypi:celery"] },
  { id: "streamlit", label: "Streamlit", kind: "framework", tags: ["ui"], deps: ["pypi:streamlit"] },

  // Go
  { id: "gin", label: "Gin", kind: "framework", tags: ["api"], deps: ["go:github.com/gin-gonic/gin"] },
  { id: "echo", label: "Echo", kind: "framework", tags: ["api"], deps: ["go:github.com/labstack/echo*"] },
  { id: "fiber", label: "Fiber", kind: "framework", tags: ["api"], deps: ["go:github.com/gofiber/fiber*"] },
  { id: "chi", label: "chi", kind: "framework", tags: ["api"], deps: ["go:github.com/go-chi/chi*"] },
  { id: "gorilla-mux", label: "Gorilla mux", kind: "framework", tags: ["api"], deps: ["go:github.com/gorilla/mux"] },
  { id: "grpc", label: "gRPC", kind: "library", tags: ["api"], deps: ["go:google.golang.org/grpc", "npm:@grpc/grpc-js", "pypi:grpcio", "cargo:tonic", "maven:io.grpc:*"], files: ["*.proto"] },
  { id: "cobra", label: "Cobra", kind: "library", deps: ["go:github.com/spf13/cobra"] },

  // Rust
  { id: "tokio", label: "Tokio", kind: "library", tags: ["async"], deps: ["cargo:tokio"] },
  { id: "axum", label: "Axum", kind: "framework", tags: ["api"], deps: ["cargo:axum"] },
  { id: "actix-web", label: "Actix Web", kind: "framework", tags: ["api"], deps: ["cargo:actix-web"] },
  { id: "rocket", label: "Rocket", kind: "framework", tags: ["api"], deps: ["cargo:rocket"] },
  { id: "serde", label: "Serde", kind: "library", deps: ["cargo:serde"] },
  { id: "clap", label: "clap", kind: "library", deps: ["cargo:clap"] },
  { id: "tauri", label: "Tauri", kind: "framework", tags: ["ui"], deps: ["cargo:tauri", "npm:@tauri-apps/api"], files: ["tauri.conf.json"] },

  // Ruby
  { id: "rails", label: "Ruby on Rails", kind: "framework", brand: "rails", tags: ["api", "data"], deps: ["gem:rails"], files: ["bin/rails", "config/application.rb"] },
  { id: "sinatra", label: "Sinatra", kind: "framework", tags: ["api"], deps: ["gem:sinatra"] },
  { id: "sidekiq", label: "Sidekiq", kind: "library", tags: ["async"], deps: ["gem:sidekiq"] },

  // JVM
  { id: "spring-boot", label: "Spring Boot", kind: "framework", brand: "spring", tags: ["api"], deps: ["maven:org.springframework.boot:*", "gradle-plugin:org.springframework.boot"] },
  { id: "quarkus", label: "Quarkus", kind: "framework", tags: ["api"], deps: ["maven:io.quarkus:*", "gradle-plugin:io.quarkus"] },
  { id: "micronaut", label: "Micronaut", kind: "framework", tags: ["api"], deps: ["maven:io.micronaut*", "gradle-plugin:io.micronaut.application"] },
  { id: "ktor", label: "Ktor", kind: "framework", brand: "kotlin", tags: ["api"], deps: ["maven:io.ktor:*", "gradle-plugin:io.ktor.plugin"] },
  { id: "android", label: "Android", kind: "framework", tags: ["ui"], deps: ["gradle-plugin:com.android.application", "gradle-plugin:com.android.library"], files: ["AndroidManifest.xml"] },

  // PHP
  { id: "laravel", label: "Laravel", kind: "framework", tags: ["api", "data"], deps: ["composer:laravel/framework"], files: ["artisan"] },
  { id: "symfony", label: "Symfony", kind: "framework", tags: ["api"], deps: ["composer:symfony/framework-bundle"], files: ["symfony.lock"] },
  { id: "wordpress", label: "WordPress", kind: "framework", tags: ["ui"], files: ["wp-config.php", "wp-config-sample.php"] },

  // .NET and Swift
  { id: "aspnet-core", label: "ASP.NET Core", kind: "framework", brand: "dotnet", tags: ["api"], deps: ["nuget:Microsoft.NET.Sdk.Web", "nuget:Microsoft.AspNetCore.*"] },
  { id: "phoenix", label: "Phoenix", kind: "framework", brand: "elixir", tags: ["api"], deps: ["hex:phoenix"] },
  { id: "vapor", label: "Vapor", kind: "framework", brand: "swift", tags: ["api"], deps: ["swift:vapor"] },

  // Money, auth, feature flags, queues and observability: these pick skills and the group.
  { id: "stripe", label: "Stripe", kind: "library", brand: "stripe", tags: ["money"], deps: ["npm:stripe", "npm:@stripe/*", "pypi:stripe", "gem:stripe", "go:github.com/stripe/stripe-go*", "composer:stripe/stripe-php", "maven:com.stripe:*", "nuget:Stripe.net", "cargo:async-stripe"] },
  { id: "paypal", label: "PayPal", kind: "library", tags: ["money"], deps: ["npm:@paypal/*", "pypi:paypalrestsdk", "composer:paypal/*"] },
  { id: "braintree", label: "Braintree", kind: "library", tags: ["money"], deps: ["npm:braintree", "pypi:braintree", "gem:braintree"] },
  { id: "plaid", label: "Plaid", kind: "library", tags: ["money"], deps: ["npm:plaid", "pypi:plaid-python", "go:github.com/plaid/plaid-go*"] },
  { id: "authjs", label: "Auth.js", kind: "library", tags: ["auth"], deps: ["npm:next-auth", "npm:@auth/*"] },
  { id: "passport", label: "Passport", kind: "library", tags: ["auth"], deps: ["npm:passport", "npm:@nestjs/passport"] },
  { id: "clerk", label: "Clerk", kind: "library", tags: ["auth"], deps: ["npm:@clerk/*"] },
  { id: "better-auth", label: "Better Auth", kind: "library", tags: ["auth"], deps: ["npm:better-auth"] },
  { id: "auth0", label: "Auth0", kind: "library", brand: "auth0", tags: ["auth"], deps: ["npm:@auth0/*", "pypi:auth0-python"] },
  { id: "okta", label: "Okta", kind: "library", brand: "okta", tags: ["auth"], deps: ["npm:@okta/*"] },
  { id: "keycloak", label: "Keycloak", kind: "library", brand: "keycloak", tags: ["auth"], deps: ["npm:keycloak-js", "image:keycloak"] },
  { id: "jwt", label: "JWT", kind: "library", tags: ["auth"], deps: ["npm:jsonwebtoken", "npm:jose", "npm:@nestjs/jwt", "pypi:pyjwt", "pypi:python-jose", "go:github.com/golang-jwt/jwt*", "cargo:jsonwebtoken", "gem:jwt", "maven:io.jsonwebtoken:*"] },
  { id: "devise", label: "Devise", kind: "library", tags: ["auth"], deps: ["gem:devise"] },
  { id: "django-allauth", label: "django-allauth", kind: "library", tags: ["auth"], deps: ["pypi:django-allauth"] },
  { id: "spring-security", label: "Spring Security", kind: "library", brand: "spring", tags: ["auth"], deps: ["maven:org.springframework.security:*", "maven:org.springframework.boot:spring-boot-starter-security"] },
  { id: "launchdarkly", label: "LaunchDarkly", kind: "library", tags: ["flags"], deps: ["npm:launchdarkly-*", "npm:@launchdarkly/*", "pypi:launchdarkly-server-sdk", "go:github.com/launchdarkly/*"] },
  { id: "unleash", label: "Unleash", kind: "library", tags: ["flags"], deps: ["npm:unleash-client", "npm:@unleash/*", "pypi:unleashclient"] },
  { id: "growthbook", label: "GrowthBook", kind: "library", tags: ["flags"], deps: ["npm:@growthbook/*"] },
  { id: "openfeature", label: "OpenFeature", kind: "library", tags: ["flags"], deps: ["npm:@openfeature/*", "go:github.com/open-feature/*"] },
  { id: "bullmq", label: "BullMQ", kind: "library", tags: ["async"], deps: ["npm:bullmq", "npm:bull"] },
  { id: "kafka", label: "Kafka", kind: "library", tags: ["async"], deps: ["npm:kafkajs", "pypi:confluent-kafka", "pypi:kafka-python", "go:github.com/segmentio/kafka-go", "go:github.com/IBM/sarama", "image:kafka", "image:cp-kafka"] },
  { id: "rabbitmq", label: "RabbitMQ", kind: "library", tags: ["async"], deps: ["npm:amqplib", "pypi:pika", "go:github.com/rabbitmq/amqp091-go", "image:rabbitmq"] },
  { id: "temporal", label: "Temporal", kind: "library", tags: ["async"], deps: ["npm:@temporalio/*", "pypi:temporalio", "go:go.temporal.io/sdk"] },
  { id: "sentry", label: "Sentry", kind: "library", brand: "sentry", tags: ["observability"], deps: ["npm:@sentry/*", "pypi:sentry-sdk", "go:github.com/getsentry/sentry-go", "gem:sentry-ruby", "cargo:sentry"] },
  { id: "opentelemetry", label: "OpenTelemetry", kind: "library", tags: ["observability"], deps: ["npm:@opentelemetry/*", "pypi:opentelemetry-*", "go:go.opentelemetry.io/otel*", "cargo:opentelemetry"] },
  { id: "datadog", label: "Datadog", kind: "library", brand: "datadog", tags: ["observability"], deps: ["npm:dd-trace", "pypi:ddtrace", "go:gopkg.in/DataDog/*", "go:github.com/DataDog/dd-trace-go*"] },
  { id: "prometheus", label: "Prometheus", kind: "library", brand: "prometheus", tags: ["observability"], deps: ["npm:prom-client", "pypi:prometheus-client", "go:github.com/prometheus/client_golang"] },

  // Test tools
  { id: "jest", label: "Jest", kind: "test", tags: ["tests"], deps: ["npm:jest", "run:jest"], files: ["jest.config.*"] },
  { id: "vitest", label: "Vitest", kind: "test", brand: "vitest", tags: ["tests"], deps: ["npm:vitest", "run:vitest"], files: ["vitest.config.*"] },
  { id: "bun-test", label: "bun test", kind: "test", brand: "bun", tags: ["tests"], deps: ["run:bun test"] },
  { id: "deno-test", label: "deno test", kind: "test", brand: "deno", tags: ["tests"], deps: ["run:deno test"] },
  { id: "mocha", label: "Mocha", kind: "test", tags: ["tests"], deps: ["npm:mocha"], files: [".mocharc.*"] },
  { id: "playwright", label: "Playwright", kind: "test", tags: ["tests"], deps: ["npm:@playwright/test", "pypi:playwright", "pypi:pytest-playwright"], files: ["playwright.config.*"] },
  { id: "cypress", label: "Cypress", kind: "test", tags: ["tests"], deps: ["npm:cypress"], files: ["cypress.config.*"] },
  { id: "testing-library", label: "Testing Library", kind: "test", brand: "testinglibrary", tags: ["tests"], deps: ["npm:@testing-library/*"] },
  { id: "pytest", label: "pytest", kind: "test", brand: "python", tags: ["tests"], deps: ["pypi:pytest", "pypi:pytest-django", "tool:pytest"], files: ["pytest.ini", "conftest.py"] },
  { id: "tox", label: "tox", kind: "test", tags: ["tests"], deps: ["pypi:tox", "tool:tox"], files: ["tox.ini"] },
  { id: "testify", label: "testify", kind: "test", brand: "go", tags: ["tests"], deps: ["go:github.com/stretchr/testify"] },
  { id: "ginkgo", label: "Ginkgo", kind: "test", brand: "go", tags: ["tests"], deps: ["go:github.com/onsi/ginkgo*"] },
  { id: "rspec", label: "RSpec", kind: "test", brand: "ruby", tags: ["tests"], deps: ["gem:rspec", "gem:rspec-rails"], files: [".rspec"] },
  { id: "minitest", label: "Minitest", kind: "test", brand: "ruby", tags: ["tests"], deps: ["gem:minitest"] },
  { id: "junit", label: "JUnit", kind: "test", brand: "java", tags: ["tests"], deps: ["maven:junit:junit", "maven:org.junit.jupiter:*", "maven:org.junit:*"] },
  { id: "kotest", label: "Kotest", kind: "test", brand: "kotlin", tags: ["tests"], deps: ["maven:io.kotest:*"] },
  { id: "phpunit", label: "PHPUnit", kind: "test", brand: "php", tags: ["tests"], deps: ["composer:phpunit/phpunit"], files: ["phpunit.xml", "phpunit.xml.dist"] },
  { id: "pest", label: "Pest", kind: "test", brand: "php", tags: ["tests"], deps: ["composer:pestphp/pest"] },
  { id: "xunit", label: "xUnit.net", kind: "test", brand: "dotnet", tags: ["tests"], deps: ["nuget:xunit*"] },
  { id: "nunit", label: "NUnit", kind: "test", brand: "dotnet", tags: ["tests"], deps: ["nuget:NUnit*"] },
  { id: "mstest", label: "MSTest", kind: "test", brand: "dotnet", tags: ["tests"], deps: ["nuget:MSTest.*"] },
  { id: "criterion", label: "Criterion", kind: "test", brand: "rust", tags: ["tests"], deps: ["cargo:criterion"] },
  { id: "proptest", label: "proptest", kind: "test", brand: "rust", tags: ["tests"], deps: ["cargo:proptest"] },

  // Linters and formatters
  { id: "eslint", label: "ESLint", kind: "lint", deps: ["npm:eslint"], files: ["eslint.config.*", ".eslintrc", ".eslintrc.*"] },
  { id: "prettier", label: "Prettier", kind: "lint", deps: ["npm:prettier"], files: [".prettierrc", ".prettierrc.*", "prettier.config.*"] },
  { id: "biome", label: "Biome", kind: "lint", brand: "biome", deps: ["npm:@biomejs/biome"], files: ["biome.json", "biome.jsonc"] },
  { id: "oxlint", label: "Oxlint", kind: "lint", deps: ["npm:oxlint"], files: [".oxlintrc.json"] },
  { id: "stylelint", label: "Stylelint", kind: "lint", deps: ["npm:stylelint"], files: [".stylelintrc*", "stylelint.config.*"] },
  { id: "ruff", label: "Ruff", kind: "lint", deps: ["pypi:ruff", "tool:ruff"], files: ["ruff.toml", ".ruff.toml"] },
  { id: "black", label: "Black", kind: "lint", deps: ["pypi:black", "tool:black"] },
  { id: "flake8", label: "Flake8", kind: "lint", deps: ["pypi:flake8"], files: [".flake8"] },
  { id: "mypy", label: "mypy", kind: "lint", deps: ["pypi:mypy", "tool:mypy"], files: ["mypy.ini"] },
  { id: "golangci-lint", label: "golangci-lint", kind: "lint", brand: "go", files: [".golangci.yml", ".golangci.yaml", ".golangci.toml"] },
  { id: "rubocop", label: "RuboCop", kind: "lint", brand: "ruby", deps: ["gem:rubocop", "gem:rubocop-*"], files: [".rubocop.yml"] },
  { id: "clippy", label: "Clippy", kind: "lint", brand: "rust", files: ["clippy.toml", ".clippy.toml"] },
  { id: "rustfmt", label: "rustfmt", kind: "lint", brand: "rust", files: ["rustfmt.toml", ".rustfmt.toml"] },
  { id: "php-cs-fixer", label: "PHP CS Fixer", kind: "lint", brand: "php", deps: ["composer:friendsofphp/php-cs-fixer"], files: [".php-cs-fixer.php", ".php-cs-fixer.dist.php"] },
  { id: "tflint", label: "TFLint", kind: "lint", brand: "terraform", files: [".tflint.hcl"] },
  { id: "editorconfig", label: "EditorConfig", kind: "lint", files: [".editorconfig"] },
  { id: "pre-commit", label: "pre-commit", kind: "lint", files: [".pre-commit-config.yaml"] },
  { id: "husky", label: "Husky", kind: "lint", deps: ["npm:husky"], files: [".husky/*"] },

  // Databases
  { id: "postgresql", label: "PostgreSQL", kind: "database", brand: "postgresql", tags: ["data"], deps: ["npm:pg", "npm:postgres", "npm:@neondatabase/serverless", "pypi:psycopg", "pypi:psycopg2", "pypi:psycopg2-binary", "pypi:asyncpg", "go:github.com/jackc/pgx*", "go:github.com/lib/pq", "gem:pg", "cargo:tokio-postgres", "cargo:postgres", "maven:org.postgresql:postgresql", "nuget:Npgsql*", "image:postgres", "image:postgresql", "image:postgis"] },
  { id: "mysql", label: "MySQL", kind: "database", brand: "mysql", tags: ["data"], deps: ["npm:mysql", "npm:mysql2", "pypi:pymysql", "pypi:mysqlclient", "go:github.com/go-sql-driver/mysql", "gem:mysql2", "cargo:mysql", "maven:com.mysql:*", "maven:mysql:*", "image:mysql", "image:mariadb"] },
  { id: "sqlite", label: "SQLite", kind: "database", brand: "sqlite", tags: ["data"], deps: ["npm:better-sqlite3", "npm:sqlite3", "npm:@libsql/client", "go:github.com/mattn/go-sqlite3", "go:modernc.org/sqlite", "cargo:rusqlite", "gem:sqlite3", "pypi:aiosqlite"], files: ["*.sqlite", "*.sqlite3"], code: [/["']bun:sqlite["']/, /["']node:sqlite["']/, /^\s*import sqlite3\b/m] },
  { id: "mongodb", label: "MongoDB", kind: "database", brand: "mongodb", tags: ["data"], deps: ["npm:mongodb", "npm:mongoose", "pypi:pymongo", "pypi:motor", "go:go.mongodb.org/mongo-driver*", "gem:mongoid", "cargo:mongodb", "image:mongo"] },
  { id: "redis", label: "Redis", kind: "database", brand: "redis", tags: ["data"], deps: ["npm:redis", "npm:ioredis", "pypi:redis", "go:github.com/redis/go-redis*", "go:github.com/go-redis/redis*", "gem:redis", "cargo:redis", "image:redis", "image:valkey"] },
  { id: "supabase", label: "Supabase", kind: "database", brand: "supabase", tags: ["data"], deps: ["npm:@supabase/supabase-js", "pypi:supabase"], files: ["supabase/config.toml"] },

  // ORMs and migration tools
  { id: "prisma", label: "Prisma", kind: "orm", brand: "prisma", tags: ["data"], deps: ["npm:prisma", "npm:@prisma/client"], files: ["*.prisma"] },
  { id: "drizzle", label: "Drizzle", kind: "orm", tags: ["data"], deps: ["npm:drizzle-orm", "npm:drizzle-kit"], files: ["drizzle.config.*"] },
  { id: "typeorm", label: "TypeORM", kind: "orm", tags: ["data"], deps: ["npm:typeorm", "npm:@nestjs/typeorm"], files: ["ormconfig.*"] },
  { id: "sequelize", label: "Sequelize", kind: "orm", tags: ["data"], deps: ["npm:sequelize"], files: [".sequelizerc"] },
  { id: "mongoose", label: "Mongoose", kind: "orm", tags: ["data"], deps: ["npm:mongoose"] },
  { id: "knex", label: "Knex", kind: "orm", tags: ["data"], deps: ["npm:knex"], files: ["knexfile.*"] },
  { id: "kysely", label: "Kysely", kind: "orm", tags: ["data"], deps: ["npm:kysely"] },
  { id: "mikro-orm", label: "MikroORM", kind: "orm", tags: ["data"], deps: ["npm:@mikro-orm/core"] },
  { id: "sqlalchemy", label: "SQLAlchemy", kind: "orm", tags: ["data"], deps: ["pypi:sqlalchemy", "pypi:flask-sqlalchemy", "pypi:sqlmodel"] },
  { id: "alembic", label: "Alembic", kind: "orm", tags: ["data"], deps: ["pypi:alembic"], files: ["alembic.ini"] },
  { id: "django-orm", label: "Django ORM", kind: "orm", brand: "django", tags: ["data"], deps: ["pypi:django"] },
  { id: "peewee", label: "peewee", kind: "orm", tags: ["data"], deps: ["pypi:peewee"] },
  { id: "tortoise", label: "Tortoise ORM", kind: "orm", tags: ["data"], deps: ["pypi:tortoise-orm"] },
  { id: "gorm", label: "GORM", kind: "orm", brand: "go", tags: ["data"], deps: ["go:gorm.io/gorm"] },
  { id: "ent", label: "ent", kind: "orm", brand: "go", tags: ["data"], deps: ["go:entgo.io/ent"] },
  { id: "sqlx", label: "sqlx", kind: "orm", tags: ["data"], deps: ["go:github.com/jmoiron/sqlx", "cargo:sqlx"] },
  { id: "sqlc", label: "sqlc", kind: "orm", tags: ["data"], files: ["sqlc.yaml", "sqlc.yml", "sqlc.json"] },
  { id: "diesel", label: "Diesel", kind: "orm", brand: "rust", tags: ["data"], deps: ["cargo:diesel"], files: ["diesel.toml"] },
  { id: "sea-orm", label: "SeaORM", kind: "orm", brand: "rust", tags: ["data"], deps: ["cargo:sea-orm"] },
  { id: "activerecord", label: "Active Record", kind: "orm", brand: "rails", tags: ["data"], deps: ["gem:activerecord", "gem:rails"], files: ["db/schema.rb", "db/structure.sql"] },
  { id: "hibernate", label: "Hibernate / JPA", kind: "orm", tags: ["data"], deps: ["maven:org.hibernate*", "maven:org.springframework.boot:spring-boot-starter-data-jpa", "maven:jakarta.persistence:*"] },
  { id: "flyway", label: "Flyway", kind: "orm", tags: ["data"], deps: ["maven:org.flywaydb:*"] },
  { id: "liquibase", label: "Liquibase", kind: "orm", tags: ["data"], deps: ["maven:org.liquibase:*"] },
  { id: "ef-core", label: "Entity Framework Core", kind: "orm", brand: "dotnet", tags: ["data"], deps: ["nuget:Microsoft.EntityFrameworkCore*"] },
  { id: "doctrine", label: "Doctrine", kind: "orm", brand: "php", tags: ["data"], deps: ["composer:doctrine/orm"] },
  { id: "eloquent", label: "Eloquent", kind: "orm", brand: "php", tags: ["data"], deps: ["composer:laravel/framework", "composer:illuminate/database"] },

  // Infrastructure. Only the `infra`-tagged ones count as infra-heavy when picking the group.
  { id: "docker", label: "Docker", kind: "infra", brand: "docker", files: ["Dockerfile", "Dockerfile.*", "*.dockerfile", "Containerfile"] },
  { id: "docker-compose", label: "Docker Compose", kind: "infra", brand: "docker", files: ["docker-compose*.yml", "docker-compose*.yaml", "compose.yml", "compose.yaml"] },
  { id: "kubernetes", label: "Kubernetes", kind: "infra", brand: "kubernetes", tags: ["infra"], langs: ["kubernetes"] },
  { id: "helm", label: "Helm", kind: "infra", brand: "helm", tags: ["infra"], files: ["Chart.yaml"] },
  { id: "skaffold", label: "Skaffold", kind: "infra", tags: ["infra"], files: ["skaffold.yaml"] },
  { id: "terraform", label: "Terraform", kind: "infra", brand: "terraform", tags: ["infra"], files: ["*.tf", "*.tf.json", ".terraform.lock.hcl"] },
  { id: "terragrunt", label: "Terragrunt", kind: "infra", brand: "terraform", tags: ["infra"], files: ["terragrunt.hcl"] },
  { id: "pulumi", label: "Pulumi", kind: "infra", tags: ["infra"], deps: ["npm:@pulumi/pulumi", "pypi:pulumi", "go:github.com/pulumi/pulumi/sdk*"], files: ["Pulumi.yaml"] },
  { id: "aws-cdk", label: "AWS CDK", kind: "infra", brand: "aws", tags: ["infra"], deps: ["npm:aws-cdk-lib", "pypi:aws-cdk-lib"], files: ["cdk.json"] },
  { id: "serverless", label: "Serverless Framework", kind: "infra", tags: ["infra"], deps: ["npm:serverless"], files: ["serverless.yml", "serverless.yaml"] },
  { id: "ansible", label: "Ansible", kind: "infra", brand: "ansible", tags: ["infra"], files: ["ansible.cfg", "playbook.yml", "playbook.yaml", "playbooks/*.yml", "roles/*/tasks/main.yml"] },
  { id: "cloudflare-workers", label: "Cloudflare Workers", kind: "infra", brand: "cloudflare", deps: ["npm:wrangler"], files: ["wrangler.toml", "wrangler.json", "wrangler.jsonc"] },
  { id: "vercel", label: "Vercel", kind: "infra", brand: "vercel", files: ["vercel.json"] },
  { id: "netlify", label: "Netlify", kind: "infra", files: ["netlify.toml"] },
  { id: "fly", label: "Fly.io", kind: "infra", files: ["fly.toml"] },
  { id: "heroku", label: "Heroku", kind: "infra", files: ["Procfile"] },
  { id: "devcontainer", label: "Dev Container", kind: "infra", files: [".devcontainer/devcontainer.json", ".devcontainer.json"] },

  // CI and repo automation
  { id: "github-actions", label: "GitHub Actions", kind: "ci", brand: "githubactions", files: [".github/workflows/*.yml", ".github/workflows/*.yaml"] },
  { id: "gitlab-ci", label: "GitLab CI", kind: "ci", brand: "gitlab", files: [".gitlab-ci.yml", ".gitlab-ci.yaml"] },
  { id: "circleci", label: "CircleCI", kind: "ci", brand: "circleci", files: [".circleci/config.yml"] },
  { id: "jenkins", label: "Jenkins", kind: "ci", brand: "jenkins", files: ["Jenkinsfile"] },
  { id: "azure-pipelines", label: "Azure Pipelines", kind: "ci", brand: "azuredevops", files: ["azure-pipelines.yml", "azure-pipelines.yaml"] },
  { id: "bitbucket-pipelines", label: "Bitbucket Pipelines", kind: "ci", brand: "bitbucket", files: ["bitbucket-pipelines.yml"] },
  { id: "travis", label: "Travis CI", kind: "ci", files: [".travis.yml"] },
  { id: "buildkite", label: "Buildkite", kind: "ci", brand: "buildkite", files: [".buildkite/*"] },
  { id: "drone", label: "Drone", kind: "ci", files: [".drone.yml"] },
  { id: "woodpecker", label: "Woodpecker", kind: "ci", files: [".woodpecker.yml", ".woodpecker/*"] },
  { id: "cloud-build", label: "Cloud Build", kind: "ci", brand: "googlecloud", files: ["cloudbuild.yaml", "cloudbuild.yml"] },
  { id: "renovate", label: "Renovate", kind: "ci", brand: "renovate", files: ["renovate.json", "renovate.json5", ".renovaterc", ".renovaterc.json", ".github/renovate.json", ".github/renovate.json5"] },
  { id: "dependabot", label: "Dependabot", kind: "ci", files: [".github/dependabot.yml", ".github/dependabot.yaml"] },
];

/**
 * Manifests, keyed by how to parse them. Each one makes its folder a package.
 * Python requirements files in a `requirements/` folder belong to the folder above.
 */
export const MANIFESTS: { kind: string; match: (name: string) => boolean }[] = [
  { kind: "package.json", match: (n) => n === "package.json" },
  { kind: "go.mod", match: (n) => n === "go.mod" },
  { kind: "pyproject", match: (n) => n === "pyproject.toml" },
  { kind: "requirements", match: (n) => /^requirements([-_.][\w.-]*)?\.txt$/i.test(n) },
  { kind: "pipfile", match: (n) => n === "Pipfile" },
  { kind: "setup.py", match: (n) => n === "setup.py" },
  { kind: "cargo", match: (n) => n === "Cargo.toml" },
  { kind: "gemfile", match: (n) => n === "Gemfile" },
  { kind: "pom", match: (n) => n === "pom.xml" },
  { kind: "gradle", match: (n) => n === "build.gradle" || n === "build.gradle.kts" },
  { kind: "composer", match: (n) => n === "composer.json" },
  { kind: "csproj", match: (n) => /\.(cs|fs|vb)proj$/.test(n) },
  { kind: "swift", match: (n) => n === "Package.swift" },
  { kind: "deno", match: (n) => n === "deno.json" || n === "deno.jsonc" },
  { kind: "mix", match: (n) => n === "mix.exs" },
];

/**
 * Other files worth reading for dependencies, attached to the package of their folder
 * (`gradle/libs.versions.toml` to the folder above `gradle/`).
 */
export const CONFIG_FILES: { kind: string; match: (path: string) => boolean }[] = [
  { kind: "pnpm-workspace", match: (p) => /(^|\/)pnpm-workspace\.yaml$/.test(p) },
  { kind: "go.work", match: (p) => /(^|\/)go\.work$/.test(p) },
  { kind: "lerna", match: (p) => /(^|\/)lerna\.json$/.test(p) },
  { kind: "gradle-catalog", match: (p) => /(^|\/)gradle\/libs\.versions\.toml$/.test(p) },
  { kind: "dockerfile", match: (p) => /(^|\/)(Dockerfile|Containerfile)(\.[\w.-]+)?$/.test(p) },
  { kind: "compose", match: (p) => /(^|\/)(docker-compose[\w.-]*|compose)\.ya?ml$/.test(p) },
];

/**
 * Folders that are never package folders and don't count toward languages:
 * vendored code, build output and test fixtures (a fixture package.json is not a package).
 */
export const IGNORED_DIRS = new Set([
  "node_modules", "bower_components", "jspm_packages", "vendor", "third_party", "third-party", "external",
  "dist", "build", "out", "target", ".next", ".nuxt", ".svelte-kit", ".output", "coverage",
  ".venv", "venv", "env", "site-packages", "__pycache__", ".tox", ".mypy_cache",
  "Pods", "Carthage", ".gradle", ".terraform", ".git",
  "fixtures", "__fixtures__", "testdata", "test-data", "__snapshots__",
]);

/** Folder names that hold database migrations. */
export const MIGRATION_DIRS = new Set(["migrations", "migration", "alembic"]);

/**
 * Source files worth reading for `code` rules: storage-looking paths only.
 * Reading all source is out of scope; these few catch `bun:sqlite`-style imports
 * that no manifest lists.
 */
export const SNIFF_CODE = /(^|\/)(db|database|databases|store|stores|storage|sqlite|persistence|repository|repositories|models?)(\/|[._-][\w.-]*\.(ts|js|mjs|py)$|\.(ts|js|mjs|py)$)/i;

/** Folders whose YAML is read to tell Kubernetes manifests from other YAML. */
export const SNIFF_YAML_DIRS = /(^|\/)(deploy|deployment|deployments|manifests|infra|ops|k8s|kubernetes|kube|overlays|base)\//;

export const RULE_FILES: { kind: RuleFileKind; brand?: string; match: (path: string) => boolean }[] = [
  { kind: "agents", match: (p) => /(^|\/)AGENTS\.md$/.test(p) },
  { kind: "claude", brand: "claude", match: (p) => /(^|\/)CLAUDE(\.local)?\.md$/.test(p) },
  { kind: "gemini", brand: "googlegemini", match: (p) => /(^|\/)GEMINI\.md$/.test(p) },
  { kind: "cursor", brand: "cursor", match: (p) => /(^|\/)\.cursorrules$/.test(p) || /(^|\/)\.cursor\/rules\//.test(p) },
  { kind: "copilot", brand: "githubcopilot", match: (p) => p === ".github/copilot-instructions.md" || /^\.github\/instructions\/[^/]+\.instructions\.md$/.test(p) },
  { kind: "windsurf", brand: "windsurf", match: (p) => /(^|\/)\.windsurfrules$/.test(p) || /(^|\/)\.windsurf\/rules\//.test(p) },
  { kind: "cline", brand: "cline", match: (p) => /(^|\/)\.clinerules(\/|$)/.test(p) },
  { kind: "corev", match: (p) => p.startsWith(".corev/") },
  { kind: "codeowners", match: (p) => /^(\.github\/|docs\/|\.gitlab\/)?CODEOWNERS$/.test(p) },
];

/** Rule files that are imported as skills. `.corev/**` is read by corev directly and CODEOWNERS is ownership, not instructions. */
export const IMPORTABLE_RULES: ReadonlySet<RuleFileKind> = new Set(["agents", "claude", "gemini", "cursor", "copilot", "windsurf", "cline"]);

/**
 * Files worth adding to never-send when a repo has them and the built-in list
 * (policy/never-send.ts) doesn't already cover them.
 */
export const SENSITIVE: { pattern: string; reason: string }[] = [
  { pattern: "*.tfvars", reason: "Terraform variable files often hold credentials." },
  { pattern: "*secret*.yaml", reason: "Secret manifests hold credentials, base64 is not encryption." },
  { pattern: "*secret*.yml", reason: "Secret manifests hold credentials, base64 is not encryption." },
  { pattern: "*.sqlite", reason: "Database files can hold user data." },
  { pattern: "*.sqlite3", reason: "Database files can hold user data." },
  { pattern: "*.db", reason: "Database files can hold user data." },
  { pattern: "*.dump", reason: "Database dumps can hold user data." },
  { pattern: "*.har", reason: "HTTP archives carry cookies and auth headers." },
  { pattern: "*.ovpn", reason: "VPN profiles embed private keys." },
  { pattern: "*.kdbx", reason: "Password databases." },
  { pattern: "*.mobileprovision", reason: "Provisioning profiles identify signing certificates and devices." },
  { pattern: "google-services.json", reason: "Firebase config carries API keys." },
  { pattern: "GoogleService-Info.plist", reason: "Firebase config carries API keys." },
  { pattern: "local_settings.py", reason: "Django local settings usually hold secrets." },
  { pattern: ".dev.vars", reason: "Wrangler keeps local secrets here." },
];
