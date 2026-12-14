import { ConfigError, loadConfig, type Config } from "./config.js";
import { MikrotikError, RouterOsClient } from "./client.js";

export type CheckLine = { ok: boolean; text: string };

function versionAtLeast7_1(v: string): boolean {
	const m = v.match(/^(\d+)\.(\d+)/);
	if (!m) return true; // unknown format: do not block
	const major = Number(m[1]);
	const minor = Number(m[2]);
	return major > 7 || (major === 7 && minor >= 1);
}

/**
 * Runs the same steps a person would, one by one, and says for each what worked
 * or what to check. Used by `npx @mcpserversir/mikrotik-mcp --check`.
 */
export async function runCheck(env: NodeJS.ProcessEnv = process.env, clientFor: (cfg: Config) => Pick<RouterOsClient, "get"> = (c) => new RouterOsClient(c)): Promise<{ ok: boolean; lines: CheckLine[] }> {
	const lines: CheckLine[] = [];
	const add = (ok: boolean, text: string) => lines.push({ ok, text });

	let cfg: Config;
	try {
		cfg = loadConfig(env);
	} catch (e) {
		add(false, e instanceof ConfigError ? e.message : "The settings could not be read.");
		return { ok: false, lines };
	}
	add(true, `Settings read: ${cfg.protocol}://${cfg.host}:${cfg.port}, user "${cfg.user}"`);
	if (cfg.protocol === "http") add(false, "You use plain HTTP: the password travels unencrypted. Use it only on a network you fully trust.");
	if (cfg.insecureTls) add(false, "MIKROTIK_INSECURE_TLS is on: the router's certificate is not verified. Use a CA certificate instead (README, step 2).");

	const client = clientFor(cfg);
	try {
		const res = (await client.get("/system/resource")) as { version?: string; "board-name"?: string; uptime?: string };
		add(true, `Connected and logged in. Router: ${res["board-name"] ?? "unknown model"}, RouterOS ${res.version ?? "?"}, uptime ${res.uptime ?? "?"}`);
		if (res.version && !versionAtLeast7_1(res.version)) add(false, `RouterOS ${res.version} is older than 7.1, which has no REST API. Update RouterOS.`);
	} catch (e) {
		add(false, e instanceof MikrotikError ? e.message : "The first request failed.");
		return { ok: false, lines };
	}

	// Each read-only menu the tools use: a missing policy shows up here, not in the middle of a chat.
	for (const [label, path] of [
		["interfaces", "/interface"],
		["IP addresses", "/ip/address"],
		["DHCP leases", "/ip/dhcp-server/lease"],
		["firewall rules", "/ip/firewall/filter"],
		["log", "/log"],
	] as const) {
		try {
			await client.get(path);
			add(true, `Can read ${label}`);
		} catch (e) {
			add(false, `Cannot read ${label}: ${e instanceof MikrotikError ? e.message : "request failed"}`);
		}
	}
	return { ok: lines.every((l) => l.ok), lines };
}
