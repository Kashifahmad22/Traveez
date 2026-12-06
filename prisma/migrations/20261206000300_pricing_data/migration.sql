-- ORC-005 pricing data (D-054): tax rules, exchange rates, GST registrations, financial settings.

-- CreateEnum
CREATE TYPE "SupplyModel" AS ENUM ('TOUR_PACKAGE_NO_ITC', 'TOUR_PACKAGE_WITH_ITC', 'PURE_AGENT', 'AIR_TICKETING', 'STANDALONE_SERVICES');

-- CreateEnum
CREATE TYPE "PricingLineCategory" AS ENUM ('HOTEL', 'TRANSPORT', 'ACTIVITY', 'FLIGHT', 'SERVICE_FEE', 'OTHER');

-- CreateEnum
CREATE TYPE "TaxType" AS ENUM ('GST', 'TCS');

-- CreateEnum
CREATE TYPE "TaxSide" AS ENUM ('CUSTOMER', 'SUPPLIER');

-- CreateEnum
CREATE TYPE "TaxRuleStatus" AS ENUM ('DRAFT', 'PENDING_CA', 'APPROVED', 'RETIRED');

-- CreateEnum
CREATE TYPE "ItcPolicy" AS ENUM ('NONE', 'FULL');

-- CreateEnum
CREATE TYPE "ValuationMethod" AS ENUM ('FULL_VALUE', 'TARIFF_SLAB', 'DEEMED_VALUE', 'OUT_OF_SCOPE');

-- CreateEnum
CREATE TYPE "PosMethod" AS ENUM ('RECIPIENT_LOCATION', 'PROPERTY_LOCATION');

-- CreateEnum
CREATE TYPE "FxSource" AS ENUM ('MANUAL', 'RBI_REF', 'PROVIDER');

-- CreateEnum
CREATE TYPE "TaxPresentation" AS ENUM ('SEPARATE_TAX_LINES', 'TAX_INCLUSIVE_TOTAL');

-- CreateEnum
CREATE TYPE "InvoiceRoundOff" AS ENUM ('NONE');

-- CreateEnum
CREATE TYPE "GstRegistrationType" AS ENUM ('REGULAR', 'COMPOSITION', 'UNREGISTERED');

-- CreateTable
CREATE TABLE "TaxRule" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "taxType" "TaxType" NOT NULL,
    "side" "TaxSide" NOT NULL,
    "supplyModels" "SupplyModel"[],
    "categories" "PricingLineCategory"[],
    "sac" TEXT,
    "rateBps" INTEGER NOT NULL,
    "itcPolicy" "ItcPolicy" NOT NULL,
    "valuationMethod" "ValuationMethod" NOT NULL,
    "posMethod" "PosMethod",
    "conditions" JSONB NOT NULL DEFAULT '{}',
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "notificationRef" TEXT,
    "status" "TaxRuleStatus" NOT NULL DEFAULT 'DRAFT',
    "caName" TEXT,
    "caMembershipNumber" TEXT,
    "caFirmName" TEXT,
    "caApprovalDate" DATE,
    "caApprovalReference" TEXT,
    "caApprovalNote" TEXT,
    "approvalRecordedById" UUID,
    "approvalRecordedAt" TIMESTAMPTZ(3),
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "TaxRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExchangeRate" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "currency" TEXT NOT NULL,
    "rateToInr" DECIMAL(18,8) NOT NULL,
    "rateDate" DATE NOT NULL,
    "source" "FxSource" NOT NULL,
    "note" TEXT,
    "enteredById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExchangeRate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GstRegistration" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "gstin" TEXT,
    "stateCode" TEXT NOT NULL,
    "registrationType" "GstRegistrationType" NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GstRegistration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinancialSetting" (
    "organizationId" UUID NOT NULL,
    "defaultSupplyModel" "SupplyModel",
    "fxBufferBps" INTEGER NOT NULL DEFAULT 0,
    "marginFloorBps" INTEGER NOT NULL DEFAULT 0,
    "taxPresentation" "TaxPresentation" NOT NULL DEFAULT 'SEPARATE_TAX_LINES',
    "allowForeignQuoteCurrency" BOOLEAN NOT NULL DEFAULT false,
    "tcsEnabled" BOOLEAN NOT NULL DEFAULT true,
    "invoiceRoundOff" "InvoiceRoundOff" NOT NULL DEFAULT 'NONE',
    "productionInvoicingEnabled" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "FinancialSetting_pkey" PRIMARY KEY ("organizationId")
);

-- CreateIndex
CREATE INDEX "TaxRule_organizationId_side_taxType_status_idx" ON "TaxRule"("organizationId", "side", "taxType", "status");

-- CreateIndex
CREATE UNIQUE INDEX "TaxRule_organizationId_code_effectiveFrom_key" ON "TaxRule"("organizationId", "code", "effectiveFrom");

-- CreateIndex
CREATE INDEX "ExchangeRate_organizationId_currency_rateDate_idx" ON "ExchangeRate"("organizationId", "currency", "rateDate" DESC);

-- CreateIndex
CREATE INDEX "GstRegistration_organizationId_isDefault_idx" ON "GstRegistration"("organizationId", "isDefault");

-- CreateIndex
CREATE UNIQUE INDEX "GstRegistration_organizationId_gstin_key" ON "GstRegistration"("organizationId", "gstin");

-- AddForeignKey
ALTER TABLE "TaxRule" ADD CONSTRAINT "TaxRule_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaxRule" ADD CONSTRAINT "TaxRule_createdById_organizationId_fkey" FOREIGN KEY ("createdById", "organizationId") REFERENCES "User"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaxRule" ADD CONSTRAINT "TaxRule_approvalRecordedById_organizationId_fkey" FOREIGN KEY ("approvalRecordedById", "organizationId") REFERENCES "User"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExchangeRate" ADD CONSTRAINT "ExchangeRate_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExchangeRate" ADD CONSTRAINT "ExchangeRate_enteredById_organizationId_fkey" FOREIGN KEY ("enteredById", "organizationId") REFERENCES "User"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GstRegistration" ADD CONSTRAINT "GstRegistration_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialSetting" ADD CONSTRAINT "FinancialSetting_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
