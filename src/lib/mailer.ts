import { env } from '../env';

export type SendCode = (email: string, code: string) => Promise<void>;

/** Resend (free tier) when configured, otherwise the terminal in development. */
export const sendSignInCode: SendCode = async (email, code) => {
  const { RESEND_API_KEY: key, MAIL_FROM: from } = process.env;
  if (key && from) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from, to: [email], subject: `${code} is your RideXConnect code`, text: `Your sign-in code is ${code}. It works for 5 minutes. If you did not ask for it, ignore this email.` }),
    });
    if (!res.ok) throw new Error(`Email provider returned ${res.status}`);
    return;
  }
  if (env.NODE_ENV === 'production') throw new Error('No email provider configured');
  console.log(`[dev only] sign-in code for ${email}: ${code}`);
};
