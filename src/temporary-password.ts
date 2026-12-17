// The password-change requirement is cleared only after Firebase confirms the new password.
export async function finishTemporaryPassword(options: {
  current: string; next: string; confirmation: string; alreadyChanged: boolean;
  sessionIsCurrent: () => boolean;
  reauthenticate: () => Promise<unknown>;
  change: () => Promise<unknown>;
  onChanged: () => void;
  complete: () => Promise<unknown>;
}) {
  const checkSession = () => {
    if (!options.sessionIsCurrent()) throw new Error("Your session changed. Sign in again.");
  };
  checkSession();
  if (!options.alreadyChanged) {
    if (!options.current) throw new Error("Enter your current password.");
    if (options.next.length < 8) throw new Error("Use at least 8 characters for your new password.");
    if (options.next === options.current) throw new Error("Choose a different password from your current password.");
    if (options.next !== options.confirmation) throw new Error("The new passwords do not match.");
    await options.reauthenticate();
    checkSession();
    await options.change();
    options.onChanged();
  }
  checkSession();
  await options.complete();
}
