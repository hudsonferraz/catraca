export type PasskeySupport = "ok" | "no-platform" | "none";

type WindowLike = {
  PublicKeyCredential?: { isUserVerifyingPlatformAuthenticatorAvailable?: () => Promise<boolean> };
};

/**
 * "none": this browser has no WebAuthn, so passkeys can't work. "no-platform": no built-in
 * authenticator (old desktop), but a phone can still sign in across devices.
 */
export async function passkeySupport(w: WindowLike): Promise<PasskeySupport> {
  if (!w.PublicKeyCredential) return "none";
  const check = w.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable;
  if (!check) return "ok";
  try {
    return (await check()) ? "ok" : "no-platform";
  } catch {
    return "ok";
  }
}
