# Loom

> [!WARNING]
> **开发中。** 功能、界面和数据结构随时可能变化，网页端之后还会大改。目前只用模拟模型测试过，没有接过真实供应商，请不要用在生产环境。

Loom 是一个可以自己部署的大模型 API 网关。它用 [LiteLLM](https://github.com/BerriAI/litellm) 转发请求和统一接口，在上面加了自己的网页端、用户余额和价格同步。用户拿到一个密钥，就能用兼容 OpenAI 的接口调用你接入的所有模型，花费从余额里扣。

## 现在能做什么

**管理员控制台**（`/loom/admin`）

- 用户：新建、编辑、删除，设置角色、可用模型和限速
- 余额：充值、批量充值、扣减、清零、改为不限额度，每次变动都有流水
- 注册与兑换码：批量生成单次使用的兑换码，查看谁用了哪个，选择关闭注册、凭兑换码注册或开放注册
- 密钥：创建、编辑、停用、删除，把密钥绑定到用户
- 模型：添加、编辑、停用、测试连接，单独定价或跟随官方价格
- 故障切换：给模型设置备用模型，调整重试次数、超时和分流方式
- 加价倍率：统一加价，或按供应商分别加价，用户看到和支付的都是加价后的价格
- 价格同步：默认每天从 LiteLLM 官方价格表更新，并记录变化
- 请求日志：按用户、模型、密钥和状态筛选，查看失败原因

**普通用户控制台**（`/loom/`）

- 自己注册账号，用兑换码充值
- 查看余额、用量趋势、请求记录和余额流水
- 创建、编辑和删除自己的密钥，查看可用模型和价格
- 在网页里和模型对话，直接测试效果

**余额控制**

- 余额用完后，请求会被直接拒绝
- 可以拒绝调用没有价格的模型，避免绕过余额

还没有邮箱验证、自助找回密码、在线支付、团队管理和余额不足通知。

## 快速开始

需要 Docker 和 Docker Compose。

```bash
git clone --depth 1 https://github.com/nyaasuki/Loom.git && cd Loom
cp deploy/.env.example deploy/.env      # 按里面的说明填好密钥和密码
docker compose -f deploy/docker-compose.yml up -d --build
```

打开 <http://localhost:4000/loom/>，用 `deploy/.env` 里的 `UI_USERNAME` 和 `UI_PASSWORD` 登录。然后添加模型，新建用户并充值，用户就可以登录并创建密钥了。

`LITELLM_SALT_KEY` 设置后不要再改，否则数据库里保存的供应商密钥会无法解密。

## 余额怎么算

余额的单位是美元。可用余额等于累计充值减去已经花掉的金额，花费由 LiteLLM 按模型价格计算。

- 余额大于 0 时，请求就能开始。最后一次请求的花费可能超过剩余余额，所以余额可能略低于 0。
- LiteLLM 会为进行中的请求预留费用。请求没有写 `max_tokens` 时按模型的最大输出预留，余额很少的用户能同时发起的请求会变少。
- 没有绑定用户的密钥不受余额限制。没有价格的模型不扣余额，除非在模型页打开“拒绝调用没有价格的模型”。管理员概览页会提醒这两种情况。
- 设置加价后，花费按“模型价格 ×（1 + 加价）+ 每次请求加收”计算。供应商有单独设置时不再叠加默认加价。LiteLLM 会在接口的响应头里写出原价和加价金额，用户能看到。
- 发生故障切换时，花费按实际回答的模型计算。用户不需要有备用模型的权限。
- 对话测试从自己的余额扣费。LiteLLM 另外限制每次登录最多花 1 美元，可以在 `deploy/proxy.yaml` 的 `litellm_settings` 里用 `max_ui_session_budget` 调整。
- 不要绕过控制台、直接用 LiteLLM 的接口给用户设置 `max_budget` 或 `budget_duration`，那样不会留下流水。

## 自助注册

默认关闭，在管理员控制台的“注册与兑换码”里打开。

- **凭兑换码：** 有兑换码才能注册，金额直接进入余额。适合对外发放。
- **开放：** 任何人都能注册，初始余额为 0。同一地址每小时最多注册 20 个，按每个工作进程分别计算。
- 注册时不验证邮箱是否属于本人，所以不要把邮箱当作身份证明。
- 代理前面有 Nginx 之类的反向代理时，要在 `deploy/proxy.yaml` 的 `general_settings` 里设置 `use_x_forwarded_for: true`，否则所有人会被当成同一个地址。
- 数据库里只保存兑换码的哈希值，完整的兑换码只在生成时显示一次。

## 仓库结构

| 目录 | 内容 |
| --- | --- |
| `web/` | 网页端，React 和 TypeScript |
| `server/` | 余额、价格同步和控制台接口，Python，挂载在 LiteLLM 代理里 |
| `deploy/` | 镜像、Docker Compose 和代理配置 |
| `upstream/` | LiteLLM v1.116.0 的完整源码，可以直接修改 |
| `scripts/` | 核对和升级 `upstream/` 的脚本 |
| `PATCHES.md` | 对 `upstream/` 做过的每一处改动 |

本地开发、测试和升级 LiteLLM 的步骤在 [docs/development.md](docs/development.md)。

## 许可

`upstream/` 是 [BerriAI/litellm](https://github.com/BerriAI/litellm) 的源码，遵循 [upstream/LICENSE](upstream/LICENSE)：大部分内容是 MIT 许可，`upstream/litellm/enterprise/` 使用单独的商业许可。Loom 与 BerriAI 没有关联。
