import nodemailer from "nodemailer";

export type OutboundMessage = {
  to: string;
  subject: string;
  html: string;
  filename?: string;
  pdf?: Uint8Array;
};

export interface MailSender {
  send(message: OutboundMessage): Promise<void>;
}

export function mailpitSender(
  host = process.env.MAILPIT_HOST || "127.0.0.1",
  port = Number(process.env.MAILPIT_PORT || 1025),
): MailSender {
  const transport = nodemailer.createTransport({ host, port, secure: false });
  return {
    async send(message) {
      const info = await transport.sendMail({
        from: "Effective <proposals@effective.ae>",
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
