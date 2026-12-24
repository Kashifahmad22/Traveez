#!/usr/bin/env bash
# FIN-008 (supplier bills and payments, D-091: M128-M131). BOOK-002 (booking services, D-090: M124-M127). QUO-003 (self-approval of quotations, D-088: M120). SUP-4 (managed destinations: picker and management organisation filters, parent rank) and ORC-004/ORC-005/BE-006/CRM-1/CRM-3/CRM-4/CRM-5/SUP-1/ENG-1/ENG-2/QUO-001/QUO-002/BOOK-001/FIN-001/FIN-002/FIN-003 mutation check (security, ITC, solver, registration periods, dashboard scope,
# customer scope, lookup visibility, phone deduplication, phone-probing budget and audit, owner candidates): each mutation deliberately weakens one security control in the source
# and the ORC-004 suite MUST fail. Every file is restored afterwards (also on Ctrl-C or error).
# FIN-006 (cancellation settlement, D-094: M139-M141) is also in this script, see the FIN-006 block below.
# Usage (from apps/api, with DATABASE_URL pointing at a disposable test database):
#   bash test/authz/mutation-check.sh
#   MUTANT_FILTER='^M(9[4-9]|1[0-9][0-9])' bash test/authz/mutation-check.sh   # only the mutants whose name matches (extended regex)
set -uo pipefail
cd "$(dirname "$0")/../.."

declare -a NAMES FILES FROMS TOS
add() { NAMES+=("$1"); FILES+=("$2"); FROMS+=("$3"); TOS+=("$4"); }

add "M1a permission check removed from the global guard" \
  src/access/auth.guard.ts \
  'if (!can(loaded.principal, guard.permission))' \
  'if (false && !can(loaded.principal, guard.permission))'
add "M1b PATCH /employees/:id weakened from employees.edit to employees.view" \
  src/employees/directory.controller.ts \
  '@Requires("employees.edit")' \
  '@Requires("employees.view")'
add "M2a organisation filter removed from employee scope (scope all)" \
  src/access/employee-scope.ts \
  'if (f.kind === "all") return org;' \
  'if (f.kind === "all") return {};'
add "M2b organisation filter removed from department lookup" \
  src/departments/departments.service.ts \
  'findFirst({ where: { id, organizationId } })' \
  'findFirst({ where: { id } })'
add "M3 CSRF verification removed from the global guard" \
  src/access/auth.guard.ts \
  'if (!ok) throw new CsrfRejectedException();' \
  'if (false && !ok) throw new CsrfRejectedException();'

add "M4 sensitive.supplier_costs check removed from the pricing preview" \
  src/pricing/pricing.service.ts \
  'if (!hasSensitive(p, "sensitive.supplier_costs"))' \
  'if (false && !hasSensitive(p, "sensitive.supplier_costs"))'
add "M5 margin fields returned without sensitive.margins" \
  src/pricing/pricing.service.ts \
  'return hasSensitive(p, "sensitive.margins")' \
  'return true || hasSensitive(p, "sensitive.margins")'

add "M6 default GST registration overlap check removed (database trigger)" \
  ../../prisma/migrations/20261206000500_gst_registration_periods/migration.sql \
  '    IF overlapping THEN' \
  '    IF false AND overlapping THEN'
add "M7 unconfirmed ITC deducted from landed cost" \
  src/pricing/engine.ts \
  'landed: assertInt64(s.netCostPaise + s.supplierTaxPaise),' \
  'landed: assertInt64(s.netCostPaise + s.supplierTaxPaise - (itc.status === "UNCONFIRMED" ? s.supplierTaxPaise : 0n)),'
add "M8 target solver allowed to exceed the target" \
  src/pricing/engine.ts \
  'if (f(mid) <= target) lo = mid;' \
  'if (f(mid) <= target + 1n) lo = mid;'

add "M9 dashboard headcount counts the whole organisation instead of the caller's scope" \
  src/dashboard/dashboard.service.ts \
  'where: { organizationId: p.organizationId, employee: { is: inScope } },' \
  'where: { organizationId: p.organizationId, employee: { is: { organizationId: p.organizationId } } },'
add "M10 dashboard invitation counts ignore the caller's scope" \
  src/dashboard/dashboard.service.ts \
  'where: { AND: [inScope, { user: { status: "INVITED" } }] },' \
  'where: { AND: [{ organizationId: p.organizationId }, { user: { status: "INVITED" } }] },'
add "M11 dashboard recent activity returned to non-owners" \
  src/dashboard/dashboard.service.ts \
  'p.isOwner ? this.recentActivity(p) : undefined,' \
  'this.recentActivity(p),'
add "M12 dashboard team section returned without employees.view" \
  src/dashboard/dashboard.service.ts \
  'can(p, "employees.view") ? this.team(p, now) : undefined,' \
  'can(p, "dashboard.view") ? this.team(p, now) : undefined,'
add "M13 dashboard invitations use the oldest instead of the latest invitation" \
  src/employees/invitation-state.ts \
  '{ createdAt: "desc" },' \
  '{ createdAt: "asc" },'

add "M14 customer scope filter removed (organisation only)" \
  src/customers/customer-access.service.ts \
  'return scopeWhere(p, key, assigned) as Prisma.CustomerWhereInput;' \
  'return { organizationId: p.organizationId } as Prisma.CustomerWhereInput;'
add "M15 lookup returns VISIBLE outside the caller's scope" \
  src/customers/customer-lookup.service.ts \
  'if (await this.access.canAccess(p, "customers.view", c)) {' \
  'if (true || (await this.access.canAccess(p, "customers.view", c))) {'
add "M16 phone deduplication ignores alternate phone numbers" \
  src/customers/phone-registry.ts \
  'phoneE164: { in: phones.map((x) => x.e164) },' \
  'phoneE164: { in: phones.slice(0, 1).map((x) => x.e164) },'

add "M17 customer create/update probes are not charged to the phone-probing budget" \
  src/customers/phone-registry.ts \
  'this.throttle.take(p.employeeId, Date.now(), new Set(numbers).size);' \
  'void numbers;'
add "M18 duplicates held by inaccessible customers are not audited" \
  src/customers/phone-registry.ts \
  'if (restricted.length > 0) {' \
  'if (restricted.length < 0) {'
add "M19 owner candidates ignore the department rule below customers.assign scope all" \
  src/customers/owner-eligibility.ts \
  '...(assignAll ? {} : { primaryDepartmentId: { in: [...p.departmentIds] } }),' \
  '...{},'
add "M20 owner candidates and owner checks accept inactive employees" \
  src/customers/owner-eligibility.ts \
  'user: { status: "ACTIVE" },' \
  'user: {},'
add "M21 owner candidates and owner checks drop the customers.view requirement" \
  src/customers/owner-eligibility.ts \
  '{ permissions: { some: { module: "customers", action: "view" } } },' \
  '{ organizationId: p.organizationId },'
add "M22 timeline SQL ignores sensitivity (hidden rows reach the page)" \
  src/activity/timeline.service.ts \
  'sensitivity: { in: sensitivities },' \
  ''
add "M23 timeline skips the customers.view record scope" \
  src/activity/timeline.service.ts \
  'await this.access.loadScoped(p, "customers.view", customerId);' \
  ''
add "M24 timeline keyset repeats the cursor row" \
  src/activity/timeline.service.ts \
  '{ occurredAt: at, id: { lt: k.id } }' \
  '{ occurredAt: at, id: { lte: k.id } }'
add "M25 timeline serves event types it cannot compute facts for" \
  src/activity/timeline.service.ts \
  'eventType: { in: types },' \
  ''
add "M26 note list ignores the PRIVATE filter (other authors' PRIVATE notes listed before the page is cut)" \
  src/crm/notes.service.ts \
  'p.isOwner ? {} : { OR: [{ visibility: "RECORD" }, { authorId: p.employeeId }] }' \
  '{}'
add "M27 timeline facts use the note's historical visibility (RECORD before its last change) instead of its current state" \
  src/activity/timeline.service.ts \
  'const privateNow = n !== undefined && n.visibility === "PRIVATE";' \
  'const privateNow = n !== undefined && n.visibility === "PRIVATE" && row.occurredAt >= n.updatedAt;'
add "M28 note excerpts and events exposed to non-authors (no private audience)" \
  src/activity/timeline.service.ts \
  'privateTo: privateNow ? [n.authorId] : null,' \
  'privateTo: null,'
add "M29 interaction listing without the crm.view requirement" \
  src/crm/interactions.controller.ts \
  '@Requires("crm.view")' \
  '@Requires("customers.view")'
add "M30 archived customers accept CRM-3 mutations (the customer_archived check is bypassed)" \
  src/crm/crm-common.ts \
  'if (c.archivedAt !== null) {' \
  'if (false && c.archivedAt !== null) {'
add "M31 enquiry list scope filter removed (organisation only)" \
  src/enquiries/enquiry-access.service.ts \
  'return scopeWhere(p, key, assigned) as Prisma.EnquiryWhereInput;' \
  'return { organizationId: p.organizationId } as Prisma.EnquiryWhereInput;'
add "M32 enquiry status transition check bypassed" \
  src/enquiries/enquiries.service.ts \
  'if (!canTransitionEnquiry(cur.status, b.to)) {' \
  'if (false && !canTransitionEnquiry(cur.status, b.to)) {'
add "M33 enquiry timeline events served without relatedVisible (customer timeline shows them to everyone)" \
  src/activity/timeline.service.ts \
  'facts = { relatedVisible: current.enquiries.has(row.enquiryId ?? ""), privateTo: null };' \
  'facts = { relatedVisible: true, privateTo: null };'
add "M34 enquiry owner candidates drop the enquiries.view requirement" \
  src/enquiries/enquiry-owner-eligibility.ts \
  '{ permissions: { some: { module: "enquiries", action: "view" } } },' \
  '{ organizationId: p.organizationId },'
add "M35 archived-enquiry check removed from enquiry writes" \
  src/enquiries/enquiry-lock.ts \
  'if (row.archivedAt !== null) {' \
  'if (false && row.archivedAt !== null) {'

add "M36 supplier family category filter removed (every family serves every category)" \
  src/suppliers/supplier-access.service.ts \
  'return SUPPLIER_FAMILY_CATEGORIES[family];' \
  'return Object.values(SUPPLIER_FAMILY_CATEGORIES).flat();'
add "M37 supplier GST edit no longer resets a VERIFIED registration" \
  src/suppliers/suppliers.service.ts \
  'if (gstChanged) {' \
  'if (false && gstChanged) {'
add "M38 supplier list record-scope filter removed (organisation only)" \
  src/suppliers/supplier-access.service.ts \
  'scopeWhere(p, key, assigned) as Prisma.SupplierWhereInput,' \
  '{ organizationId: p.organizationId } as Prisma.SupplierWhereInput,'

add "M39 catalogue selection detail maps the management record (leaks supplier and internal notes)" \
  src/catalog/catalog-selection.service.ts \
  '      select: HOTEL_SELECTION_SELECT,
    });
    if (!row) throw new NotFoundException();
    return hotelSelectionOf(row);' \
  '      include: { supplier: true, owner: true },
    });
    if (!row) throw new NotFoundException();
    return { ...hotelSelectionOf(row), supplier: row.supplier, owner: row.owner, internalNotes: row.internalNotes } as HotelSelection;'
add "M40 selection drops the archived filter (archived hotels listed and served)" \
  src/catalog/catalog-selection.ts \
  'export function selectableHotels(organizationId: string): Prisma.HotelWhereInput {
  return { organizationId, archivedAt: null, supplier: { archivedAt: null } };' \
  'export function selectableHotels(organizationId: string): Prisma.HotelWhereInput {
  return { organizationId, supplier: { archivedAt: null } };'
add "M41a hotel supplier-family check removed in the API (the database trigger still rejects the row)" \
  src/catalog/catalog-access.service.ts \
  '    const allowed: readonly string[] = SUPPLIER_FAMILY_CATEGORIES[SUPPLIER_FAMILY[kind]];
    if (!allowed.includes(s.category)) return false;' \
  '    const allowed: readonly string[] = SUPPLIER_FAMILY_CATEGORIES[SUPPLIER_FAMILY[kind]];
    if (kind === "vehicle" && !allowed.includes(s.category)) return false;'
add "M41b hotel supplier-family trigger disabled in the database (the API check still refuses)" \
  ../../prisma/migrations/20261209000100_eng1_hotels_vehicles/migration.sql \
  '  BEFORE INSERT OR UPDATE OF "supplierId", "organizationId" ON "Hotel"
  FOR EACH ROW EXECUTE FUNCTION "catalog_supplier_category"('"'"'HOTEL'"'"');' \
  '  BEFORE INSERT OR UPDATE OF "supplierId", "organizationId" ON "Hotel"
  FOR EACH ROW WHEN (false) EXECUTE FUNCTION "catalog_supplier_category"('"'"'HOTEL'"'"');'
add "M42 hotel list record-scope filter removed (organisation only)" \
  src/catalog/hotels.service.ts \
  '    const scope = await this.access.hotelListWhere<Prisma.HotelWhereInput>(
      p,
      catalogKey("hotel", "view"),
    );' \
  '    const scope: Prisma.HotelWhereInput = { organizationId: p.organizationId };'

add "M43 itinerary enquiry visibility check removed (an option of an invisible enquiry is served)" \
  src/itineraries/itinerary-access.service.ts \
  '    if (!(await this.enquiries.inScope(p, "enquiries.view", row.enquiryId))) {' \
  '    if (false && !(await this.enquiries.inScope(p, "enquiries.view", row.enquiryId))) {'
add "M44 itinerary catalogue availability check removed (archived or foreign hotels and vehicles saved)" \
  src/itineraries/itinerary-plan.ts \
  '  if (newHotels.size === 0 && newVehicles.size === 0) return;' \
  '  if (true || newHotels.size === 0 && newVehicles.size === 0) return;'
add "M45 PUT days deletes the days of every itinerary in the organisation, not only this one (the other option is lost)" \
  src/itineraries/itineraries.service.ts \
  '    await tx.itineraryDay.deleteMany({ where: { itineraryId, organizationId } });' \
  '    await tx.itineraryDay.deleteMany({ where: { organizationId } });'
add "M46 itinerary list record-scope filter removed (organisation and enquiry only)" \
  src/itineraries/itineraries.service.ts \
  '      await this.access.listWhere(p, "itineraries.view"),' \
  '      { organizationId: p.organizationId },'

add "M47 quotation SALES audience returns the costing view (cost keys ignored on every read)" \
  src/quotations/quotation-views.ts \
  'export function isCostingAudience(p: Principal): boolean {
  return missingCostingKey(p) === null;' \
  'export function isCostingAudience(p: Principal): boolean {
  return true || missingCostingKey(p) === null;'
add "M48 quotation PUT pricing skips the COSTING key check (a sales user writes costs)" \
  src/quotations/quotations.service.ts \
  '    if (missing !== null) throw new PermissionDeniedException(missing);' \
  '    if (false && missing !== null) throw new PermissionDeniedException(missing);'
add "M49 quotation finalised versions writable through the API (state check off in content edits)" \
  src/quotations/quotations.service.ts \
  '      if (newest.state !== "DRAFT") {
        throw quotationRule("version_locked", "A finalised version can not be edited; revise it");' \
  '      if (false && newest.state !== "DRAFT") {
        throw quotationRule("version_locked", "A finalised version can not be edited; revise it");'
add "M49b quotation immutability trigger off (a direct SQL UPDATE of a finalised version succeeds)" \
  ../../prisma/migrations/20261209000300_quo1_quotations/migration.sql \
  '  BEFORE UPDATE OR DELETE ON "QuotationVersion"
  FOR EACH ROW EXECUTE FUNCTION "quotation_version_guard"();' \
  '  BEFORE UPDATE OR DELETE ON "QuotationVersion"
  FOR EACH ROW WHEN (false) EXECUTE FUNCTION "quotation_version_guard"();'
add "M50 quotation list record-scope filter removed (organisation and enquiry only)" \
  src/quotations/quotation-access.service.ts \
  '    return scopeWhere(p, "quotations.view") as Prisma.QuotationWhereInput;' \
  '    return { organizationId: p.organizationId } as Prisma.QuotationWhereInput;'

add "M51 POST pdf accepts non-APPROVED versions (the state check is skipped; the render then fails)" \
  src/quotations/quotation-documents.service.ts \
  '    const v = await this.approvedVersion(p, q.id, versionNo);
    const existing' \
  '    const v = await this.prisma.quotationVersion.findFirstOrThrow({ where: { quotationId: q.id, organizationId: p.organizationId, versionNo }, include: { lines: { orderBy: { sortOrder: "asc" } } } });
    const existing'
add "M52 share skips the latest-approved check (an older approved version can be shared)" \
  src/quotations/quotation-documents.service.ts \
  '      if (newest.versionNo !== v.versionNo) {' \
  '      if (false && newest.versionNo !== v.versionNo) {'
add "M53 share list returns the unmasked phone number" \
  src/quotations/quotation-documents.service.ts \
  '    recipientPhoneMasked: maskPhone(r.recipientPhoneE164),' \
  '    recipientPhoneMasked: r.recipientPhoneE164,'
add "M54 GET pdf skips record scope (any employee of the organisation downloads any PDF)" \
  src/quotations/quotation-documents.service.ts \
  '  ): Promise<PdfDownload> {
    const q = await this.access.loadScoped(p, "quotations.view", id);' \
  '  ): Promise<PdfDownload> {
    const q = await this.prisma.quotation.findFirstOrThrow({ where: { id, organizationId: p.organizationId }, select: { id: true, number: true } });'

add "M55 booking conversion skips the APPROVED check (the database trigger then refuses the insert)" \
  src/bookings/bookings.service.ts \
  'if (v.state !== "APPROVED") {' \
  'if (false && v.state !== "APPROVED") {'
add "M56 booking conversion skips the duplicate checks and the unique-index race backstop (duplicates would be stored or answered 500)" \
  src/bookings/bookings.service.ts \
  'if (existing) throw bookingRule("already_converted", "This version is already converted");@@AND@@if (live)
      throw bookingRule("quotation_has_booking", "The quotation already has a live booking");@@AND@@        if (isBookingUniqueViolation(e)) {' \
  'void existing;@@AND@@void live;@@AND@@        if (false) {'
add "M57 booking GET skips record scope (any employee of the organisation reads any booking)" \
  src/bookings/bookings.service.ts \
  'const row = await this.access.loadScoped(p, "bookings.view", id);' \
  'const row = await this.prisma.booking.findFirstOrThrow({ where: { id, organizationId: p.organizationId }, include: BOOKING_INCLUDE });'
add "M58 booking status route skips canTransitionBooking (COMPLETED and CANCELLED moves are accepted by the service)" \
  src/bookings/bookings.service.ts \
  'if (!canTransitionBooking(lock.status, b.to)) {' \
  'if (false) {'

add "M59 sensitive.customer_payments check skipped on recording (any finance.create holder records payments)" \
  src/payments/payments.service.ts \
  '    assertSensitive(p);
    const b = await this.bookingFor(p, "finance.create", bookingId);
    const out = await this.prisma' \
  '    const b = await this.bookingFor(p, "finance.create", bookingId);
    const out = await this.prisma'
add "M60 overpayment limit skipped (a payment above the outstanding balance is recorded)" \
  src/payments/payments.service.ts \
  'if (amount > recordableOf(b.totalPaise, ledgerOf(rows))) {' \
  'if (false && amount > recordableOf(b.totalPaise, ledgerOf(rows))) {'
add "M61 PENDING payments ignored by the limit (a pending cheque no longer holds the balance; overpayment possible)" \
  src/payments/payments.service.ts \
  'status: r.status as PaymentStatus,' \
  'status: r.status === "PENDING" ? "FAILED" : (r.status as PaymentStatus),'
add "M62 booking record scope skipped for payment routes (any finance holder reads any booking ledger)" \
  src/payments/payments.service.ts \
  'if (!b || !(await this.access.canAccess(p, key, b))) throw new NotFoundException();' \
  'if (!b) throw new NotFoundException();'

add "M63 sensitive.customer_payments check skipped on setting a schedule (any finance.edit holder sets instalments)" \
  src/payments/schedules.service.ts \
  '    assertSensitive(p);
    const b = await this.bookingFor(p, "finance.edit", bookingId);' \
  '    const b = await this.bookingFor(p, "finance.edit", bookingId);'
add "M64 record scope and organisation filter dropped from the due list (every booking with a schedule is listed)" \
  src/payments/schedules.service.ts \
  'const scope = await this.access.listWhere(p, "finance.view");' \
  'const scope = {} as never;'
add "M65 instalment total check skipped (a schedule that does not add up to the booking total is stored)" \
  src/payments/schedules.service.ts \
  'if (sum !== b.totalPaise) {' \
  'if (false && sum !== b.totalPaise) {'
add "M66 expected revision check skipped (a stale edit overwrites the current schedule revision)" \
  src/payments/schedules.service.ts \
  'if (body.expectedRevision !== currentNumber) {' \
  'if (false && body.expectedRevision !== currentNumber) {'

add "M67 private filter dropped from the task list (private tasks counted and listed for colleagues)" \
  src/tasks/tasks.service.ts \
  'const filters: Prisma.TaskWhereInput[] = [taskVisibilityWhere(p)];' \
  'const filters: Prisma.TaskWhereInput[] = [{ organizationId: p.organizationId }];'
add "M68 private check dropped from the task read in loadScoped (a colleague reads a private task)" \
  src/tasks/task-access.ts \
  'where: { AND: [taskVisibilityWhere(p), taskScopeWhere(p, key), { id }] },' \
  'where: { AND: [taskScopeWhere(p, key), { id }] },'
add "M69 customer link visibility check dropped on create (a task is linked to a customer the caller cannot see)" \
  src/tasks/tasks.service.ts \
  'const c = await scopedCustomer(this.customers, p, b.customerId);' \
  'const c = await this.prisma.customer.findFirstOrThrow({ where: { id: b.customerId, organizationId: p.organizationId }, select: { id: true, organizationId: true, ownerId: true, createdById: true, departmentId: true } });'
add "M70 assign key check dropped on create (any creator assigns a task to a colleague)" \
  src/tasks/tasks.service.ts \
  'if (assigneeId !== p.employeeId && !can(p, "followups.assign")) {' \
  'if (false && assigneeId !== p.employeeId && !can(p, "followups.assign")) {'
add "M71 assignee record-visibility check dropped (an assignee who cannot see the customer is accepted)" \
  src/tasks/task-assignees.ts \
  'link.customer &&' \
  'false && link.customer &&'
add "M72 department rule dropped for assignees (below assign scope all, any department is accepted)" \
  src/tasks/task-assignees.ts \
  'if (!p.isOwner && !assignAll) {' \
  'if (false && !p.isOwner && !assignAll) {'
add "M73 closed-task guard disabled in the application (DONE and CANCELLED tasks change until the database refuses)" \
  src/tasks/task-lock.ts \
  'if (row.status !== "OPEN") {' \
  'if (false && row.status !== "OPEN") {'
add "M74 outcome rule skipped (a follow-up completes without an outcome)" \
  src/tasks/tasks.service.ts \
  'if (cur.type === "FOLLOW_UP" && b.outcome === undefined) {' \
  'if (false && cur.type === "FOLLOW_UP" && b.outcome === undefined) {'
add "M75 IST today window emptied (tasks due today are not listed as today)" \
  src/tasks/task-due.ts \
  'return { dueAt: { gte: start, lt: end } };' \
  'return { dueAt: { gte: start, lt: start } };'
add "M76 tasks without a due date sorted first instead of last" \
  src/tasks/tasks.service.ts \
  '{ dueAt: { sort: "asc", nulls: "last" } },' \
  '{ dueAt: { sort: "asc", nulls: "first" } },'
add "M77 private audience dropped from task timeline events (a colleague sees the events of a private task)" \
  src/activity/timeline.service.ts \
  'privateTo: task?.isPrivate
        ? [task.createdById, task.assigneeId].filter((x): x is string => x !== null)
        : null,' \
  'privateTo: null,'

add "M78 PATCH on a payment reminder not refused (the system-managed check is skipped; a reminder can be edited by hand)" \
  src/tasks/tasks.service.ts \
  '    if (scoped.type === "PAYMENT_REMINDER") {' \
  '    if (false && scoped.type === "PAYMENT_REMINDER") {'
add "M79 reminder assignee taken without the active check (an inactive booking owner keeps the reminder)" \
  src/reminders/reminder-sync.service.ts \
  '      owner.user.status === "ACTIVE" &&' \
  '      true &&'
add "M80 reminder assignee taken without the followups.view check (a booking owner without followups.view keeps the reminder)" \
  src/reminders/reminder-sync.service.ts \
  '      (owner.user.ownedOrganization !== null || owner.permissions.length > 0)' \
  '      true'
add "M81 organisation owner fallback removed (the booking owner is always the assignee)" \
  src/reminders/reminder-sync.service.ts \
  '    if (
      owner &&
      owner.user.status === "ACTIVE" &&
      (owner.user.ownedOrganization !== null || owner.permissions.length > 0)
    ) {' \
  '    if (owner) {'
add "M82 paid close skipped (a fully paid instalment keeps its open reminder)" \
  src/reminders/reminder-sync.service.ts \
  '    const closed = await this.close(tx, organizationId, plan.close);' \
  '    const closed = await this.close(tx, organizationId, plan.close.filter((c) => c.reason !== "INSTALMENT_PAID"));'
add "M83 booking link shown to every viewer (no booking visibility check on the task view)" \
  src/tasks/tasks.service.ts \
  '        r.bookingId !== null && bookingVisible.has(r.bookingId),' \
  '        r.bookingId !== null,'
add "M84 bookingId filter without the booking visibility check (a hidden booking is listed by its tasks)" \
  src/tasks/tasks.service.ts \
  '      if (!(await this.bookings.visibleIds(p, [q.bookingId])).has(q.bookingId)) {' \
  '      if (false) {'
add "M85 finance reach dropped from booking visibility (finance staff without bookings.view lose the booking link)" \
  src/bookings/booking-access.service.ts \
  '      scopeOf(p, "finance.view") !== undefined' \
  '      false'
add "M86 payment record skips the reminder sync (a payment that covers an instalment leaves its reminder open)" \
  src/payments/payments.service.ts \
  '    await this.reminders.syncBooking(tx, org, b.id, kolkataToday(now));
    return { id: row.id, created: true };' \
  '    return { id: row.id, created: true };'
add "M87 booking cancellation skips the reminder sync (reminders of a cancelled booking stay open)" \
  src/bookings/bookings.service.ts \
  '      await this.reminders.syncBooking(tx, p.organizationId, id, kolkataToday(new Date()));' \
  '      void tx;'
add "M88 settings save ignores the expected version (a stale save overwrites the offsets)" \
  src/reminders/reminder-settings.service.ts \
  '      if (res.count !== 1) throw new VersionConflictException(String(before.version));' \
  '      if (false && res.count !== 1) throw new VersionConflictException(String(before.version));'
add "M89 PaymentReminder append-only trigger disabled in the database (a reminder row can be rewritten)" \
  ../../prisma/migrations/20261213000000_fin3_payment_reminders/migration.sql \
  '  BEFORE UPDATE OR DELETE ON "PaymentReminder"
  FOR EACH ROW EXECUTE FUNCTION "payment_reminder_append_only"();' \
  '  BEFORE UPDATE OR DELETE ON "PaymentReminder"
  FOR EACH ROW WHEN (false) EXECUTE FUNCTION "payment_reminder_append_only"();'
add "M90 creator rule dropped from the task CHECK (a non-reminder task may have no creator)" \
  ../../prisma/migrations/20261213000000_fin3_payment_reminders/migration.sql \
  '    OR ("type"::text <> '"'"'PAYMENT_REMINDER'"'"' AND "bookingId" IS NULL AND "createdById" IS NOT NULL)' \
  '    OR ("type"::text <> '"'"'PAYMENT_REMINDER'"'"' AND "bookingId" IS NULL)'
add "M91 booking link immutability dropped from the task guard (a reminder can be moved to another booking)" \
  ../../prisma/migrations/20261213000000_fin3_payment_reminders/migration.sql \
  'OR NEW."bookingId" IS DISTINCT FROM OLD."bookingId"' \
  'OR false'
add "M92 reminder task guard disabled in the database (a reminder can name a task that is not a reminder)" \
  ../../prisma/migrations/20261213000000_fin3_payment_reminders/migration.sql \
  '  FOR EACH ROW EXECUTE FUNCTION "payment_reminder_task_guard"();' \
  '  FOR EACH ROW WHEN (false) EXECUTE FUNCTION "payment_reminder_task_guard"();'
add "M93 reminders due at 00:00 Asia/Kolkata instead of 18:00 (the due instant is wrong)" \
  src/reminders/reminder-time.ts \
  'export const REMINDER_DUE_HOUR_IST = "18:00:00";' \
  'export const REMINDER_DUE_HOUR_IST = "00:00:00";'

add "M94 customer export ignores the caller's scope (every customer of the organisation is exported)" \
  src/customers/customers.service.ts \
  '        await this.access.listWhere(p, "customers.view"),
        await this.access.listWhere(p, "customers.export"),' \
  '        { organizationId: p.organizationId },
        await this.access.listWhere(p, "customers.export"),'
add "M94b enquiry export ignores the caller's scope (every enquiry of the organisation is exported)" \
  src/enquiries/enquiries.service.ts \
  '      AND: [
        await this.access.listWhere(p, "enquiries.view"),' \
  '      AND: [
        { organizationId: p.organizationId },'
add "M95 customer export answers to customers.view instead of customers.export" \
  src/customers/customers.controller.ts \
  '@Requires("customers.export")' \
  '@Requires("customers.view")'
add "M95b enquiry export answers to enquiries.view instead of enquiries.export" \
  src/enquiries/enquiries.controller.ts \
  '@Requires("enquiries.export")' \
  '@Requires("enquiries.view")'
add "M96 handover accepts a caller with any scope on the assign key (not only scope all)" \
  src/crm-management/crm-handover.service.ts \
  'if (scopeOf(p, key) !== "all") throw new PermissionDeniedException(key);' \
  'if (scopeOf(p, key) === undefined) throw new PermissionDeniedException(key);'
add "M97 handover target is not checked for the type's view key (a target without customers.view receives customers)" \
  src/crm-management/crm-handover.service.ts \
  'eligibleTargetWhere(p, type)],' \
  '{ organizationId: p.organizationId }],'
add "M98 handover moves tasks the target cannot see (task visibility check removed)" \
  src/crm-management/crm-handover.service.ts \
  'if (!(await this.targetSees(tx, to, row))) throw cannotSeeRecord();' \
  'if (false && !(await this.targetSees(tx, to, row))) throw cannotSeeRecord();'
add "M99 assignment history readable for any customer of the organisation (record scope removed)" \
  src/crm-management/assignment-history.service.ts \
  'const row = await this.customers.loadScoped(p, "customers.view", id);' \
  'const row = await this.customers.loadScoped({ ...p, isOwner: true }, "customers.view", id);'
add "M100 dashboard CRM enquiry counts ignore the caller's scope (organisation-wide counts)" \
  src/dashboard/dashboard.service.ts \
  'AND: [await this.enquiries.listWhere(p, "enquiries.view"), { archivedAt: null }],' \
  'AND: [{ organizationId: p.organizationId }, { archivedAt: null }],'
add "M101 enquiry stage filter widened to every status (stage=lead returns all enquiries)" \
  src/enquiries/enquiries.service.ts \
  'if (q.stage) filters.push({ status: { in: [...ENQUIRY_STAGES[q.stage]] } });' \
  'if (q.stage) filters.push({ status: { in: Object.values(ENQUIRY_STAGES).flat() } });'
add "M102 customer export ignores the export key's own scope (view all + export own exports every customer)" \
  src/customers/customers.service.ts \
  'await this.access.listWhere(p, "customers.export"),' \
  '{},'
add "M102b enquiry export ignores the export key's own scope (view all + export own exports every enquiry)" \
  src/enquiries/enquiries.service.ts \
  'await this.access.listWhere(p, "enquiries.export"),' \
  '{},'


# SUP-2-BE (D-085): hotel rates, contracts, rooms and availability. Scope, sensitive key, immutability,
# overlap (PostgreSQL) and assignment-aware hotel scope.
add 'M103 sensitive.hotel_rates check removed from contract and rate routes (hotel-child-access)' \
  'src/catalog/hotel-child-access.ts' \
  '  if (!hasSensitive(p, HOTEL_RATES_KEY)) throw new PermissionDeniedException(HOTEL_RATES_KEY);' \
  '  if (false && !hasSensitive(p, HOTEL_RATES_KEY)) throw new PermissionDeniedException(HOTEL_RATES_KEY);'
add 'M104 hotel scope check removed from the rate lookup (history and retire of another hotel'\''s rate)' \
  'src/catalog/hotel-child-access.ts' \
  '      include: RATE_INCLUDE,
    });
    if (!r || !(await this.access.hotelCanAccess(p, key, r.hotel))) throw new NotFoundException();' \
  '      include: RATE_INCLUDE,
    });
    if (!r) throw new NotFoundException();'
add 'M105 hotel scope check removed from rate creation (a rate written to a hotel outside the caller'\''s scope)' \
  'src/catalog/hotel-rates.service.ts' \
  '    const h = await this.child.hotelScoped(p, HotelChildAccess.EDIT, hotelId);
    let id: string;' \
  '    const h = { id: hotelId };
    let id: string;'
add 'M106 rate overlap check never fires (PostgreSQL trigger)' \
  '../../prisma/migrations/20261216000000_sup2_hotel_rates/migration.sql' \
  '    IF cardinality(shared) = 0 THEN' \
  '    IF true THEN'
add 'M107 rate immutability content check removed (PostgreSQL trigger allows amount changes)' \
  '../../prisma/migrations/20261216000000_sup2_hotel_rates/migration.sql' \
  '     AND (to_jsonb(NEW) - ARRAY['\''status'\'', '\''supersededById'\'', '\''endReason'\'', '\''version'\''])
       = (to_jsonb(OLD) - ARRAY['\''status'\'', '\''supersededById'\'', '\''endReason'\'', '\''version'\'']) THEN' \
  '     AND true THEN'
add 'M108 assigned hotel scope ignores ResourceAssignment (assigned behaves as own, lists)' \
  'src/catalog/catalog-access.service.ts' \
  '        ? await this.assignments.assignedResourceIds(p, "HOTEL")' \
  '        ? []'
add 'M109 assigned hotel scope ignores ResourceAssignment (single-record checks)' \
  'src/catalog/catalog-access.service.ts' \
  '        ? await this.assignments.activeAssigneeIds(h.organizationId, "HOTEL", h.id)' \
  '        ? []'

# SUP-3-BE (D-086): vehicle rates, charges and vehicle availability. Sensitive key, vehicle and vendor
# assigned scope, the vendor check in assignments, the service overlap check and the PostgreSQL overlap.
add 'M110 sensitive.transport_costs check removed from the vehicle rate routes (transport-child-access)' \
  'src/catalog/transport-child-access.ts' \
  '  if (!hasSensitive(p, TRANSPORT_COSTS_KEY))
    throw new PermissionDeniedException(TRANSPORT_COSTS_KEY);' \
  '  if (false && !hasSensitive(p, TRANSPORT_COSTS_KEY))
    throw new PermissionDeniedException(TRANSPORT_COSTS_KEY);'
add 'M111 assigned vehicle scope ignores the vendor assignment (vehicle lists)' \
  'src/catalog/catalog-access.service.ts' \
  '    const suppliers = await this.assignments.assignedResourceIds(p, "TRANSPORT_VENDOR");' \
  '    const suppliers: string[] = [];'
add 'M112 assigned vehicle scope ignores the vendor assignment (single-record checks)' \
  'src/catalog/catalog-access.service.ts' \
  '        ? await this.assignments.activeAssigneeIds(r.organizationId, type, resourceId)' \
  '        ? []'
add 'M113 assigned vendor directory scope ignores the vendor assignment (transport family lists)' \
  'src/suppliers/supplier-access.service.ts' \
  '        ? await this.assignments.assignedResourceIds(p, type)' \
  '        ? []'
add 'M114 service overlap check removed for vehicle rates (the database trigger is not reached first)' \
  'src/catalog/transport-rates.service.ts' \
  '    if (clash) throw transportRuleViolation("rate_overlap", OVERLAP_MESSAGE);' \
  '    if (false && clash) throw transportRuleViolation("rate_overlap", OVERLAP_MESSAGE);'
add 'M115 vehicle rate overlap never fires (PostgreSQL trigger)' \
  '../../prisma/migrations/20261217000000_sup3_transport_rates/migration.sql' \
  '    IF cardinality(shared) = 0 THEN' \
  '    IF true THEN'
add 'M116 TRANSPORT_VENDOR assignment without a visible TRANSPORT supplier is allowed (assignments)' \
  'src/assignments/assignments.service.ts' \
  '      !(await this.transportVendorVisible(actor, input.resourceId))' \
  '      false'

add 'M117 managed destination picker reads other organisations (organisation filter removed)' \
  'src/destinations/destinations-picker.service.ts' \
  '       WHERE d."organizationId" = ${org}::uuid
         AND d."archivedAt" IS NULL' \
  '       WHERE true
         AND d."archivedAt" IS NULL'
add 'M118 managed destination management reads other organisations (organisation filter removed)' \
  'src/destinations/destinations.service.ts' \
  '      where: { id, organizationId: p.organizationId },' \
  '      where: { id },'
add 'M119 destination parent-rank check removed on create (the database trigger is then the only guard)' \
  'src/destinations/destinations.service.ts' \
  '          if (!destinationParentAllowed(parent.type, b.type)) throw parentRank();' \
  '          if (false && !destinationParentAllowed(parent.type, b.type)) throw parentRank();'

# QUO-003-BE (D-088): the self-approval guard in the quotation decision (the finaliser cannot approve).
add 'M120 self-approval guard removed from quotation approve (the finaliser may approve their own version)' \
  'src/quotations/quotations.service.ts' \
  '      if (decision === "APPROVED") {
        const settings = await this.settings.load(p.organizationId);' \
  '      if (false && decision === "APPROVED") {
        const settings = await this.settings.load(p.organizationId);'

# ENG-3-BE (D-089): itinerary templates. The organisation filter of the list, the creator-or-scope-all
# rule for changes, and the organisation check of the templateId on POST /itineraries.
add 'M121 itinerary template list organisation filter removed (other organisations counted and paged)' \
  'src/itinerary-templates/itinerary-templates.service.ts' \
  'const filters: Prisma.Sql[] = [Prisma.sql`t."organizationId" = ${p.organizationId}::uuid`];' \
  'const filters: Prisma.Sql[] = [Prisma.sql`true`];'
add 'M122 itinerary template creator-or-scope-all check removed (a non-creator changes or archives a template)' \
  'src/itinerary-templates/itinerary-template-access.ts' \
  '  if (!canChangeTemplate(p, key, row)) throw new PermissionDeniedException(key);' \
  '  if (false && !canChangeTemplate(p, key, row)) throw new PermissionDeniedException(key);'
add 'M123 templateId organisation check removed on POST /itineraries (another organisation template is copied)' \
  'src/itineraries/itineraries.service.ts' \
  '          where: { id: b.templateId, organizationId: p.organizationId, archivedAt: null },' \
  '          where: { id: b.templateId, archivedAt: null },'

add "M124 booking scope check removed from the services list (any employee of the organisation lists the services of any booking)" \
  src/booking-services/booking-services.service.ts \
  'const b = await this.bookingAccess.loadScoped(p, "bookings.view", bookingId);' \
  'const b = await this.prisma.booking.findFirstOrThrow({ where: { id: bookingId, organizationId: p.organizationId } });'
add "M125 supplier category family check removed (a supplier of the wrong family is accepted for a service)" \
  src/booking-services/booking-services.service.ts \
  'if (supplierFamilyOf(s.category) !== family) {' \
  'if (false && supplierFamilyOf(s.category) !== family) {'
add "M126 supplier visibility check removed (a supplier outside the caller's view key is accepted for a service)" \
  src/booking-services/booking-services.service.ts \
  'if (!(await this.suppliers.canAccess(p, family, familyKey(family, "view"), s))) {' \
  'if (false) {'
add "M127 booking_closed check removed from the service writes (COMPLETED and CANCELLED bookings accept service writes)" \
  src/booking-services/booking-services.service.ts \
  'if (!bookingOpen(status)) {' \
  'if (false && !bookingOpen(status)) {'

# FIN-008-BE (D-091): supplier bills. The sensitive key on every route, the record scope of the bill list, the
# outstanding limit of a payment, and the booking finance scope on create.
add 'M128 sensitive.supplier_payments check removed from the supplier bill routes (any finance.* holder reads and writes bills)' \
  src/supplier-bills/supplier-bills.service.ts \
  '  if (!hasSensitive(p, SENSITIVE)) throw new PermissionDeniedException(SENSITIVE);' \
  '  if (false && !hasSensitive(p, SENSITIVE)) throw new PermissionDeniedException(SENSITIVE);'
add 'M129 bill record-scope filter removed from the supplier bill list (other employees bills are listed)' \
  src/supplier-bills/supplier-bills.service.ts \
  '        billScopeWhere(p, "finance.view"),' \
  '        { organizationId: p.organizationId },'
add 'M130 exceeds_outstanding check removed from supplier payments (the database trigger is then the only guard)' \
  src/supplier-bills/supplier-bills.service.ts \
  '    if (amount + tds > settled.outstandingMinor) {' \
  '    if (false && amount + tds > settled.outstandingMinor) {'
add 'M131 booking finance-scope check removed on supplier bill create (a bill links a booking outside the caller scope)' \
  src/supplier-bills/supplier-bills.service.ts \
  '        if (!booking || !(await this.bookings.canAccess(p, "finance.create", booking))) {' \
  '        if (!booking) {'
# FIN-004 (draft invoices and credit notes, D-092: M132-M135). The sensitive key, the booking scope on the invoice
# reads and writes, the credit balance and the draft flag are each a service-level guard; the database guards
# (immutability, balance, production switch) are exercised by test/db/fin4-invoices.db.spec.ts.
add 'M132 sensitive.customer_payments check removed from the invoice service (any finance.* holder reads invoices and PDFs)' \
  src/invoices/invoices.service.ts \
  '  if (!hasSensitive(p, SENSITIVE)) throw new PermissionDeniedException(SENSITIVE);' \
  '  if (false && !hasSensitive(p, SENSITIVE)) throw new PermissionDeniedException(SENSITIVE);'
add 'M133 booking scope check removed on invoice reads and issue (an invoice of another employee booking is served)' \
  src/invoices/invoices.service.ts \
  '    if (!b || !(await this.access.canAccess(p, key, b))) throw new NotFoundException();' \
  '    if (!b) throw new NotFoundException();'
add 'M134 exceeds_invoice_balance check removed from credit notes (the database guard is then the only one)' \
  src/invoices/invoices.service.ts \
  '    if (amount > balance) {' \
  '    if (false && amount > balance) {'
add 'M135 invoice draft flag forced to true on issue (a production invoice is issued as a draft while the switch is on)' \
  src/invoices/invoices.service.ts \
  '    const draft = !(setting?.productionInvoicingEnabled ?? false);' \
  '    const draft = true;'

# FIN-005-BE (accountant exports, D-093: M136-M138). The sensitive key of the purchase register, the export-key
# intersection of the sales register's scope and the sign of credit-note rows; each is killed by the FIN-005 DB spec.
add 'M136 sensitive.supplier_payments check removed for the purchase register (a finance.export holder reads the bills without the key)' \
  src/finance-exports/finance-exports.service.ts \
  '  if (!hasSensitive(p, key)) throw new PermissionDeniedException(key);' \
  '  if (register !== "purchase-register" && !hasSensitive(p, key)) throw new PermissionDeniedException(key);'
add 'M137 finance.export scope removed from the sales register (view scope only: an export-own holder gets every invoice)' \
  src/finance-exports/finance-exports.service.ts \
  '        await this.access.listWhere(p, "finance.export"),
      ],
    };
    const invoices' \
  '      ],
    };
    const invoices'
add 'M138 credit-note rows not negated in the sales register (a credit note reads as an invoice)' \
  src/finance-exports/finance-export-rows.ts \
  '  const sign: bigint = d.kind === "CREDIT_NOTE" ? -1n : 1n;' \
  '  const sign: bigint = 1n;'

# FIN-006-BE (cancellation settlement, D-094: M139-M141). The sensitive key of the settlement route, the refund cap
# that keeps net received at or above the charge, and the expectedRevision check; each is killed by the FIN-006 DB spec
# and the authz suite.
add 'M139 sensitive.customer_payments check removed from the cancellation settlement (a finance.approve holder records a charge without the key)' \
  src/payments/payments.service.ts \
  '    if (!hasSensitive(p, SENSITIVE)) throw new PermissionDeniedException(SENSITIVE);
    const b = await this.bookingFor(p, "finance.approve", bookingId);' \
  '    if (false && !hasSensitive(p, SENSITIVE)) throw new PermissionDeniedException(SENSITIVE);
    const b = await this.bookingFor(p, "finance.approve", bookingId);'
add 'M140 exceeds_refund_due check removed (a refund may take net received below the cancellation charge)' \
  src/payments/payments.service.ts \
  '        if (net - BigInt(body.amountPaise) < settlement.chargePaise) {' \
  '        if (false && net - BigInt(body.amountPaise) < settlement.chargePaise) {'
add 'M141 expectedRevision check removed from the cancellation settlement (a stale write appends over a newer revision)' \
  src/payments/payments.service.ts \
  '      if (body.expectedRevision !== currentRevision) {' \
  '      if (false && body.expectedRevision !== currentRevision) {'

# BOOK-003-BE (payment status on booking views, AC-15, D-095: M142). The booking views carry the status and overdue
# flag only; M142 copies the net received amount into that status, a leak of the payments summary into every booking
# view (list, detail, sales and operations). Killed by the BOOK-003 DB spec (paymentLeakKeys) and the FIN-001 spec.
add 'M142 booking views copy the net received amount into paymentStatus (the payments summary leaks into every booking view)' \
  src/payments/payment-status.ts \
  '  return { status: summary.status, overdue };' \
  '  return { status: summary.status, overdue, netReceivedPaise: summary.netReceivedPaise };'

# FIN-007-BE (TCS on overseas-package receipts, D-096: M143). The TCS rule is looked up by the receipt date
# (receivedOn), never by today's date: a receipt dated 31 Mar 2026 takes the 5% rule that ended that day, not the 2% rule
# of 1 Apr. Killed by the FIN-007 DB spec (T6: the 31 Mar receipts and the preview).
add 'M143 TCS rule picked by today'"'"'s date instead of the receipt date (a 31 Mar receipt takes the 1 Apr rule)' \
  src/payments/tcs-lookup.ts \
  '    rule = await tcsRuleOn(db, organizationId, dayOf(receivedOn));' \
  '    rule = await tcsRuleOn(db, organizationId, new Date());'

# ANL-001-BE (employee performance, D-097: M144-M147). M144: the employee scope check is skipped on the single route
# (a colleague's performance is served, AC-16). M145: revenue returned without sensitive.financial_reports (the key is
# present for everyone). M146: the list is organisation-wide instead of the caller's reports.view scope. M147: the period
# end is taken at 00:00 UTC instead of 00:00 IST (a 00:10 IST enquiry of the day after `to` counts). Killed by the
# ANL-001 DB spec (test/db/anl1-performance.db.spec.ts) and the Phase 6 authz spec (test/authz/phase6.authz.spec.ts).
add 'M144 employee scope check skipped on the performance single route (a colleague performance is served, AC-16)' \
  src/reports/performance.service.ts \
  '    if (!e || !canAccessEmployee(p, REPORT_KEY, e)) throw new NotFoundException();' \
  '    if (!e) throw new NotFoundException();'
add 'M145 revenuePaise returned without sensitive.financial_reports (the financial key is present for every audience)' \
  src/reports/performance-figures.ts \
  '    ...(input.includeRevenue ? { revenuePaise: c.revenuePaise.toString() } : {}),' \
  '    ...({ revenuePaise: c.revenuePaise.toString() }),'
add 'M146 performance list organisation-wide instead of the caller reports.view scope' \
  src/reports/performance.service.ts \
  '      where: employeeScopeWhere(p, REPORT_KEY) as Prisma.EmployeeWhereInput,' \
  '      where: { organizationId: p.organizationId },'
add 'M147 performance period end at 00:00 UTC instead of 00:00 IST (a 00:10 IST enquiry of the day after `to` counts)' \
  src/reports/performance-window.ts \
  '    end: istDayStart(istNextDate(to)),' \
  '    end: new Date(`${istNextDate(to)}T00:00:00Z`),'


# ANL-002-BE (business summary, D-098: M148-M150). M148: the department reach is ignored (a department manager sees every
# department and the no-department row). M149: the money keys are returned without sensitive.financial_reports (the key is
# present for everyone). M150: TCS added into collected (the receipt amount plus its TCS). Killed by the ANL-002 DB spec
# (test/db/anl2-business-summary.db.spec.ts) and the pure unit spec (test/reports-business-summary.spec.ts).
add 'M148 business summary department reach ignored (a department manager sees every department and the no-department row)' \
  src/reports/business-summary.service.ts \
  '  if (s === "department") return { kind: "department", departmentIds: [...p.departmentIds] };' \
  '  if (s === "department") return { kind: "all" };'
add 'M149 business summary money keys returned without sensitive.financial_reports (the financial keys are present for every audience)' \
  src/reports/business-summary-figures.ts \
  '    ...(input.includeMoney' \
  '    ...(true || input.includeMoney'
add 'M150 business summary collected adds the TCS of each receipt (TCS is revenue-neutral cash, D-096: excluded)' \
  src/reports/business-summary.service.ts \
  'p."amountPaise" AS v' \
  'p."amountPaise" + COALESCE(p."tcsPaise", 0) AS v'

BACKUP=$(mktemp -d)
restore() { for f in "${FILES[@]}"; do [ -f "$BACKUP/$(echo "$f" | tr / _)" ] && cp "$BACKUP/$(echo "$f" | tr / _)" "$f"; done; }
trap restore EXIT INT TERM
for f in "${FILES[@]}"; do cp "$f" "$BACKUP/$(echo "$f" | tr / _)"; done

status=0
for i in "${!NAMES[@]}"; do
  if [ -n "${MUTANT_FILTER:-}" ] && ! echo "${NAMES[$i]}" | grep -Eq "$MUTANT_FILTER"; then continue; fi
  f=${FILES[$i]}
  python3 - "$f" "${FROMS[$i]}" "${TOS[$i]}" <<'PY' || { echo "SETUP FAILED: ${NAMES[$i]}"; status=1; continue; }
import sys
path, old, new = sys.argv[1:4]
s = open(path).read()
olds = old.split("@@AND@@")
news = new.split("@@AND@@")
if len(olds) != len(news):
    sys.exit("mismatched mutation pieces")
for o, n in zip(olds, news):
    if s.count(o) != 1:
        sys.exit(f"pattern found {s.count(o)} times in {path}")
    s = s.replace(o, n)
open(path, "w").write(s)
PY
  out=$( {
    pnpm -s exec vitest run --bail=1 -c vitest.db.config.mts test/authz test/db/crm6-history.db.spec.ts test/db/crm6-handover.db.spec.ts test/db/crm6-exports.db.spec.ts test/db/crm6-enquiry-filters.db.spec.ts test/db/crm6-dashboard.db.spec.ts test/db/fin3-reminders.db.spec.ts test/db/pricing.db.spec.ts test/db/dashboard.db.spec.ts test/db/customers.db.spec.ts test/db/customer-access.db.spec.ts test/db/customer-owner-candidates.db.spec.ts test/db/customer-probing.db.spec.ts test/db/customer-timeline.db.spec.ts test/db/crm3-travellers.db.spec.ts test/db/crm3-preferences.db.spec.ts test/db/crm3-interactions.db.spec.ts test/db/crm3-notes.db.spec.ts test/db/crm3-archived-customer.db.spec.ts test/db/crm4-enquiries.db.spec.ts test/db/crm4-enquiry-timeline-notes.db.spec.ts test/db/crm5-tasks.db.spec.ts test/db/sup1-suppliers.db.spec.ts test/db/sup2-hotel-rates.db.spec.ts test/db/sup3-transport-rates.db.spec.ts test/db/sup4-destinations.db.spec.ts test/db/eng1-catalog.db.spec.ts test/db/eng2-itineraries.db.spec.ts test/db/eng3-itinerary-templates.db.spec.ts test/db/quo1-quotations.db.spec.ts test/db/quo2-pdf-sharing.db.spec.ts test/db/book1-bookings.db.spec.ts test/db/book2-booking-services.db.spec.ts test/db/fin1-payments.db.spec.ts test/db/fin2-schedules.db.spec.ts test/db/quo3-self-approval.db.spec.ts test/db/fin8-supplier-bills.db.spec.ts test/db/fin4-invoices.db.spec.ts test/db/fin5-exports.db.spec.ts test/db/fin6-cancellation.db.spec.ts test/db/fin7-tcs.db.spec.ts test/db/book3-payment-status.db.spec.ts test/db/anl1-performance.db.spec.ts test/db/anl2-business-summary.db.spec.ts
    pnpm -s exec vitest run --bail=1 test/invoice-rules.spec.ts test/pricing-engine.spec.ts test/reminders.spec.ts test/crm6-exports.spec.ts test/transport-rates-overlap.spec.ts test/finance-exports.spec.ts test/payments-tcs.spec.ts test/reports-business-summary.spec.ts
  } 2>&1 | sed 's/\x1b\[[0-9;]*m//g')
  code=$?
  restore
  summary=$(echo "$out" | grep -E "^\s+Tests " | xargs)
  if echo "$summary" | grep -q "failed"; then
    echo "KILLED   ${NAMES[$i]}  ($summary)"
  else
    echo "SURVIVED ${NAMES[$i]}  ($summary, exit $code)"
    status=1
  fi
done
exit $status
