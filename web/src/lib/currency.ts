/** The currencies Stripe may charge here. The names are for people, the signs for amounts. */
export const currencies = [
  { value: "cny", text: "人民币" },
  { value: "usd", text: "美元" },
  { value: "hkd", text: "港币" },
  { value: "eur", text: "欧元" },
  { value: "gbp", text: "英镑" },
  { value: "jpy", text: "日元" },
  { value: "sgd", text: "新加坡元" },
  { value: "aud", text: "澳元" },
  { value: "cad", text: "加元" },
] as const;

export function inCurrency(amount: number, currency: string): string {
  return amount.toLocaleString("zh-CN", {
    style: "currency",
    currency: currency.toUpperCase(),
    currencyDisplay: currency === "usd" ? "narrowSymbol" : "symbol",
  });
}

/** Stripe counts in the smallest unit, and yen have no smaller one. */
export const charged = (units: number, currency: string) =>
  inCurrency(currency === "jpy" ? units : units / 100, currency);
