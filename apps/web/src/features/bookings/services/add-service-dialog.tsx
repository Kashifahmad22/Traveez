import { zodResolver } from "@hookform/resolvers/zod";
import {
  BOOKING_SERVICE_CATEGORIES,
  createBookingServiceRequestSchema,
  type BookingServiceCategory,
  type CreateBookingServiceRequest,
} from "@ghar/contracts";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { bookingServicesApi } from "./booking-services-api";
import { SERVICE_CATEGORY_LABELS } from "./labels";
import { ServiceWriteAlert } from "./service-write-alert";
import { useServiceWrite } from "./use-service-write";

const formSchema = z.object({
  category: z.string().refine((value) => value !== "", "Choose a category."),
  description: z
    .string()
    .trim()
    .min(1, "Describe the service.")
    .max(300, "Keep the description to 300 characters."),
  quantity: z
    .string()
    .trim()
    .refine((value) => /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 999, {
      message: "Enter a whole number from 1 to 999.",
    }),
});
type FormValues = z.infer<typeof formSchema>;

/** Add a service by hand (category, description, quantity). The new service starts as PENDING. */
export function AddServiceDialog({
  bookingId,
  onClose,
  onDone,
}: {
  bookingId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const add = useServiceWrite(
    bookingId,
    (body: CreateBookingServiceRequest) => bookingServicesApi.add(bookingId, body),
    () => onDone(),
  );
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { category: "", description: "", quantity: "1" },
  });
  const errors = form.formState.errors;
  const submit = form.handleSubmit((values) =>
    add.mutate(
      createBookingServiceRequestSchema.parse({
        category: values.category as BookingServiceCategory,
        description: values.description,
        quantity: Number(values.quantity),
      }),
    ),
  );

  return (
    <Dialog
      open
      onClose={onClose}
      title="Add service"
      description="Add a service this booking needs from a supplier."
    >
      <form noValidate onSubmit={submit} className="space-y-4" aria-label="Add service">
        <div className="space-y-2">
          <Label htmlFor="add-service-category">Category</Label>
          <Select
            id="add-service-category"
            aria-invalid={errors.category ? true : undefined}
            aria-describedby="add-service-category-error"
            {...form.register("category")}
          >
            <option value="">Choose a category</option>
            {BOOKING_SERVICE_CATEGORIES.map((category) => (
              <option key={category} value={category}>
                {SERVICE_CATEGORY_LABELS[category]}
              </option>
            ))}
          </Select>
          <FieldError id="add-service-category-error" message={errors.category?.message} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="add-service-description">Description</Label>
          <Input
            id="add-service-description"
            maxLength={300}
            aria-invalid={errors.description ? true : undefined}
            aria-describedby="add-service-description-error"
            {...form.register("description")}
          />
          <FieldError id="add-service-description-error" message={errors.description?.message} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="add-service-quantity">Quantity</Label>
          <Input
            id="add-service-quantity"
            type="number"
            inputMode="numeric"
            min={1}
            max={999}
            step={1}
            aria-invalid={errors.quantity ? true : undefined}
            aria-describedby="add-service-quantity-error"
            {...form.register("quantity")}
          />
          <FieldError id="add-service-quantity-error" message={errors.quantity?.message} />
        </div>
        {add.isError ? <ServiceWriteAlert error={add.error} bookingId={bookingId} /> : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Back
          </Button>
          <Button type="submit" disabled={add.isPending}>
            {add.isPending ? "Saving..." : "Add service"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
