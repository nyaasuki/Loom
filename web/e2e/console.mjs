/**
 * Walks both consoles against a running proxy: a new user is created, credited, signs in, makes a key, spends,
 * tries the chat page, runs out of balance and is refused. An administrator edits the user, the key and a model, marks
 * prices up, sets a backup model, sells one model through two groups, and runs a team. Run it after every LiteLLM
 * upgrade.
 *
 *   LOOM_URL=http://localhost:4000 LOOM_ADMIN_USER=... LOOM_ADMIN_PASSWORD=... LOOM_TEST_MODEL=... npm run test:browser
 *
 * LOOM_TEST_MODEL must have a price. Point it at a mocked model to avoid provider charges.
 * Set LOOM_SCREENSHOTS to a directory to keep a picture of every page, and LOOM_TEST_PARTS to a few of the parts at the
 * end of this file, such as "groups,team", to run only those.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium } from "playwright";

const url = process.env.LOOM_URL ?? "http://localhost:4000";
const adminUser = process.env.LOOM_ADMIN_USER ?? "admin";
const adminPassword = process.env.LOOM_ADMIN_PASSWORD;
const model = process.env.LOOM_TEST_MODEL;
const shots = process.env.LOOM_SCREENSHOTS;
assert(adminPassword && model, "Set LOOM_ADMIN_PASSWORD and LOOM_TEST_MODEL");

const stamp = Date.now();
const email = `loom-e2e-${stamp}@example.com`;
/** The user's name from the moment an administrator gives them one. */
const person = `测试用户 ${stamp}`;
const ownPassword = `Own-${crypto.randomUUID()}`;
const alias = `loom-e2e-${stamp}`;
const problems = [];
let expectedFailure = false;

const browser = await chromium.launch();

/** Most of the walk runs without motion, which is quicker. One visitor sees it all move. */
async function openPage(options = {}) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 860 },
    deviceScaleFactor: shots ? 2 : 1,
    locale: "zh-CN",
    reducedMotion: "reduce",
    ...options,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
  page.on("response", (response) => {
    if (response.status() >= 400 && !expectedFailure) problems.push(`${response.status()} ${response.url()}`);
  });
  return page;
}

const snap = async (page, name) => {
  if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
};

async function visit(page, name, path) {
  await page.goto(`${url}/loom${path}`);
  await page.getByRole("heading", { level: 1 }).first().waitFor();
  // Live pages keep asking for new requests, so the network may never fall silent.
  await page.waitForLoadState("networkidle", { timeout: 1_000 }).catch(() => {});
  assert.equal(await page.getByText("加载失败").count(), 0, `${path} failed to load`);
  await snap(page, name);
}

async function signIn(page, user, password) {
  await page.goto(`${url}/loom/login`);
  await page.getByLabel("邮箱或管理员用户名").fill(user);
  await page.getByLabel("密码", { exact: true }).fill(password);
  await page.getByRole("button", { name: "登录" }).click();
}

const chat = (key, name = model) =>
  fetch(`${url}/v1/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({ model: name, messages: [{ role: "user", content: "ping" }] }),
  });

/** Calls LiteLLM as the signed-in person, for what the pages leave out, such as mocked answers. */
const call = (page, method, path, body) =>
  page.evaluate(
    async ([method, path, body]) => {
      const token = document.cookie.match(/token=([^;]+)/)[1];
      const { key } = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
      const headers = { "Content-Type": "application/json", Authorization: `Bearer ${key}` };
      return (await fetch(path, { method, headers, body: body && JSON.stringify(body) })).json();
    },
    [method, path, body],
  );

const item = (page, name) => page.getByRole("listitem", { name, exact: typeof name === "string" });
const sheet = (page) => page.getByRole("dialog");
const part = (page, name) => page.getByRole("radio", { name, exact: true });
const gone = (locator) => locator.waitFor({ state: "detached" });

/** Opens a sheet with a button, and returns it. */
async function open(page, button) {
  await page
    .getByRole("button", { name: button, exact: typeof button === "string" })
    .first()
    .click();
  await sheet(page).waitFor();
  return sheet(page);
}

async function save(page) {
  await sheet(page).locator("button[type=submit]").click();
  await gone(sheet(page));
}

async function close(page) {
  await sheet(page).getByRole("button", { name: "关闭", exact: true }).first().click();
  await gone(sheet(page));
}

/** Deleting asks once more in the same row. */
async function confirm(page, action, answer = "删除") {
  await sheet(page).getByRole("button", { name: action, exact: true }).click();
  await sheet(page).getByRole("button", { name: answer, exact: true }).click();
  await gone(sheet(page));
}

async function pick(page, scope, label, option) {
  await scope.getByRole("combobox", { name: label, exact: true }).click();
  await page
    .getByRole("option", { name: option, exact: typeof option === "string" })
    .first()
    .click();
  await gone(page.getByRole("listbox"));
}

/** Types an amount instead of sliding to it. */
async function enterAmount(scope, label, amount) {
  await scope.getByRole("button", { name: /输入数字$/ }).click();
  await scope.getByLabel(`${label}，美元`).fill(amount);
}

async function findUser(page, search) {
  await visit(page, "admin-users", "/admin/users");
  await page.getByRole("searchbox", { name: "搜索用户" }).fill(search);
}

const manage = (page, name) => open(page, `管理 ${name}`);

async function deleteUser(page, search, name) {
  await findUser(page, search);
  await manage(page, name);
  await confirm(page, "删除用户");
  await page.getByText("没有符合条件的用户。").waitFor();
}

async function takeBalance(page, name, amount) {
  const dialog = await manage(page, name);
  await part(page, "余额").click();
  await dialog.getByLabel("扣减余额").fill(amount);
  await dialog.locator("button[type=submit]").click();
}

/** Makes a key and returns it. Its line opens afterwards. */
async function makeKey(page, name, button = "新建密钥") {
  const dialog = await open(page, button);
  await dialog.getByLabel("名称", { exact: true }).fill(name);
  await dialog.locator("button[type=submit]").click();
  await dialog.getByText("完整的密钥只显示这一次").waitFor();
  const key = await dialog.locator("code").first().innerText();
  await dialog.getByRole("button", { name: "设置线路" }).click();
  await page.waitForURL(/\/keys\/[0-9a-f]+$/);
  return key;
}

async function ask(page, text) {
  await page.getByLabel("消息").fill(text);
  await page.getByLabel("消息").press("Enter");
}

const answers = (page) => page.getByRole("log").getByText(/输出 [\d,]+ tokens/);

/** LiteLLM writes its request log in batches, so a request shows up after a few seconds. */
async function waitForRequest(page, name, path, found) {
  for (let attempt = 0; attempt < 10 && !(await found.first().isVisible()); attempt++) {
    await page.waitForTimeout(attempt && 3_000);
    await visit(page, name, path);
  }
  await found.first().click();
}

async function changeModel(page) {
  const name = `loom-e2e-model-${Date.now()}`;
  const row = item(page, name);
  await visit(page, "admin-models", "/admin/models");
  const add = await open(page, "添加模型");
  await add.getByLabel("名称（调用时使用）").fill(name);
  await add.getByLabel("供应商模型").fill("openai/gpt-4o");
  await add.getByLabel("供应商密钥").fill("not-a-real-key");
  await add.getByLabel("接口地址（可选）").fill("http://127.0.0.1:9/v1");
  await save(page);
  await row.waitFor();

  await open(page, `设置 ${name}`);
  await part(page, "单独定价").click();
  await sheet(page).getByLabel("输入，每百万").fill("7");
  await sheet(page).getByLabel("输出，每百万").fill("9");
  await save(page);
  await row.getByText("单独定价").waitFor();
  await row.getByText("输入 $7").waitFor();
  await open(page, `设置 ${name}`);
  await part(page, "跟随价格同步").click();
  await save(page);
  await row.getByText("跟随同步").waitFor();

  const working = page.getByRole("switch", { name: `启用 ${name}` });
  for (const on of [false, true]) {
    await working.click();
    await page.locator(`[role=switch][aria-label="启用 ${name}"][aria-checked="${on}"]:not(:disabled)`).waitFor();
  }

  await page.getByRole("button", { name: `测试 ${name}` }).click();
  await row
    .getByRole("status")
    .filter({ hasText: /失败|连不上|没通过/ })
    .waitFor({ timeout: 60_000 });
  await open(page, `设置 ${name}`);
  await confirm(page, "删除模型");
  await gone(row);
}

/** Marks prices up for everyone, and checks that a user sees the price they pay. */
async function markUp(admin, user) {
  const price = async () => {
    await visit(user, "user-models", "/models");
    const text = await item(user, model).innerText();
    return Number(/输出 \$([\d.,]+)/.exec(text)[1].replaceAll(",", ""));
  };
  const before = await price();
  await visit(admin, "admin-markup-before", "/admin/markup");
  const percent = admin.getByLabel("默认加价，百分比");
  const earlier = await percent.inputValue();
  const setDefault = async (value) => {
    await percent.fill(value);
    const bar = admin.getByRole("region", { name: "还没保存的改动" });
    await bar.getByRole("button", { name: "保存" }).click();
    await gone(bar);
  };
  await setDefault("100");
  await snap(admin, "admin-markup");
  await visit(admin, "admin-models-marked", "/admin/models");
  if (earlier === "0") assert.equal(await price(), before * 2, "users see the marked-up price");
  await visit(admin, "admin-markup", "/admin/markup");
  await setDefault("-50");
  await snap(admin, "admin-markup-lower");
  if (earlier === "0") assert.equal(await price(), before / 2, "users see the lowered price");
  await setDefault(earlier);
}

/** Two channels serve one model. The cheaper group fails, so the dearer one answers and sets the price. */
async function useGroups(admin, user) {
  const stamp = Date.now();
  const name = `loom-e2e-claude-${stamp}`;
  const [tag, other] = [`claude-${stamp}`, `gpt-${stamp}`];
  const [cheap, dear, closed] = [`低价 ${stamp}`, `稳定 ${stamp}`, `内部 ${stamp}`];
  const channels = [
    [`秘密甲 ${stamp}`, "litellm.InternalServerError"],
    [`秘密乙 ${stamp}`, "pong"],
  ];
  await findUser(admin, email);
  await manage(admin, person);
  await part(admin, "限制").click();
  await part(admin, "全部模型").click();
  await save(admin);

  await visit(admin, "admin-channels-before", "/admin/channels");
  for (const [channel, answer] of channels) {
    const dialog = await open(admin, "添加渠道");
    await dialog.getByLabel("名称（仅管理员可见）").fill(channel);
    await dialog.getByRole("group", { name: "图标" }).getByRole("radio").last().click();
    await dialog.getByLabel("上传图片").setInputFiles({
      name: "icon.png",
      mimeType: "image/png",
      buffer: await admin.screenshot({ clip: { x: 0, y: 0, width: 200, height: 120 } }),
    });
    await dialog.getByText("已转成点阵").waitFor();
    await dialog.getByLabel("供应商密钥").fill("not-a-real-key");
    await snap(admin, "admin-add-channel");
    await dialog.locator("button[type=submit]").click();
    // Its models follow in the same place.
    const lines = dialog.getByLabel("手动添加（每行一个）");
    await lines.or(item(admin, channel)).first().waitFor();
    if (!(await lines.isVisible())) await open(admin, `${channel} 的模型`);
    await lines.fill(`${name} = gpt-4o`);
    await dialog.locator("button[type=submit]").click();
    await item(admin, name).waitFor();
    await snap(admin, "admin-channel-models");
    await close(admin);
    const { items } = await call(admin, "GET", "/loom/api/admin/channels");
    const { id } = items.find((entry) => entry.name === channel).models[0];
    await call(admin, "PATCH", `/model/${id}/update`, { litellm_params: { mock_response: answer } });
  }

  await visit(admin, "admin-groups-before", "/admin/groups");
  for (const [group, ratio, channel, selectable, brand] of [
    [cheap, "0.5", channels[0][0], true, "OpenAI"],
    [dear, "3", channels[1][0], true, "AWS Bedrock"],
    [closed, "1", channels[1][0], false, "Azure"],
  ]) {
    const dialog = await open(admin, "新建分组");
    await dialog.getByLabel("名称（用户可见）").fill(group);
    await dialog.getByLabel("搜索图标").fill(brand);
    await dialog.getByRole("button", { name: brand, exact: true }).click();
    await dialog.getByLabel("价格倍率，数字").fill(ratio);
    for (const text of [tag, other]) {
      const known = dialog.getByRole("group", { name: "标签" }).getByRole("button", { name: text, exact: true });
      if (await known.isVisible()) await known.click();
      else {
        await dialog.getByLabel("新标签，按回车加上").fill(text);
        await dialog.getByLabel("新标签，按回车加上").press("Enter");
      }
    }
    await dialog.getByRole("button", { name: channel, exact: true }).click();
    if (!selectable) await dialog.getByRole("switch", { name: "允许用户选择" }).click();
    await snap(admin, "admin-add-group");
    await save(admin);
    await item(admin, group).waitFor();
  }
  // An administrator drags the last group up, and moves it back with the keyboard.
  const shown = () =>
    admin
      .getByRole("region", { name: "分组的顺序" })
      .getByRole("listitem")
      .evaluateAll((rows) => rows.map((row) => row.getAttribute("aria-label")));
  const stored = async () => (await call(admin, "GET", "/loom/api/admin/groups")).items.map((entry) => entry.name);
  const sorted = (request) => request.url().endsWith("/admin/groups/order") && request.ok();
  const before = await stored();
  assert.deepEqual(await shown(), before);
  const grip = item(admin, closed).getByRole("button", { name: /换顺序/ });
  await grip.scrollIntoViewIfNeeded();
  const from = await grip.boundingBox();
  const over = await item(admin, before.at(-2)).boundingBox();
  const middle = [from.x + from.width / 2, from.y + from.height / 2];
  await admin.mouse.move(...middle);
  await admin.mouse.down();
  await admin.mouse.move(middle[0], over.y + over.height / 4, { steps: 8 });
  await snap(admin, "admin-groups-dragging");
  const dragged = [...before.slice(0, -2), closed, before.at(-2)];
  await Promise.all([admin.waitForResponse(sorted), admin.mouse.up()]);
  assert.deepEqual(await shown(), dragged);
  assert.deepEqual(await stored(), dragged, "the new order is stored");
  await Promise.all([admin.waitForResponse(sorted), grip.press("ArrowDown")]);
  assert.deepEqual(await shown(), before);
  assert.deepEqual(await stored(), before);

  await admin.getByLabel(`${tag} 的关键词`).fill("claude");
  await admin.getByLabel(`${tag} 的关键词`).press("Enter");
  await admin.getByRole("button", { name: `删除标签 ${tag}` }).waitFor();

  await visit(user, "user-keys-before-groups", "/keys");
  const groupKey = `${alias}-groups`;
  const key = await makeKey(user, groupKey);
  const line = user.locator("[data-slot=stage] li");
  assert.equal(await user.getByText(closed).count(), 0, "a closed group is not offered");
  // Neither group is automatic, and each of their tags still has a place of its own that says so.
  for (const text of [tag, other]) {
    await part(user, text).click();
    await user.getByText(`${text} 请求没有可用分组。`).waitFor();
  }
  await part(user, "其他模型").click();
  for (const group of [cheap, dear]) {
    if (!(await line.filter({ hasText: group }).isVisible()))
      await user.getByRole("button", { name: new RegExp(group) }).click();
    await line.filter({ hasText: group }).waitFor();
  }
  await part(user, "自己排").click();
  await part(user, "默认顺序").click();
  const stops = await line.locator("b").allInnerTexts();
  for (const extra of stops.filter((text) => text !== cheap && text !== dear)) {
    const node = line.filter({ hasText: extra });
    await node.focus();
    await node.press("Delete");
    await gone(node);
  }
  assert.deepEqual((await line.locator("b").allInnerTexts()).toSorted(), [cheap, dear].toSorted());
  await user.waitForLoadState("networkidle", { timeout: 1_000 }).catch(() => {});
  if ((await line.first().locator("b").innerText()) !== cheap) await line.filter({ hasText: cheap }).press("ArrowLeft");
  await line.filter({ hasText: cheap }).filter({ hasText: "主用" }).waitFor();
  await user.waitForTimeout(1_000);
  await snap(user, "user-key-line");
  const saved = await call(admin, "GET", `/key/info?key=${key}`);
  assert.equal(saved.info.metadata.loom_groups.groups.length, 2, "the order is saved");
  assert.equal((await chat(key, name)).status, 200, "the second group answers after the first fails");

  await user.reload();
  // Models with this tag get an order of their own.
  await part(user, tag).click();
  await line.filter({ hasText: cheap }).filter({ hasText: "主用" }).waitFor();
  await line.filter({ hasText: dear }).press("ArrowLeft");
  await line.filter({ hasText: dear }).filter({ hasText: "主用" }).waitFor();
  await user.waitForTimeout(1_000);
  const ordered = await call(admin, "GET", `/key/info?key=${key}`);
  assert.equal(ordered.info.metadata.loom_groups.tags[tag].length, 2, "the order of a tag is saved");
  await visit(user, "user-keys-groups", "/keys");
  const ways = item(user, groupKey).locator("[data-way]:has([data-group])");
  assert.equal(await ways.count(), 3, "a row for the usual order and one for each tag");

  await visit(user, "user-models-groups", "/models");
  await user.getByRole("searchbox").fill(name);
  assert.equal(
    await item(user, name)
      .getByText(/^输入 /)
      .count(),
    2,
    "each group has its own price",
  );
  await visit(user, "user-chat-groups", "/chat");
  await pick(user, user, "模型", name);
  await pick(user, user, "分组", dear);
  await ask(user, "你好");
  await answers(user).waitFor();

  const moved = (page) => page.getByRole("button", { name: new RegExp(`${name}，成功，查看详情`) });
  const failedAt = (page) =>
    page
      .getByRole("listitem")
      .filter({ has: moved(page), hasText: groupKey })
      .getByLabel(new RegExp(`^${cheap}，`));
  await waitForRequest(user, "user-logs-groups", "/logs", failedAt(user));
  const trail = (page) => page.getByRole("list", { name: "请求走过的路" }).getByRole("listitem");
  await trail(user).filter({ hasText: cheap }).filter({ hasText: "服务出错" }).first().waitFor();
  await trail(user).filter({ hasText: dear }).filter({ hasText: "回答了" }).waitFor();
  assert(!(await user.content()).includes("秘密"), "users never see a channel");
  await user.waitForTimeout(300);
  await snap(user, "user-request-groups");
  await visit(admin, "admin-logs-groups", "/admin/logs");
  await failedAt(admin).first().click();
  for (const [channel] of channels) await trail(admin).getByText(channel).first().waitFor();
  await admin.getByText(`按 ${dear} 的 3 倍计算`).waitFor();
  await snap(admin, "admin-request-groups");

  await findUser(admin, email);
  await manage(admin, person);
  await part(admin, "分组").click();
  for (const group of [cheap, dear]) await pick(admin, sheet(admin), `${group} 的权限`, "单独禁止");
  await snap(admin, "admin-user-groups");
  await save(admin);
  assert.equal((await chat(key, name)).status, 429, "a forbidden group stops answering");

  await visit(admin, "admin-groups", "/admin/groups");
  for (const group of [cheap, dear, closed]) {
    await open(admin, `设置 ${group}`);
    await confirm(admin, "删除分组");
    await gone(item(admin, group));
  }
  for (const unused of [tag, other]) {
    await admin.getByRole("button", { name: `删除标签 ${unused}` }).click();
    await admin.getByRole("button", { name: `确认删除：删除标签 ${unused}` }).click();
    await gone(admin.getByLabel(`${unused} 的关键词`));
  }
  await visit(admin, "admin-channels", "/admin/channels");
  for (const [channel] of channels) {
    await open(admin, `设置 ${channel}`);
    await confirm(admin, "删除渠道");
    await gone(item(admin, channel));
  }
}

/** Picks models from a provider's list, then lets the channel keep up with it. The provider is a server in here. */
async function followProvider(admin) {
  const name = `上游 ${Date.now()}`;
  const offered = ["gpt-4o", "claude-sonnet-4-5", "loom-e2e-unpriced"];
  const provider = createServer((request, response) => {
    const right = request.headers.authorization === "Bearer right" && request.url === "/v1/models";
    response.writeHead(right ? 200 : 401, { "Content-Type": "application/json" });
    response.end(JSON.stringify(right ? { data: offered.map((id) => ({ id })) } : { error: "Incorrect API key" }));
  });
  await new Promise((ready) => provider.listen(0, "0.0.0.0", ready));
  const address = `http://${process.env.LOOM_TEST_HOST ?? "127.0.0.1"}:${provider.address().port}/v1`;
  try {
    await visit(admin, "admin-channels-before-provider", "/admin/channels");
    const dialog = await open(admin, "添加渠道");
    await dialog.getByLabel("名称（仅管理员可见）").fill(name);
    await dialog.getByLabel("接口地址（可选）").fill(address);
    await dialog.getByLabel("供应商密钥").fill("wrong");
    await dialog.locator("button[type=submit]").click();
    const fetchButton = sheet(admin).getByRole("button", { name: "获取上游模型" });
    await fetchButton.waitFor();
    expectedFailure = true;
    await fetchButton.click();
    await sheet(admin).getByText("上游拒绝了请求：401").waitFor();
    expectedFailure = false;
    await snap(admin, "admin-provider-refused");

    await part(admin, "设置").click();
    await sheet(admin).getByLabel("供应商密钥").fill("right");
    await save(admin);
    await open(admin, `${name} 的模型`);
    await fetchButton.click();
    await sheet(admin).getByRole("button", { name: "gpt-4o", exact: true }).click();
    await sheet(admin).getByRole("button", { name: "loom-e2e-unpriced" }).click();
    await sheet(admin).getByText("选中的有 1 个没有价格").waitFor();
    await snap(admin, "admin-provider-models");
    await sheet(admin).getByRole("button", { name: "添加 2 个模型" }).click();
    await item(admin, "loom-e2e-unpriced").waitFor();

    const follow = sheet(admin).getByRole("switch", { name: /自动更新上游模型/ });
    await follow.click();
    await sheet(admin).getByText("无变化").waitFor();
    assert.equal(await item(admin, "claude-sonnet-4-5").count(), 0, "a model left out is not added");
    for (const model of ["gpt-4o", "loom-e2e-unpriced"]) {
      await sheet(admin)
        .getByRole("button", { name: `移除 ${model}` })
        .click();
      await sheet(admin)
        .getByRole("button", { name: `确认移除：移除 ${model}` })
        .click();
      await gone(item(admin, model));
    }
    await follow.click();
    await sheet(admin).getByText("开启后立即添加全部模型").waitFor();
    await follow.click();
    await sheet(admin).getByText("新增 3 个（1 个没有价格，已停用）").first().waitFor();
    await item(admin, "loom-e2e-unpriced").getByText("没有价格，已停用").waitFor();
    await snap(admin, "admin-provider-followed");
    await close(admin);
    await visit(admin, "admin-models-official", "/admin/models");
    await admin.getByText("按 claude-sonnet-4-5 的官方价").first().waitFor();
    await admin.goBack();
    await open(admin, `设置 ${name}`);
    await confirm(admin, "删除渠道");
    await gone(item(admin, name));
  } finally {
    provider.close();
  }
}

/** Gives a model that always fails a backup. */
async function addBackup(admin) {
  const name = `loom-e2e-failing-${Date.now()}`;
  const params = { model: "openai/gpt-4o", api_key: "none", mock_response: "litellm.InternalServerError" };
  const { model_id } = await call(admin, "POST", "/model/new", {
    model_name: name,
    litellm_params: params,
    model_info: {},
  });
  const row = item(admin, name);
  await visit(admin, "admin-routing-before", "/admin/routing");
  await pick(admin, admin, "给哪个模型加备用", name);
  await pick(admin, admin, `给 ${name} 加备用模型`, model);
  await row.getByRole("button", { name: `去掉 ${model}` }).waitFor();
  await admin.getByText(`${name} 的备用模型已保存`).waitFor();

  const retries = admin.getByRole("spinbutton", { name: /次$/ }).first();
  const before = await retries.inputValue();
  for (const value of [before === "3" ? "4" : "3", before]) {
    await retries.fill(value);
    const bar = admin.getByRole("region", { name: "还没保存的改动" });
    await bar.getByRole("button", { name: "保存" }).click();
    await gone(bar);
  }
  await visit(admin, "admin-routing", "/admin/routing");

  await visit(admin, "admin-chat", "/chat");
  await pick(admin, admin, "模型", name);
  await ask(admin, "ping");
  await answers(admin).waitFor({ timeout: 30_000 });

  await visit(admin, "admin-routing", "/admin/routing");
  await row.getByRole("button", { name: `去掉 ${model}` }).click();
  await admin.getByText(`${name} 不再有备用模型`).waitFor();
  await call(admin, "POST", "/model/delete", { id: model_id });
}

/** A visitor registers with one code and tops up with another. */
async function registerWithCodes(admin) {
  const visitorEmail = `loom-e2e-visitor-${Date.now()}@example.com`;
  await visit(admin, "admin-codes-empty", "/admin/codes");
  await part(admin, "凭兑换码").click();
  await admin.getByText("注册时必须填写兑换码").waitFor();
  const dialog = await open(admin, "生成兑换码");
  await enterAmount(dialog, "每个多少钱", "4");
  await dialog.getByLabel("生成几个").fill("3");
  await dialog.getByLabel("备注（仅管理员可见）").fill(visitorEmail);
  await dialog.locator("button[type=submit]").click();
  const [first, second] = (await admin.getByRole("textbox", { name: "兑换码" }).inputValue()).split("\n");
  await admin.getByRole("button", { name: "我已经存好了" }).click();

  const visitor = await openPage({ reducedMotion: "no-preference" });
  await visitor.goto(`${url}/loom/login`);
  await visitor.getByRole("link", { name: "注册账号" }).click();
  await visitor.getByRole("heading", { name: "注册 Loom" }).waitFor();
  await visitor.getByLabel("邮箱", { exact: true }).fill(visitorEmail);
  await visitor.getByLabel("密码").fill(`Own-${crypto.randomUUID()}`);
  await visitor.getByLabel("兑换码").fill(first);
  await snap(visitor, "register");
  await visitor.getByRole("button", { name: "注册", exact: true }).click();
  await visitor.getByRole("img", { name: "可用余额 $4.00" }).waitFor();

  await visit(visitor, "user-ledger-before", "/ledger");
  const redeem = async (code) => {
    const sheet = await open(visitor, "使用兑换码");
    await sheet.getByLabel("兑换码").fill(code);
    await sheet.locator("button[type=submit]").click();
  };
  await redeem(second.toLowerCase());
  await gone(sheet(visitor));
  await visitor.getByRole("heading", { name: /\$8\.00/ }).waitFor();
  expectedFailure = true;
  await redeem("0000-0000-0000-0000");
  await visitor.getByText("没有这个兑换码").waitFor();
  expectedFailure = false;
  await visit(visitor, "user-ledger-redeemed", "/ledger");
  assert.equal(await visitor.getByRole("listitem").filter({ hasText: "兑换" }).count(), 2);

  await admin.reload();
  await item(admin, visitorEmail).getByText("用了 2 个，共 3 个").waitFor();
  await open(admin, `查看 ${visitorEmail}`);
  await sheet(admin).getByText(visitorEmail).nth(1).waitFor();
  await snap(admin, "admin-codes-batch");
  await confirm(admin, "停用这一批", "停用");
  await item(admin, visitorEmail).getByText("不能再用").waitFor();
  await part(admin, "不开放").click();
  await admin.getByText("注册方式已保存").first().waitFor();
  await visitor.context().clearCookies();
  await visitor.goto(`${url}/loom/register`);
  await visitor.getByText("暂未开放注册").waitFor();

  await deleteUser(admin, visitorEmail, visitorEmail);
}

/** A second administrator, who starts without a limit and uses the personal pages like any user. */
async function administratorsOwnUse(admin) {
  const bossEmail = `boss-${Date.now()}@example.com`;
  const bossKey = `loom-browser-boss-${Date.now()}`;
  await visit(admin, "admin-users", "/admin/users");
  const create = await open(admin, "新建用户");
  await create.getByLabel("邮箱").fill(bossEmail);
  await pick(admin, create, "角色", "管理员");
  assert.equal(await create.getByText("初始余额").count(), 0, "administrators have no balance to fill in");
  const firstPassword = await create.getByLabel("初始密码").inputValue();
  await create.locator("button[type=submit]").click();
  await admin.getByRole("button", { name: "完成" }).click();
  await admin.getByRole("searchbox", { name: "搜索用户" }).fill(bossEmail);
  await item(admin, bossEmail).getByText("不限额度").first().waitFor();

  const boss = await openPage();
  await signIn(boss, bossEmail, firstPassword);
  await setPassword(boss, firstPassword);
  await signIn(boss, bossEmail, ownPassword);
  await boss.waitForURL("**/loom/admin");
  await boss.getByRole("link", { name: "我的", exact: true }).click();
  await boss.getByRole("heading", { name: /不限额度/ }).waitFor();

  await visit(boss, "boss-keys", "/keys");
  const key = await makeKey(boss, bossKey);
  assert.equal((await chat(key)).status, 200, "an administrator's key works without a top-up");
  await visit(boss, "boss-keys", "/keys");
  await open(boss, `设置${bossKey}`);
  await sheet(boss).getByLabel("花费上限").fill("3");
  await save(boss);
  await item(boss, bossKey).getByText("上限 $3.00").waitFor();

  await visit(boss, "boss-chat", "/chat");
  await pick(boss, boss, "模型", model);
  await ask(boss, "你好");
  await answers(boss).waitFor();
  await boss.context().close();

  await deleteUser(admin, bossEmail, bossEmail);
}

async function setPassword(page, first) {
  await page.waitForURL("**/loom/password");
  await page.getByLabel("当前密码").fill(first);
  await page.getByLabel("新密码", { exact: true }).fill(ownPassword);
  await page.getByLabel("再次输入新密码").fill(ownPassword);
  await page.getByRole("button", { name: "修改密码" }).click();
  await page.waitForURL("**/loom/login");
}

/** A team pays for its own keys. Its manager is an ordinary user. */
async function useTeam(admin, user) {
  const team = `团队 ${Date.now()}`;
  const teamKey = `${alias}-team`;
  const view = (page, name) => part(page, name).click();
  await visit(admin, "admin-teams-before", "/admin/teams");
  await open(admin, "新建团队");
  await sheet(admin).getByLabel("名称").fill(team);
  await save(admin);
  await admin.waitForURL(/\/admin\/teams\/.+tab=members/);
  await open(admin, "添加成员");
  await sheet(admin).getByLabel("邮箱").fill(email);
  await pick(admin, sheet(admin), "角色", /^管理者/);
  await save(admin);
  await item(admin, person).waitFor();

  await visit(user, "user-team-empty", "/teams");
  await user.getByText("团队还没有余额。").waitFor();
  const key = await makeKey(user, teamKey, "新建团队密钥");
  assert((await chat(key)).status >= 400, "a team without money is refused");
  await open(admin, "充值");
  await enterAmount(sheet(admin), "自定义金额", "3");
  await save(admin);
  assert.equal((await chat(key)).status, 200, "the team pays for its key");
  await user.getByRole("link", { name: "团队密钥" }).click();
  await user.waitForURL(/\/teams\/[^/]+$/);
  await user.reload(); // Someone else's top-up reaches an open page only with its next refresh, up to 30 seconds later.
  await user.getByRole("heading", { name: /团队余额/ }).waitFor();
  await item(user, teamKey).waitFor();
  await snap(user, "user-team");
  for (const [name, text] of [
    ["成员", person],
    ["日志", "次请求"],
    ["流水", "充值"],
    ["排行", "排行"],
  ]) {
    await view(user, name);
    await user.getByText(text).first().waitFor();
    assert.equal(await user.getByText("加载失败").count(), 0, `the team's ${name} failed to load`);
    await snap(user, `user-team-${name}`);
  }
  await visit(admin, "admin-teams", "/admin/teams");
  await open(admin, `管理${team}`);
  await confirm(admin, "删除团队");
  await gone(item(admin, team));
  assert((await chat(key)).status >= 400, "a deleted team's key stops working");
}

/** What an administrator publishes reaches everyone once. */
async function publish(admin, user) {
  const title = `公告 ${Date.now()}`;
  await visit(admin, "admin-announcements", "/admin/announcements");
  await open(admin, "发布公告");
  await sheet(admin).getByLabel("标题").fill(title);
  await sheet(admin).getByLabel("正文（可选）").fill("**维护** 半小时 <b>x</b>");
  await sheet(admin).getByRole("switch", { name: "排在最前面" }).click();
  await save(admin);
  await visit(user, "user-overview-news", "/");
  await user.getByText(title).waitFor();
  await user.getByRole("button", { name: "知道了" }).click();
  await gone(user.getByText(title));
  await visit(user, "user-news", "/news");
  await user.locator("strong", { hasText: "维护" }).first().waitFor();
  await visit(admin, "admin-operations", "/admin/operations");
  await admin.getByText(title).first().waitFor();
  const { items } = await call(admin, "GET", "/loom/api/admin/announcements");
  await call(admin, "DELETE", `/loom/api/admin/announcements/${items.find((entry) => entry.title === title).id}`);
}

/** Every page opens, and an administrator can change a user's key. */
async function seePages(admin, user, key) {
  await visit(user, "user-chat-empty", "/chat");
  await pick(user, user, "模型", model);
  await ask(user, "你好");
  await answers(user).waitFor();
  await ask(user, "再说一次");
  await answers(user).nth(1).waitFor();
  await snap(user, "user-chat");

  for (const [name, path] of [
    ["user-overview", "/"],
    ["user-keys", "/keys"],
    ["user-models", "/models"],
    ["user-logs", "/logs"],
    ["user-ranking", "/ranking"],
    ["user-guide", "/guide"],
    ["user-ledger", "/ledger"],
    ["user-account", "/account"],
  ])
    await visit(user, name, path);
  await visit(user, "user-guide", "/guide");
  for (const [tool, text] of [
    ["Google SDK", "generate_content"],
    ["决策模型", "/v1/systemone"],
  ]) {
    await user.getByRole("radio", { name: tool }).click();
    await user.locator("pre", { hasText: text }).first().waitFor();
  }
  await user.goto(`${url}/loom/admin`);
  await user.waitForURL("**/loom/");

  await visit(admin, "admin-keys", "/admin/keys");
  await admin.getByRole("searchbox", { name: "搜索密钥" }).fill(alias);
  await item(admin, alias).getByText(person).waitFor();
  await open(admin, `设置${alias}`);
  await sheet(admin).getByText(person).waitFor();
  await sheet(admin).getByLabel("花费上限").fill("3");
  await pick(admin, sheet(admin), "有效期", /30 天/);
  await save(admin);
  assert.equal((await chat(key)).status, 200, "an edited key still works");
  await visit(admin, "admin-overview", "/admin");
}

/** The balance goes up and down, and runs out. */
async function runOut(admin, user, key) {
  await findUser(admin, email);
  await admin.getByRole("checkbox", { name: `选择 ${person}` }).click();
  await open(admin, "给选中的 1 人充值");
  await enterAmount(sheet(admin), "自定义金额", "2");
  await save(admin);
  await takeBalance(admin, person, "6.9");
  await gone(sheet(admin));
  assert.equal(await item(admin, person).getByText("$5.00").count(), 0, "spend is deducted");
  await open(admin, `给 ${person} 充值`);
  await enterAmount(sheet(admin), "自定义金额", "1");
  await save(admin);
  expectedFailure = true;
  await takeBalance(admin, person, "100");
  await admin.getByText("扣减金额超过了可用余额。").waitFor();
  expectedFailure = false;
  await sheet(admin).getByRole("button", { name: "清零", exact: true }).click();
  await sheet(admin).getByRole("button", { name: "清零", exact: true }).click();
  await gone(sheet(admin));

  const refused = await chat(key);
  assert(refused.status >= 400, `a user without balance is refused, got ${refused.status}`);
  await visit(user, "user-overview-empty", "/");
  await user.getByText("余额已用完。").waitFor();
  await visit(user, "user-chat-refused", "/chat");
  expectedFailure = true;
  await ask(user, "你好");
  await user.getByText("余额已用完，充值后才能继续。").waitFor();
  expectedFailure = false;
  assert.equal(await user.getByLabel("消息").inputValue(), "你好", "a refused message is not lost");

  const failure = user
    .getByRole("listitem")
    .filter({ hasText: "余额用完" })
    .getByRole("button", { name: new RegExp(`${model}，失败，查看详情`) });
  await waitForRequest(user, "user-logs-failed", "/logs", failure);
  await user.getByRole("alert").filter({ hasText: "余额用完" }).waitFor();
  await snap(user, "user-request-detail");

  await visit(user, "user-ledger", "/ledger");
  await pick(user, user, "类型", "充值");
  await gone(user.getByRole("listitem").filter({ hasText: "清零" }));
  const download = user.waitForEvent("download");
  await user.getByRole("button", { name: "导出 CSV" }).click();
  const exported = await readFile(await (await download).path(), "utf8");
  assert.equal(exported.split("\r\n").length, 4, "the header and three credits are exported");

  for (const [name, path] of [
    ["admin-prices", "/admin/prices"],
    ["admin-logs", "/admin/logs"],
    ["admin-ranking", "/admin/ranking"],
    ["admin-ledger", "/admin/ledger"],
    ["admin-notices", "/admin/notices"],
    ["admin-payments", "/admin/payments"],
  ])
    await visit(admin, name, path);
}

try {
  const admin = await openPage();
  // A few failures in a minute lock the account for a while, so runs of single parts leave this out.
  if (!process.env.LOOM_TEST_PARTS) {
    expectedFailure = true;
    await signIn(admin, adminUser, "wrong");
    await admin.getByText("账号或密码不正确。").waitFor();
    expectedFailure = false;
  }
  await signIn(admin, adminUser, adminPassword);
  await admin.waitForURL("**/loom/admin");

  await visit(admin, "admin-users", "/admin/users");
  const create = await open(admin, "新建用户");
  await create.getByLabel("邮箱").fill(email);
  await enterAmount(create, "初始余额", "5");
  const firstPassword = await create.getByLabel("初始密码").inputValue();
  await snap(admin, "admin-create-user");
  await create.locator("button[type=submit]").click();
  await admin.getByText("把登录信息发给用户").waitFor();
  await admin.getByRole("button", { name: "完成" }).click();
  await admin.getByRole("searchbox", { name: "搜索用户" }).fill(email);
  await item(admin, email).getByText("$5.00").first().waitFor();

  await manage(admin, email);
  await sheet(admin).getByLabel("名称").fill(person);
  await save(admin);
  await item(admin, person).waitFor();
  await manage(admin, person);
  await part(admin, "限制").click();
  await sheet(admin).getByLabel("每分钟请求数").fill("500");
  await part(admin, "只用选中的").click();
  await sheet(admin).getByRole("button", { name: model, exact: true }).click();
  await save(admin);

  const user = await openPage({ colorScheme: "dark" });
  await signIn(user, email, firstPassword);
  await user.waitForURL("**/loom/password");
  assert.equal(await user.locator("html").getAttribute("data-theme"), "light", "the console starts in light mode");
  await setPassword(user, firstPassword);
  await signIn(user, email, ownPassword);
  await user.getByRole("img", { name: "可用余额 $5.00" }).waitFor();

  await visit(user, "user-keys-empty", "/keys");
  const key = await makeKey(user, alias);
  assert.equal((await chat(key)).status, 200, "a funded user can call the model");

  await visit(user, "user-keys", "/keys");
  await open(user, `设置${alias}`);
  assert.equal(await sheet(user).getByLabel("每分钟请求数").count(), 0, "rate limits are for administrators");
  await sheet(user).getByLabel("花费上限").fill("2");
  await pick(user, sheet(user), "有效期", /90 天/);
  await save(user);
  await item(user, alias).getByText("上限 $2.00").waitFor();

  const parts = {
    pages: () => seePages(admin, user, key),
    model: () => changeModel(admin),
    markup: () => markUp(admin, user),
    backup: () => addBackup(admin),
    groups: () => useGroups(admin, user),
    provider: () => followProvider(admin),
    team: () => useTeam(admin, user),
    news: () => publish(admin, user),
    balance: () => runOut(admin, user, key),
    codes: () => registerWithCodes(admin),
    boss: () => administratorsOwnUse(admin),
  };
  const wanted = process.env.LOOM_TEST_PARTS?.split(",") ?? Object.keys(parts);
  for (const name of wanted) await parts[name]();

  await user.goto("about:blank"); // An open page would go on asking for requests, and be refused.
  await deleteUser(admin, email, person);
  assert((await chat(key)).status >= 400, "a deleted user's key stops working");
  expectedFailure = true; // The session went with the user.
  await user.goto(`${url}/loom/account`);
  await user.getByRole("button", { name: "退出登录" }).or(user.getByLabel("邮箱或管理员用户名")).first().waitFor();

  assert.deepEqual(problems, []);
  console.log("Both consoles passed");
} catch (error) {
  console.error(problems.join("\n"));
  for (const [index, page] of (shots ? browser.contexts().flatMap((context) => context.pages()) : []).entries()) {
    await page.screenshot({ path: join(shots, `failed-${index}.png`) });
  }
  throw error;
} finally {
  await browser.close();
}
