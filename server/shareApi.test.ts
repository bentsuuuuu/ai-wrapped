import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compressToEncodedURIComponent } from "lz-string";
import { decodeShareData, encodeShareData } from "../src/shared/shareData";
import { LOOKS } from "../src/shared/themes.generated";
import { convertInput } from "../src/shared/wrappedInput";

// Runs the real server against a temp database. Needs the site build
// (dist-site) for page templates; `bun run build:web` makes it.

type Server = { origin: string; dataDir: string; stop: () => void };

const start = async (env: Record<string, string> = {}, bunArgs: string[] = [], dataDir = mkdtempSync(join(tmpdir(), "aiw-server-"))): Promise<Server> => {
  const port = 20_000 + Math.floor(Math.random() * 20_000);
  const proc = Bun.spawn(["bun", ...bunArgs, join(import.meta.dir, "index.ts")], {
    env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", DATA_DIR: dataDir, PUBLIC_ORIGIN: `http://127.0.0.1:${port}`, ...env },
    stdout: "ignore",
    stderr: "ignore",
  });
  const origin = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i += 1) {
    if (await fetch(`${origin}/healthz`).then((r) => r.ok).catch(() => false)) break;
    await Bun.sleep(100);
  }
  return { origin, dataDir, stop: () => { proc.kill(); rmSync(dataDir, { recursive: true, force: true }); } };
};

const wrapped = {
  aiw: 1,
  author: "ChatGPT",
  period: { year: 2026 },
  usage: { conversations: 214 },
  topics: [{ name: "Product strategy", share: 28 }],
  insights: ["<script>alert(1)</script> late-night questions"],
  archetype: { name: "The Builder-Strategist" },
};

const post = (server: Server, body: unknown) =>
  fetch(`${server.origin}/api/share`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

let server: Server;
beforeAll(async () => {
  server = await start({ RATE_LIMIT_PER_HOUR: "1000" });
});
afterAll(() => server.stop());

describe("share API", () => {
  test("only known theme ids are stored, from the input format and from an encoded payload", async () => {
    const own = { ...wrapped, usage: { conversations: 99 } };
    // Raw JSON, so nothing on this side cleans the fields first.
    const encoded = (fields: object) => ({ payload: compressToEncodedURIComponent(JSON.stringify({ ...convertInput(own).payload, ...fields })) });
    const stored = async (body: unknown) => {
      const { id } = (await (await post(server, body)).json()) as { id: string };
      return { id, data: decodeShareData(((await (await fetch(`${server.origin}/api/share/${id}`)).json()) as { payload: string }).payload)! };
    };
    const good = { theme: "bentsu", variant: "dark" };
    const bad = { theme: '"><script>alert(1)</script>', variant: "dark" };
    for (const send of [(fields: object) => ({ wrapped: { ...own, ...fields } }), encoded]) {
      expect((await stored(send(good))).data).toMatchObject(good);
      const plain = await stored(send({}));
      // Same digest as without a theme, so the same share.
      expect((await stored(send(bad))).id).toBe(plain.id);
      expect("theme" in plain.data || "variant" in plain.data).toBe(false);
    }
  });

  test("publish from the input format, read it back, delete it", async () => {
    const created = await post(server, { wrapped });
    expect(created.status).toBe(201);
    const body = (await created.json()) as { id: string; url: string; deleteToken: string; expiresAt: null };
    expect(body.url).toBe(`${server.origin}/s/${body.id}`);
    expect(body.deleteToken.length).toBeGreaterThan(20);
    expect(body.expiresAt).toBeNull();

    const read = await fetch(`${server.origin}/api/share/${body.id}`);
    expect(read.status).toBe(200);

    // The page: partial data never claims "0 tokens"; markup in text stays inert.
    const page = await (await fetch(body.url)).text();
    expect(page).toContain("2026 Wrapped · The Builder-Strategist");
    expect(page).toContain("214 conversations");
    expect(page).not.toContain("0 tokens");
    expect(page).not.toContain("<script>alert(1)</script>");
    expect(page).toContain(`/og/${body.id}.png`);

    const card = await fetch(`${server.origin}/og/${body.id}.png`);
    expect(card.status).toBe(200);
    expect(card.headers.get("content-type")).toBe("image/png");

    // Same wrapped again: same link, no second token.
    const again = (await (await post(server, { wrapped })).json()) as { id: string; existing?: boolean; deleteToken?: string };
    expect(again).toMatchObject({ id: body.id, existing: true });
    expect(again.deleteToken).toBeUndefined();

    const wrong = await fetch(`${server.origin}/api/share/${body.id}`, { method: "DELETE", headers: { "x-delete-token": "nope" } });
    expect(wrong.status).toBe(403);
    const missing = await fetch(`${server.origin}/api/share/${body.id}`, { method: "DELETE" });
    expect(missing.status).toBe(403);
    const removed = await fetch(`${server.origin}/api/share/${body.id}`, { method: "DELETE", headers: { "x-delete-token": body.deleteToken } });
    expect(removed.status).toBe(204);
    expect((await fetch(`${server.origin}/api/share/${body.id}`)).status).toBe(404);
    expect((await fetch(`${server.origin}/og/${body.id}.png`)).status).toBe(404);
  }, 30_000);

  test("expiry: the link answers until it expires, then it's gone", async () => {
    const body = (await (await post(server, { wrapped, expiresInDays: 7 })).json()) as { id: string; expiresAt: string };
    expect(Date.parse(body.expiresAt) - Date.now()).toBeGreaterThan(6.9 * 86_400_000);
    expect((await fetch(`${server.origin}/api/share/${body.id}`)).status).toBe(200);
    const db = new Database(join(server.dataDir, "shares.sqlite"));
    db.run("UPDATE shares SET expires_at = ? WHERE id = ?", [Date.now() - 1000, body.id]);
    db.close();
    expect((await fetch(`${server.origin}/api/share/${body.id}`)).status).toBe(404);
    expect((await fetch(`${server.origin}/s/${body.id}`)).status).toBe(404);
  }, 30_000);

  test("rejects bad input with reasons", async () => {
    const empty = await post(server, { wrapped: { title: "only a title" } });
    expect(empty.status).toBe(400);
    expect(((await empty.json()) as { details: string[] }).details[0]).toContain("Nothing to show");
    expect((await post(server, { wrapped, expiresInDays: 0 })).status).toBe(400);
    expect((await post(server, { wrapped, expiresInDays: 9999 })).status).toBe(400);
    expect((await post(server, { payload: "not-a-payload" })).status).toBe(400);
    expect((await post(server, "nope")).status).toBe(400);
    const notJson = await fetch(`${server.origin}/api/share`, { method: "POST", body: "{" });
    expect(notJson.status).toBe(400);
  }, 30_000);

  test("static agent files are served", async () => {
    for (const path of ["/schema.json", "/openapi.json", "/examples/chatgpt-partial.json"]) {
      const response = await fetch(`${server.origin}${path}`);
      expect(response.status).toBe(200);
      await response.json();
    }
    for (const name of ["OFL", "OFL-fredoka", "OFL-geist", "OFL-ibm-plex-sans", "OFL-zen-maru-gothic"]) {
      expect(await (await fetch(`${server.origin}/licenses/${name}.txt`)).text()).toContain("SIL OPEN FONT LICENSE");
    }
    expect((await fetch(`${server.origin}/import`)).status).toBe(200);
    expect((await fetch(`${server.origin}/wrapped.html`)).status).toBe(200);
  }, 30_000);
});

test("rate limit: too many publishes from one address get 429", async () => {
  const limited = await start({ RATE_LIMIT_PER_HOUR: "2" });
  try {
    const statuses = [];
    for (let i = 0; i < 3; i += 1) statuses.push((await post(limited, { wrapped: { ...wrapped, title: `t${i}` } })).status);
    expect(statuses).toEqual([201, 201, 429]);
  } finally {
    limited.stop();
  }
}, 30_000);

test("only traffic through Cloudflare is served", async () => {
  const direct = await fetch(`${server.origin}/healthz`.replace("/healthz", "/"), { headers: { "x-forwarded-for": "8.8.8.8" } });
  expect(direct.status).toBe(403);
  const forged = await post(server, { wrapped }).then(() =>
    fetch(`${server.origin}/api/share`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "8.8.8.8", "cf-connecting-ip": "1.2.3.4" },
      body: JSON.stringify({ wrapped }),
    }),
  );
  expect(forged.status).toBe(403);
  const viaEdge = await fetch(`${server.origin}/`, { headers: { "x-forwarded-for": "162.158.1.2", "cf-connecting-ip": "5.6.7.8" } });
  expect(viaEdge.status).toBe(200);
  // Health checks from inside the host carry no forwarding header.
  expect((await fetch(`${server.origin}/healthz`)).status).toBe(200);
}, 30_000);

describe("the look of a share page", () => {
  const themed = { ...wrapped, theme: "bentsu", variant: "dark" };
  const base = `<html style="--w-base:${LOOKS.find((look) => look.theme === "bentsu" && look.variant === "dark")!.base}"`;
  const pageOf = async (target: Server, id: string) => (await fetch(`${target.origin}/s/${id}`)).text();
  const publish = async (target: Server, body: unknown) => (await (await post(target, body)).json()) as { id: string; existing?: boolean };
  const open = (target: Server) => new Database(join(target.dataDir, "shares.sqlite"));

  test("comes from the row: views decode no payload", async () => {
    // Every decompression in this server adds a byte to the log.
    const dir = mkdtempSync(join(tmpdir(), "aiw-decode-"));
    const log = join(dir, "log");
    writeFileSync(
      join(dir, "count.ts"),
      `import lz from ${JSON.stringify(require.resolve("lz-string/libs/lz-string.min.js"))};
import { appendFileSync } from "node:fs";
const decompressFromEncodedURIComponent = (text) => (appendFileSync(${JSON.stringify(log)}, "x"), lz.decompressFromEncodedURIComponent(text));
const exports = { ...lz, decompressFromEncodedURIComponent };
Bun.plugin({ name: "count", setup: (build) => void build.onLoad({ filter: /lz-string\\.js$/ }, () => ({ loader: "object", exports })) });`,
    );
    const counted = await start({}, ["--preload", join(dir, "count.ts")]);
    const decodes = () => (existsSync(log) ? readFileSync(log).length : 0);
    try {
      const { id } = await publish(counted, { payload: encodeShareData(convertInput(themed).payload!) });
      expect(decodes()).toBe(1); // publishing: the counter works
      expect(await pageOf(counted, id)).toContain(base);
      expect((await fetch(`${counted.origin}/demo`)).status).toBe(200);
      expect(decodes()).toBe(1);
    } finally {
      counted.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  test("a returned share keeps its look, and gets one if older code stored it without", async () => {
    const { id } = await publish(server, { wrapped: themed });
    const db = open(server);
    const look = () => db.query("SELECT look FROM shares WHERE id = ?").get(id) as { look: string | null };
    try {
      expect(await publish(server, { wrapped: themed })).toMatchObject({ id, existing: true });
      expect(look()).toEqual({ look: "bentsu-dark" });
      db.run("UPDATE shares SET look = NULL WHERE id = ?", [id]);
      expect(await publish(server, { wrapped: themed })).toMatchObject({ id, existing: true });
      expect(look()).toEqual({ look: "bentsu-dark" });
      expect(await pageOf(server, id)).toContain(base);
      // Only ids from the list have an effect.
      db.run("UPDATE shares SET look = ? WHERE id = ?", ['"><script>x</script>', id]);
      const page = await pageOf(server, id);
      expect(page).not.toContain("<script>x</script>");
      expect(page).not.toContain("--w-base:");
      const classic = await publish(server, { wrapped: { ...wrapped, title: "Classic" } });
      expect(db.query("SELECT look FROM shares WHERE id = ?").get(classic.id)).toEqual({ look: null });
      expect(await pageOf(server, classic.id)).not.toContain("--w-base:");
    } finally {
      db.close();
    }
  }, 30_000);

  test("a database from before the column opens, and the older statements still work on it", async () => {
    // Schema and statements of the release before themes.
    const dataDir = mkdtempSync(join(tmpdir(), "aiw-old-"));
    const insert =
      "INSERT INTO shares (id, digest, payload, image, title, description, created_at, delete_hash, expires_at) VALUES ($id, $digest, $payload, $image, $title, $description, $created, $deleteHash, $expires)";
    const select = "SELECT payload, title, description, image IS NOT NULL AS has_image FROM shares WHERE id = $id";
    const row = (id: string) => ({ id, digest: id, payload: encodeShareData(convertInput(wrapped).payload!), image: null, title: `Title ${id}`, description: "", created: 1, deleteHash: "", expires: null });
    const old = new Database(join(dataDir, "shares.sqlite"), { create: true, strict: true });
    old.run("PRAGMA journal_mode = WAL");
    old.run(
      "CREATE TABLE shares (id TEXT PRIMARY KEY, digest TEXT NOT NULL UNIQUE, payload TEXT NOT NULL, image BLOB, title TEXT NOT NULL, description TEXT NOT NULL, created_at INTEGER NOT NULL, views INTEGER NOT NULL DEFAULT 0, card BLOB, delete_hash TEXT, expires_at INTEGER)",
    );
    old.prepare(insert).run(row("before"));
    old.close();

    const upgraded = await start({}, [], dataDir);
    try {
      const page = await pageOf(upgraded, "before");
      expect(page).toContain("Title before");
      expect(page).not.toContain("--w-base:");
      const { id } = await publish(upgraded, { wrapped: themed });
      expect(await pageOf(upgraded, id)).toContain(base);

      const db = new Database(join(dataDir, "shares.sqlite"), { strict: true });
      expect(db.query("SELECT look FROM shares WHERE id = 'before'").get()).toEqual({ look: null });
      db.prepare(insert).run(row("after"));
      expect(db.query(select).get({ id: "after" })).toMatchObject({ title: "Title after", has_image: 0 });
      expect(db.query(select).get({ id })).toBeTruthy();
      db.close();
      expect(await pageOf(upgraded, "after")).toContain("Title after");
    } finally {
      upgraded.stop();
    }
  }, 30_000);
});
