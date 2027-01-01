# 开发

## 本地运行

需要 Python 3.11 以上、Node 22 和 Postgres。下面的命令都从仓库根目录运行。

```bash
uv venv && source .venv/bin/activate
uv pip install "litellm[proxy,extra_proxy]==1.116.0" pytest ruff
python scripts/apply_upstream.py upstream     # 把 upstream/ 里的改动装进这个环境，每次改完都要再运行
prisma generate --schema "$(python -c 'import litellm, pathlib; print(pathlib.Path(litellm.__file__).parent / "proxy/schema.prisma")')"
npm --prefix web ci && npm --prefix web run build

cd server
export PYTHONPATH=$PWD LITELLM_WORKER_STARTUP_HOOKS=loom_server.hook:install
export DATABASE_URL=... LITELLM_MASTER_KEY=... LITELLM_SALT_KEY=... UI_USERNAME=... UI_PASSWORD=...
litellm --config ../deploy/proxy.yaml --port 4000
```

改前端时另开一个终端运行 `npm --prefix web run dev`，打开它给出的地址加 `/loom/`，接口请求会转发到 4000 端口。

LiteLLM 官方网页端 `/ui` 已停用，访问会跳转到 `/loom/`。设置环境变量 `LOOM_KEEP_UPSTREAM_UI=true` 可以恢复。

控制台接口的字段写在 [api.md](api.md)。

## 测试

```bash
npm --prefix web test                 # 前端单元测试
cd server && python -m pytest         # 设置 LOOM_URL、LOOM_MASTER_KEY、LOOM_TEST_MODEL、DATABASE_URL 后包含接口测试
npm --prefix web run test:browser     # 两个控制台的浏览器全流程，变量见 web/e2e/console.mjs
```

浏览器测试要先运行 `npm --prefix web run build`。只想跑其中几段时设置 `LOOM_TEST_PARTS`，例如 `LOOM_TEST_PARTS=groups,team`。

邮件、提醒和在线充值的测试会自己启动假的邮件服务器和 Stripe，代理要先设置 `LOOM_JOB_SECONDS=3` 和 `LOOM_STRIPE_URL=http://127.0.0.1:4998`。代理在容器里时，再给测试设置 `LOOM_TEST_HOST`，值是容器访问本机用的地址。自助注册按地址限制次数，连续运行接口测试前要重启代理。

接口测试和浏览器测试会新建并删除测试用户和模型，还会改价格记录，只能对测试环境运行。每个 PR 都会在 GitHub 上构建镜像并运行全部测试。

## 修改 LiteLLM

能在 `server/` 或 `web/` 里实现的功能，不要改 `upstream/`。必须改时：

1. 改 `upstream/litellm/` 里的文件，改动尽量小。
2. 在 [PATCHES.md](../PATCHES.md) 里登记这个文件。
3. 提交后运行 `python scripts/upstream.py check` 核对。

镜像以同版本的 LiteLLM 官方镜像为底，构建时把 `upstream/litellm/` 里改过的 Python 文件覆盖进去。`rust/`、`proxy-extras/`（数据库迁移）、`enterprise/`、`ui/` 和依赖列表的改动不会进入镜像，需要改它们时要换成从源码完整构建。

用户余额等于 `LiteLLM_UserTable.max_budget` 减去 `spend`，团队余额用 `LiteLLM_TeamTable` 里的同名字段。Loom 建的团队密钥不绑定用户，只扣团队余额。直接用 LiteLLM 接口建的、同时属于用户和团队的密钥，要靠代理配置里的 `apply_user_budget_to_team_keys: true` 才受用户余额限制，`deploy/proxy.yaml` 已经设置。

## 升级 LiteLLM

```bash
python scripts/upstream.py sync v1.117.0
```

它会把新版本合并进 `upstream/`，保留我们的改动，并更新 `deploy/Dockerfile` 里的版本号。建议只跟正式版，不跟带 `rc` 或 `dev` 的版本。

1. 有冲突时，脚本会列出文件。按 PATCHES.md 的说明逐个解决。
2. 更新 README 和本页里写的版本号，提交后开 PR，等测试跑完。
3. 测试失败时，先看 `server/loom_server/upstream.py` 和 `web/src/lib/data.ts`。对 LiteLLM 内部和接口的依赖都集中在这两个文件。
