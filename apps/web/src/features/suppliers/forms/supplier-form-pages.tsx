import { useQuery } from "@tanstack/react-query";
import { idSchema, type SupplierFamily } from "@ghar/contracts";
import { Link, useNavigate, useParams } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { NotFoundState } from "@/components/states/not-found-state";
import { suppliersApi } from "../api/suppliers-api";
import { FAMILY_CONFIG } from "../family";
import { SUPPLIER_ARCHIVED_MESSAGE } from "../messages";
import { supplierKeys } from "../query-keys";
import { SupplierForm } from "./supplier-form";

/** New supplier for one family. Only reachable with `<module>.create` (the route's gate). */
export function CreateSupplierPage({ family }: { family: SupplierFamily }) {
  const navigate = useNavigate();
  const { navPath } = FAMILY_CONFIG[family];
  return (
    <section className="max-w-3xl space-y-6" aria-labelledby="new-supplier-heading">
      <Link to={navPath} className="text-sm text-accent hover:underline">
        ← Back to {FAMILY_CONFIG[family].title.toLowerCase()}
      </Link>
      <h1 id="new-supplier-heading" className="text-2xl font-semibold text-foreground">
        New supplier
      </h1>
      <SupplierForm
        family={family}
        onSaved={(saved) => void navigate(`${navPath}/${saved.id}`)}
        onCancel={() => void navigate(navPath)}
      />
    </section>
  );
}

/** Edit one supplier. The form sends only the changed fields with the version it was loaded at. */
export function EditSupplierPage({ family }: { family: SupplierFamily }) {
  const { supplierId = "" } = useParams();
  const navigate = useNavigate();
  const { navPath } = FAMILY_CONFIG[family];
  const validId = idSchema.safeParse(supplierId).success;
  const detail = useQuery({
    queryKey: supplierKeys.detail(family, supplierId),
    queryFn: ({ signal }) => suppliersApi[family].get(supplierId, signal),
    enabled: validId,
  });

  if (!validId) return <NotFoundState />;
  if (detail.isPending) return <LoadingState label="Loading supplier" />;
  if (detail.isError) {
    return <ApiErrorView error={detail.error} onRetry={() => void detail.refetch()} />;
  }
  const supplier = detail.data;
  const backPath = `${navPath}/${supplier.id}`;

  return (
    <section className="max-w-3xl space-y-6" aria-labelledby="edit-supplier-heading">
      <Link to={backPath} className="text-sm text-accent hover:underline">
        ← Back to supplier
      </Link>
      <h1 id="edit-supplier-heading" className="text-2xl font-semibold text-foreground">
        Edit {supplier.name}
      </h1>
      {supplier.archived ? (
        <p role="status" className="text-sm text-danger">
          {SUPPLIER_ARCHIVED_MESSAGE}
        </p>
      ) : (
        <SupplierForm
          family={family}
          supplier={supplier}
          onSaved={(saved) => void navigate(`${navPath}/${saved.id}`)}
          onCancel={() => void navigate(backPath)}
        />
      )}
    </section>
  );
}
