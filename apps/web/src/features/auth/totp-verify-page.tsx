import { zodResolver } from "@hookform/resolvers/zod";
import { totpCodeSchema } from "@ghar/contracts";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AuthLayout, FieldError, FormAlert } from "./auth-layout";
import { totpErrorMessage } from "./auth-messages";
import { useAuth } from "./use-auth";

const codeFormSchema = z.object({ code: totpCodeSchema });
type CodeFormValues = z.input<typeof codeFormSchema>;

/** Second factor during sign-in. Only reachable while the session is pending TOTP. */
export function TotpVerifyPage() {
  const { actions } = useAuth();
  const [formError, setFormError] = useState<string | undefined>(undefined);
  const form = useForm<CodeFormValues>({
    resolver: zodResolver(codeFormSchema),
    defaultValues: { code: "" },
  });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(undefined);
    try {
      await actions.submitTotp(values.code);
    } catch (error) {
      setFormError(totpErrorMessage(error));
      form.setValue("code", "");
      form.setFocus("code");
    }
  });

  return (
    <AuthLayout title="Enter your authenticator code">
      <p className="text-sm text-muted-foreground">
        Open your authenticator app and enter the 6-digit code for Ghar Beyond.
      </p>
      <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="totp-code">Authenticator code</Label>
          <Input
            id="totp-code"
            autoComplete="one-time-code"
            inputMode="numeric"
            maxLength={6}
            autoFocus
            aria-invalid={errors.code ? true : undefined}
            aria-describedby={errors.code ? "totp-code-error" : undefined}
            {...form.register("code")}
          />
          <FieldError id="totp-code-error" text={errors.code?.message} />
        </div>
        <FormAlert text={formError} />
        <Button type="submit" className="w-full" disabled={isSubmitting}>
          {isSubmitting ? "Checking..." : "Verify and sign in"}
        </Button>
      </form>
      <Button
        type="button"
        variant="outline"
        className="w-full"
        onClick={() => void actions.logout()}
      >
        Cancel
      </Button>
    </AuthLayout>
  );
}
