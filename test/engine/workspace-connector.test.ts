import { afterEach, describe, expect, test } from "bun:test";
import { newWorkspace } from "../../src/config";
import { workspaceConnector } from "../../src/engine/models";

const envKey = process.env.OPENAI_API_KEY;
afterEach(() => {
  if (envKey === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = envKey;
});

function openaiWorkspace(model: string, key?: string) {
  const w = newWorkspace("W", "w");
  w.llm.provider = "openai";
  w.llm.openai_model = model;
  if (key) w.llm.openai_key = key;
  return w;
}

describe("workspace connector for OpenAI (corev key openai)", () => {
  test("needs a model", () => {
    expect(workspaceConnector(openaiWorkspace("", ["sk", "fake"].join("-")), false)).toBeNull();
  });

  test("uses the saved key and model", () => {
    const key = ["sk", "fake"].join("-");
    const c = workspaceConnector(openaiWorkspace("gpt-5", key), false);
    expect(c?.model).toBe("gpt-5");
    expect(c?.cfg).toMatchObject({ type: "openai-compatible", base_url: "https://api.openai.com/v1", api_key: key });
  });

  test("falls back to OPENAI_API_KEY when no key is saved", () => {
    const key = ["sk", "env"].join("-");
    process.env.OPENAI_API_KEY = key;
    expect(workspaceConnector(openaiWorkspace("gpt-5"), true)?.cfg.api_key).toBe(key);
    delete process.env.OPENAI_API_KEY;
    expect(workspaceConnector(openaiWorkspace("gpt-5"), true)).toBeNull();
  });
});
