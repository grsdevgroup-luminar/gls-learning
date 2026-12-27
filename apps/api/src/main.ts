import "reflect-metadata";
import * as Sentry from "@sentry/node";
import { NestFactory } from "@nestjs/core";
import { Logger, type LoggerService } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import cookieParser from "cookie-parser";
import { json, type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";
import { AppModule } from "./app.module";
import type { Env } from "./config/env";
import { setupSwagger } from "./config/swagger.config";
import { APP_LOGGER } from "./logging/logging.constants";

async function bootstrap(): Promise<void> {
  // Initialise error tracking before anything else when a DSN is configured.
  if (process.env.SENTRY_DSN) {
    Sentry.init({
      dsn: process.env.SENTRY_DSN,
      environment: process.env.NODE_ENV ?? "development",
      tracesSampleRate: 0.1,
    });
  }

  const app = await NestFactory.create(AppModule, {
    bufferLogs: true,
    rawBody: true, // needed for Stripe webhook signature verification
  });
  app.useLogger(app.get<LoggerService>(APP_LOGGER));
  app.flushLogs();
  app.enableShutdownHooks();

  const config = app.get(ConfigService<Env, true>);

  app.setGlobalPrefix("api");
  // Railway (and the Next.js rewrite in front of it) appends hops; trust the
  // whole chain so req.ip is the original client when headers survive.
  app.getHttpAdapter().getInstance().set("trust proxy", true);
  // crossOriginResourcePolicy: cross-site is disabled by default — this API is
  // consumed by a separate frontend origin (WEB_ORIGIN), so relax it there.
  app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
  app.use(cookieParser());
  // Certificate branding carries up to three ~60 KB data: URL images (logo,
  // signature, watermark), over Nest's 100 KB default JSON limit. Parse just
  // this route with a larger cap; the global parser then skips the parsed body.
  // Wrapped, not passed directly: Nest skips installing its global JSON parser
  // when a middleware *named* "jsonParser" is already registered, which would
  // leave every other route (login included) with no request body.
  const brandingJsonParser = json({ limit: "512kb" });
  app.use(
    /^\/api\/organizations\/[^/]+\/certificate-branding$/,
    (req: Request, res: Response, next: NextFunction) => brandingJsonParser(req, res, next),
  );
  // Blog posts carry a cover image as a data: URL plus up to 60k characters
  // of text, over the 100 KB default. Same wrapping as above.
  const blogJsonParser = json({ limit: "1mb" });
  app.use(
    /^\/api\/admin\/blog(\/[^/]+)?$/,
    (req: Request, res: Response, next: NextFunction) => blogJsonParser(req, res, next),
  );
  app.enableCors({
    origin: config.get("WEB_ORIGIN", { infer: true }),
    credentials: true,
  });

  setupSwagger(app, config);

  const port = config.get("PORT", { infer: true });
  await app.listen(port);
  const logger = new Logger("Bootstrap");
  logger.log(`API listening on http://localhost:${port} (docs at /docs)`);
}

void bootstrap();
