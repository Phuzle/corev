import { describe, expect, test } from "bun:test";
import {
  PRESETS,
  PRESET_IDS,
  defaultCapabilities,
  isLocalConnector,
  isLocalUrl,
  isPresetId,
  listPresets,
  localhostHint,
  presetFor,
  type PresetId,
} from "../../src/connectors";

const REQUIRED: PresetId[] = [
  "anthropic",
  "openai",
  "azure-openai",
  "gemini",
  "bedrock",
  "vertex",
  "openrouter",
  "groq",
  "together",
  "fireworks",
  "deepseek",
  "mistral",
  "xai",
  "cerebras",
  "ollama",
  "lmstudio",
  "llamacpp",
  "vllm",
  "localai",
  "jan",
  "tgi",
  "openai-compatible",
  "mock",
];

describe("preset registry", () => {
  test("has every provider in the plan, keyed by its own id", () => {
    expect([...PRESET_IDS].sort()).toEqual([...REQUIRED].sort());
    for (const id of PRESET_IDS) expect(PRESETS[id].id).toBe(id);
  });

  test("every preset is complete and consistent", () => {
    for (const p of Object.values(PRESETS)) {
      expect(p.label.length).toBeGreaterThan(1);
      expect(["hosted", "local", "claude-cloud"]).toContain(p.group);
      expect(["anthropic", "openai", "mock"]).toContain(p.adapter);
      expect(p.docs).toMatch(/^https:\/\//);
      expect(typeof p.capabilities.tools).toBe("boolean");
      expect(typeof p.capabilities.json_schema).toBe("boolean");
      expect(p.capabilities.local).toBe(p.local);
      if (p.base_url) expect(() => new URL(p.base_url!)).not.toThrow();
      // A preset either has a default URL, derives one, or asks for one.
      if (p.needs_base_url) expect(p.base_url).toBeUndefined();
      if (p.key === "none") expect(p.auth).toBe("none");
      if (p.models === "static") expect(p.static_models?.length).toBeGreaterThan(0);
      if (p.group === "local" && p.adapter === "openai" && p.base_url) expect(isLocalUrl(p.base_url)).toBe(true);
      if (p.group === "hosted") expect(p.base_url?.startsWith("https://") || p.needs_base_url).toBe(true);
    }
  });

  test("Claude presets use the Anthropic adapter and output_config effort", () => {
    for (const id of ["anthropic", "bedrock", "vertex"] as const) {
      expect(PRESETS[id].adapter).toBe("anthropic");
      expect(PRESETS[id].effort).toBe("output_config");
    }
    expect(PRESETS.anthropic.default_model).toBe("claude-opus-5-5");
    expect(PRESETS.bedrock.static_models).toContain("anthropic.claude-opus-5-5");
    expect(PRESETS.bedrock.fields?.find((f) => f.key === "aws_region")?.required).toBe(true);
  });

  test("the mock is dev-only", () => {
    expect(listPresets().map((p) => p.id)).not.toContain("mock");
    expect(listPresets({ dev: true }).map((p) => p.id)).toContain("mock");
  });

  test("unknown types fail loudly", () => {
    expect(isPresetId("nope")).toBe(false);
    expect(() => presetFor({ type: "nope" as PresetId })).toThrow(/unknown connector type/);
  });
});

describe("local detection", () => {
  test("isLocalUrl", () => {
    for (const u of ["http://localhost:11434/v1", "http://127.0.0.1:8080", "http://[::1]:1234", "http://192.168.1.20:8000/v1", "http://10.0.0.5", "http://172.20.0.2", "http://host.docker.internal:11434", "http://box.local"]) {
      expect(isLocalUrl(u)).toBe(true);
    }
    for (const u of ["https://api.openai.com/v1", "http://172.32.0.1", "http://8.8.8.8", "not a url", undefined]) expect(isLocalUrl(u)).toBe(false);
  });

  test("connectors: local presets follow their URL, hosted never local, extra.local wins", () => {
    expect(isLocalConnector({ id: "1", type: "ollama", name: "o" })).toBe(true);
    expect(isLocalConnector({ id: "1", type: "ollama", name: "o", base_url: "https://ollama.example.com/v1" })).toBe(false);
    expect(isLocalConnector({ id: "1", type: "openai-compatible", name: "c", base_url: "http://10.1.2.3:8000/v1" })).toBe(true);
    expect(isLocalConnector({ id: "1", type: "openai-compatible", name: "c", base_url: "https://llm.example.com/v1" })).toBe(false);
    expect(isLocalConnector({ id: "1", type: "openai", name: "x" })).toBe(false);
    expect(isLocalConnector({ id: "1", type: "openai-compatible", name: "c", base_url: "https://llm.example.com/v1", extra: { local: true } })).toBe(true);
    expect(isLocalConnector({ id: "1", type: "mock", name: "m" })).toBe(true);
    expect(defaultCapabilities({ id: "1", type: "deepseek", name: "d" })).toEqual({ tools: true, json_schema: false, local: false });
  });
});

describe("localhostHint", () => {
  test("suggests host.docker.internal for loopback URLs inside Docker", () => {
    const h = localhostHint("http://localhost:11434/v1", { inDocker: true });
    expect(h?.url).toBe("http://host.docker.internal:11434/v1");
    expect(h?.message).toContain("host.docker.internal");
    expect(localhostHint("http://127.0.0.1:1234/v1/", { inDocker: true })?.url).toBe("http://host.docker.internal:1234/v1/");
  });

  test("says nothing outside Docker or for other hosts", () => {
    expect(localhostHint("http://localhost:11434/v1", { inDocker: false })).toBeNull();
    expect(localhostHint("http://192.168.1.4:11434/v1", { inDocker: true })).toBeNull();
    expect(localhostHint("https://api.openai.com/v1", { inDocker: true })).toBeNull();
    expect(localhostHint(undefined, { inDocker: true })).toBeNull();
  });
});
