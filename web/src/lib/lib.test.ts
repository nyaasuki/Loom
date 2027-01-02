import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { errorMessage, stream, translate } from "./api.ts";
import { csv } from "./csv.ts";
import { daysIn, lastDays, money, perMillion } from "./format.ts";
import { deviceName } from "./device.ts";
import {
  automaticChoice,
  covers,
  landing,
  lanesOf,
  move,
  tagFor,
  tagOrder,
  withLane,
  without,
  words,
} from "./groups.ts";
import { generatePassword, isStrongPassword } from "./password.ts";
import type { Channel, Group } from "./data.ts";
import { inTurn, shadowOf, workingChannels } from "./serving.ts";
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

test("a tag orders its own groups and leaves the others in the general order", () => {
  const groups = [
    { id: "a", tags: ["claude", "gpt"] },
    { id: "b", tags: ["claude"] },
    { id: "c", tags: ["claude", "gpt"] },
    { id: "d", tags: ["gpt"] },
  ];
  const choice = { groups: ["a", "b", "c"], tags: { claude: ["c", "gone"] } };
  assert.deepEqual(tagOrder(choice, "claude", groups), ["c", "a", "b"]);
  assert.deepEqual(tagOrder(choice, "gpt", groups), ["a", "c"]);
  assert.deepEqual(without({ groups: ["a", "c"], tags: { claude: ["c"], gpt: ["c", "a"] } }, "c"), {
    groups: ["a"],
    tags: { gpt: ["a"] },
  });
});

test("a key has one line for each tag of its groups and one for other models", () => {
  const groups = [
    { id: "a", tags: ["claude"], automatic: true },
    { id: "b", tags: ["claude"], automatic: false },
    { id: "c", tags: ["gpt"], automatic: true },
  ];
  assert.deepEqual(lanesOf(automaticChoice(groups), groups), [
    { tag: "claude", ids: ["a"] },
    { tag: "gpt", ids: ["c"] },
    { tag: null, ids: ["a", "c"] },
  ]);
  const choice = { groups: ["a", "b", "c"], tags: { claude: ["b"] } };
  assert.deepEqual(lanesOf(choice, groups), [
    { tag: "claude", ids: ["b", "a"] },
    { tag: "gpt", ids: ["c"] },
    { tag: null, ids: ["a", "b", "c"] },
  ]);
  assert.deepEqual(withLane(choice, { tag: null, ids: ["c", "a"] }), { groups: ["c", "a"], tags: {} });
  assert.deepEqual(withLane(choice, { tag: "claude", ids: ["a", "b"] }), {
    groups: ["a", "b", "c"],
    tags: { claude: ["a", "b"] },
  });
  assert.deepEqual(
    withLane(automaticChoice(groups), { tag: "claude", ids: ["a"] }),
    { groups: ["a", "c"], tags: { claude: ["a"] } },
    "ordering one tag keeps the groups of the others",
  );
  const tags = [
    { name: "claude", keywords: ["claude", "opus"] },
    { name: "gpt", keywords: ["gpt"] },
  ];
  const lanes = lanesOf(choice, groups);
  assert.equal(tagFor("Opus-5", choice, lanes, tags), "claude");
  assert.equal(tagFor("llama-5", choice, lanes, tags), null);
  assert.equal(tagFor("gpt-opus", choice, lanes, tags.toReversed()), "claude", "a tag with its own order comes first");
  assert.deepEqual(lanesOf({ groups: ["a"], tags: {} }, groups)[1], { tag: "gpt", ids: [] }, "an unused tag is shown");
  const off = [...groups, { id: "d", tags: ["glm"], automatic: true, enabled: false }];
  assert.deepEqual(lanesOf(automaticChoice(off), off), lanesOf(automaticChoice(groups), groups));
  assert.ok(covers(["claude"], "Claude-Opus-5"));
  assert.ok(!covers(["claude"], "gpt-5"));
});

test("a channel in two groups counts for the first one", () => {
  const model = (blocked: boolean) => ({ name: "gpt-5", blocked });
  const channel = (id: string, priority: number, models = [model(false)], enabled = true) =>
    ({ id, enabled, models, rules: { priority, weight: 100 } }) as unknown as Channel;
  const group = (id: string, channels: string[], automatic = true) =>
    ({ id, channels, automatic, enabled: true }) as unknown as Group;
  const [a, b, empty, off] = [channel("a", 2), channel("b", 1), channel("c", 1, []), channel("d", 1, undefined, false)];
  const channels = [a, b, empty, off];
  const groups = [group("first", ["a"]), group("second", ["a", "c", "d"]), group("third", ["a", "b"])];
  assert.deepEqual(workingChannels(groups[1]!, channels), [a]);
  assert.equal(shadowOf(groups[1]!, groups, channels)?.id, "first");
  assert.equal(shadowOf(groups[2]!, groups, channels), null, "the third has a channel of its own");
  const order = (items: readonly Group[]) => inTurn([b, a], items).map(({ channel, step }) => [channel.id, step]);
  assert.deepEqual(
    order(groups),
    [
      ["a", 0],
      ["b", 1],
    ],
    "the group comes before the channel's priority",
  );
  assert.deepEqual(order([group("x", ["a", "b"])]), [
    ["b", 0],
    ["a", 1],
  ]);
  assert.deepEqual(order([group("x", ["a"]), group("y", ["b"], false)]), [["a", 0]]);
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
