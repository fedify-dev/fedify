import { createFederation, MemoryKvStore } from "@fedify/fedify";
import { test } from "@fedify/fixture";
import {
  Controller,
  Get,
  Head,
  type MiddlewareConsumer,
  Module,
  type NestModule,
  RequestMethod,
  Res,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NextFunction, Response as ExpressResponse } from "express";
import { strict as assert } from "node:assert";
import { EventEmitter, once } from "node:events";
import type { AddressInfo } from "node:net";
import { setTimeout } from "node:timers/promises";
import "reflect-metadata";
// Use the built adapter to exercise Nest's legacy decorators on Node.
import { integrateFederation } from "../dist/index.mjs";

const software = { name: "example", version: "1.2.3" };
const nodeInfoPath = "/nodeinfo/2.1";
const scenarios: readonly {
  name: string;
  path: string;
  method: "GET" | "HEAD";
  status: number;
  body?: string;
  respond?: () => Response;
}[] = [
  { name: "NodeInfo GET", path: nodeInfoPath, method: "GET", status: 200 },
  {
    name: "NodeInfo HEAD",
    path: nodeInfoPath,
    method: "HEAD",
    status: 200,
    body: "",
  },
  {
    name: "a bodyless response",
    path: "/empty",
    method: "GET",
    status: 204,
    body: "",
    respond: () => new Response(null, { status: 204 }),
  },
  {
    name: "a streamed response",
    path: "/stream",
    method: "GET",
    status: 200,
    body: "first second",
    respond: () => {
      const encoder = new TextEncoder();
      return new Response(
        new ReadableStream<Uint8Array>({
          async start(controller) {
            controller.enqueue(encoder.encode("first "));
            await setTimeout(10);
            controller.enqueue(encoder.encode("second"));
            controller.close();
          },
        }),
      );
    },
  },
  {
    name: "a request delegated to Nest",
    path: "/app",
    method: "GET",
    status: 200,
    body: "from Nest",
  },
];

for (const { name, path, method, status, body, respond } of scenarios) {
  test(`NestJS completes ${name} in the responsible handler`, async () => {
    const federation = createFederation<void>({ kv: new MemoryKvStore() });
    let dispatches = 0;
    federation.setNodeInfoDispatcher(nodeInfoPath, () => {
      dispatches++;
      return {
        software,
        protocols: ["activitypub"],
        usage: { users: {}, localPosts: 0, localComments: 0 },
      };
    });
    if (respond != null) federation.fetch = () => Promise.resolve(respond());

    const delegated = path === "/app";
    const events = new EventEmitter();
    let finished = 0;
    let downstreamCalls = 0;
    let controllerCalls = 0;

    class AppController {
      handle(res: ExpressResponse) {
        controllerCalls++;
        if (delegated) {
          res.setHeader("X-App-Handler", "called");
          res.send("from Nest");
        } else {
          // Let the baseline finish so it fails on the unexpected call.
          res.end();
        }
      }
    }
    Controller()(AppController);
    (method === "HEAD" ? Head : Get)(path)(
      AppController.prototype,
      "handle",
      Object.getOwnPropertyDescriptor(AppController.prototype, "handle")!,
    );
    Res()(AppController.prototype, "handle", 0);

    class AppModule implements NestModule {
      configure(consumer: MiddlewareConsumer) {
        consumer
          .apply(
            (_req: unknown, res: ExpressResponse, next: NextFunction) => {
              res.on("finish", () => {
                finished++;
                events.emit("finish");
              });
              next();
            },
            integrateFederation(federation, () => undefined),
            (_req: unknown, _res: ExpressResponse, next: NextFunction) => {
              downstreamCalls++;
              next();
            },
          )
          .forRoutes({ path, method: RequestMethod[method] });
      }
    }
    Module({ controllers: [AppController] })(AppModule);

    const app = await NestFactory.create(AppModule, { logger: false });
    try {
      await app.listen(0, "127.0.0.1");
      const { port } = app.getHttpServer().address() as AddressInfo;
      const signal = AbortSignal.timeout(5000);
      const [result] = await Promise.all([
        (async () => {
          const response = await fetch(`http://127.0.0.1:${port}${path}`, {
            method,
            signal,
          });
          return { response, text: await response.text() };
        })(),
        once(events, "finish", { signal }),
      ]);

      assert.equal(downstreamCalls, delegated ? 1 : 0, "downstream middleware");
      assert.equal(controllerCalls, delegated ? 1 : 0, "Nest controller");
      assert.equal(finished, 1);
      assert.equal(result.response.status, status);
      assert.equal(
        result.response.headers.get("X-App-Handler"),
        delegated ? "called" : null,
      );
      if (path === nodeInfoPath) {
        assert.equal(dispatches, 1);
        assert.equal(
          result.response.headers.get("Content-Type")?.split(";")[0],
          "application/json",
        );
      }
      if (body == null) {
        const nodeInfo = JSON.parse(result.text);
        assert.equal(nodeInfo.version, "2.1");
        assert.deepEqual(nodeInfo.software, software);
      } else {
        assert.equal(result.text, body);
      }
    } finally {
      app.getHttpServer().closeAllConnections();
      await app.close();
    }
  });
}
