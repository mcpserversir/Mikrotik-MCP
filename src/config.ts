import { readFileSync } from "node:fs";

export type Config = {
	host: string;
	port: number;
	user: string;
	password: string;
	/** "https" (default) or "http" (only for networks you fully trust). */
	protocol: "https" | "http";
	/** Skip certificate verification. Off by default. */
	insecureTls: boolean;
	/** PEM text of a certificate authority to trust (from MIKROTIK_CA_CERT, a file path). */
	ca?: string;
	timeoutMs: number;
};

export class ConfigError extends Error {}

const truthy = (v: string | undefined) => ["1", "true", "yes", "on"].includes((v ?? "").trim().toLowerCase());

/** Reads the settings from environment variables. Throws a ConfigError that says what is missing. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
	const missing = ["MIKROTIK_HOST", "MIKROTIK_USER", "MIKROTIK_PASSWORD"].filter((k) => !env[k]?.trim());
	if (missing.length) {
		throw new ConfigError(`Missing environment variable${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}. See the README, step 3.`);
	}

	// Accept "192.168.88.1", "192.168.88.1:8443" or "https://192.168.88.1" in MIKROTIK_HOST.
	let raw = env.MIKROTIK_HOST!.trim();
	let protocol: "https" | "http" = (env.MIKROTIK_PROTOCOL ?? "https").trim().toLowerCase() === "http" ? "http" : "https";
	let port: number | undefined;
	const m = raw.match(/^(https?):\/\//i);
	if (m) {
		protocol = m[1].toLowerCase() as "https" | "http";
		raw = raw.slice(m[0].length);
	}
	raw = raw.replace(/\/.*$/, "");
	const hp = raw.match(/^(\[[^\]]+\]|[^:]+):(\d+)$/);
	if (hp) {
		raw = hp[1];
		port = Number(hp[2]);
	}
	const host = raw.replace(/^\[|\]$/g, "");
	if (!host || /\s/.test(host)) throw new ConfigError("MIKROTIK_HOST is not a valid address. Use something like 192.168.88.1.");

	if (env.MIKROTIK_PORT?.trim()) port = Number(env.MIKROTIK_PORT);
	port ??= protocol === "https" ? 443 : 80;
	if (!Number.isInteger(port) || port < 1 || port > 65535) throw new ConfigError("MIKROTIK_PORT must be a number from 1 to 65535.");

	let ca: string | undefined;
	if (env.MIKROTIK_CA_CERT?.trim()) {
		try {
			ca = readFileSync(env.MIKROTIK_CA_CERT.trim(), "utf8");
		} catch {
			throw new ConfigError(`MIKROTIK_CA_CERT: cannot read the file "${env.MIKROTIK_CA_CERT.trim()}". Give the full path of the .crt file.`);
		}
	}

	const timeoutMs = env.MIKROTIK_TIMEOUT_MS ? Number(env.MIKROTIK_TIMEOUT_MS) : 15_000;
	return {
		host,
		port,
		user: env.MIKROTIK_USER!.trim(),
		password: env.MIKROTIK_PASSWORD!,
		protocol,
		insecureTls: truthy(env.MIKROTIK_INSECURE_TLS),
		ca,
		timeoutMs: Number.isFinite(timeoutMs) && timeoutMs >= 1000 ? timeoutMs : 15_000,
	};
}
