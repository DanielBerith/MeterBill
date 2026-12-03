import type { FastifyInstance } from "fastify";
import type { Services } from "../../application/services.js";
import { actorOf, created, idParam } from "../http.js";

export function tariffRoutes(app: FastifyInstance, { tariffs }: Services): void {
  const base = "/api/tariffs";
  const one = `${base}/:id`;
  app.get(base, async (request) => tariffs.list(request.query));
  app.get(one, async (request) => tariffs.get(idParam(request)));
  app.post(base, async (request, reply) => created(reply, base, await tariffs.create(actorOf(request), request.body)));
  app.put(one, async (request) => tariffs.rename(actorOf(request), idParam(request), request.body));
  app.post(`${one}/prices`, async (request) => tariffs.addPrices(actorOf(request), idParam(request), request.body));
  app.delete(`${one}/prices/last`, async (request) => tariffs.removeLastPrices(actorOf(request), idParam(request)));
}

export function meterRoutes(app: FastifyInstance, { meters, readings }: Services): void {
  const base = "/api/meters";
  const one = `${base}/:id`;
  app.get(base, async (request) => meters.list(request.query));
  app.get(one, async (request) => meters.get(idParam(request)));
  app.get(`${one}/usage`, async (request) => meters.usage(idParam(request)));
  app.post("/api/accounts/:id/meters", async (request, reply) =>
    created(reply, base, await meters.install(actorOf(request), idParam(request), request.body)),
  );
  app.post(`${one}/replace`, async (request) => meters.replace(actorOf(request), idParam(request), request.body));
  app.post(`${one}/remove`, async (request) => meters.remove(actorOf(request), idParam(request), request.body));
  app.post(`${one}/tariff`, async (request) => meters.changeTariff(actorOf(request), idParam(request), request.body));
  app.post(`${one}/readings`, async (request, reply) =>
    reply.code(201).send(await readings.record(actorOf(request), idParam(request), request.body)),
  );
}

export function readingRoutes(app: FastifyInstance, { readings }: Services): void {
  app.get("/api/readings", async (request) => readings.list(request.query));
  app.get("/api/missing-readings", async (request) => readings.missing(request.query));
  app.post("/api/readings/:id/review", async (request) => readings.review(actorOf(request), idParam(request), request.body));
}
