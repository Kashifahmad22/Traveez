import { zodResolver } from "@hookform/resolvers/zod";
import { newPasswordSchema } from "@ghar/contracts";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { useNavigate } from "react-router";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AuthLayout, FieldError, FormAlert } from "@/features/auth/auth-layout";
import { GENERIC_AUTH_MESSAGE, NETWORK_MESSAGE } from "@/features/auth/auth-messages";
import { useAuth } from "@/features/auth/use-auth";
import { authApi } from "@/lib/api/instance";
import { ApiError } from "@/lib/api/errors";

export const INVALID_ACTIVATION_MESSAGE =
  "This activation link is invalid or has expired. Ask your administrator for a new one.";

const activateFormSchema = z
  .object({
    password: newPasswordSchema,
    confirmPassword: z.string(),
  })
  .refine((v) => v.password === v.confirmPassword, {
    error: "Passwords do not match",
    path: ["confirmPassword"],
  });
type ActivateFormValues = z.input<typeof activateFormSchema>;

/** Reads `token` from a `#token=...` fragment. Returns undefined when absent or empty. */
export function readTokenFromHash(hash: string): string | undefined {
  const token = new URLSearchParams(hash.replace(/^#/, "")).get("token");
  return token ? token : undefined;
}

/**
 * Invitation landing page. The token travels in the URL fragment (never sent to a server in a path or
 * query string). It is copied into state and removed from the address bar before anything else runs.
 */
export function ActivatePage() {
  const { actions } = useAuth();
  const navigate = useNavigate();
  // Read on the first render only. Effects run after this, so StrictMode's second mount still has it.
  const [token] = useState<string | undefined>(() => readTokenFromHash(window.location.hash));
  const [linkInvalid, setLinkInvalid] = useState(token === undefined);
  const [formError, setFormError] = useState<string | undefined>(undefined);
  const form = useForm<ActivateFormValues>({
    resolver: zodResolver(activateFormSchema),
    defaultValues: { password: "", confirmPassword: "" },
  });
  const { errors, isSubmitting } = form.formState;

  useEffect(() => {
    if (window.location.hash) {
      window.history.replaceState(
        window.history.state,
        "",
        `${window.location.pathname}${window.location.search}`,
      );
    }
  }, []);

  const onSubmit = form.handleSubmit(async (values) => {
    if (token === undefined) return;
    setFormError(undefined);
    try {
      await authApi.activate({ token, password: values.password });
      actions.markActivated();
      void navigate("/login", { replace: true });
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.status === 400 &&
        !error.fieldErrors.some((f) => f.path === "password")
      ) {
        setLinkInvalid(true);
        return;
      }
      if (error instanceof ApiError && error.status === 400) {
        setFormError("Choose a stronger password and try again.");
        return;
      }
      setFormError(
        error instanceof ApiError && error.status === 0 ? NETWORK_MESSAGE : GENERIC_AUTH_MESSAGE,
      );
    }
  });

  if (linkInvalid) {
    return (
      <AuthLayout title="Activate your account">
        <p role="alert" className="text-sm text-danger">
          {INVALID_ACTIVATION_MESSAGE}
        </p>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Set your password">
      <p className="text-sm text-muted-foreground">
        Choose a password of at least 12 characters. You will sign in with it next.
      </p>
      <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="activate-password">New password</Label>
          <Input
            id="activate-password"
            type="password"
            autoComplete="new-password"
            autoFocus
            aria-invalid={errors.password ? true : undefined}
            aria-describedby={errors.password ? "activate-password-error" : undefined}
            {...form.register("password")}
          />
          <FieldError id="activate-password-error" text={errors.password?.message} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="activate-confirm">Confirm password</Label>
          <Input
            id="activate-confirm"
            type="password"
            autoComplete="new-password"
            aria-invalid={errors.confirmPassword ? true : undefined}
            aria-describedby={errors.confirmPassword ? "activate-confirm-error" : undefined}
            {...form.register("confirmPassword")}
          />
          <FieldError id="activate-confirm-error" text={errors.confirmPassword?.message} />
        </div>
        <FormAlert text={formError} />
        <Button type="submit" className="w-full" disabled={isSubmitting}>
          {isSubmitting ? "Saving..." : "Activate account"}
        </Button>
      </form>
    </AuthLayout>
  );
}
