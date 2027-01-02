import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { errorMessage, stream, translate } from "./api.ts";
import { csv } from "./csv.ts";
import { daysIn, lastDays, money, perMillion } from "./format.ts";
import { deviceName } from "./device.ts";
import { covers, landing, lanesOf, move, standings, withLane, words } from "./groups.ts";
import type { Channel, Group } from "./data.ts";
import { faultOf, inTurn, shadowOf, workingChannels } from "./serving.ts";
import { offPeakToday } from "./off-peak.ts";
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

test("a group is a backup only with a source of its own", () => {
  const groups = [
    { id: "a", sources: { gpt: [0] } },
    { id: "b", sources: { gpt: [0] } },
    { id: "c", sources: { gpt: [0, 1] } },
    { id: "d", sources: { gpt: [] } },
  ];
  assert.deepEqual(standings(["a", "b", "c", "d", "gone"], "gpt", groups), ["works", "same", "works", "idle", "idle"]);
  assert.deepEqual(standings(["c", "a"], "gpt", groups), ["works", "same"]);
});

test("words of a tag match as on the server", () => {
  assert.ok(covers(["claude"], "Claude-Opus-5"));
  assert.ok(covers(["O3"], "openai/o3-mini"));
  assert.ok(!covers(["o3"], "max-pro3"));
  assert.ok(!covers(["claude"], "gpt-5"));
});

test("a channel in two groups counts for the first one", () => {
  const channel = (id: string, models = [{ name: "gpt-5", blocked: false }], enabled = true) =>
    ({ id, enabled, models }) as unknown as Channel;
  const group = (id: string, channels: string[], together: string[] = [], automatic = true) =>
    ({ id, channels, together, automatic, enabled: true }) as unknown as Group;
  const [a, b, empty, off] = [channel("a"), channel("b"), channel("c", []), channel("d", undefined, false)];
  const channels = [a, b, empty, off];
  const groups = [group("first", ["a"]), group("second", ["a", "c", "d"]), group("third", ["b", "a"])];
  assert.deepEqual(workingChannels(groups[1]!, channels), [a]);
  assert.equal(shadowOf(groups[1]!, groups, channels)?.id, "first");
  assert.equal(shadowOf(groups[2]!, groups, channels), null, "the third has a channel of its own");
  const order = (items: readonly Group[]) => inTurn([b, a], items).map(({ channel, step }) => [channel.id, step]);
  const list = (...steps: [string, number][]) => steps;
  assert.deepEqual(order(groups), list(["a", 0], ["b", 1]), "the group comes before the order in a later one");
  assert.deepEqual(order([group("x", ["b", "a"])]), list(["b", 0], ["a", 1]));
  assert.deepEqual(order([group("x", ["b", "a"], ["a"])]), list(["b", 0], ["a", 0]));
  assert.deepEqual(order([group("x", ["a"]), group("y", ["b"], [], false)]), list(["a", 0]));
  assert.equal(faultOf(empty, groups), "没有模型");
  assert.equal(faultOf(b, [groups[0]!]), "没有加入分组");
  assert.equal(faultOf(a, groups), null);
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

test("cheaper hours are told in the reader's own time", () => {
  // DeepSeek's: all weekend, and on workdays from 0 to 1, 4 to 6 and 10 to 24.
  const hours = Array.from({ length: 168 }, (_, hour) => hour).filter(
    (hour) => hour >= 120 || [0, 4, 5].includes(hour % 24) || hour % 24 >= 10,
  );
  const zone = process.env.TZ;
  try {
    process.env.TZ = "Asia/Shanghai";
    assert.equal(offPeakToday(hours, new Date(2024, 0, 2)), "00:00 到 09:00，12:00 到 14:00，18:00 到 24:00");
    assert.equal(offPeakToday(hours, new Date(2024, 0, 7)), "全天");
    assert.equal(offPeakToday([], new Date(2024, 0, 2)), "");
    process.env.TZ = "Asia/Kolkata";
    assert.equal(offPeakToday([0], new Date(2024, 0, 1)), "05:30 到 06:30");
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});
