import { useQuery } from "@tanstack/react-query";
import { idSchema, type EmployeeDetail } from "@ghar/contracts";
import { Link, useParams, useSearchParams } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { NotFoundState } from "@/components/states/not-found-state";
import { Tabs } from "@/components/ui/tabs";
import { AccessTab } from "../access/access-tab";
import { AssignmentsTab } from "../assignments/assignments-tab";
import { MembershipsTab } from "../department-screens/memberships-tab";
import { adminApi } from "../api/admin-api";
import { adminKeys } from "../query-keys";
import { ActivationCard } from "./activation-card";
import { CrmHandoverCard } from "./crm-handover/crm-handover-card";
import { LifecycleCard } from "./lifecycle-card";
import { EmployeeHeader } from "./employee-header";
import { ProfileTab } from "./profile-tab";

/** Detail tabs. The list is data-driven; a new tab is one entry here and one branch below. */
const DETAIL_TABS = [
  { id: "profile", label: "Profile" },
  { id: "access", label: "Access" },
  { id: "departments", label: "Departments" },
  { id: "assignments", label: "Assignments" },
] as const;

type DetailTab = (typeof DETAIL_TABS)[number]["id"];

function parseTab(raw: string | null): DetailTab {
  const found = DETAIL_TABS.find((tab) => tab.id === raw);
  return found ? found.id : "profile";
}

export function EmployeeDetailPage() {
  const { employeeId = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const validId = idSchema.safeParse(employeeId).success;
  const detail = useQuery({
    queryKey: adminKeys.employee(employeeId),
    queryFn: ({ signal }) => adminApi.getEmployee(employeeId, signal),
    enabled: validId,
  });

  if (!validId) return <NotFoundState />;
  if (detail.isPending) return <LoadingState label="Loading employee" />;
  if (detail.isError) {
    return <ApiErrorView error={detail.error} onRetry={() => void detail.refetch()} />;
  }

  const employee: EmployeeDetail = detail.data;
  const tab = parseTab(params.get("tab"));

  function changeTab(next: DetailTab) {
    setParams(
      (prev) => {
        const copy = new URLSearchParams(prev);
        copy.set("tab", next);
        return copy;
      },
      { replace: true },
    );
  }

  return (
    <section className="max-w-5xl space-y-6" aria-labelledby="employee-heading">
      <Link to="/team/employees" className="text-sm text-accent hover:underline">
        ← Back to employees
      </Link>
      <EmployeeHeader employee={employee} />
      <Tabs
        idPrefix="employee"
        label="Employee sections"
        tabs={DETAIL_TABS}
        value={tab}
        onValueChange={changeTab}
      >
        {tab === "access" ? (
          <AccessTab employee={employee} />
        ) : tab === "departments" ? (
          <MembershipsTab employee={employee} />
        ) : tab === "assignments" ? (
          <AssignmentsTab employee={employee} />
        ) : (
          <div className="space-y-8">
            <ProfileTab employee={employee} />
            <ActivationCard employee={employee} />
            <LifecycleCard employee={employee} />
            <CrmHandoverCard employee={employee} />
          </div>
        )}
      </Tabs>
    </section>
  );
}
