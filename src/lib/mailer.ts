import { env } from '../env';

export type SendCode = (email: string, code: string) => Promise<void>;

/** No email provider yet: in development the code is printed to the API terminal. */
export const consoleMailer: SendCode = async (email, code) => {
  if (env.NODE_ENV === 'production') throw new Error('No email provider configured');
  console.log(`[dev only] sign-in code for ${email}: ${code}`);
};
