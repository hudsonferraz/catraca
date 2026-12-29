import { describe, expect, test } from "bun:test";
import { cameraError } from "./camera";

const ok = { secure: true, hasMediaDevices: true };
const err = (name: string) => new DOMException("x", name);

describe("cameraError", () => {
  test("permission denied", () => {
    expect(cameraError(err("NotAllowedError"), ok)).toBe(
      "Camera blocked. Allow it in your browser settings, or paste the code.",
    );
    expect(cameraError(err("SecurityError"), ok)).toMatch(/^Camera blocked/);
  });
  test("no camera", () => {
    expect(cameraError(err("NotFoundError"), ok)).toBe(
      "No camera found on this device. Paste the code instead.",
    );
    expect(cameraError(err("OverconstrainedError"), ok)).toMatch(/^No camera found/);
    expect(cameraError("Camera not found.", ok)).toMatch(/^No camera found/);
  });
  test("insecure page or no camera API", () => {
    const text = "The camera only works on a secure (https) page. Paste the code instead.";
    expect(cameraError(err("NotAllowedError"), { secure: false, hasMediaDevices: true })).toBe(text);
    expect(cameraError(new Error("x"), { secure: true, hasMediaDevices: false })).toBe(text);
  });
  test("busy, or anything else", () => {
    expect(cameraError(err("NotReadableError"), ok)).toMatch(/in use by another app/);
    expect(cameraError(new Error("boom"), ok)).toBe("Camera unavailable. Paste the code instead.");
  });
});
