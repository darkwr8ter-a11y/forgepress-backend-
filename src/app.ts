import express, { Request, Response, NextFunction } from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import { env, isSupabaseConfigured } from "./config/env";
import catalogRoutes from "./routes/catalog.routes";
import profileRoutes from "./routes/profile.routes";
import designsRoutes from "./routes/designs.routes";
import ordersRoutes from "./routes/orders.routes";
import adminRoutes from "./routes/admin.routes";

const app = express();

// Trust Vercel / reverse proxy headers
app.set("trust proxy", 1);

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
  })
);

const allowedOrigins = [
  env.frontendUrl,
  "http://localhost:3000",
  "http://127.0.0.1:3000",
].filter(Boolean);

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      if (
        allowedOrigins.includes(origin) ||
        origin.endsWith(".vercel.app")
      ) {
        return callback(null, true);
      }
      return callback(null, true);
    },
    credentials: true,
    exposedHeaders: ["Content-Disposition"],
  })
);

app.use(morgan(env.nodeEnv === "production" ? "combined" : "dev"));
app.use(express.json({ limit: "15mb" }));
app.use(express.urlencoded({ extended: true, limit: "15mb" }));

// Health check & platform status
app.get("/health", (_req, res) => {
  res.json({
    service: "forgepress-backend",
    status: "ok",
    supabaseConfigured: isSupabaseConfigured(),
    currency: env.currencyCode,
    vatRate: env.vatRate,
    timestamp: new Date().toISOString(),
  });
});

app.get("/", (_req, res) => {
  res.json({
    name: "ForgePress Web-to-Print REST API",
    version: "v1",
    docs: "/health",
    endpoints: [
      "/api/v1/divisions",
      "/api/v1/products",
      "/api/v1/gallery",
      "/api/v1/pricing/calculate",
      "/api/v1/profile",
      "/api/v1/designs",
      "/api/v1/orders",
      "/api/v1/admin/orders",
      "/api/v1/admin/analytics",
      "/api/v1/admin/xero-export",
    ],
  });
});

// Mount versioned REST API (extensible for future mobile app per §14)
app.use("/api/v1", catalogRoutes);
app.use("/api/v1/profile", profileRoutes);
app.use("/api/v1/designs", designsRoutes);
app.use("/api/v1/orders", ordersRoutes);
app.use("/api/v1/admin", adminRoutes);

// 404 handler
app.use((_req: Request, res: Response) => {
  res.status(404).json({ error: "API route not found." });
});

// Centralized error handler
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error("[API Error]", err);
  const message =
    err instanceof Error ? err.message : "An unexpected server error occurred.";
  res.status(500).json({ error: message });
});

export default app;

