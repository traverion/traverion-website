/** Expected supplier refusals. These are not server faults. */
export function onboardingRefusalStatus(message: string): number | null {
  const text = message.trim();
  if (!text) return null;
  if (
    /payout connection is not open|payout connection is being prepared|finish traverion business verification|live payout account creation is turned off|not approved for live|pilot approval|viewers cannot manage|account is archived|already in progress|cannot be switched|refusing to create a second/i.test(
      text
    )
  ) {
    return 403;
  }
  if (/already belongs to another|multiple supplier organisations/i.test(text)) return 409;
  return null;
}
