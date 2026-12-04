import nodemailer from "nodemailer";
import { Resend, type CreateEmailOptions, type CreateEmailRequestOptions, type CreateEmailResponse } from "resend";
import { emailFromAddress, emailReplyToAddress } from "./mode.ts";

export type OutboundMessage = {
  to: string;
  subject: string;
  html: string;
  filename?: string;
  pdf?: Uint8Array;
  idempotencyKey?: string;
  jobId?: string;
};

export interface MailSender {
  send(message: OutboundMessage): Promise<void>;
}

export interface ResendEmailClient {
  emails: {
    send(payload: CreateEmailOptions, options?: CreateEmailRequestOptions): Promise<CreateEmailResponse>;
  };
}

export function mailpitSender(
  host = process.env.MAILPIT_HOST || "127.0.0.1",
  port = Number(process.env.MAILPIT_PORT || 1025),
): MailSender {
  const transport = nodemailer.createTransport({ host, port, secure: false });
  const from = emailFromAddress();
  const replyTo = emailReplyToAddress();
  return {
    async send(message) {
      const info = await transport.sendMail({
        from,
        ...(replyTo ? { replyTo } : {}),
        to: message.to,
        subject: message.subject,
        html: message.html,
        attachments:
          message.filename && message.pdf
            ? [
                {
                  filename: message.filename,
                  content: Buffer.from(message.pdf),
                  contentType: "application/pdf",
                },
              ]
            : undefined,
      });
      const accepted = (info.accepted ?? []).map((item) => String(item).toLowerCase());
      if (!accepted.some((item) => item.includes(message.to.toLowerCase()))) {
        throw new Error("Mail provider did not accept the recipient.");
      }
    },
  };
}

export function resendSender(options?: {
  apiKey?: string;
  from?: string;
  replyTo?: string;
  client?: ResendEmailClient;
}): MailSender {
  const apiKey = options?.apiKey?.trim() ?? process.env.RESEND_API_KEY?.trim() ?? "";
  if (!options?.client && !apiKey) {
    throw new Error("RESEND_API_KEY is not configured.");
  }
  const client: ResendEmailClient = options?.client ?? new Resend(apiKey);
  const from = options?.from?.trim() || emailFromAddress();
  const replyTo = options?.replyTo !== undefined ? options.replyTo.trim() || undefined : emailReplyToAddress();

  return {
    async send(message) {
      const payload: CreateEmailOptions = {
        from,
        to: [message.to],
        ...(replyTo ? { replyTo } : {}),
        subject: message.subject,
        html: message.html,
        ...(message.filename && message.pdf
          ? {
              attachments: [
                {
                  filename: message.filename,
                  content: Buffer.from(message.pdf).toString("base64"),
                },
              ],
            }
          : {}),
        ...(message.jobId ? { tags: [{ name: "job_id", value: message.jobId }] } : {}),
      };
      const requestOptions: CreateEmailRequestOptions | undefined = message.idempotencyKey
        ? { idempotencyKey: message.idempotencyKey }
        : undefined;
      const { data, error } = await client.emails.send(payload, requestOptions);
      if (error || !data?.id) {
        throw new Error(error?.message || "Mail provider did not accept the message.");
      }
    },
  };
}

export function configuredSender(mode: "mailpit" | "live"): MailSender {
  return mode === "live" ? resendSender() : mailpitSender();
}
