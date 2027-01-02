# 控制台接口

`/loom/api` 下面供网页端使用的接口。这里只写字段和规则，启动和测试方法见 [development.md](development.md)。

**通用规则**

- 认证：`Authorization: Bearer <登录会话的密钥>`。`/me` 开头的接口只返回本人的数据，管理员也能用。`/admin` 开头的只有管理员能用。
- 时间都是带时区的 ISO 8601。金额单位是美元。
- 分页参数是 `page`（从 1 开始）和 `page_size`，返回 `total` 和 `items`。
- 出错时返回 `{"detail": ...}`。422 表示参数不对。
- 用户能读到的内容里没有渠道、供应商、接口地址和部署编号。

## 请求

LiteLLM 大约每 10 秒把请求写进日志一次，所以新请求会晚几秒出现。

一条请求的字段：

| 字段 | 说明 |
| --- | --- |
| `id` | 请求编号 |
| `at` `seconds` | 开始时间、耗时（秒） |
| `model` | 用户调用的模型名 |
| `key` `key_alias` | 密钥标识（同密钥列表里的 `token`）、密钥名称 |
| `spend` `prompt_tokens` `completion_tokens` | 花费、输入和输出 tokens |
| `failed` | 是否失败 |
| `moved` | 是否经过了不止一个分组或模型，被跳过的也算 |
| `team_id` `team_name` | 用团队密钥发出的请求属于哪个团队，花的是团队余额。为空表示花自己的余额 |
| `charge` | `{group, name, ratio}`，实际收费的分组和倍率。没有走分组时为空 |
| `steps` | 依次经过的每一步：`{model, group, name, result, kind, code, seconds}`。`result` 是 `answered`、`failed` 或 `skipped`（暂停或到了限速，没有发送） |
| `error` | 失败时为 `{kind, code, message}`，否则为空 |

管理员另有 `user_id`、`user_email`、`user_alias`，每一步另有 `deployment`、`channel`、`channel_name`，`error.message` 是供应商的原文。升级前的旧记录没有 `channel`。

| 接口 | 参数 | 返回 |
| --- | --- | --- |
| `GET /me/requests`、`GET /admin/requests` | 必填 `since` `until`，可选 `model` `key` `result`（`answered` 或 `failed`）`moved=true`，分页。管理员可加 `user_id` | `total` `items`，新的在前 |
| `GET /me/requests/latest`、`GET /admin/requests/latest` | 可选 `after` `limit`（默认 50，最多 200） | `cursor` `items`，旧的在前。第一次不带 `after`，以后把上次的 `cursor` 放进 `after`，不会重复。运行超过 1 小时的请求可能不出现在这里，但列表里有 |
| `GET /me/requests/over-time`、`GET /admin/requests/over-time` | 同列表的筛选，加 `parts`（1 到 100，默认 24） | `items`，每段 `{at, requests, failed, moved, spend}`，没有请求的段也在 |
| `GET /me/requests/by-group`、`GET /admin/requests/by-group` | 可选 `key` | 近 7 天，`items` 每项 `{group, down, answered, failed, skipped, models: [{model, answered, failed, skipped}]}`。一次请求在同一分组里重试多次只算一次 |
| `GET /admin/traffic` | 必填 `since`，可选 `limit`（默认 2000，最多 10000） | `users` `requests` `spend` 是总数，`items` 按花费从高到低，每项 `{user_id, user_email, user_alias, requests, spend, available}` |

`/me/requests` 开头的接口包含本人用团队密钥发出的请求。列表、`over-time` 和 `ranking` 加 `own_balance=true` 时只算花自己余额的。管理员的对应接口可以按 `user_id`（包括这个人用团队密钥发出的）和 `team_id` 筛选。

`down` 表示这个分组在半小时内最近 3 次都失败，成功回答一次就恢复。

## 账户

| 接口 | 说明 |
| --- | --- |
| `GET /me` | `low_balance_threshold` 是实际生效的提醒线，`own_low_balance_threshold` 为真表示是本人单独设的。`balance` 里的 `full` 是最近一次充值或兑换后的余额，不限额度或没有充值过时为空 |
| `PATCH /me` | `{alias?, low_balance_threshold?}`。没写的字段不变，提醒线传空值表示跟随全站 |
| `GET /me/sessions` | 登录中的设备，每项 `{id, current, agent, address, created_at, seen_at, expires_at}`。打开控制台读取 `GET /me` 时记录，没打开过的 `agent` 为空 |
| `DELETE /me/sessions/{id}` | 退出一台设备，可以是当前这台 |
| `DELETE /me/sessions` | 退出其他全部设备，返回 `{ended}` |
| `GET /admin/users` | 每行另有 `full` 和 `low_balance_threshold`（空值表示跟随全站） |
| `PUT /admin/users/low-balance` | `{user_id, low_balance_threshold}`，空值表示跟随全站 |
| `POST /admin/session/uncap` | 解除管理员当前登录会话的 1 美元上限。管理员对话前调用一次 |

## 标签与加价

标签是模型的类型，例如 Claude、DeepSeek。标签按顺序匹配，模型名称包含其中一个关键词就算符合，用第一个符合的，所以一个模型最多有一个标签。两个字母以内的关键词只匹配一个词的开头。没有符合的归入“其他模型”，在接口里标签名为空字符串。

| 接口 | 说明 |
| --- | --- |
| `GET /admin/tags` | `items` 按匹配顺序，每项 `{name, icon, keywords, markup, models}`，`models` 是用户能调用的、归入这个标签的模型名。`other` 是其他模型的加价。`changes` 见下文 |
| `PUT /admin/tags` | `{items: [{name, icon, keywords, markup, was}], other}`，整份替换，顺序就是匹配顺序。改名时 `was` 填原名，密钥里为它排过的顺序会跟着改 |
| `POST /admin/tags/convert` | 把旧版按供应商的加价改成按标签的加价 |

`markup` 是 `{percentage, fixed_amount}`，为空时跟随 `other`。`percentage` 是比例，0 为基准价，0.2 上涨 20%，-0.2 下调 20%，范围 -1 到 10。`fixed_amount` 是每次请求加收的美元，不能小于 0，查不到价格时不加收。

用户付的价格是 `基准价 × (1 + 标签加价) × 分组倍率`，每次加收也乘以分组倍率。

旧版的加价按供应商保存在 LiteLLM 的 `cost_margin_config` 里，改完之前继续生效。换成标签后价格都不变时自动改。有模型的价格会变时不自动改，`changes` 列出这些模型，每项 `{model, before, after}`，由管理员决定。同一标签有几种加价时取最高的。

## 分组

| 接口 | 说明 |
| --- | --- |
| `GET /me/groups` | 当前用户能用的分组。`items` 每项 `{id, name, icon, note, ratio, tags, automatic, sources}`，按推荐顺序。`tags` 每项 `{name, icon}`，只有这些分组里有模型的标签 |
| `GET /admin/groups` | 全部分组，另有 `channels`、`together`、`enabled`、`selectable`、`members` |
| `POST /admin/groups`、`PUT /admin/groups/{id}` | `{name, icon, note, ratio, channels, together, enabled, selectable, automatic, members}` |
| `PUT /admin/groups/order` | `{groups}`，推荐顺序 |

- `tags` 由分组里的模型得出，不能填写。
- `channels` 按调用的先后排列，`together` 里的渠道与前一个按权重分摊请求。
- `automatic` 为真时分组加入推荐顺序，新分组默认加入，排在最后。
- `selectable` 为假时，只有 `members` 里的用户能用。`members` 不填则不改动。
- `sources` 说明每个标签现在由什么回答：`{标签: [编号]}`。两个分组的编号相同，说明它们依赖同一个来源，不能互为备用；编号为空，说明现在无法回答。编号只在这一次返回里有意义，不代表具体渠道。

密钥的 `loom_groups` 是 `{groups, tags}`。`tags` 是为某个标签排的顺序，`{标签: [分组]}`。没有排过的标签，用 `groups` 里有这种模型的分组；`groups` 里没有这种模型的分组、或者 `groups` 为 null 时，用推荐顺序。`groups` 是空数组时什么都不能调用。一次请求里每个渠道只试一次。用户的分组都没有这个模型时返回 403。

## 模型价格

| 接口 | 说明 |
| --- | --- |
| `PUT /admin/settings` | `{off_peak_prices}`，是否使用官方价里的闲时优惠，默认关闭。对所有带闲时价的模型生效，其他工作进程最多 5 秒后生效 |
| `PUT /admin/models/price` | `{name, price}`，`price` 是 `{input, output}`，单位是每个 token 的美元，对所有渠道里的同名模型生效。为空时改回官方价 |

`GET /admin/models` 的每个模型和 `GET /me/models` 的每个 `offers` 另有 `off_peak`：`{input, output, hours}`。`hours` 是一周里便宜的小时，从 UTC 周一 0 点数起，0 到 167。开关关闭、模型没有闲时价或单独定价时为空。一个分组有几个渠道时，只算它们都便宜的小时。

## 模型测试

测试会向供应商发一次真实请求，可能产生少量费用，所以定时测试默认关闭。

| 接口 | 说明 |
| --- | --- |
| `POST /admin/models/{id}/check` | 测一个模型，返回 `{ok, ms, error}`。“测试全部”由网页端逐个调用，建议同时不超过 5 个 |
| `GET /admin/models/health` | 可选 `days`（默认 7，最多 30）。`every_hours` 是定时间隔，0 为关闭。`items` 每项 `{model_id, checks, passed, points}`，`points` 是最近 48 次的 `{at, ok, ms, error}`，旧的在前。没有测过的模型不在里面 |
| `PUT /admin/settings` | 新增 `model_check_hours`，0 到 720 |

## 渠道的上游模型

| 接口 | 说明 |
| --- | --- |
| `GET /admin/channels/{id}/offered-models` | 当场向上游读取模型列表，`items` 每项 `{target, priced}`。`target` 是上游的模型名，`priced` 是添加后有没有价格。读不到时返回 502 和上游的原因，供应商没有模型列表时返回 400 |
| `PUT /admin/channels/{id}/follow` | `{enabled}`，打开或关闭自动更新。打开时先检查一次，读不到列表就不会打开。返回 `{added, unpriced, paused, resumed}`，都是模型名，`unpriced` 是 `added` 里因为没有价格而停用的 |

`GET /admin/channels` 的每个渠道另有 `follow`，从没打开过时为空：`{automatic, checked_at, error, changed_at, changes}`。`error` 是最近一次检查失败的原因，`changes` 是最近一次有变化时的结果，字段同上。

自动更新的规则：

- 每 6 小时检查一次，失败后 1 小时再试。列表为空也算失败，不改动任何模型。
- 打开时渠道里没有模型，就添加上游的全部模型。已经有模型的，只添加以后新出现的。管理员移除过的不会再加回来。
- 曾在上游列表里、后来消失的模型会停用，不会删除，重新出现时恢复。从没出现在列表里的模型不受影响。
- 没有价格的新模型添加后是停用的，有了价格以后一小时内启用。
- 管理员重新启用的模型不会再被停用，除非它回到列表后又消失。

模型的 `paused` 说明自动更新为什么停用它：`gone`（上游已下架）或 `unpriced`（没有价格），其他情况为空。

### 中转渠道的官方价

LiteLLM 按供应商查价。中转站的供应商是 OpenAI，所以它查不到 Claude、Gemini 等模型的价格。Loom 按模型名在价格表里找原厂的价格，写进模型的 `base_model`，实际扣费和页面显示都按它算。

| 接口 | 说明 |
| --- | --- |
| `POST /admin/prices/official/refresh` | 立即给没有价格的模型找官方价，返回 `{changed}`，即找到几个。添加、自动更新时也会找，平时每小时找一次 |

- 适用的供应商是 OpenAI、OpenRouter 和 LiteLLM。名称必须与原厂的完全相同，不猜测，也不用其他平台的价格。不分大小写，可以带厂商前缀，例如 `google/gemini-2.5-pro`。Claude 的版本号可以写成 `4.5`，也可以带 `-thinking`。
- 已有价格、单独定价（包括定为 0）和自己填了 `base_model` 的模型不受影响。
- 加价按模型的标签算，与供应商无关。
- 修改上游模型名时，把 `base_model` 设成新的名称再调用上面的接口，就会重新匹配。LiteLLM 不能把这个字段清空。

模型的 `priced_as` 是套用的那一行，没有套用时为空。`tiered` 为真表示价格随请求长度分档，`input` 和 `output` 是最高档，实际扣费按所在的档算。

## 登录前的开关

| 接口 | 说明 |
| --- | --- |
| `GET /features` | 不用登录。`registration`：`closed`、`code` 或 `open`。`email_code`：注册是否要先收邮箱验证码。`password_reset`：是否显示“忘记密码”。`payments`：在线充值的条件，没启用时为空 |
| `POST /register/email-code` | `{email}`，发送 6 位验证码，10 分钟有效。一分钟内重复请求返回 429 |
| `POST /register` | `email_code` 为真时必须带 `email_code` 字段。验证码错或过期返回 403，输错 5 次要重新发 |
| `POST /password/forgot` | `{email}`，不管账号是否存在都返回 `{sent: true}`。一分钟内只发一封 |
| `POST /password/reset` | `{token, password}`。链接是 `/loom/reset-password#<token>`，30 分钟有效，只能用一次，失效时返回 410。成功后其他设备全部退出，要重新登录 |

邮箱相关的开关要同时满足两个条件才生效：填了发信邮箱，填了站点网址 `site_url`。

## 在线充值

| 接口 | 说明 |
| --- | --- |
| `features.payments` | `{currency, rate, minimum, maximum, presets}`。金额是到账的美元，`rate` 是每 1 美元余额收多少 `currency`，例如 `cny` 和 7.2 |
| `POST /me/payments` | `{amount}`，美元，最多两位小数。返回 `{id, url}`，跳转到 `url` 付款。不限额度的账户返回 409 |
| 付款后返回的页面 | `/loom/ledger?payment=<id>`，取消时再加 `&cancelled=1` |
| `POST /me/payments/{id}/refresh` | 向 Stripe 查询并入账，返回这笔充值。回到页面时调用，`status` 是 `open` 或 `processing` 时每隔几秒再问一次 |
| `GET /me/payments`、`GET /admin/payments` | 分页。每项 `{id, user_id, user_email, user_alias, credit, charged, currency, status, created_at, credited_at}`。`credit` 是美元，`charged` 是该货币的最小单位（日元没有小数）。管理员可加 `user_id` `status`。状态有 `open`、`processing`（付了但还没到账）、`paid`、`failed`、`expired` |
| `POST /admin/payments/{id}/refresh` | 管理员代为查询 |
| `GET` `PUT` `DELETE /admin/stripe` | 提交 `{secret_key, webhook_secret, currency, rate, minimum, maximum, presets}`，两个密钥传空值表示不改，`webhook_secret` 传空字符串表示删除。返回 `configured` `enabled` `key_hint` `has_webhook_secret` `webhook_url` 和收费条件。没填站点网址时 `enabled` 为假 |
| `POST /admin/stripe/test` | 检查密钥能不能用，失败时返回 502 和原因 |

入账在余额流水里的类型是 `payment`。可选货币：`usd` `eur` `gbp` `cny` `hkd` `jpy` `sgd` `aud` `cad`。

## 邮箱与通知

| 接口 | 说明 |
| --- | --- |
| `GET` `PUT` `DELETE /admin/mail` | 提交 `{host, port, security, username, password, sender, sender_name}`，`security` 是 `tls`、`starttls` 或 `none`。密码传空值表示不改，但换了服务器或账号时必须重新填。返回时只有 `has_password`，`failed_at` 和 `failure` 是最近一次发送失败 |
| `POST /admin/mail/test` | `{to}`，发一封测试邮件，失败时返回 502 和原因 |
| `GET /admin/settings` | 全部设置的当前值 |
| `PUT /admin/settings` | 新增 `site_url`、`verify_email`（注册要验证邮箱）、`notify_users`（给用户发余额提醒）、`notify_emails`（同时通知的管理员邮箱）、`webhook_url`、`webhook_format`（`json` `feishu` `dingtalk` `wecom` `slack`）、`guide` |
| `POST /admin/webhook/test` | 发一条测试消息 |
| `PATCH /me` 的 `balance_mail` | 本人是否接收余额提醒邮件，`GET /me` 里有当前值 |

余额第一次低于提醒线时通知一次，用完时再通知一次，充值到提醒线以上后重新计算。

## 用量排行

`GET /me/requests/ranking`、`GET /admin/requests/ranking`

参数同请求列表的筛选，加 `by` 和 `limit`（默认 20，最多 200）。`by` 可以是 `model`、`key`、`group`，管理员另有 `user`、`team`、`channel`、`provider`。返回 `total`（一共有几个）和 `items`，按花费从高到低，每项 `{id, name, requests, failed, spend, prompt_tokens, completion_tokens}`。`id` 为空表示没有归属，例如没走分组的请求。`name` 为空表示已经删除或没有名字。

## 公告和接入说明

| 接口 | 说明 |
| --- | --- |
| `GET /me/announcements` | 正在展示的公告，置顶的在前，每项 `{id, title, body, level, pinned, starts_at, ends_at, created_at, updated_at, seen}`。`body` 是 Markdown，`level` 是 `info` 或 `warning` |
| `POST /me/announcements/seen` | 全部标为已读。公告改过以后重新变成未读 |
| `GET` `POST /admin/announcements`，`PUT` `DELETE /admin/announcements/{id}` | 提交 `{title, body, level, pinned, starts_at, ends_at}`，不写开始时间表示立即展示 |
| `GET /me/guide` | `{base_url, text}`。`base_url` 为空时用当前网址。`text` 是管理员在设置 `guide` 里补充的 Markdown |

`body` 和 `text` 里的 HTML 不可信，显示时必须去掉。

## 团队

团队有自己的余额。成员为团队建的密钥只花团队的钱，不动个人余额。管理者（`manager`）管理成员和全部团队密钥，普通成员（`member`）只管自己建的。系统管理员不用加入，就有每个团队的管理者权限。

| 接口 | 说明 |
| --- | --- |
| `GET /me/teams` | 我加入的团队，每项是团队字段加 `role` |
| `GET /teams/{id}` | 团队字段，加 `manager`（我能不能管理）、`balance`（同 `GET /me` 里的）和 `members`，每个成员 `{user_id, user_email, user_alias, role, created_at, key_count, spend}`。没有加入的团队返回 404 |
| `POST /teams/{id}/members` | `{email, role}`，只能添加已经注册的账号。没有这个账号返回 404，已经在团队里返回 409 |
| `PUT /teams/{id}/members/{user_id}` | `{role}` |
| `DELETE /teams/{id}/members/{user_id}` | 移出成员，他为这个团队建的密钥一起删除。任何人都可以移出自己 |
| `GET /teams/{id}/keys` | 每项 `{token, key_name, key_alias, spend, max_budget, models, blocked, expires, created_at, last_active, groups, user_id, user_email, user_alias}`，`groups` 是 `{groups, tags}` 或空，`user_id` 是建密钥的人。普通成员只看到自己的 |
| `POST /teams/{id}/keys` | `{key_alias, models?, max_budget?, duration?, groups?}`，返回 `{key, token}`，完整密钥只显示这一次 |
| `PATCH /teams/{id}/keys/{token}` | 字段同 `PATCH /me/keys/{token}` |
| `DELETE /teams/{id}/keys/{token}` | 删除密钥 |
| `GET /teams/{id}/ledger` | 余额流水，分页 |
| `GET /teams/{id}/requests`、`/latest`、`/over-time`、`/ranking` | 参数同 `/me/requests`。管理者看全队，普通成员只看自己的。每条请求另有 `user_id` `user_email` `user_alias`，排行的 `by` 另有 `user` |
| `GET /admin/teams` | 可选 `search`，分页。团队字段：`{id, name, models, rpm_limit, tpm_limit, blocked, created_at, spend, max_budget, available, full, member_count, key_count}` |
| `POST /admin/teams` | `{name, models?, rpm_limit?, tpm_limit?}`，返回 `{id}`。新团队余额为 0，`models` 为空表示全部模型 |
| `PATCH /admin/teams/{id}` | 同上，另有 `blocked`（停用）。没写的字段不变 |
| `DELETE /admin/teams/{id}` | 团队的密钥一起删除，剩余余额作废，流水保留 |
| `POST /admin/teams/{id}/balance` | `{kind, amount?, note?}`，请求头带 `Idempotency-Key`，规则同用户余额 |

密钥能选哪些分组，看建密钥的人有哪些分组的权限。团队的可用模型和限速由团队决定，不看个人的设置。

## 管理员操作记录

`GET /admin/operations`，可选 `operator_id` `target` `since` `until`，分页。每项 `{id, operator_id, operator_email, operator_alias, action, target, target_email, fields, details, address, created_at}`。

`action` 是请求方法和路径，例如 `POST /user/update`，中文名称由网页端对应。`fields` 是改了哪些字段，`details` 只包含确定不是密钥或密码的字段的值。只记录成功的改动，保留 180 天。
