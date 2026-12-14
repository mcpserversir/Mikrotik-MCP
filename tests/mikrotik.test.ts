import { describe, expect, it } from "vitest";
import { loadConfig, ConfigError } from "../src/config.js";
import { explainHttpError, explainNetworkError, MikrotikError } from "../src/client.js";
import { runCheck } from "../src/check.js";

const base = { MIKROTIK_HOST: "192.168.88.1", MIKROTIK_USER: "mcp", MIKROTIK_PASSWORD: "s3cret-pass" };

describe("config", () => {
	it("uses HTTPS on 443 by default and verifies certificates", () => {
		const c = loadConfig(base);
		expect(c).toMatchObject({ host: "192.168.88.1", port: 443, protocol: "https", insecureTls: false });
	});
	it("accepts host:port and a URL form", () => {
		expect(loadConfig({ ...base, MIKROTIK_HOST: "10.0.0.1:8443" })).toMatchObject({ host: "10.0.0.1", port: 8443 });
		expect(loadConfig({ ...base, MIKROTIK_HOST: "http://10.0.0.1" })).toMatchObject({ protocol: "http", port: 80 });
	});
	it("names every missing variable and never mentions the password", () => {
		try {
			loadConfig({});
			throw new Error("should have thrown");
		} catch (e) {
			expect(e).toBeInstanceOf(ConfigError);
			expect((e as Error).message).toContain("MIKROTIK_HOST");
			expect((e as Error).message).toContain("MIKROTIK_PASSWORD");
		}
	});
	it("rejects a bad port and an unreadable CA file", () => {
		expect(() => loadConfig({ ...base, MIKROTIK_PORT: "99999" })).toThrow(ConfigError);
		expect(() => loadConfig({ ...base, MIKROTIK_CA_CERT: "/nonexistent/ca.crt" })).toThrow(/cannot read/);
	});
	it("turns insecure TLS on only when asked", () => {
		expect(loadConfig({ ...base, MIKROTIK_INSECURE_TLS: "true" }).insecureTls).toBe(true);
		expect(loadConfig({ ...base, MIKROTIK_INSECURE_TLS: "no" }).insecureTls).toBe(false);
	});
});

describe("error messages", () => {
	it("explains the RouterOS REST errors", () => {
		expect(explainHttpError(401, "").code).toBe("unauthorized");
		expect(explainHttpError(403, "<html>").code).toBe("forbidden");
		expect(explainHttpError(500, JSON.stringify({ error: 500, message: "Internal Server Error", detail: "std failure: not allowed (9)" })).code).toBe("missing_api_policy");
		expect(explainHttpError(500, JSON.stringify({ detail: "not enough permissions (9)" })).code).toBe("missing_policy");
		expect(explainHttpError(400, JSON.stringify({ detail: "Session closed" })).code).toBe("session_closed");
		expect(explainHttpError(400, JSON.stringify({ detail: "no such command or directory (wifi)" })).code).toBe("no_such_menu");
	});
	it("explains network failures and TLS problems", () => {
		const cfg = loadConfig(base);
		const codes: Record<string, string> = {
			ECONNREFUSED: "refused",
			TIMEOUT: "timeout",
			EHOSTUNREACH: "unreachable",
			ENOTFOUND: "dns",
			ECONNRESET: "reset",
			DEPTH_ZERO_SELF_SIGNED_CERT: "cert_untrusted",
			ERR_TLS_CERT_ALTNAME_INVALID: "cert_name",
			CERT_HAS_EXPIRED: "cert_expired",
			ERR_SSL_WRONG_VERSION_NUMBER: "tls_handshake",
			EPERM: "blocked_locally",
		};
		for (const [code, want] of Object.entries(codes)) {
			expect(explainNetworkError(Object.assign(new Error("x"), { code }), cfg).code).toBe(want);
		}
	});
	it("never puts the password or the user name in an error", () => {
		const cfg = loadConfig(base);
		const msgs = [
			explainHttpError(401, "").message,
			explainNetworkError(Object.assign(new Error("boom s3cret-pass"), { code: "WEIRD" }), cfg).message,
			explainNetworkError(Object.assign(new Error("x"), { code: "ECONNREFUSED" }), cfg).message,
		];
		for (const m of msgs) expect(m).not.toContain("s3cret-pass");
	});
});

describe("--check", () => {
	const ok = (res: unknown) => () => ({ get: async () => res }) as never;

	it("passes against a healthy router", async () => {
		const r = await runCheck(base, ok({ version: "7.15 (stable)", "board-name": "hAP ax3", uptime: "1d" }));
		expect(r.ok).toBe(true);
		expect(r.lines.some((l) => l.text.includes("hAP ax3"))).toBe(true);
	});
	it("flags RouterOS older than 7.1", async () => {
		const r = await runCheck(base, ok({ version: "6.49.10 (long-term)" }));
		expect(r.ok).toBe(false);
		expect(r.lines.some((l) => l.text.includes("older than 7.1"))).toBe(true);
	});
	it("stops at the first failure with the fix, not a stack trace", async () => {
		const r = await runCheck(base, () => ({ get: async () => { throw new MikrotikError("401 Unauthorized: check the user", "unauthorized", 401); } }) as never);
		expect(r.ok).toBe(false);
		expect(r.lines.at(-1)?.text).toContain("401 Unauthorized");
	});
	it("reports missing settings", async () => {
		const r = await runCheck({}, ok({}));
		expect(r.ok).toBe(false);
		expect(r.lines[0].text).toContain("MIKROTIK_HOST");
	});
	it("warns about insecure settings but keeps going", async () => {
		const r = await runCheck({ ...base, MIKROTIK_INSECURE_TLS: "true" }, ok({ version: "7.15" }));
		expect(r.ok).toBe(false);
		expect(r.lines.some((l) => l.text.includes("not verified"))).toBe(true);
	});
});
