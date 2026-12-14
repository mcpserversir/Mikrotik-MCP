import https from "node:https";
import http from "node:http";
import type { Config } from "./config.js";

/** An error whose message is safe to show to the user: it never holds the password. */
export class MikrotikError extends Error {
	constructor(
		message: string,
		/** A short stable code, used by the tests and by `--check`. */
		public readonly code: string,
		public readonly status?: number,
	) {
		super(message);
	}
}

type RouterOsBody = { error?: number; message?: string; detail?: string };

/** Turns an HTTP failure from RouterOS into one plain sentence that says what to check. */
export function explainHttpError(status: number, bodyText: string): MikrotikError {
	let body: RouterOsBody = {};
	try {
		body = JSON.parse(bodyText) as RouterOsBody;
	} catch {
		/* RouterOS answers some errors with an HTML page */
	}
	const detail = (body.detail ?? "").toString();

	if (status === 401)
		return new MikrotikError(
			"401 Unauthorized: wrong username or password, or the user's group has no rest-api policy, or the user is limited to other addresses (/user ... address=). Check the user in WinBox under System > Users.",
			"unauthorized",
			status,
		);
	if (status === 403)
		return new MikrotikError(
			"403 Forbidden: the REST API is turned off for this protocol. In the router terminal run: /ip/service/webserver/print and check that rest-secure=yes (HTTPS) or rest-plain=yes (HTTP).",
			"forbidden",
			status,
		);
	if (status === 404) return new MikrotikError("404 Not Found: this menu or record does not exist on this router or RouterOS version.", "not_found", status);
	if (status === 415) return new MikrotikError("415 Unsupported Media Type: the request had no JSON content type (this is a bug in the MCP, please report it).", "bad_request", status);
	if (/not allowed \(9\)/.test(detail))
		return new MikrotikError("The user's group has rest-api but not the api policy. Add the api policy to the group: /user/group/set <group> policy=read,api,rest-api", "missing_api_policy", status);
	if (/not enough permissions/.test(detail))
		return new MikrotikError("The user's group lacks a policy this command needs (for example read, or test for ping). Check /user/group/print.", "missing_policy", status);
	if (/session closed/i.test(detail))
		return new MikrotikError("The router closed the session: the command ran for 60 seconds, or waited behind another slow request of the same user. Try again; use a separate user for this MCP.", "session_closed", status);
	if (/no such command or directory/.test(detail))
		return new MikrotikError(`This router does not have that menu (${detail}). It may be a different RouterOS version or lack that feature.`, "no_such_menu", status);
	return new MikrotikError(`RouterOS answered ${status}${body.message ? ` ${body.message}` : ""}${detail ? `: ${detail}` : ""}`, "router_error", status);
}

/** Turns a network error (no HTTP answer) into a sentence that says what to check. */
export function explainNetworkError(e: unknown, cfg: Config): MikrotikError {
	const err = e as NodeJS.ErrnoException;
	const where = `${cfg.host}:${cfg.port}`;
	const code = err?.code ?? "";
	switch (code) {
		case "ECONNREFUSED":
			return new MikrotikError(
				`Connection refused by ${where}. The web service is probably off or on another port. On the router run: /ip/service/print and check that www-ssl is enabled (not marked X) and which port it uses.`,
				"refused",
			);
		case "ETIMEDOUT":
		case "ECONNABORTED":
		case "TIMEOUT":
			return new MikrotikError(
				`No answer from ${where} in time. Check that this computer can reach the router (try: ping ${cfg.host}), that a firewall rule is not dropping port ${cfg.port}, and that /ip/service available-from allows this computer's address.`,
				"timeout",
			);
		case "EHOSTUNREACH":
		case "ENETUNREACH":
			return new MikrotikError(`${where} cannot be reached from this computer (no route). Are you on the router's network or VPN?`, "unreachable");
		case "ENOTFOUND":
		case "EAI_AGAIN":
			return new MikrotikError(`The name "${cfg.host}" cannot be resolved. Use the router's IP address, or check your DNS.`, "dns");
		case "ECONNRESET":
			return new MikrotikError(
				`The router closed the connection at once (${where}). The usual cause is /ip/service available-from not including this computer's address, or a plain-HTTP/HTTPS mix-up: check MIKROTIK_PORT and MIKROTIK_PROTOCOL.`,
				"reset",
			);
		case "EPERM":
		case "EACCES":
			return new MikrotikError(
				`This computer blocked the connection to ${where}. A firewall, VPN client or security app may be stopping Node.js from reaching local networks (on macOS: System Settings > Privacy & Security > Local Network, allow your terminal or AI app).`,
				"blocked_locally",
			);
		case "DEPTH_ZERO_SELF_SIGNED_CERT":
		case "SELF_SIGNED_CERT_IN_CHAIN":
		case "UNABLE_TO_VERIFY_LEAF_SIGNATURE":
		case "UNABLE_TO_GET_ISSUER_CERT_LOCALLY":
			return new MikrotikError(
				"The router's certificate is not trusted (it is self-signed). Best fix: export your CA from the router and set MIKROTIK_CA_CERT to its path. Quick test only: set MIKROTIK_INSECURE_TLS=true.",
				"cert_untrusted",
			);
		case "ERR_TLS_CERT_ALTNAME_INVALID":
			return new MikrotikError(
				`The certificate was issued for a different name than "${cfg.host}". Use the name or IP in MIKROTIK_HOST that the certificate was made for.`,
				"cert_name",
			);
		case "CERT_HAS_EXPIRED":
			return new MikrotikError("The router's certificate has expired. Create a new one on the router (see the README).", "cert_expired");
		case "ERR_SSL_WRONG_VERSION_NUMBER":
		case "EPROTO":
			return new MikrotikError(
				`TLS handshake with ${where} failed. Either the port is not an HTTPS port (check MIKROTIK_PORT), or www-ssl has no certificate assigned (/ip/service/print detail where name=www-ssl), so it only offers ciphers clients refuse.`,
				"tls_handshake",
			);
		default:
			// Never print err.message raw if it could hold more than the code; these messages hold no credentials.
			return new MikrotikError(`Could not talk to ${where}${code ? ` (${code})` : ""}.`, "network");
	}
}

export type Query = Record<string, string>;

/** A minimal RouterOS 7 REST client (Basic auth, JSON). */
export class RouterOsClient {
	constructor(private readonly cfg: Config) {}

	private request(method: "GET" | "POST", path: string, query: Query = {}, body?: unknown): Promise<unknown> {
		const cfg = this.cfg;
		const qs = new URLSearchParams(query).toString();
		const payload = body === undefined ? undefined : JSON.stringify(body);
		const lib = cfg.protocol === "https" ? https : http;
		const auth = "Basic " + Buffer.from(`${cfg.user}:${cfg.password}`).toString("base64");

		return new Promise((resolve, reject) => {
			const req = lib.request(
				{
					host: cfg.host,
					port: cfg.port,
					method,
					path: `/rest${path}${qs ? `?${qs}` : ""}`,
					headers: {
						Authorization: auth,
						Accept: "application/json",
						...(payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {}),
					},
					timeout: cfg.timeoutMs,
					...(cfg.protocol === "https" ? { rejectUnauthorized: !cfg.insecureTls, ...(cfg.ca ? { ca: cfg.ca } : {}) } : {}),
				},
				(res) => {
					const chunks: Buffer[] = [];
					let size = 0;
					res.on("data", (c: Buffer) => {
						size += c.length;
						if (size > 5_000_000) {
							req.destroy(new MikrotikError("The router's answer is larger than 5 MB. Ask for fewer records (use the limit argument).", "too_large"));
							return;
						}
						chunks.push(c);
					});
					res.on("end", () => {
						const text = Buffer.concat(chunks).toString("utf8");
						const status = res.statusCode ?? 0;
						if (status >= 400) return reject(explainHttpError(status, text));
						if (!text) return resolve([]);
						try {
							resolve(JSON.parse(text));
						} catch {
							reject(new MikrotikError("The router did not answer with JSON. Is this really a RouterOS 7 web service? Check MIKROTIK_HOST and MIKROTIK_PORT.", "not_json", status));
						}
					});
				},
			);
			req.on("timeout", () => req.destroy(Object.assign(new Error("timeout"), { code: "TIMEOUT" })));
			req.on("error", (e) => reject(e instanceof MikrotikError ? e : explainNetworkError(e, cfg)));
			if (payload) req.write(payload);
			req.end();
		});
	}

	/** GET /rest/<path>. Values in the answer are strings, as RouterOS sends them. */
	get(path: string, query: Query = {}): Promise<unknown> {
		return this.request("GET", path, query);
	}

	/** POST /rest/<path> (RouterOS "print" and other commands). Used for read-only commands only. */
	post(path: string, body: unknown): Promise<unknown> {
		return this.request("POST", path, {}, body);
	}
}
