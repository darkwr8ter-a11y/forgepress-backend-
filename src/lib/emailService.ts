import { Resend } from "resend";
import { env } from "../config/env";
import { getSupabaseAdmin } from "./supabase";

const resend = env.resendApiKey ? new Resend(env.resendApiKey) : null;

export interface NotificationEmailParams {
  orderId?: string | null;
  recipientEmail: string;
  eventType:
    | "ORDER_CONFIRMED"
    | "PROOF_SUBMITTED"
    | "PROOF_CHANGES_REQUESTED"
    | "PROOF_APPROVED"
    | "PIPELINE_UPDATED"
    | "ORDER_COMPLETED";
  subject: string;
  headline: string;
  bodyLines: string[];
  ctaLabel?: string;
  ctaUrl?: string;
}

/**
 * Dispatches transactional email via Resend when RESEND_API_KEY is configured,
 * and ALWAYS writes an immutable delivery audit log into public.email_logs.
 */
export async function sendOrderNotification(params: NotificationEmailParams): Promise<void> {
  const supabase = getSupabaseAdmin();
  const bodyPreview = params.bodyLines.join(" ").slice(0, 320);

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #F6F4EF; padding: 32px; color: #181B20;">
      <div style="max-width: 560px; margin: 0 auto; background: #FDFCF9; border: 1px solid #DDD7C9; border-radius: 10px; overflow: hidden;">
        <div style="background: #1A302A; color: #FDFCF9; padding: 20px 28px;">
          <div style="font-size: 11px; letter-spacing: 0.16em; text-transform: uppercase; opacity: 0.75;">FORGEPRESS PRINTWORKS</div>
          <h1 style="margin: 6px 0 0; font-size: 20px; font-weight: 700;">${params.headline}</h1>
        </div>
        <div style="padding: 24px 28px; line-height: 1.6; font-size: 14px;">
          ${params.bodyLines.map((line) => `<p style="margin: 0 0 12px;">${line}</p>`).join("")}
          ${
            params.ctaUrl
              ? `<div style="margin-top: 20px;">
                  <a href="${params.ctaUrl}" style="display: inline-block; background: #D9532F; color: #FFFFFF; text-decoration: none; padding: 11px 20px; border-radius: 6px; font-weight: 600;">
                    ${params.ctaLabel || "Open Order"}
                  </a>
                </div>`
              : ""
          }
        </div>
        <div style="border-top: 1px solid #ECE8DF; padding: 14px 28px; font-size: 11px; color: #636B78;">
          Automated production notification · Event: ${params.eventType}
        </div>
      </div>
    </div>
  `;

  let status: "sent" | "logged_only" | "failed" = "logged_only";
  let providerMessageId: string | null = null;

  if (resend && env.resendApiKey && !env.resendApiKey.startsWith("re_...")) {
    try {
      const result = await resend.emails.send({
        from: env.emailFrom,
        to: [params.recipientEmail],
        subject: params.subject,
        html,
      });
      if (result.error) {
        status = "failed";
      } else {
        status = "sent";
        providerMessageId = result.data?.id || null;
      }
    } catch {
      status = "failed";
    }
  }

  try {
    await supabase.from("email_logs").insert({
      order_id: params.orderId || null,
      recipient_email: params.recipientEmail,
      event_type: params.eventType,
      subject: params.subject,
      body_preview: bodyPreview,
      provider: resend ? "resend" : "internal_log",
      provider_message_id: providerMessageId,
      status,
    });
  } catch (err) {
    console.error("Failed to persist email log:", err);
  }
}

