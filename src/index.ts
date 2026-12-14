#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ConfigError, loadConfig } from "./config.js";
import { RouterOsClient } from "./client.js";
import { registerTools } from "./tools.js";
import { runCheck } from "./check.js";

const VERSION = "0.1.0";

async function main() {
	const arg = process.argv[2];

	if (arg === "--version" || arg === "-v") {
		console.log(VERSION);
		return;
	}

	if (arg === "--check") {
		const { ok, lines } = await runCheck();
		for (const l of lines) console.log(`${l.ok ? "OK  " : "FAIL"}  ${l.text}`);
		console.log(ok ? "\nEverything works. Add the server to your AI app (README, step 4)." : "\nFix the lines marked FAIL, then run the check again.");
		process.exit(ok ? 0 : 1);
	}

	if (arg === "--help" || arg === "-h") {
		console.log(
			[
				`mikrotik-mcp ${VERSION} - read-only MCP server for MikroTik RouterOS 7`,
				"",
				"Usage:  mikrotik-mcp            start the MCP server (stdio)",
				"        mikrotik-mcp --check    test the connection and say what to fix",
				"",
				"Settings (environment variables): MIKROTIK_HOST, MIKROTIK_USER, MIKROTIK_PASSWORD,",
				"  MIKROTIK_PORT, MIKROTIK_PROTOCOL, MIKROTIK_CA_CERT, MIKROTIK_INSECURE_TLS, MIKROTIK_TIMEOUT_MS",
				"Details: https://github.com/mcpserversir/Mikrotik-MCP",
			].join("\n"),
		);
		return;
	}

	let cfg;
	try {
		cfg = loadConfig();
	} catch (e) {
		// stdout belongs to the MCP protocol: errors go to stderr.
		console.error(e instanceof ConfigError ? `mikrotik-mcp: ${e.message}` : "mikrotik-mcp: could not read the settings");
		process.exit(1);
	}

	const server = new McpServer({ name: "mikrotik", version: VERSION });
	registerTools(server, new RouterOsClient(cfg));
	await server.connect(new StdioServerTransport());
	console.error(`mikrotik-mcp ${VERSION} ready (${cfg.protocol}://${cfg.host}:${cfg.port}, read-only)`);
}

main().catch((e) => {
	console.error("mikrotik-mcp: fatal error:", e instanceof Error ? e.message : "unknown");
	process.exit(1);
});
