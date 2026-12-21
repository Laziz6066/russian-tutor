import { describe, expect, test, vi } from "vitest";
import { registerServiceWorker } from "../site/js/register-sw.js";

const quietLog = () => ({ error: vi.fn() });

describe("registerServiceWorker", () => {
  test("registers ./sw.js (a relative address: the site lives in a sub-folder)", async () => {
    const register = vi.fn().mockResolvedValue({});
    await expect(registerServiceWorker({ serviceWorker: { register } }, quietLog())).resolves.toBe(true);
    expect(register).toHaveBeenCalledExactlyOnceWith("./sw.js");
  });

  test("a rejected registration is only logged: the app keeps working", async () => {
    const log = quietLog();
    const failure = new Error("SecurityError");
    const register = vi.fn().mockRejectedValue(failure);
    await expect(registerServiceWorker({ serviceWorker: { register } }, log)).resolves.toBe(false);
    expect(log.error).toHaveBeenCalledWith("Service worker registration failed", failure);
  });

  test("a register() that throws at once is also only logged", async () => {
    const log = quietLog();
    const register = vi.fn(() => {
      throw new TypeError("insecure context");
    });
    await expect(registerServiceWorker({ serviceWorker: { register } }, log)).resolves.toBe(false);
    expect(log.error).toHaveBeenCalledOnce();
  });

  test("a browser without service workers: nothing happens", async () => {
    const log = quietLog();
    await expect(registerServiceWorker({}, log)).resolves.toBe(false);
    expect(log.error).not.toHaveBeenCalled();
  });
});
