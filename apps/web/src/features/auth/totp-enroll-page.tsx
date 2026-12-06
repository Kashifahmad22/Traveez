import { zodResolver } from "@hookform/resolvers/zod";
import { totpCodeSchema } from "@ghar/contracts";
import { toDataURL } from "qrcode";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { TotpEnrollmentStart } from "@/lib/api/auth-api";
import { AuthLayout, FieldError, FormAlert } from "./auth-layout";
import { totpErrorMessage } from "./auth-messages";
import { useAuth } from "./use-auth";

const codeFormSchema = z.object({ code: totpCodeSchema });
type CodeFormValues = z.input<typeof codeFormSchema>;

/** Groups the one-time secret in fours for manual entry. Display only. */
export function groupSecret(secret: string): string {
  return secret.match(/.{1,4}/g)?.join(" ") ?? secret;
}

/**
 * Required enrolment for a sign-in whose user has no second factor yet. The secret is returned once
 * by the API. It is kept only in this component's state and dropped on confirm or unmount.
 * The QR code is rendered locally (never through an external service).
 */
export function TotpEnrollPage() {
  const { actions } = useAuth();
  const [enrollment, setEnrollment] = useState<TotpEnrollmentStart | undefined>(undefined);
  const [qrDataUrl, setQrDataUrl] = useState<string | undefined>(undefined);
  const [starting, setStarting] = useState(false);
  const [formError, setFormError] = useState<string | undefined>(undefined);
  const form = useForm<CodeFormValues>({
    resolver: zodResolver(codeFormSchema),
    defaultValues: { code: "" },
  });
  const { errors, isSubmitting } = form.formState;

  // Only an explicit click starts enrolment: effects must never call the API (StrictMode runs them twice).
  const startSetup = async () => {
    setStarting(true);
    setFormError(undefined);
    try {
      const started = await actions.startEnrollment();
      setQrDataUrl(undefined);
      setEnrollment(started);
      form.reset({ code: "" });
    } catch (error) {
      setFormError(totpErrorMessage(error));
    } finally {
      setStarting(false);
    }
  };

  useEffect(() => {
    if (!enrollment) return;
    let active = true;
    toDataURL(enrollment.otpauthUrl, { margin: 1, width: 192 })
      .then((url: string) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl(undefined);
      });
    return () => {
      active = false;
    };
  }, [enrollment]);

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(undefined);
    try {
      await actions.confirmEnrollment(values.code);
    } catch (error) {
      setFormError(totpErrorMessage(error));
      form.setValue("code", "");
      form.setFocus("code");
    }
  });

  return (
    <AuthLayout title="Set up two-step sign-in">
      <p className="text-sm text-muted-foreground">
        Your account requires an authenticator app. Add Ghar Beyond to the app, then enter the code
        it shows.
      </p>
      {enrollment ? (
        <div className="space-y-3">
          {qrDataUrl ? (
            <img
              src={qrDataUrl}
              alt="QR code to add Ghar Beyond to your authenticator app"
              width={192}
              height={192}
              className="mx-auto rounded border border-border"
            />
          ) : null}
          <p className="text-sm">Can&apos;t scan it? Enter this key in your app:</p>
          <p
            data-testid="totp-secret"
            className="break-all rounded bg-muted p-2 font-mono text-sm tracking-wider"
          >
            {groupSecret(enrollment.secretBase32)}
          </p>
          <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="enroll-code">Code from your app</Label>
              <Input
                id="enroll-code"
                autoComplete="one-time-code"
                inputMode="numeric"
                maxLength={6}
                aria-invalid={errors.code ? true : undefined}
                aria-describedby={errors.code ? "enroll-code-error" : undefined}
                {...form.register("code")}
              />
              <FieldError id="enroll-code-error" text={errors.code?.message} />
            </div>
            <FormAlert text={formError} />
            <Button type="submit" className="w-full" disabled={isSubmitting}>
              {isSubmitting ? "Confirming..." : "Confirm and sign in"}
            </Button>
          </form>
        </div>
      ) : (
        <div className="space-y-3">
          <FormAlert text={formError} />
          <Button
            type="button"
            className="w-full"
            onClick={() => void startSetup()}
            disabled={starting}
          >
            {starting ? "Setting up..." : "Set up authenticator app"}
          </Button>
        </div>
      )}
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
