import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { errorMessage, stream, translate } from "./api.ts";
import { csv } from "./csv.ts";
import { daysIn, lastDays, money, perMillion } from "./format.ts";
import { deviceName } from "./device.ts";
import { landing, lanesOf, move, withLane, words } from "./groups.ts";
import { generatePassword, isStrongPassword } from "./password.ts";
import { parseSession } from "./session.ts";

const sessionFor = (claims: object) => `header.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.signature`;
const claims = { key: "<API_KEY>", user_id: "u", user_email: "a@example.com", user_role: "internal_user", exp: 2_000 };

test("money keeps small amounts visible", () => {
  assert.equal(money(0), "$0.00");
  assert.equal(money(1234.5), "$1,234.50");
  assert.equal(money(0.00022), "$0.00022");
  assert.equal(money(-4.9), "-$4.90");
  assert.equal(money(null), "不限");
});

test("prices are shown per million tokens", () => {
  assert.equal(perMillion(2.5e-6), "$2.5");
  assert.equal(perMillion(null), "未定价");
});

test("a range covers today and every day before it", () => {
  const days = daysIn(lastDays(7, new Date(2027, 0, 3, 9)));
  assert.equal(days.length, 7);
  assert.equal(days[0], "2026-12-28");
  assert.equal(days.at(-1), "2027-01-03");
});

test("sessions are read from the login token and expire", () => {
  const session = parseSession(sessionFor(claims), 1_000_000);
  assert.equal(session?.userId, "u");
  assert.equal(session?.isAdmin, false);
  assert.equal(parseSession(sessionFor(claims), 2_000_000), null);
  assert.equal(parseSession("garbage"), null);
});

test("server errors are unwrapped from every shape", () => {
  assert.equal(errorMessage({ error: { message: "{'error': 'No access'}" } }), "No access");
  assert.equal(errorMessage({ detail: { error: "Gone" } }), "Gone");
  assert.equal(errorMessage({ detail: [{ msg: "too long" }, { msg: "required" }] }), "too long；required");
  assert.equal(errorMessage("plain"), "plain");
  assert.equal(translate("unknown words"), "unknown words");
});

test("generated passwords satisfy the policy", () => {
  for (let index = 0; index < 50; index++) assert(isStrongPassword(generatePassword()));
  assert(!isStrongPassword("short1!A"));
});

test("exported text is quoted and cannot run as a formula", () => {
  assert.equal(
    csv([
      ["a,b", 'say "hi"'],
      ["=1+1", -2],
    ]),
    '"a,b","say ""hi"""\r\n\'=1+1,-2',
  );
});

test("a stream survives events split across packets and reports a late failure", async (context) => {
  const encoder = new TextEncoder();
  const packets = [
    'data: {"n":1}\r\n\r\nda',
    'ta: {"n":2}\n\n: keep-alive\n\n',
    'data: {"error":{"message":"lost"}}\n\n',
  ];
  const body = new ReadableStream({
    start(controller) {
      for (const packet of packets) controller.enqueue(encoder.encode(packet));
      controller.close();
    },
  });
  Object.assign(globalThis, { document: { cookie: "" } });
  context.mock.method(globalThis, "fetch", async () => new Response(body));
  const seen: number[] = [];
  await assert.rejects(async () => {
    for await (const { n } of stream("/", z.object({ n: z.number() }), {})) seen.push(n);
  }, /lost/);
  assert.deepEqual(seen, [1, 2]);
});

test("every tag has a line of its own, and follows the administrator until it is changed", () => {
  const tags = [{ name: "claude" }, { name: "gpt" }, { name: "qwen" }];
  const groups = [
    { id: "a", tags: ["claude"], automatic: true },
    { id: "b", tags: ["claude", "gpt"], automatic: true },
    { id: "c", tags: ["gpt"], automatic: false },
  ];
  assert.deepEqual(lanesOf(null, groups, tags), [
    { tag: "claude", ids: ["a", "b"], own: false },
    { tag: "gpt", ids: ["b"], own: false },
  ]);
  const choice = { groups: null, tags: { gpt: ["c", "b", "gone"] } };
  assert.deepEqual(lanesOf(choice, groups, tags), [
    { tag: "claude", ids: ["a", "b"], own: false },
    { tag: "gpt", ids: ["c", "b", "gone"], own: true },
  ]);
  assert.deepEqual(withLane(choice, lanesOf(choice, groups, tags), "claude", ["b"]), {
    groups: null,
    tags: { gpt: ["c", "b", "gone"], claude: ["b"] },
  });
  assert.equal(withLane(choice, lanesOf(choice, groups, tags), "gpt", null), null);
});

test("a key with one order for everything keeps it for the tags that are not changed", () => {
  const tags = [{ name: "claude" }, { name: "gpt" }];
  const groups = [
    { id: "a", tags: ["claude", "gpt"], automatic: true },
    { id: "b", tags: ["claude", "gpt"], automatic: true },
  ];
  const old = { groups: ["b", "a"], tags: {} };
  const lanes = lanesOf(old, groups, tags);
  assert.deepEqual(lanes, [
    { tag: "claude", ids: ["b", "a"], own: true },
    { tag: "gpt", ids: ["b", "a"], own: true },
  ]);
  assert.deepEqual(withLane(old, lanes, "gpt", ["a"]), { groups: null, tags: { claude: ["b", "a"], gpt: ["a"] } });
});

test("a tag that came after a key's own order follows the administrator", () => {
  const tags = [{ name: "deepseek" }, { name: "gpt" }];
  const groups = [
    { id: "a", tags: ["deepseek"], automatic: true },
    { id: "b", tags: ["deepseek"], automatic: true },
    { id: "c", tags: ["gpt"], automatic: true },
  ];
  const old = { groups: ["b", "a"], tags: {} };
  const lanes = lanesOf(old, groups, tags);
  assert.deepEqual(lanes[1], { tag: "gpt", ids: ["c"], own: false });
  assert.deepEqual(withLane(old, lanes, "deepseek", ["a"]), { groups: null, tags: { deepseek: ["a"] } });
});

test("devices are named by browser and system", () => {
  assert.equal(
    deviceName("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36 Edg/140.0"),
    "Windows 电脑上的 Edge",
  );
  assert.equal(
    deviceName("Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605 Version/19.0 Safari/604.1"),
    "iPhone 上的 Safari",
  );
  assert.equal(deviceName("curl/8.0"), "curl/8.0");
});

test("moving and splitting lists", () => {
  assert.deepEqual(move(["a", "b", "c"], 2, 0), ["c", "a", "b"]);
  assert.deepEqual(move(["a", "b"], 0, -1), ["a", "b"]);
  assert.deepEqual(words("claude， gpt、gpt,, 便宜 "), ["claude", "gpt", "便宜"]);
});

test("a dragged row lands past the rows it is halfway over", () => {
  const rows = [
    { top: 0, height: 100 },
    { top: 100, height: 60 },
    { top: 160, height: 100 },
  ];
  assert.equal(landing(rows, 0, 0), 0);
  assert.equal(landing(rows, 0, 29), 0);
  assert.equal(landing(rows, 0, 31), 1);
  assert.equal(landing(rows, 0, 160), 2);
  assert.equal(landing(rows, 2, -29), 2);
  assert.equal(landing(rows, 2, -31), 1);
  assert.equal(landing(rows, 2, -160), 0);
});

test("failures keep the groups they name", () => {
  const message = "Too many requests right now. Try again shortly. Groups: 低价 (500), 稳定 (not tried)";
  assert.equal(translate(message), "现在请求太多，请稍后再试。分组情况：低价 (500)，稳定（未尝试）");
  assert.equal(translate("The model took too long to answer."), "模型回答超时。");
});
