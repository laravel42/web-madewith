/**
 * Neon's connection strings say `sslmode=require`. node-postgres treats that as
 * `verify-full` today and warns that its next major version will weaken it to
 * libpq's meaning (encrypt without checking the certificate). Ask for
 * `verify-full` explicitly so the connection keeps verifying Neon's certificate.
 */
export function pgConnectionString(url: string): string {
  return url.replace(/([?&]sslmode=)(require|prefer|verify-ca)\b/, "$1verify-full");
}
