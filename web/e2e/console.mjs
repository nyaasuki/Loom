/**
 * Walks both consoles against a running proxy: a new user is created, credited, signs in, makes a key, spends,
 * tries the chat page, runs out of balance and is refused. An administrator edits the user, the key and a model, marks
 * prices up, sets a backup model, and sells one model through two groups. Run it after every LiteLLM upgrade.
 *
 *   LOOM_URL=http://localhost:4000 LOOM_ADMIN_USER=... LOOM_ADMIN_PASSWORD=... LOOM_TEST_MODEL=... npm run test:browser
 *
 * LOOM_TEST_MODEL must have a price. Point it at a mocked model to avoid provider charges.
 * Set LOOM_SCREENSHOTS to a directory to keep a picture of every page.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";

const url = process.env.LOOM_URL ?? "http://localhost:4000";
const adminUser = process.env.LOOM_ADMIN_USER ?? "admin";
const adminPassword = process.env.LOOM_ADMIN_PASSWORD;
const model = process.env.LOOM_TEST_MODEL;
const shots = process.env.LOOM_SCREENSHOTS;
assert(adminPassword && model, "Set LOOM_ADMIN_PASSWORD and LOOM_TEST_MODEL");

const email = `loom-e2e-${Date.now()}@example.com`;
const ownPassword = `Own-${crypto.randomUUID()}`;
const alias = `loom-e2e-${Date.now()}`;
const problems = [];
let expectedFailure = false;

const browser = await chromium.launch();

async function openPage(options = {}) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 860 },
    deviceScaleFactor: shots ? 2 : 1,
    locale: "zh-CN",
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

async function visit(page, name, path) {
  await page.goto(`${url}/loom${path}`);
  await page.waitForLoadState("networkidle");
  assert.equal(await page.getByText("加载失败").count(), 0, `${path} failed to load`);
  if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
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

async function changeBalance(page, action, amount) {
  const row = page.getByRole("row", { name: email });
  await row.getByRole("button", { name: "调整余额" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("group", { name: "操作" }).getByRole("button", { name: action }).click();
  if (amount) await dialog.getByLabel("金额（美元）").fill(amount);
  await dialog.locator("button[type=submit]").click();
  await dialog.waitFor({ state: "detached" });
}

/** Opens a row's dialog, lets the caller fill it in, and saves. */
async function edit(page, row, fill) {
  await page.getByRole("row", { name: row }).getByRole("button", { name: "编辑" }).click();
  const dialog = page.getByRole("dialog");
  await fill(dialog);
  await dialog.locator("button[type=submit]").click();
  await dialog.waitFor({ state: "detached" });
}

async function changeModel(page) {
  const name = `loom-e2e-model-${Date.now()}`;
  const row = page.getByRole("row", { name });
  await visit(page, "admin-models", "/admin/models");
  await page.getByRole("button", { name: "添加模型" }).click();
  await page.getByLabel("名称", { exact: true }).fill(name);
  await page.getByLabel("供应商模型").fill("openai/gpt-4o");
  await page.getByLabel("供应商密钥").fill("not-a-real-key");
  await page.getByLabel("接口地址（可选）").fill("http://127.0.0.1:9/v1");
  await page.getByRole("dialog").locator("button[type=submit]").click();
  await row.waitFor();

  await edit(page, name, async (dialog) => {
    await dialog.getByRole("button", { name: "单独定价" }).click();
    await dialog.getByLabel("输入").fill("7");
    await dialog.getByLabel("输出").fill("9");
  });
  await row.getByText("单独定价").waitFor();
  await row.getByText("$7", { exact: true }).waitFor();
  await edit(page, name, (dialog) => dialog.getByRole("button", { name: "跟随价格同步" }).click());
  await row.getByText("单独定价").waitFor({ state: "detached" });

  await row.getByRole("button", { name: "停用" }).click();
  await row.getByText("已停用").waitFor();
  await row.getByRole("button", { name: "启用" }).click();
  await row.getByText("已停用").waitFor({ state: "detached" });

  await row.getByRole("button", { name: "测试" }).click();
  await page.getByText(`“${name}”连接失败`).waitFor({ timeout: 60_000 });
  await page.getByRole("button", { name: "关闭" }).click();
  await row.getByRole("button", { name: "删除" }).click();
  await page.getByRole("dialog").locator("button[type=submit]").click();
  await row.waitFor({ state: "detached" });
}

/** Marks prices up for everyone, and checks that a user sees the price they pay. */
async function markUp(admin, user) {
  await visit(user, "user-models", "/models");
  const price = async () => {
    const cells = await user.getByRole("row", { name: model }).first().getByRole("cell").allInnerTexts();
    return Number(cells.at(-2).replace(/[$,]/g, ""));
  };
  const before = await price();
  const setDefault = (percent) => edit(admin, /^默认/, (dialog) => dialog.getByLabel("加价（%）").fill(percent));
  await visit(admin, "admin-markup-before", "/admin/markup");
  const earlier = (await admin.getByRole("row", { name: /^默认/ }).getByRole("cell").nth(1).innerText()).replace(
    "%",
    "",
  );
  await setDefault("100");
  await admin.getByRole("row", { name: /^默认/ }).getByText("$2.00").waitFor();
  await visit(admin, "admin-markup", "/admin/markup");
  await visit(admin, "admin-models-marked", "/admin/models");
  await user.reload();
  await user.getByRole("row", { name: model }).first().waitFor();
  if (earlier === "0") assert.equal(await price(), before * 2, "users see the marked-up price");
  await visit(admin, "admin-markup", "/admin/markup");
  await setDefault(earlier);
}

/** Calls LiteLLM as the signed-in administrator, for what the pages leave out, such as mocked answers. */
const call = (admin, method, path, body) =>
  admin.evaluate(
    async ([method, path, body]) => {
      const token = document.cookie.match(/token=([^;]+)/)[1];
      const { key } = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
      const headers = { "Content-Type": "application/json", Authorization: `Bearer ${key}` };
      return (await fetch(path, { method, headers, body: body && JSON.stringify(body) })).json();
    },
    [method, path, body],
  );

const submit = async (page) => {
  await page.getByRole("dialog").locator("button[type=submit]").click();
  await page.getByRole("dialog").waitFor({ state: "detached" });
};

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
  await edit(admin, email, (dialog) => dialog.getByRole("button", { name: "全部模型" }).click());
  await visit(admin, "admin-channels-before", "/admin/channels");
  for (const [channel, answer] of channels) {
    await admin.getByRole("button", { name: "添加渠道" }).click();
    await admin.getByLabel("名称", { exact: true }).fill(channel);
    await admin.getByLabel("图标", { exact: true }).selectOption({ label: "上传图片" });
    await admin.getByLabel("上传图标").setInputFiles({
      name: "icon.png",
      mimeType: "image/png",
      buffer: await admin.screenshot({ clip: { x: 0, y: 0, width: 200, height: 120 } }),
    });
    await admin.getByRole("button", { name: "换一张" }).waitFor();
    await admin.getByLabel("供应商密钥").fill("not-a-real-key");
    if (shots) await admin.screenshot({ path: join(shots, "admin-add-channel.png") });
    await submit(admin);
    const row = admin.getByRole("row", { name: channel });
    await row.getByRole("button", { name: "0 个模型" }).click();
    await admin.getByLabel("添加模型", { exact: true }).fill(`${name} = gpt-4o`);
    await admin.getByRole("dialog").locator("button[type=submit]").click();
    await admin.getByRole("dialog").getByRole("cell", { name, exact: true }).waitFor();
    if (shots) await admin.screenshot({ path: join(shots, "admin-channel-models.png") });
    await admin.getByRole("button", { name: "关闭" }).click();
    const { items } = await call(admin, "GET", "/loom/api/admin/channels");
    const { id } = items.find((item) => item.name === channel).models[0];
    await call(admin, "PATCH", `/model/${id}/update`, { litellm_params: { mock_response: answer } });
  }

  await visit(admin, "admin-groups-before", "/admin/groups");
  for (const [group, ratio, channel, selectable, brand] of [
    [cheap, "0.5", channels[0][0], true, "OpenAI"],
    [dear, "3", channels[1][0], true, "AWS Bedrock"],
    [closed, "1", channels[1][0], false, "Azure"],
  ]) {
    await admin.getByRole("button", { name: "新建分组" }).click();
    await admin.getByLabel("名称", { exact: true }).fill(group);
    await admin.getByLabel("图标", { exact: true }).selectOption({ label: brand });
    await admin.getByLabel("价格倍率").fill(ratio);
    await admin.getByLabel("标签（可选）").fill(`${tag}，${other}`);
    await admin.getByRole("checkbox", { name: channel }).check();
    if (!selectable) await admin.getByRole("checkbox", { name: /^允许用户选择/ }).uncheck();
    if (shots) await admin.screenshot({ path: join(shots, "admin-add-group.png") });
    await submit(admin);
  }
  await admin.getByRole("button", { name: `编辑 ${tag}` }).click();
  await admin.getByLabel("模型名称关键词").fill("claude");
  await submit(admin);

  await visit(user, "user-keys-before-groups", "/keys");
  await user.getByRole("button", { name: "创建密钥" }).first().click();
  const groupKey = `${alias}-groups`;
  await user.getByLabel("名称").fill(groupKey);
  await user.getByRole("dialog").getByRole("button", { name: "自己选择" }).click();
  const add = user.getByLabel("添加分组");
  assert(!(await add.innerText()).includes(closed), "a closed group is not offered");
  for (const group of [cheap, dear]) await add.selectOption({ label: await optionOf(add, group) });
  const tagged = user.getByRole("list", { name: `${tag} 的调用顺序` });
  await tagged.getByText(dear).waitFor();
  if (shots) await user.getByRole("dialog").screenshot({ path: join(shots, "user-key-groups.png") });
  await user.getByRole("dialog").locator("button[type=submit]").click();
  await user.getByText("密钥已创建").waitFor();
  const key = await user.getByRole("dialog").locator("code").first().innerText();
  await user.getByRole("button", { name: "我已保存" }).click();
  assert.equal((await chat(key, name)).status, 200, "the second group answers after the first fails");

  await edit(user, groupKey, (dialog) =>
    dialog
      .getByRole("list", { name: `${tag} 的调用顺序` })
      .getByRole("button", { name: `上移 ${dear}` })
      .click(),
  );
  const saved = await call(admin, "GET", `/key/info?key=${key}`);
  assert.equal(saved.info.metadata.loom_groups.tags[tag].length, 2, "the order of a tag is saved");
  await user.reload();
  const route = user.getByRole("row", { name: groupKey }).getByRole("list").first();
  assert.match((await route.innerText()).replace(/\s+/g, " "), new RegExp(`主用.*${cheap}.*备用.*${dear}`));
  const loaded = await route.locator("img").evaluateAll((images) => images.map((image) => image.naturalWidth > 0));
  assert.deepEqual(loaded, [true, true], "both icons load");
  if (shots) await user.screenshot({ path: join(shots, "user-key-route.png") });

  await visit(user, "user-models-groups", "/models");
  await user.getByRole("searchbox").fill(name);
  assert.equal(await user.getByRole("row", { name }).count(), 2, "each group has its own price");
  await visit(user, "user-chat-groups", "/chat");
  await user.getByLabel("模型", { exact: true }).selectOption(name);
  await user.getByLabel("分组", { exact: true }).selectOption({ label: dear });
  await ask(user, "你好");
  await user.getByText(/输出 \d+ tokens/).waitFor();

  const movedIn = (page) => page.getByRole("row", { name: groupKey }).filter({ has: page.getByLabel(`${cheap}失败`) });
  const moved = movedIn(user);
  for (let attempt = 0; attempt < 10 && !(await moved.isVisible()); attempt++) {
    await user.waitForTimeout(attempt && 3_000);
    await visit(user, "user-usage-groups", "/usage");
  }
  await moved.getByRole("button", { name: "详情" }).click();
  const stops = user.getByRole("list", { name: "请求链路" }).getByRole("listitem");
  await stops.filter({ hasText: cheap }).filter({ hasText: "服务出错（500）" }).first().waitFor();
  await stops.filter({ hasText: dear }).filter({ hasText: "回答了请求" }).waitFor();
  assert(!(await user.content()).includes("秘密"), "users never see a channel");
  if (shots) await user.screenshot({ path: join(shots, "user-request-groups.png") });
  await user.getByRole("button", { name: "关闭" }).click();
  await visit(admin, "admin-logs-groups", "/admin/logs");
  await movedIn(admin).getByRole("button", { name: "详情" }).click();
  const tried = admin.getByRole("list", { name: "请求链路" });
  for (const [channel] of channels) await tried.getByText(`渠道 ${channel}`).first().waitFor();
  await admin.getByRole("dialog").getByText("分组倍率 3").waitFor();
  if (shots) await admin.screenshot({ path: join(shots, "admin-request-groups.png") });

  await visit(admin, "admin-users-groups", "/admin/users");
  await admin.getByRole("searchbox", { name: "搜索用户" }).fill(email);
  await admin.getByRole("row", { name: email }).getByRole("button", { name: "分组权限" }).click();
  await admin.getByLabel(cheap).selectOption("no");
  await admin.getByLabel(dear).selectOption("no");
  if (shots) await admin.screenshot({ path: join(shots, "admin-user-groups.png") });
  await submit(admin);
  assert.equal((await chat(key, name)).status, 429, "a forbidden group stops answering");

  await visit(admin, "admin-groups", "/admin/groups");
  for (const group of [cheap, dear, closed]) {
    await admin.getByRole("row", { name: group }).getByRole("button", { name: "删除" }).click();
    await submit(admin);
  }
  for (const unused of [tag, other]) {
    await admin.getByRole("button", { name: `删除 ${unused}` }).click();
    await submit(admin);
  }
  await visit(admin, "admin-channels", "/admin/channels");
  for (const [channel] of channels) {
    await admin.getByRole("row", { name: channel }).getByRole("button", { name: "删除" }).click();
    await submit(admin);
  }
}

const optionOf = async (select, name) =>
  (await select.locator("option").allInnerTexts()).find((text) => text.startsWith(name));

/** Gives a model that always fails a backup. */
async function addBackup(admin) {
  const name = `loom-e2e-failing-${Date.now()}`;
  const params = { model: "openai/gpt-4o", api_key: "none", mock_response: "litellm.InternalServerError" };
  const { model_id } = await call(admin, "POST", "/model/new", {
    model_name: name,
    litellm_params: params,
    model_info: {},
  });
  const row = admin.getByRole("row", { name });
  await visit(admin, "admin-routing-before", "/admin/routing");
  await admin.getByRole("button", { name: "添加备用模型" }).click();
  await admin.getByLabel("模型", { exact: true }).selectOption(name);
  await admin.getByLabel("第一备用").selectOption(model);
  if (shots) await admin.screenshot({ path: join(shots, "admin-add-backup.png") });
  await admin.getByRole("dialog").locator("button[type=submit]").click();
  await row.getByText(`1. ${model}`).waitFor();

  const retries = admin.getByLabel("重试次数");
  const before = await retries.inputValue();
  for (const value of [before === "3" ? "4" : "3", before]) {
    await retries.fill(value);
    await admin.getByRole("button", { name: "保存设置" }).click();
    await admin.getByRole("button", { name: "保存设置", disabled: true }).waitFor();
  }
  await visit(admin, "admin-routing", "/admin/routing");

  await visit(admin, "admin-chat", "/chat");
  await admin.getByLabel("模型", { exact: true }).selectOption(name);
  await ask(admin, "ping");
  await admin.getByText(/输出 \d+ tokens/).waitFor({ timeout: 30_000 });

  await visit(admin, "admin-routing", "/admin/routing");
  await row.getByRole("button", { name: "删除" }).click();
  await admin.getByRole("dialog").locator("button[type=submit]").click();
  await row.waitFor({ state: "detached" });
  await call(admin, "POST", "/model/delete", { id: model_id });
}

async function ask(page, text) {
  await page.getByLabel("消息").fill(text);
  await page.getByLabel("消息").press("Enter");
}

/** A visitor registers with one code and tops up with another. */
async function registerWithCodes(admin) {
  const visitorEmail = `loom-e2e-visitor-${Date.now()}@example.com`;
  await visit(admin, "admin-codes-empty", "/admin/codes");
  const mode = admin.getByRole("group", { name: "自助注册" });
  await mode.getByRole("button", { name: "凭兑换码" }).click();
  await admin.getByText("有兑换码的人可以在登录页注册").waitFor();
  await admin.getByRole("button", { name: "生成兑换码" }).click();
  await admin.getByLabel("面额（美元）").fill("4");
  await admin.getByLabel("数量").fill("3");
  await admin.getByLabel("备注（可选）").fill(visitorEmail);
  await admin.getByRole("dialog").locator("button[type=submit]").click();
  const [first, second] = (await admin.getByRole("textbox", { name: "兑换码" }).inputValue()).split("\n");
  await admin.getByRole("button", { name: "我已保存" }).click();

  const visitor = await openPage();
  await visitor.goto(`${url}/loom/login`);
  await visitor.getByRole("link", { name: "没有账号，去注册" }).click();
  await visitor.getByRole("heading", { name: "注册 Loom" }).waitFor();
  await visitor.getByLabel("邮箱").fill(visitorEmail);
  await visitor.getByLabel("密码").fill(`Own-${crypto.randomUUID()}`);
  await visitor.getByLabel("兑换码").fill(first);
  if (shots) await visitor.screenshot({ path: join(shots, "register.png") });
  await visitor.getByRole("button", { name: "注册" }).click();
  await visitor.getByText("$4.00", { exact: true }).first().waitFor();

  const redeem = async (code) => {
    await visitor.getByRole("button", { name: "使用兑换码" }).click();
    await visitor.getByRole("dialog").getByLabel("兑换码").fill(code);
    await visitor.getByRole("dialog").locator("button[type=submit]").click();
  };
  await redeem(second.toLowerCase());
  await visitor.getByText("$8.00", { exact: true }).first().waitFor();
  expectedFailure = true;
  await redeem("0000-0000-0000-0000");
  await visitor.getByText("没有这个兑换码").waitFor();
  expectedFailure = false;
  await visit(visitor, "user-ledger-redeemed", "/ledger");
  assert.equal(await visitor.getByRole("cell", { name: "兑换", exact: true }).count(), 2);

  const batch = admin.getByRole("row", { name: visitorEmail });
  await admin.reload();
  await batch.getByText("2 / 3").waitFor();
  await batch.getByRole("button", { name: "查看" }).click();
  await admin.getByRole("dialog").getByText(visitorEmail).first().waitFor();
  if (shots) await admin.screenshot({ path: join(shots, "admin-codes-batch.png") });
  await admin.getByRole("button", { name: "关闭", exact: true }).last().click();
  await batch.getByRole("button", { name: "停用" }).click();
  await admin.getByRole("dialog").locator("button[type=submit]").click();
  await batch.getByRole("button", { name: "停用" }).waitFor({ state: "detached" });
  await mode.getByRole("button", { name: "关闭" }).click();
  await admin.getByText("只有管理员能新建用户").waitFor();
  await visitor.context().clearCookies();
  await visitor.goto(`${url}/loom/register`);
  await visitor.getByText("现在不开放注册").waitFor();

  await visit(admin, "admin-users-registered", "/admin/users");
  await admin.getByRole("searchbox", { name: "搜索用户" }).fill(visitorEmail);
  await admin.getByRole("row", { name: visitorEmail }).getByRole("button", { name: "删除" }).click();
  await admin.getByRole("dialog").getByRole("button", { name: "删除用户" }).click();
  await admin.getByText("没有符合条件的用户。").waitFor();
}

/** A second administrator, who starts without a limit and uses the personal pages like any user. */
async function administratorsOwnUse(admin) {
  const bossEmail = `boss-${Date.now()}@example.com`;
  const bossKey = `loom-browser-boss-${Date.now()}`;
  await visit(admin, "admin-users", "/admin/users");
  await admin.getByRole("button", { name: "新建用户" }).click();
  const create = admin.getByRole("dialog");
  await create.getByLabel("邮箱").fill(bossEmail);
  await create.getByLabel("角色").selectOption("proxy_admin");
  assert.equal(await create.getByLabel("初始余额（美元）").count(), 0, "administrators have no balance to fill in");
  const firstPassword = await create.getByLabel("初始密码").inputValue();
  await create.locator("button[type=submit]").click();
  await admin.getByRole("button", { name: "完成" }).click();
  await admin.getByRole("searchbox", { name: "搜索用户" }).fill(bossEmail);
  await admin.getByRole("row", { name: bossEmail }).getByText("不限额度").waitFor();

  const boss = await openPage();
  await signIn(boss, bossEmail, firstPassword);
  await boss.waitForURL("**/loom/password");
  await boss.getByLabel("当前密码").fill(firstPassword);
  await boss.getByLabel("新密码", { exact: true }).fill(ownPassword);
  await boss.getByLabel("再次输入新密码").fill(ownPassword);
  await boss.getByRole("button", { name: "修改密码" }).click();
  await boss.waitForURL("**/loom/login");
  await signIn(boss, bossEmail, ownPassword);
  await boss.waitForURL("**/loom/admin");
  await boss.getByRole("link", { name: "我的使用" }).click();
  await boss.getByText("不限额度").first().waitFor();

  await visit(boss, "boss-keys", "/keys");
  await boss.getByRole("button", { name: "创建密钥" }).first().click();
  await boss.getByLabel("名称").fill(bossKey);
  await boss.getByRole("dialog").locator("button[type=submit]").click();
  await boss.getByText("密钥已创建").waitFor();
  const key = await boss.getByRole("dialog").locator("code").first().innerText();
  await boss.getByRole("button", { name: "我已保存" }).click();
  await boss.getByRole("row", { name: bossKey }).waitFor();
  assert.equal((await chat(key)).status, 200, "an administrator's key works without a top-up");
  await edit(boss, bossKey, (dialog) => dialog.getByLabel("花费上限（美元）").fill("3"));
  await boss.getByRole("row", { name: bossKey }).getByText("$3.00").waitFor();

  await visit(boss, "boss-chat", "/chat");
  await boss.getByLabel("模型", { exact: true }).selectOption(model);
  await ask(boss, "你好");
  await boss.getByText(/输出 \d+ tokens/).waitFor();

  await admin.getByRole("row", { name: bossEmail }).getByRole("button", { name: "删除" }).click();
  await admin.getByRole("dialog").getByRole("button", { name: "删除用户" }).click();
  await admin.getByText("没有符合条件的用户。").waitFor();
}

try {
  const admin = await openPage();
  expectedFailure = true;
  await signIn(admin, adminUser, "wrong");
  await admin.getByText("账号或密码不正确。").waitFor();
  expectedFailure = false;
  await signIn(admin, adminUser, adminPassword);
  await admin.waitForURL("**/loom/admin");

  await visit(admin, "admin-users", "/admin/users");
  await admin.getByRole("button", { name: "新建用户" }).click();
  const create = admin.getByRole("dialog");
  await create.getByLabel("邮箱").fill(email);
  await create.getByLabel("初始余额（美元）").fill("5");
  const firstPassword = await create.getByLabel("初始密码").inputValue();
  if (shots) await admin.screenshot({ path: join(shots, "admin-create-user.png") });
  await create.locator("button[type=submit]").click();
  await admin.getByText("把登录信息发给用户").waitFor();
  await admin.getByRole("button", { name: "完成" }).click();
  await admin.getByRole("searchbox", { name: "搜索用户" }).fill(email);
  await admin.getByRole("row", { name: email }).getByText("$5.00").waitFor();

  await edit(admin, email, async (dialog) => {
    await dialog.getByLabel("名称").fill("测试用户");
    await dialog.getByLabel("每分钟请求数").fill("500");
    await dialog.getByRole("button", { name: "指定模型" }).click();
    await dialog.getByRole("checkbox", { name: model, exact: true }).check();
  });
  await admin.getByRole("row", { name: email }).getByText("测试用户").waitFor();

  const user = await openPage({ colorScheme: "dark" });
  await signIn(user, email, firstPassword);
  await user.waitForURL("**/loom/password");
  assert.equal(await user.locator("html").getAttribute("data-theme"), "light", "the console starts in light mode");
  await user.getByLabel("当前密码").fill(firstPassword);
  await user.getByLabel("新密码", { exact: true }).fill(ownPassword);
  await user.getByLabel("再次输入新密码").fill(ownPassword);
  await user.getByRole("button", { name: "修改密码" }).click();
  await user.waitForURL("**/loom/login");
  await signIn(user, email, ownPassword);
  await user.getByText("可用余额").waitFor();

  await visit(user, "user-keys-empty", "/keys");
  await user.getByRole("button", { name: "创建密钥" }).first().click();
  await user.getByLabel("名称").fill(alias);
  await user.getByRole("dialog").locator("button[type=submit]").click();
  await user.getByText("密钥已创建").waitFor();
  const key = await user.getByRole("dialog").locator("code").first().innerText();
  await user.getByRole("button", { name: "我已保存" }).click();
  await user.getByRole("row", { name: alias }).waitFor();

  assert.equal((await chat(key)).status, 200, "a funded user can call the model");

  await edit(user, alias, async (dialog) => {
    assert.equal(await dialog.getByLabel("每分钟请求数").count(), 0, "rate limits are for administrators");
    await dialog.getByLabel("花费上限（美元）").fill("2");
    await dialog.getByLabel("有效期").selectOption("90d");
  });
  await user.getByRole("row", { name: alias }).getByText("$2.00").waitFor();

  await visit(user, "user-chat-empty", "/chat");
  await user.getByLabel("模型", { exact: true }).selectOption(model);
  await ask(user, "你好");
  await user.getByText(/输出 \d+ tokens/).waitFor();
  await ask(user, "再说一次");
  await user
    .getByText(/输出 \d+ tokens/)
    .nth(1)
    .waitFor();
  if (shots) await user.screenshot({ path: join(shots, "user-chat.png") });

  for (const [name, path] of [
    ["user-overview", "/"],
    ["user-keys", "/keys"],
    ["user-models", "/models"],
    ["user-usage", "/usage"],
    ["user-ledger", "/ledger"],
    ["user-account", "/account"],
  ]) {
    await visit(user, name, path);
  }
  await user.goto(`${url}/loom/admin`);
  await user.waitForURL("**/loom/");

  await visit(admin, "admin-keys", "/admin/keys");
  await admin.getByRole("searchbox").fill(alias);
  await edit(admin, alias, async (dialog) => {
    await dialog.locator("option:checked", { hasText: email }).waitFor({ state: "attached" });
    await dialog.getByLabel("花费上限（美元）").fill("3");
    await dialog.getByLabel("有效期").selectOption("30d");
  });
  await admin.getByRole("row", { name: alias }).getByText("$3.00").waitFor();
  await admin.getByRole("row", { name: alias }).getByText(email).waitFor();
  assert.equal((await chat(key)).status, 200, "an edited key still works");
  await changeModel(admin);
  await markUp(admin, user);
  await addBackup(admin);

  await visit(admin, "admin-users", "/admin/users");
  await admin.getByRole("searchbox", { name: "搜索用户" }).fill(email);
  await useGroups(admin, user);
  await visit(admin, "admin-users", "/admin/users");
  await admin.getByRole("searchbox", { name: "搜索用户" }).fill(email);
  await admin.getByRole("checkbox", { name: `选择 ${email}` }).check();
  await admin.getByRole("button", { name: "给选中的 1 人充值" }).click();
  await admin.getByLabel("每人金额（美元）").fill("2");
  await admin.getByRole("dialog").locator("button[type=submit]").click();
  await admin.getByText("已给 1 人充值").waitFor();
  await changeBalance(admin, "扣减", "6.9");
  await admin.getByRole("row", { name: email }).getByText("不足").waitFor();
  assert.equal(await admin.getByRole("row", { name: email }).getByText("$5.00").count(), 0, "spend is deducted");
  await changeBalance(admin, "充值", "1");
  expectedFailure = true;
  await admin.getByRole("row", { name: email }).getByRole("button", { name: "调整余额" }).click();
  await admin.getByRole("group", { name: "操作" }).getByRole("button", { name: "扣减" }).click();
  await admin.getByLabel("金额（美元）").fill("100");
  await admin.getByRole("dialog").locator("button[type=submit]").click();
  await admin.getByText("扣减金额超过了可用余额。").waitFor();
  expectedFailure = false;
  await admin.getByRole("button", { name: "取消" }).click();

  await changeBalance(admin, "清零");
  const refused = await chat(key);
  assert(refused.status >= 400, `a user without balance is refused, got ${refused.status}`);
  await visit(user, "user-overview-empty", "/");
  await user.getByText("余额已用完").waitFor();
  await visit(user, "user-chat-refused", "/chat");
  expectedFailure = true;
  await ask(user, "你好");
  await user.getByText("余额已用完，充值后才能继续。").waitFor();
  expectedFailure = false;
  assert.equal(await user.getByLabel("消息").inputValue(), "你好", "a refused message is not lost");

  const details = user
    .getByRole("row", { name: alias })
    .filter({ has: user.getByRole("cell", { name: "失败", exact: true }) })
    .getByRole("button", { name: "详情" })
    .first();
  // LiteLLM writes its request log in batches, so the refusal shows up after a few seconds.
  for (let attempt = 0; attempt < 10 && !(await details.isVisible()); attempt++) {
    await user.waitForTimeout(attempt && 3_000);
    await visit(user, "user-usage-failed", "/usage");
    await user.getByRole("combobox", { name: "状态" }).selectOption("failed");
    await user.getByRole("searchbox", { name: "密钥名称" }).fill(alias);
    await user.waitForLoadState("networkidle");
  }
  await details.click();
  await user.getByText("失败原因").waitFor();
  if (shots) await user.screenshot({ path: join(shots, "user-request-detail.png") });
  await user.getByRole("button", { name: "关闭" }).click();

  await user.goto(`${url}/loom/ledger`);
  await user.getByRole("combobox", { name: "类型" }).selectOption("topup");
  await user.getByRole("cell", { name: "清零" }).waitFor({ state: "detached" });
  const download = user.waitForEvent("download");
  await user.getByRole("button", { name: "导出 CSV" }).click();
  const exported = await readFile(await (await download).path(), "utf8");
  assert.equal(exported.split("\r\n").length, 4, "the header and three credits are exported");

  for (const [name, path] of [
    ["admin-overview", "/admin"],
    ["admin-prices", "/admin/prices"],
    ["admin-logs", "/admin/logs"],
    ["admin-ledger", "/admin/ledger"],
  ]) {
    await visit(admin, name, path);
  }

  await registerWithCodes(admin);
  await administratorsOwnUse(admin);

  await visit(admin, "admin-users-after", "/admin/users");
  await admin.getByRole("searchbox", { name: "搜索用户" }).fill(email);
  await admin.getByRole("row", { name: email }).getByRole("button", { name: "删除" }).click();
  await admin.getByRole("dialog").getByRole("button", { name: "删除用户" }).click();
  await admin.getByText("没有符合条件的用户。").waitFor();
  assert((await chat(key)).status >= 400, "a deleted user's key stops working");
  expectedFailure = true; // The session went with the user.
  await user.getByRole("button", { name: "退出登录" }).first().click();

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
