import { getRouteApi } from "@tanstack/react-router";
import { Page } from "@/ui/basics";
import { LedgerView } from "../ledger-view";
import { UserFilter } from "./user-filter";

const route = getRouteApi("/shell/admin/ledger");

export function AdminLedger() {
  const { user } = route.useSearch();
  return (
    <Page title="余额流水" lead="每次充值、扣减和限制变更都会留下记录，不能修改或删除。">
      {user ? <UserFilter user={user} to="/admin/ledger" /> : null}
      <LedgerView key={user} scope="all" userId={user} />
    </Page>
  );
}
