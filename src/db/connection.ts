/** Connection settings shared by the app and the scripts. Anything not on this machine is encrypted and verified. */
export function connection(databaseUrl: string) {
  const url = new URL(databaseUrl);
  url.searchParams.delete('ssl-mode'); // some providers add it to their address; mysql2 does not understand it
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  // DATABASE_CA is only needed when the provider signs with its own certificate
  const ca = process.env.DATABASE_CA;
  return { uri: url.toString(), ...(local ? {} : { ssl: { minVersion: 'TLSv1.2', verifyIdentity: true, ...(ca ? { ca } : {}) } }) };
}
