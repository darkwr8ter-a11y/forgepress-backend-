import { Request, Response, NextFunction } from "express";
import { getSupabaseAdmin } from "../lib/supabase";
import { AuthenticatedUser } from "../types/domain";

export interface AuthRequest extends Request {
  user?: AuthenticatedUser;
}

async function resolveUserFromToken(token: string): Promise<AuthenticatedUser | null> {
  const supabase = getSupabaseAdmin();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser(token);

  if (error || !user) return null;

  const { data: profile } = await supabase
    .from("profiles")
    .select("id, email, full_name, company_name, role, organization_id")
    .eq("id", user.id)
    .single();

  if (!profile) {
    // Auto-heal profile if user exists in auth.users without profile row
    const fallbackEmail = user.email || "";
    const fallbackName =
      (user.user_metadata?.full_name as string | undefined) ||
      fallbackEmail.split("@")[0] ||
      "Customer";
    await supabase.from("profiles").upsert({
      id: user.id,
      email: fallbackEmail,
      full_name: fallbackName,
      role: "customer",
    });
    return {
      id: user.id,
      email: fallbackEmail,
      role: "customer",
      fullName: fallbackName,
      companyName: "",
      organizationId: null,
    };
  }

  return {
    id: profile.id,
    email: profile.email,
    role: profile.role === "admin" ? "admin" : "customer",
    fullName: profile.full_name || "",
    companyName: profile.company_name || "",
    organizationId: profile.organization_id || null,
  };
}

function extractBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) return null;
  return header.slice(7).trim() || null;
}

export async function optionalAuth(
  req: AuthRequest,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const token = extractBearer(req);
    if (token) {
      const user = await resolveUserFromToken(token);
      if (user) req.user = user;
    }
    next();
  } catch {
    next();
  }
}

export async function requireAuth(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const token = extractBearer(req);
    if (!token) {
      res.status(401).json({ error: "Authentication required. Please sign in." });
      return;
    }
    const user = await resolveUserFromToken(token);
    if (!user) {
      res.status(401).json({ error: "Invalid or expired session. Please sign in again." });
      return;
    }
    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

export async function requireAdmin(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  await requireAuth(req, res, () => {
    if (!req.user || req.user.role !== "admin") {
      res.status(403).json({
        error: "Administrator privileges required. Customers cannot access production resources.",
      });
      return;
    }
    next();
  });
}

