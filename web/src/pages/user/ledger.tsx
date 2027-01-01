import { Page } from "@/ui/basics";
import { LedgerView } from "../ledger-view";

export function UserLedger() {
  return (
    <Page title="余额流水" lead="这里记录充值和调整。每次调用的花费在“用量与请求”里。">
      <LedgerView scope="mine" />
    </Page>
  );
}
