import { zodResolver } from "@hookform/resolvers/zod";
import { loginRequestSchema } from "@ghar/contracts";
import { useState } from "react";
import { useForm } from "react-hook-form";
import type { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NOTICE_TEXT } from "./auth-types";
import { AuthLayout, FieldError, FormAlert, Notice } from "./auth-layout";
import { loginErrorMessage } from "./auth-messages";
import { SignOutUnconfirmed } from "./sign-out-unconfirmed";
import { useAuth } from "./use-auth";

type LoginFormValues = z.input<typeof loginRequestSchema>;

export function LoginPage() {
  const { state, actions } = useAuth();
  const [formError, setFormError] = useState<string | undefined>(undefined);
  const form = useForm<LoginFormValues>({
    resolver: zodResolver(loginRequestSchema),
    defaultValues: { email: "", password: "" },
  });
  const { errors, isSubmitting } = form.formState;
  const notice = state.status === "ready" && state.phase === "signedOut" ? state.notice : undefined;

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(undefined);
    try {
      await actions.signIn(values.email, values.password);
    } catch (error) {
      setFormError(loginErrorMessage(error));
      form.setValue("password", "");
      form.setFocus("password");
    }
  });

  return (
    <AuthLayout title="Sign in">
      {notice === "signOutUnconfirmed" ? (
        <SignOutUnconfirmed />
      ) : notice ? (
        <Notice text={NOTICE_TEXT[notice]} />
      ) : null}
      <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="login-email">Email</Label>
          <Input
            id="login-email"
            type="email"
            autoComplete="username"
            autoFocus
            inputMode="email"
            aria-invalid={errors.email ? true : undefined}
            aria-describedby={errors.email ? "login-email-error" : undefined}
            {...form.register("email")}
          />
          <FieldError id="login-email-error" text={errors.email?.message} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="login-password">Password</Label>
          <Input
            id="login-password"
            type="password"
            autoComplete="current-password"
            aria-invalid={errors.password ? true : undefined}
            aria-describedby={errors.password ? "login-password-error" : undefined}
            {...form.register("password")}
          />
          <FieldError id="login-password-error" text={errors.password?.message} />
        </div>
        <FormAlert text={formError} />
        <Button type="submit" className="w-full" disabled={isSubmitting}>
          {isSubmitting ? "Signing in..." : "Sign in"}
        </Button>
      </form>
    </AuthLayout>
  );
}
