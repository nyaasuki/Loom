/** Online top-ups through Stripe. Until the key is saved, users see nothing of it. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { SiteAddress } from "@/components/site-address";
import { SureButton } from "@/components/sure-button";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import { Stage } from "@/dots/stage.tsx";
import { currencies, inCurrency } from "@/lib/currency.ts";
import { actions, queries, type StripeSettings } from "@/lib/data";
import { money } from "@/lib/format";
import { figure } from "@/pictures/figure.ts";
import { Field, Notice, Page, Part, TextField } from "@/ui/basics";
import { CopyField } from "@/ui/dialog";
import { Loading, LoadError } from "@/ui/table";
import { Payments } from "../payment-parts";

const EVENTS = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed",
];

export function AdminPayments() {
  const stripe = useQuery(queries.stripe());
  const settings = useQuery(queries.settings());
  const error = stripe.error ?? settings.error;
  const now = stripe.data;
  const price = now?.configured ? inCurrency(now.rate, now.currency) : null;
  const enabled = now?.enabled ?? false;
  const draw = useMemo(
    () => (now ? figure(price ? `$1 = ${price}` : "$1 = ?", enabled ? "ink" : "soft") : null),
    [now, price, enabled],
  );
  if (!now || !settings.data)
    return (
      <Page title="在线支付。" lead="正在读取。">
        {error ? <LoadError error={error} /> : <Loading />}
      </Page>
    );
  const title = enabled
    ? `用户付 ${price}，余额加 $1。`
    : now.configured
      ? "还差一步，填上站点网址。"
      : "在线支付没有开启。";
  const lead = enabled
    ? `每次可以充 ${money(now.minimum)} 到 ${money(now.maximum)}。`
    : now.configured
      ? "在那之前，用户看不到充值入口。"
      : "用户现在看不到充值入口，填好 Stripe 密钥就会出现。";
  return (
    <Page title={title} lead={lead}>
      <Stage label={`${title}${lead}`} draw={draw} className="h-[clamp(160px,26vh,250px)]" />
      <div>
        {now.configured && settings.data.site_url ? null : (
          <SiteAddress key={settings.data.site_url} saved={settings.data.site_url} />
        )}
        <StripePart key={JSON.stringify(now)} saved={now} />
        {now.configured && now.webhook_url ? (
          <WebhookHelp url={now.webhook_url} ready={now.has_webhook_secret} />
        ) : null}
      </div>
      {now.configured ? <Payments scope="all" /> : null}
    </Page>
  );
}

const amounts = (text: string) => [
  ...new Set(
    text
      .split(/[\s,，、]+/)
      .filter(Boolean)
      .map(Number),
  ),
];

function StripePart({ saved }: { saved: StripeSettings }) {
  const client = useQueryClient();
  const toast = useToast();
  const [secret, setSecret] = useState("");
  const [signing, setSigning] = useState("");
  const [currency, setCurrency] = useState(saved.configured ? saved.currency : "cny");
  const [rate, setRate] = useState(saved.configured ? String(saved.rate) : "");
  const [minimum, setMinimum] = useState(String(saved.minimum));
  const [maximum, setMaximum] = useState(String(saved.maximum));
  const [presets, setPresets] = useState(saved.presets.join("，"));
  const list = amounts(presets).sort((a, b) => a - b);
  const [low, high] = [Number(minimum), Number(maximum)];
  const wrong = list.find((amount) => !(amount >= low && amount <= high));
  const save = useMutation({
    mutationFn: () =>
      actions.saveStripe({
        secret_key: secret.trim() || null,
        webhook_secret: signing.trim() || null,
        currency,
        rate: currency === "usd" ? 1 : Number(rate),
        minimum: low,
        maximum: high,
        presets: list,
      }),
    onSuccess: async () => {
      await client.invalidateQueries();
      toast("在线支付已保存");
    },
  });
  const test = useMutation({ mutationFn: actions.testStripe });
  const sample = list[0] ?? low;
  return (
    <>
      <Part
        title="Stripe"
        text="密钥在 Stripe 后台的“开发者 / API 密钥”里。建议新建受限密钥，只给 Checkout Sessions 的写入权限。"
      >
        <form
          id="stripe"
          className="flex max-w-[640px] flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            test.reset();
            save.mutate();
          }}
        >
          <TextField
            label="密钥"
            type="password"
            autoComplete="off"
            pattern="(sk|rk)_(test|live)_\w+"
            title="以 sk_ 或 rk_ 开头"
            required={!saved.configured}
            placeholder={
              saved.configured ? `现在是 ${saved.key_hint ?? "已保存的密钥"}，不改就留空` : "sk_live_ 或 rk_live_ 开头"
            }
            hint="以 test 开头的密钥只能用来试，不会真的收钱。"
            value={secret}
            onChange={(event) => setSecret(event.target.value)}
          />
          <TextField
            label="Webhook 签名密钥（可选）"
            type="password"
            autoComplete="off"
            pattern="whsec_\S+"
            title="以 whsec_ 开头"
            placeholder={saved.has_webhook_secret ? "已保存，不改就留空" : "whsec_ 开头"}
            hint="有了它，用户付完钱关掉页面也能马上到账。"
            value={signing}
            onChange={(event) => setSigning(event.target.value)}
          />
        </form>
      </Part>
      <Part title="收多少钱" text="余额一直是美元。这里决定用户用什么货币付，付多少。">
        <div className="flex max-w-[640px] flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="收款货币">
              {(id) => <Select id={id} value={currency} options={currencies} onChange={setCurrency} />}
            </Field>
            {currency === "usd" ? null : (
              <TextField
                form="stripe"
                label="$1 余额收多少"
                before={inCurrency(0, currency).replace(/[\d.,\s]/g, "")}
                type="number"
                min="0.0001"
                step="any"
                required
                placeholder="例如 7.2"
                value={rate}
                onChange={(event) => setRate(event.target.value)}
              />
            )}
            <TextField
              form="stripe"
              label="每次最少"
              before="$"
              type="number"
              min="0.01"
              step="0.01"
              required
              value={minimum}
              onChange={(event) => setMinimum(event.target.value)}
            />
            <TextField
              form="stripe"
              label="每次最多"
              before="$"
              type="number"
              min="0.01"
              step="0.01"
              required
              value={maximum}
              onChange={(event) => setMaximum(event.target.value)}
            />
          </div>
          <TextField
            form="stripe"
            label="常用金额，用逗号分开，最多 8 个"
            placeholder="10，50，100"
            error={
              wrong !== undefined
                ? Number.isNaN(wrong)
                  ? "只能填数字。"
                  : `$${wrong} 不在最少和最多之间。`
                : list.length > 8
                  ? "最多 8 个。"
                  : null
            }
            value={presets}
            onChange={(event) => setPresets(event.target.value)}
          />
          {sample > 0 && (currency === "usd" || Number(rate) > 0) ? (
            <p className="text-muted-foreground">
              用户充 {money(sample)}，付{" "}
              <b className="text-foreground font-semibold">
                {inCurrency(sample * (currency === "usd" ? 1 : Number(rate)), currency)}
              </b>
              。
            </p>
          ) : null}
          {save.error ? <Notice tone="bad">{save.error.message}</Notice> : null}
          {test.error ? <Notice tone="bad">{test.error.message}</Notice> : null}
          {test.isSuccess ? <Notice tone="good">密钥可以用，Stripe 有回应。</Notice> : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="submit"
              form="stripe"
              busy={save.isPending}
              disabled={wrong !== undefined || list.length > 8 || low > high}
            >
              {saved.configured ? "保存" : "保存并开启"}
            </Button>
            {saved.configured ? (
              <>
                <Button variant="secondary" busy={test.isPending} onClick={() => test.mutate()}>
                  检查密钥
                </Button>
                <SureButton
                  label="关闭在线支付并删除密钥"
                  text="关闭在线支付"
                  sure="确定关闭"
                  className="ml-auto"
                  onSure={async () => {
                    await actions.deleteStripe();
                    await client.invalidateQueries();
                    toast("在线支付已关闭，密钥已删除");
                  }}
                />
              </>
            ) : null}
          </div>
        </div>
      </Part>
    </>
  );
}

function WebhookHelp({ url, ready }: { url: string; ready: boolean }) {
  return (
    <Part
      title="Webhook"
      text={
        ready
          ? "已经设置好。用户付完钱，Stripe 会马上通知 Loom。"
          : "可以不设置。用户回到页面时会核对，没回来的由后台定时核对。"
      }
    >
      <div className="flex max-w-[640px] flex-col gap-4">
        <CopyField label="在 Stripe 的“开发者 / Webhook”里添加这个地址" value={url} />
        <CopyField label="订阅这三个事件" value={EVENTS.join("\n")} />
      </div>
    </Part>
  );
}
