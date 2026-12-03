import type { FastifyInstance } from "fastify";
import type { Services } from "../../application/services.js";
import { actorOf, created, idParam } from "../http.js";

export function accountRoutes(app: FastifyInstance, { accounts, billing }: Services): void {
  const base = "/api/accounts";
  const one = `${base}/:id`;
  app.get(base, async (request) => accounts.list(request.query));
  app.get(one, async (request) => accounts.get(idParam(request)));
  app.get(`${one}/statement`, async (request) => accounts.statement(idParam(request), request.query));
  app.get(`${one}/next-invoice`, async (request) => billing.preview(idParam(request)));
  app.post(base, async (request, reply) => created(reply, base, await accounts.open(actorOf(request), request.body)));
  app.put(one, async (request) => accounts.rename(actorOf(request), idParam(request), request.body));
  app.post(`${one}/close`, async (request) => accounts.close(actorOf(request), idParam(request)));
}

export function paymentRoutes(app: FastifyInstance, { payments }: Services): void {
  const base = "/api/payments";
  app.get(base, async (request) => payments.list(request.query));
  app.get(`${base}/:id`, async (request) => payments.get(idParam(request)));
  app.post("/api/accounts/:id/payments", async (request, reply) =>
    created(reply, base, await payments.receive(actorOf(request), idParam(request), request.body)),
  );
  app.post(`${base}/:id/reverse`, async (request) => payments.reverse(actorOf(request), idParam(request), request.body));
}

export function billingRoutes(app: FastifyInstance, { billing }: Services): void {
  const invoices = "/api/invoices";
  const runs = "/api/billing-runs";
  app.get(invoices, async (request) => billing.invoices(request.query));
  app.get(`${invoices}/:id`, async (request) => billing.invoice(idParam(request)));
  app.get(`${invoices}/export`, async (request, reply) =>
    reply.type("text/csv").header("content-disposition", 'attachment; filename="invoices.csv"').send(billing.exportInvoices(request.query)),
  );
  app.get(runs, async (request) => billing.runs(request.query));
  app.post(runs, async (request, reply) => reply.code(201).send(await billing.run(actorOf(request), request.body)));
  app.post("/api/daily-checks", async (request) => billing.dailyCheck(actorOf(request)));
}
