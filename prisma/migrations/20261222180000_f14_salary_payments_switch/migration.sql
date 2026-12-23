-- F14: the Settings switch that turns salary payments off. On by default, so nothing changes until it is used.

-- AlterTable
ALTER TABLE "Settings" ADD COLUMN "salaryPaymentsEnabled" BOOLEAN NOT NULL DEFAULT true;
