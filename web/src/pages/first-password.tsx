import { PasswordForm } from "./password-form";
import { SignedOutPage } from "@/layout/signed-out.tsx";

export function FirstPassword() {
  return (
    <SignedOutPage title="修改初始密码" lead="修改后才能进入控制台。">
      <PasswordForm />
    </SignedOutPage>
  );
}
