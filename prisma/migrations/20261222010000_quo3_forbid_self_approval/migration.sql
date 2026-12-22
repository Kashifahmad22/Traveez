-- QUO-003-BE (D-088): self-approval of quotations. Default on: the employee who finalised a quotation
-- version cannot approve it (422 self_approval_forbidden). Changed through the audited financial
-- settings update (FINANCIAL_SETTINGS_UPDATED carries the field in before/after).

-- AlterTable
ALTER TABLE "FinancialSetting" ADD COLUMN "forbidSelfApproval" BOOLEAN NOT NULL DEFAULT true;
