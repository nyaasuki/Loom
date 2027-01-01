import { getRouteApi } from "@tanstack/react-router";
import { ChangesView } from "../ledger-view";
import { UserFilter } from "./user-filter";

const route = getRouteApi("/shell/admin/ledger");

export function AdminLedger() {
  const { user } = route.useSearch();
  return (
    <ChangesView key={user} scope="all" userId={user}>
      <UserFilter user={user ?? ""} to="/admin/ledger" />
    </ChangesView>
  );
}
