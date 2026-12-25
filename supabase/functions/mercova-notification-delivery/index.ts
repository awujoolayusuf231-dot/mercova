import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

type Json = Record<string, unknown>;
function asRecord(value: unknown): Json { return value && typeof value === "object" && !Array.isArray(value) ? value as Json : {}; }
function base64Url(value: Uint8Array | string): string {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
  let binary = "";
  bytes.forEach((byte) => binary += String.fromCharCode(byte));
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
function pemBytes(pem: string): Uint8Array {
  const body = pem.replace(/-----BEGIN PRIVATE KEY-----/g, "").replace(/-----END PRIVATE KEY-----/g, "").replace(/\s/g, "");
  const binary = atob(body);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}
function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]!));
}

let cachedGoogleToken: { token: string; expiresAt: number } | null = null;
async function googleAccessToken(serviceAccount: Json): Promise<string> {
  if (cachedGoogleToken && cachedGoogleToken.expiresAt > Date.now() + 60_000) return cachedGoogleToken.token;
  const clientEmail = String(serviceAccount.client_email || "");
  const privateKey = String(serviceAccount.private_key || "").replace(/\\n/g, "\n");
  if (!clientEmail || !privateKey) throw new Error("Firebase service account is missing client_email or private_key.");
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64Url(JSON.stringify({
    iss: clientEmail,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  }));
  const unsigned = header + "." + claims;
  const key = await crypto.subtle.importKey("pkcs8", pemBytes(privateKey), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned)));
  const assertion = unsigned + "." + base64Url(signature);
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
  });
  const payload = asRecord(await response.json());
  if (!response.ok || typeof payload.access_token !== "string") throw new Error("Firebase OAuth token exchange failed.");
  cachedGoogleToken = { token: payload.access_token, expiresAt: Date.now() + Number(payload.expires_in || 3600) * 1000 };
  return cachedGoogleToken.token;
}

async function sendPush(admin: ReturnType<typeof createClient>, notification: Json, devices: Json[], projectId: string, token: string, siteUrl: string) {
  let sent = 0;
  for (const device of devices) {
    const deviceToken = String(device.device_token || "");
    if (!deviceToken) continue;
    const link = new URL(typeof notification.action_url === "string" ? notification.action_url : "/", siteUrl).toString();
    const response = await fetch("https://fcm.googleapis.com/v1/projects/" + encodeURIComponent(projectId) + "/messages:send", {
      method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({
        message: {
          token: deviceToken,
          notification: { title: String(notification.title || "Mercova"), body: String(notification.body || "You have a new update.") },
          data: { url: link, notificationId: String(notification.id || "") },
          webpush: { fcm_options: { link }, notification: { icon: siteUrl.replace(/\/$/, "") + "/mercova-icon.svg" } },
        },
      }),
    });
    const result = asRecord(await response.json().catch(() => ({})));
    if (response.ok) sent++;
    else if (JSON.stringify(result).includes("UNREGISTERED") || JSON.stringify(result).includes("registration-token-not-registered")) {
      await admin.from("push_devices").delete().eq("device_token", deviceToken);
    }
  }
  return sent;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const expectedSecret = Deno.env.get("MERCOVA_NOTIFICATION_WEBHOOK_SECRET") || "";
  const suppliedSecret = req.headers.get("x-mercova-webhook-secret") || "";
  if (!expectedSecret || suppliedSecret !== expectedSecret) return new Response("Unauthorized", { status: 401 });

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    const siteUrl = Deno.env.get("MERCOVA_SITE_URL") || "";
    if (!supabaseUrl || !serviceRoleKey || !siteUrl) throw new Error("Supabase service credentials or MERCOVA_SITE_URL are not configured.");
    const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const body = asRecord(await req.json());
    const notification = asRecord(body.record ?? body.notification ?? body);
    const notificationId = String(notification.id || "");
    const userId = String(notification.user_id || "");
    if (!notificationId || !userId) return new Response("Notification record is required.", { status: 400 });

    const { data: devices } = await admin.from("push_devices").select("id,device_token").eq("user_id", userId);
    const serviceAccountRaw = Deno.env.get("FIREBASE_SERVICE_ACCOUNT_JSON") || "";
    let pushSent = 0;
    let pushStatus = "skipped";
    if (serviceAccountRaw && (devices ?? []).length) {
      const serviceAccount = asRecord(JSON.parse(serviceAccountRaw));
      const projectId = String(serviceAccount.project_id || "");
      const accessToken = await googleAccessToken(serviceAccount);
      const attempt = { notification_id: notificationId, user_id: userId, channel: "push", status: "processing", attempts: 1, updated_at: new Date().toISOString() };
      const { data: previous } = await admin.from("notification_delivery_attempts").select("id,status").eq("notification_id", notificationId).eq("user_id", userId).eq("channel", "push").maybeSingle();
      if (previous?.status !== "delivered") {
        await admin.from("notification_delivery_attempts").upsert(attempt, { onConflict: "notification_id,channel,user_id" });
        pushSent = await sendPush(admin, notification, (devices ?? []) as Json[], projectId, accessToken, siteUrl);
        pushStatus = pushSent > 0 ? "delivered" : "failed";
        await admin.from("notification_delivery_attempts").update({ status: pushStatus, attempts: 1, delivered_at: pushSent ? new Date().toISOString() : null, updated_at: new Date().toISOString(), last_error: pushSent ? null : "No registered device accepted the push." }).eq("notification_id", notificationId).eq("user_id", userId).eq("channel", "push");
      }
    }

    let emailStatus = "skipped";
    const eventType = String(notification.event_type || "");
    const resendKey = Deno.env.get("RESEND_API_KEY") || "";
    const fromEmail = Deno.env.get("RESEND_FROM_EMAIL") || "";
    if (resendKey && fromEmail && eventType !== "new_message") {
      const { data: userData } = await admin.auth.admin.getUserById(userId);
      const recipient = userData.user?.email;
      if (recipient) {
        const { data: previous } = await admin.from("notification_delivery_attempts").select("id,status").eq("notification_id", notificationId).eq("user_id", userId).eq("channel", "email").maybeSingle();
        if (previous?.status !== "delivered") {
          await admin.from("notification_delivery_attempts").upsert({ notification_id: notificationId, user_id: userId, channel: "email", status: "processing", attempts: 1, updated_at: new Date().toISOString() }, { onConflict: "notification_id,channel,user_id" });
          const title = String(notification.title || "Mercova update");
          const message = String(notification.body || "");
          const link = new URL(typeof notification.action_url === "string" ? notification.action_url : "/", siteUrl).toString();
          const response = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: { Authorization: "Bearer " + resendKey, "Content-Type": "application/json" },
            body: JSON.stringify({ from: fromEmail, to: [recipient], subject: title, html: '<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#191919"><h2>' + escapeHtml(title) + '</h2><p style="line-height:1.6">' + escapeHtml(message) + '</p><p><a href="' + escapeHtml(link) + '" style="display:inline-block;background:#D71920;color:#fff;padding:12px 20px;border-radius:24px;text-decoration:none">Open Mercova</a></p></div>' }),
          });
          emailStatus = response.ok ? "delivered" : "failed";
          await admin.from("notification_delivery_attempts").update({ status: emailStatus, attempts: 1, delivered_at: response.ok ? new Date().toISOString() : null, updated_at: new Date().toISOString(), last_error: response.ok ? null : "Resend rejected the email request." }).eq("notification_id", notificationId).eq("user_id", userId).eq("channel", "email");
        }
      }
    }
    return new Response(JSON.stringify({ success: true, push: pushStatus, pushSent, email: emailStatus }), { headers: { "Content-Type": "application/json" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Notification delivery failed.";
    return new Response(JSON.stringify({ error: message }), { status: 500, headers: { "Content-Type": "application/json" } });
  }
});
