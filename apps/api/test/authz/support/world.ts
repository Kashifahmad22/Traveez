/**
 * ORC-004 world: the REAL application (no test-only harness routes) on a fresh PostgreSQL schema,
 * with two organisations whose records are created through the real API where possible.
 *
 * Org A (caller side): owner, a no-grant employee, a fully privileged non-owner, a department-scoped
 * admin, targets, real department/template/assignment/audit rows, and CRM-1 customer, requester and
 * PENDING access request.
 * Org B (foreign side): its own owner, employee, department, template, assignment, audit rows and
 * CRM-1 customer, requester and access request.
 */
import type { INestApplication } from "@nestjs/common";
import {
  PERMISSION_KEYS,
  type PermissionGrant,
  SENSITIVE_PERMISSIONS,
  type SensitivePermission,
} from "@ghar/contracts";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { createApp } from "../../../src/create-app";
import { runSeed, type SeedResult } from "../../../src/db/seed";
import type { PrismaClient } from "../../../src/generated/prisma/client";
import { DATABASE_URL, newPrisma, resetDatabase } from "../../db/support/db";
import {
  createEmployee,
  g,
  login,
  OWNER_EMAIL,
  PASSWORD,
  tokenFrom,
} from "../../db/support/fixtures";
import { Browser } from "../../db/support/http";
import { LogCapture } from "../../support/log-capture";
import { testEnv } from "../../support/fixtures";
import type { SampleRefs } from "./route-matrix";

export const OWNER_B_EMAIL = "owner-b@ghar-b.test";
export const RESOURCE_A = "0193a9f2-6c1e-7b3a-9f00-00000000aa01";
export const RESOURCE_A2 = "0193a9f2-6c1e-7b3a-9f00-00000000aa02";
export const RESOURCE_B = "0193a9f2-6c1e-7b3a-9f00-00000000bb01";
/** A well-formed id that exists nowhere. */
export const MISSING_ID = "0193a9f2-6c1e-7b3a-9f00-00000000dead";
export const MALFORMED_ID = "not-a-uuid";

export interface Person {
  userId: string;
  employeeId: string;
  email: string;
}

export interface OrgRecords {
  organizationId: string;
  owner: Person;
  employee: string;
  otherEmployee: string;
  department: string;
  otherDepartment: string;
  template: string;
  assignment: string;
  audit: string;
  /** A PENDING_CA tax rule created through the API. */
  taxRule: string;
  /** An open-ended, non-default GST registration created through the API. */
  gstRegistration: string;
  /** A customer created through POST /customers by the owner. */
  customer: string;
  /** An employee with customers.view "assigned" and customers.create "own" (cannot see `customer`). */
  requester: Person;
  /** A PENDING access request by `requester` for `customer`. */
  accessRequest: string;
  /** A traveller of `customer`, added through POST /customers/{id}/travellers (CRM-3). */
  traveller: string;
  /** A RECORD note on `customer` written by the owner, through POST /customers/{id}/notes (CRM-3). */
  note: string;
  /** An enquiry of `customer` owned by the owner, through POST /enquiries (CRM-4-BE). */
  enquiry: string;
  /** A FOLLOW_UP task of `customer` assigned to the owner, through POST /tasks (CRM-5-BE). */
  task: string;
  /** An itinerary option of `enquiry` owned by the owner, through POST /itineraries (ENG-2-BE). */
  itinerary: string;
  /** A quotation of `itinerary`, created through POST /quotations (QUO-001-BE). */
  quotation: string;
  /** A HOTEL supplier created by the owner, through POST /hotel-suppliers (SUP-1-BE). */
  hotelSupplier: string;
  /** A TRANSPORT supplier created by the owner, through POST /transport/vendors (SUP-1-BE). */
  vendor: string;
  /** An ACTIVITY supplier created by the owner, through POST /suppliers (SUP-1-BE). */
  supplier: string;
  /** A booking converted by the owner from an approved quotation of its own (BOOK-001-BE). */
  booking: string;
  /** The first (line 1) supplier service of `booking`, created by its conversion (BOOK-002-BE). */
  bookingService: string;
  /** A RECEIVED payment (with its receipt) on `booking`, written directly with its frozen snapshot (FIN-001-BE). */
  payment: string;
  /** A draft invoice of `booking` (90 paise outstanding), written with its frozen snapshots (FIN-004-BE, D-092). */
  invoice: string;
  /** A 10-paise credit note of `invoice` (FIN-004-BE). */
  creditNote: string;
  /** An INR supplier bill of the owner with one unreversed payment (FIN-008-BE, D-091). */
  supplierBill: string;
  /** The payment of `supplierBill`, written through POST /supplier-bills/{id}/payments (FIN-008-BE). */
  supplierPayment: string;
  /** A HOTEL record created by the owner, through POST /hotels (ENG-1-BE). */
  hotel: string;
  /** A TRANSPORT vehicle created by the owner, through POST /transport/vehicles (ENG-1-BE). */
  vehicle: string;
  /** A room category of `hotel`, created by the owner through POST /hotels/{id}/rooms (SUP-2-BE). */
  hotelRoom: string;
  /** A contract of `hotel`, created by the owner through POST /hotels/{id}/contracts (SUP-2-BE). */
  hotelContract: string;
  /** An ACTIVE rate of `hotelRoom` under `hotelContract`, created through POST /hotels/{id}/rates (SUP-2-BE). */
  hotelRate: string;
  /** A whole-hotel availability period of `hotel`, created through POST /hotels/{id}/availability (SUP-2-BE). */
  hotelAvailability: string;
  /** An ACTIVE PER_DAY rate of `vehicle` with one extra charge, created through POST /transport/vehicles/{id}/rates (SUP-3-BE). */
  vehicleRate: string;
  /** An availability period of `vehicle`, created through POST /transport/vehicles/{id}/availability (SUP-3-BE). */
  vehicleAvailability: string;
  /** A managed COUNTRY destination, created through POST /destinations (SUP-4-BE, D-087). */
  destination: string;
  /** An itinerary template saved from `itinerary` by the owner, through POST /itinerary-templates (ENG-3-BE, D-089). */
  itineraryTemplate: string;
}

export interface World {
  app: INestApplication;
  prisma: PrismaClient;
  A: OrgRecords;
  B: OrgRecords;
  ownerA: Browser;
  ownerB: Browser;
  people: Record<"NG" | "SUPER" | "DA" | "SALES_OUT", Person>;
  refsA: SampleRefs;
  close(): Promise<void>;
}

const reason = "ORC-004 world setup";

/** Every permission key at scope "all": the strongest grant set a non-owner can hold. */
export function allGrants(): PermissionGrant[] {
  return PERMISSION_KEYS.map((k) => {
    const [module, action] = k.split(".") as [PermissionGrant["module"], PermissionGrant["action"]];
    return g(module, action, "all");
  });
}
export const ALL_SENSITIVE: SensitivePermission[] = [...SENSITIVE_PERMISSIONS];

export async function bootRealApp(): Promise<INestApplication> {
  // No HarnessModule: every route under test is a production route.
  return createApp({ env: testEnv({ DATABASE_URL }), logStream: new LogCapture().stream });
}

async function seedOrg(
  prisma: PrismaClient,
  ownerEmail: string,
  name: string,
): Promise<SeedResult> {
  return runSeed(prisma, {
    DATABASE_URL,
    APP_ORIGIN: "http://localhost:5173",
    SEED_ORG_LEGAL_NAME: `${name} (test)`,
    SEED_ORG_TRADE_NAME: name,
    SEED_OWNER_EMAIL: ownerEmail,
    SEED_OWNER_NAME: `${name} Owner`,
    SEED_BUSINESS_STRUCTURE: "SOLE_PROPRIETORSHIP",
  });
}

/** Activates an owner through the real API, logs in and completes TOTP enrolment. */
async function activateOwner(
  app: INestApplication,
  s: SeedResult,
  email: string,
): Promise<Browser> {
  const b = new Browser(app);
  const act = await b.post("/api/v1/auth/activate", {
    token: tokenFrom(s.activationUrl ?? ""),
    password: PASSWORD,
  });
  if (act.status !== 200) throw new Error(`activation failed: ${act.status}`);
  return login(app, email);
}

async function deptId(prisma: PrismaClient, organizationId: string, code: string) {
  return (
    await prisma.department.findUniqueOrThrow({
      where: { organizationId_code: { organizationId, code } },
    })
  ).id;
}

async function ownerPerson(prisma: PrismaClient, s: SeedResult, email: string): Promise<Person> {
  const e = await prisma.employee.findFirstOrThrow({ where: { userId: s.ownerUserId } });
  return { userId: s.ownerUserId, employeeId: e.id, email };
}

async function person(
  prisma: PrismaClient,
  org: string,
  email: string,
  name: string,
  departmentCode: string,
  grants: PermissionGrant[] = [],
  sensitive: SensitivePermission[] = [],
): Promise<Person> {
  const p = await createEmployee(prisma, org, { email, name, departmentCode, grants, sensitive });
  return { userId: p.userId, employeeId: p.employeeId, email };
}

/** Creates an org's shared records through the real API as its owner. */
async function buildRecords(
  app: INestApplication,
  prisma: PrismaClient,
  owner: Browser,
  s: SeedResult,
  ownerEmail: string,
  tag: string,
  resourceId: string,
): Promise<OrgRecords> {
  const org = s.organizationId;
  const employee = await person(prisma, org, `emp@${tag}.test`, `Employee ${tag}`, "SALES", [
    g("hotels", "view", "assigned"),
  ]);
  const other = await person(prisma, org, `other@${tag}.test`, `Other ${tag}`, "SALES", [
    g("hotels", "view", "assigned"),
  ]);
  const t = await owner.post("/api/v1/permission-templates", {
    name: `Template ${tag}`,
    grants: [g("hotels", "view", "assigned")],
    sensitive: [],
    maxDiscountBps: 0,
    reason,
  });
  if (t.status !== 201)
    throw new Error(`template create failed: ${t.status} ${JSON.stringify(t.body)}`);
  const a = await owner.post("/api/v1/assignments", {
    resourceType: "HOTEL",
    resourceId,
    employeeId: employee.employeeId,
  });
  if (a.status !== 201) throw new Error(`assignment failed: ${a.status} ${JSON.stringify(a.body)}`);
  const tr = await owner.post("/api/v1/tax-rules", {
    code: `WORLD_${tag.replace(/[^a-z]/g, "").toUpperCase()}`,
    name: `World rule ${tag}`,
    taxType: "GST",
    side: "SUPPLIER",
    supplyModels: [],
    categories: [],
    sac: null,
    rateBps: 500,
    itcPolicy: "NONE",
    valuationMethod: "FULL_VALUE",
    posMethod: null,
    conditions: {},
    effectiveFrom: "2026-01-01",
    effectiveTo: null,
    notificationRef: null,
    reason,
  });
  if (tr.status !== 201)
    throw new Error(`tax rule failed: ${tr.status} ${JSON.stringify(tr.body)}`);
  const sub = await owner.post(`/api/v1/tax-rules/${tr.body.id as string}/submit`, { reason });
  if (sub.status !== 200) throw new Error(`tax rule submit failed: ${sub.status}`);
  const gst = await owner.post("/api/v1/gst-registrations", {
    gstin: null,
    stateCode: "07",
    registrationType: "UNREGISTERED",
    effectiveFrom: "2026-01-01",
    effectiveTo: null,
    isDefault: false,
    reason,
  });
  if (gst.status !== 201) throw new Error(`registration failed: ${gst.status}`);
  const audit = await prisma.auditLog.findFirstOrThrow({
    where: { organizationId: org, action: "ASSIGNMENT_CREATED" },
  });

  // CRM-1: the owner's customer, and a requester who must ask for access to it.
  const customerPhone = tag === "ghar-a" ? "9876590001" : "9876590002";
  const cust = await owner.post("/api/v1/customers", {
    type: "INDIVIDUAL",
    displayName: `Customer ${tag}`,
    phone: customerPhone,
  });
  if (cust.status !== 201)
    throw new Error(`customer create failed: ${cust.status} ${JSON.stringify(cust.body)}`);
  // CRM-5-BE: a follow-up of the owner's customer, through POST /tasks (scope all, not private).
  const task = await owner.post("/api/v1/tasks", {
    type: "FOLLOW_UP",
    title: `Matrix follow-up ${tag}`,
    customerId: cust.body.id as string,
    dueAt: "2027-01-10T04:30:00.000Z",
  });
  if (task.status !== 201)
    throw new Error(`task create failed: ${task.status} ${JSON.stringify(task.body)}`);
  const requester = await person(
    prisma,
    org,
    `requester@${tag}.test`,
    `Requester ${tag}`,
    "SALES",
    [g("customers", "view", "assigned"), g("customers", "create", "own")],
  );
  const trv = await owner.post(`/api/v1/customers/${cust.body.id as string}/travellers`, {
    name: `Traveller ${tag}`,
    relation: "SELF",
  });
  if (trv.status !== 201)
    throw new Error(`traveller create failed: ${trv.status} ${JSON.stringify(trv.body)}`);
  const nte = await owner.post(`/api/v1/customers/${cust.body.id as string}/notes`, {
    body: `Note ${tag}`,
    visibility: "RECORD",
  });
  if (nte.status !== 201)
    throw new Error(`note create failed: ${nte.status} ${JSON.stringify(nte.body)}`);
  const hotelSup = await owner.post("/api/v1/hotel-suppliers", {
    category: "HOTEL",
    name: `Matrix hotel ${tag}`,
  });
  if (hotelSup.status !== 201)
    throw new Error(
      `hotel supplier create failed: ${hotelSup.status} ${JSON.stringify(hotelSup.body)}`,
    );
  const vendorSup = await owner.post("/api/v1/transport/vendors", {
    category: "TRANSPORT",
    name: `Matrix vendor ${tag}`,
  });
  if (vendorSup.status !== 201)
    throw new Error(`vendor create failed: ${vendorSup.status} ${JSON.stringify(vendorSup.body)}`);
  const otherSup = await owner.post("/api/v1/suppliers", {
    category: "ACTIVITY",
    name: `Matrix activity ${tag}`,
  });
  if (otherSup.status !== 201)
    throw new Error(`supplier create failed: ${otherSup.status} ${JSON.stringify(otherSup.body)}`);
  const hotelRec = await owner.post("/api/v1/hotels", {
    supplierId: hotelSup.body.id as string,
    name: `Matrix hotel record ${tag}`,
    city: "Jaipur",
  });
  if (hotelRec.status !== 201)
    throw new Error(`hotel create failed: ${hotelRec.status} ${JSON.stringify(hotelRec.body)}`);
  const vehicleRec = await owner.post("/api/v1/transport/vehicles", {
    supplierId: vendorSup.body.id as string,
    name: `Matrix vehicle ${tag}`,
    vehicleType: "SEDAN",
    seats: 4,
    baseCity: "Jaipur",
  });
  if (vehicleRec.status !== 201)
    throw new Error(
      `vehicle create failed: ${vehicleRec.status} ${JSON.stringify(vehicleRec.body)}`,
    );
  const hotelId = hotelRec.body.id as string;
  const roomRec = await owner.post(`/api/v1/hotels/${hotelId}/rooms`, {
    name: `Matrix room ${tag}`,
    maxAdults: 2,
    maxChildren: 1,
    maxOccupancy: 3,
  });
  if (roomRec.status !== 201)
    throw new Error(`room create failed: ${roomRec.status} ${JSON.stringify(roomRec.body)}`);
  const contractRec = await owner.post(`/api/v1/hotels/${hotelId}/contracts`, {
    name: `Matrix contract ${tag}`,
    validFrom: "2027-01-01",
    validTo: "2027-12-31",
  });
  if (contractRec.status !== 201)
    throw new Error(
      `contract create failed: ${contractRec.status} ${JSON.stringify(contractRec.body)}`,
    );
  const rateRec = await owner.post(`/api/v1/hotels/${hotelId}/rates`, {
    roomCategoryId: roomRec.body.id as string,
    mealPlan: "CP",
    seasonName: "Matrix season",
    validFrom: "2027-04-01",
    validTo: "2027-04-30",
    currency: "INR",
    singleMinor: "100000",
    doubleMinor: "120000",
    extraAdultMinor: null,
    childWithBedMinor: null,
    childNoBedMinor: null,
    taxInclusive: false,
    contractId: contractRec.body.id as string,
  });
  if (rateRec.status !== 201)
    throw new Error(`rate create failed: ${rateRec.status} ${JSON.stringify(rateRec.body)}`);
  const availRec = await owner.post(`/api/v1/hotels/${hotelId}/availability`, {
    roomCategoryId: null,
    dateFrom: "2027-06-01",
    dateTo: "2027-06-02",
    status: "ON_REQUEST",
  });
  if (availRec.status !== 201)
    throw new Error(
      `availability create failed: ${availRec.status} ${JSON.stringify(availRec.body)}`,
    );
  const vehicleId = vehicleRec.body.id as string;
  const vRateRec = await owner.post(`/api/v1/transport/vehicles/${vehicleId}/rates`, {
    basis: "PER_DAY",
    name: "Matrix day rate",
    validFrom: "2027-06-01",
    validTo: "2027-06-30",
    currency: "INR",
    amountMinor: "150000",
    includedKm: 250,
    extraKmMinor: "1200",
    charges: [{ type: "TOLL", basis: "AT_ACTUALS", amountMinor: null }],
    taxInclusive: false,
  });
  if (vRateRec.status !== 201)
    throw new Error(
      `vehicle rate create failed: ${vRateRec.status} ${JSON.stringify(vRateRec.body)}`,
    );
  const vAvailRec = await owner.post(`/api/v1/transport/vehicles/${vehicleId}/availability`, {
    dateFrom: "2027-06-01",
    dateTo: "2027-06-02",
    status: "ON_REQUEST",
  });
  if (vAvailRec.status !== 201)
    throw new Error(
      `vehicle availability create failed: ${vAvailRec.status} ${JSON.stringify(vAvailRec.body)}`,
    );
  const destRec = await owner.post("/api/v1/destinations", {
    type: "COUNTRY",
    name: `Matrix country ${tag}`,
    countryCode: "IN",
    aliases: [],
  });
  if (destRec.status !== 201)
    throw new Error(`destination create failed: ${destRec.status} ${JSON.stringify(destRec.body)}`);
  const enq = await owner.post("/api/v1/enquiries", {
    customerId: cust.body.id as string,
    destinations: ["Goa"],
    adults: 2,
  });
  if (enq.status !== 201)
    throw new Error(`enquiry create failed: ${enq.status} ${JSON.stringify(enq.body)}`);
  const itin = await owner.post("/api/v1/itineraries", {
    enquiryId: enq.body.id as string,
    title: `Matrix option ${tag}`,
    destinations: ["Goa"],
    nights: 0,
    adults: 2,
  });
  if (itin.status !== 201)
    throw new Error(`itinerary create failed: ${itin.status} ${JSON.stringify(itin.body)}`);
  const itineraryTemplate = await owner.post("/api/v1/itinerary-templates", {
    name: `Matrix template ${tag}`,
    tags: ["matrix"],
    sourceItineraryId: itin.body.id as string,
  });
  if (itineraryTemplate.status !== 201)
    throw new Error(
      `itinerary template create failed: ${itineraryTemplate.status} ${JSON.stringify(itineraryTemplate.body)}`,
    );
  const quo = await owner.post("/api/v1/quotations", { itineraryId: itin.body.id as string });
  if (quo.status !== 201)
    throw new Error(`quotation create failed: ${quo.status} ${JSON.stringify(quo.body)}`);
  // BOOK-001-BE: a booking of its own customer and enquiry (the sample enquiry stays as it is). The
  // quotation is priced and finalised (APPROVED: no discount) and converted by the owner.
  const bookingPhone = String(Number(customerPhone) + 10);
  const bCust = await owner.post("/api/v1/customers", {
    type: "INDIVIDUAL",
    displayName: `Booking customer ${tag}`,
    phone: bookingPhone,
  });
  if (bCust.status !== 201) throw new Error(`booking customer failed: ${bCust.status}`);
  await prisma.customer.update({
    where: { id: bCust.body.id as string },
    data: { stateCode: "07" },
  });
  const defaultGst = await owner.post("/api/v1/gst-registrations", {
    gstin: "07ABCDE1234F2Z4",
    stateCode: "07",
    registrationType: "REGULAR",
    effectiveFrom: "2026-04-01",
    isDefault: true,
    reason,
  });
  if (defaultGst.status !== 201) throw new Error(`default gst failed: ${defaultGst.status}`);
  // FIN-004-BE: an invoice needs the seller's registered address (the issue route refuses without it).
  const defaultAddress = await owner.put(
    `/api/v1/gst-registrations/${defaultGst.body.id as string}/address`,
    { address: { line1: "Matrix road", city: "Panaji", pincode: "403001" }, reason },
  );
  if (defaultAddress.status !== 200)
    throw new Error(`gst address failed: ${defaultAddress.status}`);
  const bEnq = await owner.post("/api/v1/enquiries", {
    customerId: bCust.body.id as string,
    destinations: ["Goa"],
    adults: 2,
  });
  if (bEnq.status !== 201) throw new Error(`booking enquiry failed: ${bEnq.status}`);
  const bItin = await owner.post("/api/v1/itineraries", {
    enquiryId: bEnq.body.id as string,
    title: `Matrix booking option ${tag}`,
    destinations: ["Goa"],
    nights: 0,
    adults: 2,
  });
  if (bItin.status !== 201) throw new Error(`booking itinerary failed: ${bItin.status}`);
  const bQuo = await owner.post("/api/v1/quotations", { itineraryId: bItin.body.id as string });
  if (bQuo.status !== 201) throw new Error(`booking quotation failed: ${bQuo.status}`);
  const bQuoId = bQuo.body.id as string;
  const bContent = await owner.send("patch", `/api/v1/quotations/${bQuoId}/draft/content`, {
    expectedVersion: 1,
    termsText: "Matrix terms",
  });
  if (bContent.status !== 200) throw new Error(`booking content failed: ${bContent.status}`);
  const bPriced = await owner.put(`/api/v1/quotations/${bQuoId}/draft/pricing`, {
    expectedVersion: bContent.body.version as number,
    supplyModel: "TOUR_PACKAGE_NO_ITC",
    isOverseasPackage: false,
    lines: [
      {
        category: "ACTIVITY",
        description: "Matrix booking line",
        quantity: 1,
        unitCost: { currency: "INR", amountMinor: "100000" },
        supplierTaxRuleCode: null,
        supplierPriceIncludesTax: false,
        markup: { kind: "bps", bps: 1000 },
      },
    ],
  });
  if (bPriced.status !== 200)
    throw new Error(`booking pricing failed: ${bPriced.status} ${JSON.stringify(bPriced.body)}`);
  const bFin = await owner.post(`/api/v1/quotations/${bQuoId}/finalize`, {
    expectedVersion: bPriced.body.version as number,
  });
  if (bFin.status !== 200) throw new Error(`booking finalize failed: ${bFin.status}`);
  const bConv = await owner.post("/api/v1/bookings", {
    quotationId: bQuoId,
    versionNo: 1,
    acceptance: {
      customerConfirmed: true,
      acceptedAt: new Date().toISOString(),
      channel: "PHONE_CALL",
    },
  });
  if (bConv.status !== 201)
    throw new Error(`booking conversion failed: ${bConv.status} ${JSON.stringify(bConv.body)}`);
  // FIN-001-BE: one RECEIVED payment on the sample booking, with its frozen receipt snapshot, so the payment
  // routes have a real id. Written directly: the snapshot and the sequence are the receipt's own rules.
  const sampleBooking = await prisma.booking.findUniqueOrThrow({
    where: { id: bConv.body.id as string },
    select: { customerId: true, number: true },
  });
  const ownerRecorder = await ownerPerson(prisma, s, ownerEmail);
  const paidOn = new Date("2026-12-01T00:00:00.000Z");
  const samplePayment = await prisma.customerPayment.create({
    data: {
      organizationId: org,
      bookingId: bConv.body.id as string,
      customerId: sampleBooking.customerId,
      idempotencyKey: randomUUID(),
      status: "RECEIVED",
      amountPaise: 100n,
      method: "CASH",
      paidOn,
      receivedOn: paidOn,
      recordedById: ownerRecorder.employeeId,
      confirmedById: ownerRecorder.employeeId,
      confirmedAt: new Date(),
      receiptNumber: "R-2026-0001",
      receiptSnapshot: {
        receiptNumber: "R-2026-0001",
        issuedAt: new Date().toISOString(),
        organization: { legalName: "Matrix organisation", tradeName: null },
        customerName: "Matrix customer",
        bookingNumber: sampleBooking.number,
        amountPaise: "100",
        method: "CASH",
        receivedOn: "2026-12-01",
        reference: null,
        recordedByName: "Owner",
      },
    },
  });
  await prisma.organization.update({ where: { id: org }, data: { lastReceiptSeq: 1 } });
  // FIN-008-BE: one INR supplier bill of the owner with one payment, through the API, so the supplier routes
  // have real ids. The bill is settled in part, so its cancellation is refused (bill_has_payments).
  const billRes = await owner.post("/api/v1/supplier-bills", {
    supplierId: otherSup.body.id as string,
    billNo: `MATRIX-${tag}`,
    billDate: "2026-01-15",
    dueDate: "2026-02-15",
    currency: "INR",
    amountMinor: "100000",
    gstMinor: "9000",
    itcEligible: true,
  });
  if (billRes.status !== 201)
    throw new Error(`supplier bill failed: ${billRes.status} ${JSON.stringify(billRes.body)}`);
  const billPay = await owner.post(`/api/v1/supplier-bills/${billRes.body.id as string}/payments`, {
    idempotencyKey: randomUUID(),
    amountMinor: "1000",
    tdsMinor: "0",
    paidOn: "2026-01-15",
    method: "BANK_TRANSFER",
    reference: "UTR-MATRIX",
  });
  if (billPay.status !== 201)
    throw new Error(`supplier payment failed: ${billPay.status} ${JSON.stringify(billPay.body)}`);
  // FIN-004-BE: one draft invoice of the sample booking (totals 100 paise: taxable 90, tax 10) with one 10-paise
  // credit note, written directly with frozen snapshots (the invoice rules are exercised by the DB spec). The
  // booking is not confirmed, so issuing another invoice is refused (422) and the routes have real ids.
  const invoiceBooking = await prisma.booking.findUniqueOrThrow({
    where: { id: bConv.body.id as string },
    select: { quotationVersionId: true },
  });
  // The sample rows take draft numbers 0001, so the series counters must already be past them.
  for (const documentType of ["INVOICE", "CREDIT_NOTE"] as const) {
    await prisma.documentCounter.upsert({
      where: {
        organizationId_documentType_draft_fy: {
          organizationId: org,
          documentType,
          draft: true,
          fy: "2026-27",
        },
      },
      create: { organizationId: org, documentType, draft: true, fy: "2026-27", lastSeq: 1 },
      update: { lastSeq: 1 },
    });
  }
  const sampleInvoice = await prisma.invoice.create({
    data: {
      organizationId: org,
      bookingId: bConv.body.id as string,
      quotationVersionId: invoiceBooking.quotationVersionId,
      number: "DINV/2026-27/0001",
      fy: "2026-27",
      invoiceDate: new Date("2026-12-01T00:00:00.000Z"),
      draft: true,
      estimate: false,
      supplyModel: "TOUR_PACKAGE_NO_ITC",
      placeOfSupplyStateCode: "07",
      sellerSnapshot: {
        legalName: "Matrix organisation",
        tradeName: "Matrix organisation",
        gstin: "07ABCDE1234F1Z5",
        stateCode: "07",
        address: { line1: "Matrix road", line2: null, city: "Panaji", pincode: "403001" },
      },
      buyerSnapshot: {
        name: "Matrix customer",
        customerType: "INDIVIDUAL",
        gstin: null,
        stateCode: "07",
        billingAddress: null,
      },
      taxablePaise: 90n,
      taxPaise: 10n,
      totalPaise: 100n,
      idempotencyKey: randomUUID(),
      requestHash: "0".repeat(64),
      issuedById: ownerRecorder.employeeId,
    },
  });
  const sampleLine = await prisma.invoiceLine.create({
    data: {
      organizationId: org,
      invoiceId: sampleInvoice.id,
      lineNo: 1,
      category: "HOTEL",
      description: "Matrix line",
      sac: null,
      quantity: 1,
      taxablePaise: 90n,
      tax: [{ component: "CGST", rateBps: 500, amountPaise: "10" }],
      taxPaise: 10n,
      totalPaise: 100n,
    },
  });
  const sampleNote = await prisma.creditNote.create({
    data: {
      organizationId: org,
      invoiceId: sampleInvoice.id,
      number: "DCN/2026-27/0001",
      fy: "2026-27",
      noteDate: new Date("2026-12-02T00:00:00.000Z"),
      kind: "PARTIAL",
      reason: "Matrix credit note",
      taxablePaise: 10n,
      taxPaise: 0n,
      totalPaise: 10n,
      idempotencyKey: randomUUID(),
      requestHash: "0".repeat(64),
      issuedById: ownerRecorder.employeeId,
    },
  });
  await prisma.creditNoteLine.create({
    data: {
      organizationId: org,
      creditNoteId: sampleNote.id,
      invoiceLineId: sampleLine.id,
      lineNo: 1,
      category: "HOTEL",
      description: "Matrix line",
      sac: null,
      quantity: 1,
      taxablePaise: 10n,
      tax: [{ component: "CGST", rateBps: 500, amountPaise: "0" }],
      taxPaise: 0n,
      totalPaise: 10n,
    },
  });
  const rq = await login(app, `requester@${tag}.test`);
  const look = await rq.get(
    `/api/v1/customers/lookup?phone=${encodeURIComponent(`+91${customerPhone}`)}`,
  );
  if (look.status !== 200 || look.body.result !== "RESTRICTED")
    throw new Error(`lookup failed: ${look.status} ${JSON.stringify(look.body)}`);
  const areq = await rq.post("/api/v1/customer-access-requests", {
    phone: customerPhone,
    reason: "Guest booking needs this customer record",
  });
  if (areq.status !== 201)
    throw new Error(`access request failed: ${areq.status} ${JSON.stringify(areq.body)}`);
  return {
    organizationId: org,
    owner: await ownerPerson(prisma, s, ownerEmail),
    employee: employee.employeeId,
    otherEmployee: other.employeeId,
    department: await deptId(prisma, org, "SALES"),
    otherDepartment: await deptId(prisma, org, "HOTELS"),
    template: t.body.id as string,
    assignment: a.body.id as string,
    audit: audit.id,
    taxRule: tr.body.id as string,
    gstRegistration: gst.body.id as string,
    customer: cust.body.id as string,
    requester,
    accessRequest: areq.body.id as string,
    traveller: trv.body.id as string,
    note: nte.body.id as string,
    enquiry: enq.body.id as string,
    task: task.body.id as string,
    itinerary: itin.body.id as string,
    quotation: quo.body.id as string,
    booking: bConv.body.id as string,
    bookingService: (
      await prisma.bookingService.findFirstOrThrow({
        where: { bookingId: bConv.body.id as string },
        orderBy: { lineNo: "asc" },
        select: { id: true },
      })
    ).id,
    payment: samplePayment.id,
    invoice: sampleInvoice.id,
    creditNote: sampleNote.id,
    supplierBill: billRes.body.id as string,
    supplierPayment: (billPay.body.payments as { id: string }[])[0]?.id as string,
    hotelSupplier: hotelSup.body.id as string,
    vendor: vendorSup.body.id as string,
    supplier: otherSup.body.id as string,
    hotel: hotelRec.body.id as string,
    vehicle: vehicleRec.body.id as string,
    hotelRoom: roomRec.body.id as string,
    hotelContract: contractRec.body.id as string,
    hotelRate: rateRec.body.id as string,
    hotelAvailability: availRec.body.id as string,
    vehicleRate: vRateRec.body.id as string,
    vehicleAvailability: vAvailRec.body.id as string,
    destination: destRec.body.id as string,
    itineraryTemplate: itineraryTemplate.body.id as string,
  };
}

export async function buildWorld(): Promise<World> {
  await resetDatabase();
  const prisma = newPrisma();
  const app = await bootRealApp();

  const sA = await seedOrg(prisma, OWNER_EMAIL, "Ghar Beyond");
  const ownerA = await activateOwner(app, sA, OWNER_EMAIL);
  const sB = await seedOrg(prisma, OWNER_B_EMAIL, "Other Agency");
  const ownerB = await activateOwner(app, sB, OWNER_B_EMAIL);

  const A = await buildRecords(app, prisma, ownerA, sA, OWNER_EMAIL, "ghar-a", RESOURCE_A);
  const B = await buildRecords(app, prisma, ownerB, sB, OWNER_B_EMAIL, "ghar-b", RESOURCE_B);
  const org = A.organizationId;

  const people = {
    NG: await person(prisma, org, "nogrant@ghar-a.test", "No Grant", "SALES"),
    SUPER: await person(
      prisma,
      org,
      "super@ghar-a.test",
      "Super Admin",
      "SALES",
      allGrants(),
      ALL_SENSITIVE,
    ),
    DA: await person(prisma, org, "da@ghar-a.test", "Dept Admin", "HOTELS", [
      g("employees", "view", "department"),
      g("employees", "edit", "department"),
      g("employees", "create", "department"),
      g("hotels", "view", "department"),
      g("hotels", "assign", "department"),
      g("reports", "view", "department"),
    ]),
    SALES_OUT: await person(prisma, org, "salesout@ghar-a.test", "Sales Outsider", "SALES", [
      g("hotels", "view", "assigned"),
    ]),
  };

  return {
    app,
    prisma,
    A,
    B,
    ownerA,
    ownerB,
    people,
    refsA: {
      employee: A.employee,
      otherEmployee: A.otherEmployee,
      department: A.department,
      otherDepartment: A.otherDepartment,
      template: A.template,
      resourceId: RESOURCE_A2,
      customer: A.customer,
      enquiry: A.enquiry,
      itinerary: A.itinerary,
      quotation: A.quotation,
      hotelSupplier: A.hotelSupplier,
      vendor: A.vendor,
      hotelRoom: A.hotelRoom,
      bookingService: A.bookingService,
    },
    async close() {
      await app.close();
      await prisma.$disconnect();
    },
  };
}

/**
 * Fingerprint of every business table (all rows, all columns). Session is excluded: the guard
 * legitimately touches it (lastSeenAt, revoking a deactivated user's session).
 */
export async function fingerprint(): Promise<Record<string, string>> {
  const c = new Client({ connectionString: DATABASE_URL });
  await c.connect();
  try {
    const tables = await c.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
        WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
          AND table_name NOT IN ('Session', '_prisma_migrations')
        ORDER BY table_name`,
    );
    const out: Record<string, string> = {};
    for (const { table_name } of tables.rows) {
      const r = await c.query<{ h: string }>(
        `SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h FROM "${table_name}" t`,
      );
      out[table_name] = r.rows[0]?.h ?? "";
    }
    return out;
  } finally {
    await c.end();
  }
}

/** Problem body without per-request fields, for byte-for-byte comparison of error responses. */
export function stable(body: unknown): unknown {
  if (body === null || typeof body !== "object") return body;
  return Object.fromEntries(
    Object.entries(body).filter(([k]) => k !== "correlationId" && k !== "instance"),
  );
}

/** Every string value anywhere inside a JSON value. */
export function allStrings(v: unknown, out: string[] = []): string[] {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) for (const x of v) allStrings(x, out);
  else if (v !== null && typeof v === "object")
    for (const x of Object.values(v)) allStrings(x, out);
  return out;
}

/** Every object key anywhere inside a JSON value. */
export function allKeys(v: unknown, out: string[] = []): string[] {
  if (Array.isArray(v)) for (const x of v) allKeys(x, out);
  else if (v !== null && typeof v === "object")
    for (const [k, x] of Object.entries(v)) {
      out.push(k);
      allKeys(x, out);
    }
  return out;
}

/** Every uuid stored in any row belonging to an organisation (ids, FKs, audit entity ids). */
export async function orgIds(organizationId: string): Promise<Set<string>> {
  const c = new Client({ connectionString: DATABASE_URL });
  await c.connect();
  try {
    const cols = await c.query<{ table_name: string; column_name: string }>(
      `SELECT c.table_name, c.column_name FROM information_schema.columns c
         JOIN information_schema.columns o
           ON o.table_name = c.table_name AND o.table_schema = 'public'
          AND o.column_name = 'organizationId'
        WHERE c.table_schema = 'public' AND c.data_type = 'uuid'`,
    );
    const ids = new Set<string>([organizationId]);
    for (const { table_name, column_name } of cols.rows) {
      const r = await c.query<{ v: string | null }>(
        `SELECT "${column_name}"::text AS v FROM "${table_name}" WHERE "organizationId" = $1`,
        [organizationId],
      );
      for (const { v } of r.rows) if (v) ids.add(v);
    }
    const users = await c.query<{ id: string }>(
      `SELECT id::text FROM "User" WHERE "organizationId" = $1`,
      [organizationId],
    );
    for (const { id } of users.rows) ids.add(id);
    return ids;
  } finally {
    await c.end();
  }
}
