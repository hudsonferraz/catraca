import { describe, expect, test } from "bun:test";
import { passkeySupport } from "./passkey-support";

describe("passkey support check", () => {
  test("no WebAuthn at all: passkeys can't work here", async () => {
    expect(await passkeySupport({})).toBe("none");
  });

  test("WebAuthn but no built-in authenticator: a phone can still be used", async () => {
    const PublicKeyCredential = { isUserVerifyingPlatformAuthenticatorAvailable: async () => false };
    expect(await passkeySupport({ PublicKeyCredential })).toBe("no-platform");
  });

  test("built-in authenticator available", async () => {
    const PublicKeyCredential = { isUserVerifyingPlatformAuthenticatorAvailable: async () => true };
    expect(await passkeySupport({ PublicKeyCredential })).toBe("ok");
  });

  test("a browser that can't answer is treated as supported, not blocked", async () => {
    const PublicKeyCredential = {
      isUserVerifyingPlatformAuthenticatorAvailable: async () => {
        throw new Error("nope");
      },
    };
    expect(await passkeySupport({ PublicKeyCredential })).toBe("ok");
    expect(await passkeySupport({ PublicKeyCredential: {} })).toBe("ok");
  });
});
