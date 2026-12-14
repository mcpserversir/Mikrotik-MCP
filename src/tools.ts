import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { MikrotikError, type RouterOsClient } from "./client.js";

export const TOOL_NAMES = [
	"system_resource",
	"interfaces",
	"ip_addresses",
	"ip_routes",
	"dhcp_leases",
	"arp_table",
	"firewall_rules",
	"wireless_clients",
	"logs",
] as const;

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;
const limitArg = z.number().int().min(1).max(MAX_LIMIT).optional().describe(`Most records to return (default ${DEFAULT_LIMIT}, at most ${MAX_LIMIT}).`);

function asList(v: unknown): Record<string, unknown>[] {
	return Array.isArray(v) ? (v as Record<string, unknown>[]) : v && typeof v === "object" ? [v as Record<string, unknown>] : [];
}

function ok(data: unknown) {
	return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

function fail(e: unknown) {
	const msg = e instanceof MikrotikError ? e.message : "Unexpected error while talking to the router.";
	return { isError: true, content: [{ type: "text" as const, text: msg }] };
}

async function run(fn: () => Promise<unknown>) {
	try {
		return ok(await fn());
	} catch (e) {
		return fail(e);
	}
}

function cut<T>(list: T[], limit?: number) {
	const n = limit ?? DEFAULT_LIMIT;
	return { total: list.length, returned: Math.min(n, list.length), truncated: list.length > n, items: list.slice(0, n) };
}

/** Registers the read-only tools. Nothing here changes the router's configuration. */
export function registerTools(server: McpServer, client: RouterOsClient) {
	const ro = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const;

	server.registerTool(
		"mikrotik_system_resource",
		{
			title: "MikroTik: system status",
			description: "The router's name, model, RouterOS version, uptime, CPU load and free memory. Read-only. A good first call to check the connection.",
			inputSchema: {},
			annotations: ro,
		},
		async () =>
			run(async () => {
				const [res, id] = await Promise.all([client.get("/system/resource"), client.get("/system/identity")]);
				return { identity: (id as { name?: string }).name, ...(res as object) };
			}),
	);

	server.registerTool(
		"mikrotik_interfaces",
		{
			title: "MikroTik: network interfaces",
			description: "The router's interfaces with type, running state, MTU, MAC address and byte counters. Read-only.",
			inputSchema: {
				running_only: z.boolean().optional().describe("Only interfaces that have a link."),
				limit: limitArg,
			},
			annotations: ro,
		},
		async (a) =>
			run(async () => cut(asList(await client.get("/interface", a.running_only ? { running: "true" } : {})), a.limit)),
	);

	server.registerTool(
		"mikrotik_ip_addresses",
		{
			title: "MikroTik: IP addresses",
			description: "The IP addresses assigned to the router's interfaces. Read-only.",
			inputSchema: { limit: limitArg },
			annotations: ro,
		},
		async (a) => run(async () => cut(asList(await client.get("/ip/address")), a.limit)),
	);

	server.registerTool(
		"mikrotik_ip_routes",
		{
			title: "MikroTik: routes",
			description: "The routing table: destination, gateway, distance and whether the route is active. Read-only.",
			inputSchema: { limit: limitArg },
			annotations: ro,
		},
		async (a) => run(async () => cut(asList(await client.get("/ip/route")), a.limit)),
	);

	server.registerTool(
		"mikrotik_dhcp_leases",
		{
			title: "MikroTik: DHCP leases",
			description: "Devices that got an address from the router's DHCP server: IP, MAC, host name and status. Read-only.",
			inputSchema: {
				bound_only: z.boolean().optional().describe("Only leases that are currently in use (status bound)."),
				limit: limitArg,
			},
			annotations: ro,
		},
		async (a) =>
			run(async () => cut(asList(await client.get("/ip/dhcp-server/lease", a.bound_only ? { status: "bound" } : {})), a.limit)),
	);

	server.registerTool(
		"mikrotik_arp_table",
		{
			title: "MikroTik: ARP table",
			description: "IP-to-MAC entries the router currently knows, useful to find which device uses an address. Read-only.",
			inputSchema: { limit: limitArg },
			annotations: ro,
		},
		async (a) => run(async () => cut(asList(await client.get("/ip/arp")), a.limit)),
	);

	server.registerTool(
		"mikrotik_firewall_rules",
		{
			title: "MikroTik: firewall rules",
			description: "Firewall filter or NAT rules in order, with their action, chain, addresses, ports, comment and packet counters. Read-only; no rule is changed.",
			inputSchema: {
				table: z.enum(["filter", "nat", "mangle", "raw"]).default("filter").describe("Which firewall table to read."),
				limit: limitArg,
			},
			annotations: ro,
		},
		async (a) => run(async () => cut(asList(await client.get(`/ip/firewall/${a.table ?? "filter"}`)), a.limit)),
	);

	server.registerTool(
		"mikrotik_wireless_clients",
		{
			title: "MikroTik: Wi-Fi clients",
			description:
				"Devices connected to the router's Wi-Fi: MAC, signal, rate and uptime. Works with the newer wifi package (RouterOS 7.13+) and the older wireless package. Read-only.",
			inputSchema: { limit: limitArg },
			annotations: ro,
		},
		async (a) =>
			run(async () => {
				for (const path of ["/interface/wifi/registration-table", "/interface/wireless/registration-table"]) {
					try {
						return { source: path, ...cut(asList(await client.get(path)), a.limit) };
					} catch (e) {
						if (e instanceof MikrotikError && e.code === "no_such_menu") continue;
						throw e;
					}
				}
				throw new MikrotikError("This router has no Wi-Fi package installed, so there are no Wi-Fi clients to list.", "no_wifi");
			}),
	);

	server.registerTool(
		"mikrotik_logs",
		{
			title: "MikroTik: recent log lines",
			description: "The router's newest log entries, optionally only those whose topics contain a word (for example firewall, dhcp, wireless, error). Read-only.",
			inputSchema: {
				topic: z.string().min(1).max(40).regex(/^[a-z0-9_-]+$/i, "letters, digits, - and _ only").optional().describe("A topic word to keep, e.g. error or dhcp."),
				limit: limitArg,
			},
			annotations: ro,
		},
		async (a) =>
			run(async () => {
				let list = asList(await client.get("/log"));
				if (a.topic) list = list.filter((r) => String(r.topics ?? "").split(",").includes(a.topic!));
				// RouterOS returns the oldest first; show the newest.
				const n = a.limit ?? DEFAULT_LIMIT;
				const items = list.slice(-n).reverse();
				return { total: list.length, returned: items.length, truncated: list.length > n, items };
			}),
	);
}
