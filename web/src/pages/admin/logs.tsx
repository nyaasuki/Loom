import { getRouteApi } from "@tanstack/react-router";
import { Page } from "@/ui/basics";
import { RequestLog } from "../usage-parts";
import { UserPicker } from "../pickers";

const route = getRouteApi("/shell/admin/logs");

export function AdminLogs() {
  const { user } = route.useSearch();
  const navigate = route.useNavigate();
  return (
    <Page title="请求日志">
      <div className="max-w-xs">
        <UserPicker
          label="用户"
          none="全部用户"
          value={user ?? ""}
          onChange={(next) => navigate({ search: next ? { user: next } : {} })}
        />
      </div>
      <RequestLog key={user} scope="all" userId={user} />
    </Page>
  );
}
