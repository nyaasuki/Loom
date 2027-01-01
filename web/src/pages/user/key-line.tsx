import { getRouteApi } from "@tanstack/react-router";
import { KeyLine } from "../line";

const route = getRouteApi("/shell/keys/$token");

export function UserKeyLine() {
  return <KeyLine token={route.useParams().token} scope="mine" />;
}
