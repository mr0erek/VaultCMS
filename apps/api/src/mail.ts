import { createTransport } from 'nodemailer';
import type { readConfig } from './config.js';

export type SendMail = (message: { to: string; subject: string; text: string }) => Promise<void>;

export function mailer(config: ReturnType<typeof readConfig>['smtp']): SendMail | undefined {
  if (!config) return;
  const { host, port, user, password, from } = config;
  const transport = createTransport({
    host, port, secure: port === 465, requireTLS: true, auth: { user, pass: password },
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000,
    disableFileAccess: true, disableUrlAccess: true,
  });
  return async (message) => { await transport.sendMail({ from, ...message }); };
}
