// Just enough of a Gitea server for one open pull request. A review post can be made to hang, to be cut off half way.
export function fakeGitea() {
  const posts: unknown[] = [];
  let hang = false;
  let onPost = () => {};
  const diff = `diff --git a/src/pay.ts b/src/pay.ts\nindex 1111111..2222222 100644\n--- a/src/pay.ts\n+++ b/src/pay.ts\n@@ -1,3 +1,4 @@\n export function pay(cents: number) {\n-  return cents;\n+  const fee = cents * 0.3;\n+  return cents * 2 + fee;\n }\n`;
  const server: ReturnType<typeof Bun.serve> = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    async fetch(req): Promise<Response> {
      const p = new URL(req.url).pathname.replace(/^\/api\/v1/, "");
      const repo = { full_name: "acme/shop", name: "shop", owner: { login: "acme" }, default_branch: "main", private: true, permissions: { pull: true, push: true } };
      const side = (ref: string, sha: string) => ({ label: ref, ref, sha, repo });
      if (p === "/user") return Response.json({ id: 1, login: "corev-bot", email: "bot@example.com" });
      if (p === "/version") return Response.json({ version: "1.22.0" });
      if (p === "/repos/acme/shop") return Response.json(repo);
      if (p === "/repos/acme/shop/pulls/1") return Response.json({ id: 1, number: 1, state: "open", title: "Add a fee", body: "", html_url: `http://127.0.0.1:${server.port}/acme/shop/pulls/1`, user: { login: "ann" }, base: side("main", "a".repeat(40)), head: side("fee", "b".repeat(40)), merge_base: "a".repeat(40) });
      if (p === "/repos/acme/shop/pulls/1.diff") return new Response(diff);
      if (p === "/repos/acme/shop/pulls/1/files") return Response.json([{ filename: "src/pay.ts", status: "changed", additions: 2, deletions: 1 }]);
      if (p === "/repos/acme/shop/pulls/1/reviews" && req.method === "POST") {
        posts.push(await req.json());
        onPost();
        if (hang) await new Promise(() => {});
        return Response.json({ id: posts.length, html_url: `http://127.0.0.1:${server.port}/acme/shop/pulls/1#review-${posts.length}`, comments_count: 0 });
      }
      if (/\/(reviews|comments|commits|statuses|labels)/.test(p)) return Response.json([]);
      return Response.json({ message: "not found" }, { status: 404 });
    },
  });
  return {
    host: `127.0.0.1:${server.port}`,
    ref: `https://127.0.0.1:${server.port}/acme/shop/pulls/1`,
    posts,
    hang: (on: boolean) => (hang = on),
    posted: () => new Promise<void>((r) => (onPost = r)),
    stop: () => server.stop(true),
  };
}
