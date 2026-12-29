import express, { type Express } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";
import { previewDiagnosticsOnly, previewProviderRoute } from "./lib/previewDiagnostics";

const app: Express = express();

// The server sits behind exactly one Replit proxy hop; trust only that hop so
// req.ip is the client IP the proxy observed. Do NOT use `true` here — that
// would trust the entire client-supplied X-Forwarded-For chain, letting
// callers rotate spoofed IPs to bypass per-IP rate limits.
app.set("trust proxy", 1);

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use("/api", (req, res, next) => {
  if (previewDiagnosticsOnly() && previewProviderRoute(req.method, req.path)) {
    logger.warn({ method: req.method, path: req.path }, "Preview generation guard blocked a provider route");
    res.status(503).json({
      error: "Planning and image generation are paused for provider-free preview verification. No job was started or retried.",
      code: "PREVIEW_GENERATION_PAUSED",
    });
    return;
  }
  next();
});
app.use("/api", router);

export default app;
