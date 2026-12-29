/** Why the gate camera didn't start, in words a door volunteer can act on (FR-011). */
export function cameraError(e: unknown, env: { secure: boolean; hasMediaDevices: boolean }): string {
  if (!env.secure || !env.hasMediaDevices)
    return "The camera only works on a secure (https) page. Paste the code instead.";
  const name = e instanceof Error || e instanceof DOMException ? e.name : "";
  if (name === "NotAllowedError" || name === "SecurityError")
    return "Camera blocked. Allow it in your browser settings, or paste the code.";
  if (name === "NotFoundError" || name === "OverconstrainedError" || e === "Camera not found.")
    return "No camera found on this device. Paste the code instead.";
  if (name === "NotReadableError") return "The camera is in use by another app. Close it, or paste the code.";
  return "Camera unavailable. Paste the code instead.";
}

/**
 * Ask for the rear camera once, so a refusal reports its real reason (the QR library only ever says
 * "Camera not found."). The stream is released right away; the scanner opens its own.
 */
export async function probeCamera(): Promise<void> {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: "environment" },
    audio: false,
  });
  for (const t of stream.getTracks()) t.stop();
}
