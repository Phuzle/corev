import { describe, expect, test } from "bun:test";
import { checkOutboundResolved, checkOutboundUrl, classifyAddress, guardedFetch, OutboundError, type BaseFetch, type Resolver } from "../../src/policy/outbound";

// Enterprise-like: nothing private, https only. Personal-like: both allowed.
const strict = { allowPrivate: false, allowHttp: false } as const;
const open = { allowPrivate: true, allowHttp: true } as const;

describe("classifyAddress", () => {
  test.each([
    ["8.8.8.8", "public"],
    ["2606:4700:4700::1111", "public"],
    ["127.0.0.1", "loopback"],
    ["127.255.255.254", "loopback"],
    ["::1", "loopback"],
    ["10.1.2.3", "private"],
    ["172.16.0.1", "private"],
    ["172.31.255.255", "private"],
    ["172.32.0.1", "public"],
    ["192.168.1.1", "private"],
    ["198.18.0.1", "private"],
    ["100.64.0.1", "cgnat"],
    ["100.127.255.255", "cgnat"],
    ["169.254.1.1", "link-local"],
    ["fe80::1", "link-local"],
    ["fc00::1", "ula"],
    ["fd12:3456::1", "ula"],
    ["169.254.169.254", "metadata"],
    ["169.254.170.2", "metadata"],
    ["100.100.100.200", "metadata"],
    ["168.63.129.16", "metadata"],
    ["fd00:ec2::254", "metadata"],
    ["0.0.0.0", "unspecified"],
    ["0.1.2.3", "unspecified"],
    ["::", "unspecified"],
    ["224.0.0.1", "multicast"],
    ["ff02::1", "multicast"],
    ["255.255.255.255", "reserved"],
    ["192.0.2.1", "reserved"],
    ["2001:db8::1", "reserved"],
    // IPv4 inside IPv6 counts as the IPv4 address.
    ["::ffff:127.0.0.1", "loopback"],
    ["::ffff:7f00:1", "loopback"],
    ["::ffff:169.254.169.254", "metadata"],
    ["::ffff:a9fe:a9fe", "metadata"],
    ["::ffff:0:10.0.0.1", "private"],
    ["::127.0.0.1", "loopback"],
    ["64:ff9b::10.0.0.1", "private"],
    ["64:ff9b::8.8.8.8", "public"],
    ["2002:7f00:1::", "loopback"],
    ["2002:a9fe:a9fe::1", "metadata"],
  ])("%s is %s", (ip, kind) => {
    expect(classifyAddress(ip)).toBe(kind as ReturnType<typeof classifyAddress>);
  });

  test("not an address", () => {
    expect(() => classifyAddress("example.com")).toThrow(/isn't an IP address/);
  });
});

describe("checkOutboundUrl", () => {
  test("public https passes and comes back parsed", () => {
    expect(checkOutboundUrl("https://api.anthropic.com/v1/messages", strict).hostname).toBe("api.anthropic.com");
  });

  test("schemes", () => {
    expect(() => checkOutboundUrl("http://api.example.org", strict)).toThrow(/plain http isn't allowed/);
    expect(checkOutboundUrl("http://api.example.org", { ...strict, allowHttp: true }).protocol).toBe("http:");
    for (const u of ["ftp://x.org/a", "file:///etc/passwd", "gopher://x.org"]) expect(() => checkOutboundUrl(u, open)).toThrow(/only http and https/);
    expect(() => checkOutboundUrl("not a url", open)).toThrow(/not a valid URL/);
  });

  test.each([
    "https://127.0.0.1/",
    "https://2130706433/",
    "https://0x7f.0.0.1/",
    "https://0177.0.0.1/",
    "https://127.1/",
    "https://[::1]/",
    "https://[::ffff:127.0.0.1]/",
    "https://localhost:11434/",
    "https://ollama.localhost/",
    "https://LOCALHOST./",
    "https://10.0.0.5/",
    "https://100.64.1.1/",
    "https://[fd12::1]/",
    "https://169.254.1.1/",
  ])("%s is refused when private is off and allowed when on", (url) => {
    expect(() => checkOutboundUrl(url, strict)).toThrow(OutboundError);
    expect(() => checkOutboundUrl(url, { ...strict, allowPrivate: true })).not.toThrow();
  });

  test.each([
    "http://169.254.169.254/latest/meta-data/",
    "http://[::ffff:169.254.169.254]/",
    "http://[fd00:ec2::254]/",
    "http://metadata.google.internal/computeMetadata/v1/",
    "http://100.100.100.200/",
    "http://0.0.0.0:8080/",
    "http://0/",
    "http://[::]/",
    "http://224.0.0.1/",
    "http://255.255.255.255/",
  ])("%s is refused even when private addresses are allowed", (url) => {
    expect(() => checkOutboundUrl(url, open)).toThrow(/never connects/);
  });

  test("an allowed range admits only addresses inside it, and never metadata", () => {
    const opts = { allowPrivate: ["10.20.0.0/16", "fd12::/16", "169.254.0.0/16", "127.0.0.1"], allowHttp: true };
    expect(() => checkOutboundUrl("http://10.20.3.4/", opts)).not.toThrow();
    expect(() => checkOutboundUrl("http://10.21.0.1/", opts)).toThrow(/private address/);
    expect(() => checkOutboundUrl("http://[fd12::9]/", opts)).not.toThrow();
    expect(() => checkOutboundUrl("http://localhost/", opts)).not.toThrow();
    expect(() => checkOutboundUrl("http://127.0.0.2/", opts)).toThrow(/loopback/);
    expect(() => checkOutboundUrl("http://169.254.169.254/", opts)).toThrow(/cloud metadata/);
  });

  test("a bad range names itself", () => {
    expect(() => checkOutboundUrl("http://10.0.0.1/", { allowPrivate: ["10.0.0.0/33"], allowHttp: true })).toThrow(/"10\.0\.0\.0\/33" isn't an IP range/);
  });

  test("errors name the host and nothing else from the URL", () => {
    try {
      checkOutboundUrl("https://bob:" + "hunter2" + "@10.0.0.1:8443/hook?token=abc123", strict);
      throw new Error("expected a refusal");
    } catch (err) {
      expect(err).toBeInstanceOf(OutboundError);
      const e = err as OutboundError;
      expect(e.status).toBe(400);
      expect(e.host).toBe("10.0.0.1");
      expect(e.message).toBe("10.0.0.1 is a private address; corev doesn't connect to it unless the instance admin allows that range");
      expect(e.message).not.toMatch(/hunter2|abc123|bob/);
    }
  });
});

/** A resolver from a fixed table; records what it was asked. */
function resolver(table: Record<string, string[] | string[][]>) {
  const asked: string[] = [];
  const counts: Record<string, number> = {};
  const resolve: Resolver = async (host) => {
    asked.push(host);
    const entry = table[host];
    if (!entry) throw new Error(`getaddrinfo ENOTFOUND ${host}`);
    // A list of lists answers differently on each lookup (DNS rebinding).
    if (Array.isArray(entry[0])) return (entry as string[][])[Math.min(counts[host] = (counts[host] ?? -1) + 1, entry.length - 1)];
    return entry as string[];
  };
  return { resolve, asked };
}

/** A fetch that answers from a script of responses and records every call. */
function fakeFetch(answers: Record<string, () => Response>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const base: BaseFetch = async (url, init) => {
    calls.push({ url, init });
    const answer = answers[url];
    if (!answer) throw new Error(`unexpected request to ${url}`);
    return answer();
  };
  return { base, calls };
}

const redirect = (status: number, location: string) => () => new Response(null, { status, headers: { location } });
const okBody = (body = "ok") => () => new Response(body, { status: 200 });

describe("checkOutboundResolved", () => {
  test("every address must pass", async () => {
    const { resolve } = resolver({ "mixed.example.org": ["93.184.216.34", "10.0.0.7"] });
    await expect(checkOutboundResolved("https://mixed.example.org/", { ...strict, resolve })).rejects.toThrow("mixed.example.org resolves to 10.0.0.7, a private address");
  });

  test("a name with no addresses is refused", async () => {
    const { resolve } = resolver({ "empty.example.org": [] });
    await expect(checkOutboundResolved("https://empty.example.org/", { ...strict, resolve })).rejects.toThrow(/doesn't resolve to any address/);
  });

  test("a literal address skips DNS", async () => {
    const { resolve, asked } = resolver({});
    await checkOutboundResolved("https://93.184.216.34/", { ...strict, resolve });
    expect(asked).toEqual([]);
  });

  test("names that resolve to metadata are refused", async () => {
    const { resolve } = resolver({ "sneaky.example.org": ["::ffff:169.254.169.254"] });
    await expect(checkOutboundResolved("http://sneaky.example.org/", { ...open, resolve })).rejects.toThrow("sneaky.example.org resolves to ::ffff:169.254.169.254, a cloud metadata address; corev never connects to it");
  });
});

describe("guardedFetch", () => {
  const PUBLIC = ["93.184.216.34", "2606:2800:220:1:248:1893:25c8:1946"];

  test("checks DNS, then calls fetch with redirect: manual", async () => {
    const { resolve, asked } = resolver({ "api.example.org": PUBLIC });
    const { base, calls } = fakeFetch({ "https://api.example.org/v1": okBody("hi") });
    const res = await guardedFetch(base, { ...strict, resolve })("https://api.example.org/v1", { method: "POST", body: "{}", headers: { "x-api-key": "k" } });
    expect(await res.text()).toBe("hi");
    expect(asked).toEqual(["api.example.org"]);
    expect(calls).toHaveLength(1);
    expect(calls[0].init).toMatchObject({ method: "POST", body: "{}", redirect: "manual", headers: { "x-api-key": "k" } });
  });

  test("a refused host never reaches fetch", async () => {
    const { resolve } = resolver({ "internal.example.org": ["10.0.0.9"] });
    const { base, calls } = fakeFetch({});
    await expect(guardedFetch(base, { ...strict, resolve })("https://internal.example.org/")).rejects.toThrow(OutboundError);
    expect(calls).toEqual([]);
  });

  test("follows a same-host redirect, checking DNS again before it", async () => {
    const { resolve, asked } = resolver({ "git.example.org": PUBLIC });
    const { base, calls } = fakeFetch({
      "https://git.example.org/a": redirect(301, "/b"),
      "https://git.example.org/b": okBody("b"),
    });
    const res = await guardedFetch(base, { ...strict, resolve })("https://git.example.org/a");
    expect(await res.text()).toBe("b");
    expect(asked).toEqual(["git.example.org", "git.example.org"]);
    expect(calls.map((c) => c.url)).toEqual(["https://git.example.org/a", "https://git.example.org/b"]);
  });

  test("a name that rebinds to a private address between hops is caught", async () => {
    const { resolve } = resolver({ "rebind.example.org": [["93.184.216.34"], ["127.0.0.1"]] });
    const { base, calls } = fakeFetch({ "https://rebind.example.org/a": redirect(302, "/b") });
    await expect(guardedFetch(base, { ...strict, resolve })("https://rebind.example.org/a")).rejects.toThrow("rebind.example.org resolves to 127.0.0.1, a loopback address");
    expect(calls).toHaveLength(1);
  });

  test("redirects to another host or down to http are refused", async () => {
    const { resolve } = resolver({ "a.example.org": PUBLIC, "b.example.org": PUBLIC });
    const cross = fakeFetch({ "https://a.example.org/": redirect(302, "https://b.example.org/") });
    await expect(guardedFetch(cross.base, { ...open, resolve })("https://a.example.org/")).rejects.toThrow("a.example.org redirected to another host (b.example.org)");
    const down = fakeFetch({ "https://a.example.org/": redirect(302, "http://a.example.org/") });
    await expect(guardedFetch(down.base, { ...open, resolve })("https://a.example.org/")).rejects.toThrow(/from https to plain http/);
  });

  test("http to https on the same host is followed", async () => {
    const { resolve } = resolver({ "a.example.org": PUBLIC });
    const { base } = fakeFetch({ "http://a.example.org/": redirect(301, "https://a.example.org/"), "https://a.example.org/": okBody() });
    expect((await guardedFetch(base, { ...open, resolve })("http://a.example.org/")).status).toBe(200);
  });

  test("303, and 301/302 after POST, become GET without a body; 307 keeps both", async () => {
    const { resolve } = resolver({ "a.example.org": PUBLIC });
    for (const [status, method] of [
      [303, "GET"],
      [302, "GET"],
      [301, "GET"],
      [307, "POST"],
      [308, "POST"],
    ] as const) {
      const { base, calls } = fakeFetch({ "https://a.example.org/x": redirect(status, "/y"), "https://a.example.org/y": okBody() });
      await guardedFetch(base, { ...strict, resolve })("https://a.example.org/x", { method: "POST", body: "data" });
      expect([status, calls[1].init?.method, calls[1].init?.body]).toEqual([status, method, method === "POST" ? "data" : undefined]);
    }
  });

  test("redirect: manual hands the 3xx back; redirect: error throws", async () => {
    const { resolve } = resolver({ "a.example.org": PUBLIC });
    const { base, calls } = fakeFetch({ "https://a.example.org/": redirect(302, "https://elsewhere.example.org/") });
    const g = guardedFetch(base, { ...strict, resolve });
    const res = await g("https://a.example.org/", { redirect: "manual" });
    expect([res.status, res.headers.get("location")]).toEqual([302, "https://elsewhere.example.org/"]);
    await expect(g("https://a.example.org/", { redirect: "error" })).rejects.toThrow(/doesn't follow redirects/);
    expect(calls).toHaveLength(2);
  });

  test("stops after too many redirects", async () => {
    const { resolve } = resolver({ "loop.example.org": PUBLIC });
    const { base, calls } = fakeFetch({ "https://loop.example.org/": redirect(302, "/") });
    await expect(guardedFetch(base, { ...strict, resolve, maxRedirects: 3 })("https://loop.example.org/")).rejects.toThrow(/more than 3 redirects/);
    expect(calls).toHaveLength(4);
  });

  test("takes a Request or a URL", async () => {
    const { resolve } = resolver({ "a.example.org": PUBLIC });
    const { base, calls } = fakeFetch({ "https://a.example.org/r": okBody() });
    const g = guardedFetch(base, { ...strict, resolve });
    await g(new Request("https://a.example.org/r", { method: "PUT", headers: { "x-a": "1" } }));
    await g(new URL("https://a.example.org/r"));
    expect(calls.map((c) => c.init?.method ?? "GET")).toEqual(["PUT", "GET"]);
    expect(new Headers(calls[0].init?.headers).get("x-a")).toBe("1");
  });

  test("DNS errors come through as they are", async () => {
    const { resolve } = resolver({});
    const { base } = fakeFetch({});
    await expect(guardedFetch(base, { ...strict, resolve })("https://nowhere.example.org/")).rejects.toThrow("getaddrinfo ENOTFOUND nowhere.example.org");
  });
});
