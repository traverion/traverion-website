/** Client-safe email failures. Do not forward provider/auth text. */

export const EMAIL_PROVIDER_UNAVAILABLE =
  'Email could not be sent. Delivery is not available right now.';

export function clientErrorForEmailProvider(status: number, providerMessage: unknown): string {
  void status;
  void providerMessage;
  return EMAIL_PROVIDER_UNAVAILABLE;
}
