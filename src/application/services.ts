import { AccountService } from "./accounts/account-service.js";
import { PaymentService } from "./accounts/payment-service.js";
import { AuditService } from "./audit/audit-service.js";
import { BillingService } from "./billing/billing-service.js";
import { TariffService } from "./billing/tariff-service.js";
import { MeterService } from "./metering/meter-service.js";
import { ReadingService } from "./metering/reading-service.js";
import type { AppUnitOfWork, Repositories } from "./repositories.js";

export interface Services {
  accounts: AccountService;
  payments: PaymentService;
  tariffs: TariffService;
  meters: MeterService;
  readings: ReadingService;
  billing: BillingService;
  audit: AuditService<Repositories>;
}

export function createServices(uow: AppUnitOfWork): Services {
  return {
    accounts: new AccountService(uow),
    payments: new PaymentService(uow),
    tariffs: new TariffService(uow),
    meters: new MeterService(uow),
    readings: new ReadingService(uow),
    billing: new BillingService(uow),
    audit: new AuditService(uow),
  };
}
