// corev alerts: events, subscriptions, rendering, channels and delivery.
// See bus.ts for the entry point (createAlertBus).

export * from "./events";
export * from "./subscriptions";
export * from "./types";
export { render, renderAll, renderTest, renderSignInEmail, defaultPath, linkTo, scrub, scrubText, type RenderOptions, type SignInEmailInput } from "./render";
export * from "./deliver";
export * from "./bus";
export { DRIVERS, driverFor, validateChannel, testChannel, type DriverMap } from "./channels/index";
export { sendMail, verifySmtp, SmtpError, type MailMessage, type SendMailResult } from "./channels/smtp";
export { sign as signWebhook, verify as verifyWebhook, verifyRequest as verifyWebhookRequest, SIGNATURE_HEADER, TIMESTAMP_HEADER, EVENT_HEADER, DELIVERY_HEADER, type VerifyResult } from "./channels/webhook";
