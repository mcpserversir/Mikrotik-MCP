# MikroTik MCP

[فارسی](README.fa.md) · English

A **read-only** [MCP](https://modelcontextprotocol.io) server for **MikroTik RouterOS 7**. It lets an AI app (Claude Desktop, Claude Code, Cursor, …) look at your router: status, interfaces, IP addresses, DHCP leases, firewall rules, Wi-Fi clients and logs.

- **It runs on your own computer.** The AI app starts it, it talks to your router over your own network, and your router password never goes to any server of ours.
- **It cannot change anything.** Every tool only reads. There is no tool to edit a firewall rule, reboot or disable an interface.
- Made by [MCPServers](https://mcpservers.ir).

## Tools

| Tool | What it shows |
|---|---|
| `mikrotik_system_resource` | name, model, RouterOS version, uptime, CPU load, free memory (a good first call) |
| `mikrotik_interfaces` | interfaces, link state, MAC, MTU, traffic counters |
| `mikrotik_ip_addresses` | IP addresses on the interfaces |
| `mikrotik_ip_routes` | routing table |
| `mikrotik_dhcp_leases` | devices that got an address from the router |
| `mikrotik_arp_table` | which MAC uses which IP right now |
| `mikrotik_firewall_rules` | filter / nat / mangle / raw rules with packet counters |
| `mikrotik_wireless_clients` | devices on Wi-Fi, with signal and rate |
| `mikrotik_logs` | newest log lines, optionally one topic (`error`, `dhcp`, …) |

Try asking: *"Which devices are connected right now?"*, *"Is the router healthy?"*, *"Why does my firewall drop port 22?"*, *"Show errors from the log."*

## Before you start (checklist)

- [ ] The router runs **RouterOS 7.1 or newer** (older versions, such as 6.x, have no REST API). Check in WinBox: *System > Resources*.
- [ ] You have **Node.js 20 or newer** on the computer that runs your AI app: `node -v`. Get it from <https://nodejs.org>.
- [ ] This computer can reach the router (same LAN or VPN): `ping 192.168.88.1`.
- [ ] You can open the router's terminal (WinBox > *New Terminal*, or SSH) to run a few commands once.

## Step 1. Turn on HTTPS on the router

The REST API uses the router's HTTPS web service (`www-ssl`). It needs a certificate, and RouterOS has none by default. In the router terminal (replace `192.168.88.1` with the router's own address):

```routeros
/certificate/add name=rest-ca common-name=rest-ca key-usage=key-cert-sign,crl-sign days-valid=3650
/certificate/sign rest-ca
:delay 3s
/certificate/add name=rest-https common-name=192.168.88.1 subject-alt-name=IP:192.168.88.1 days-valid=365
/certificate/sign rest-https ca=rest-ca
:delay 3s
/certificate/export-certificate rest-ca file-name=rest-ca
/ip/service/set www-ssl certificate=rest-https disabled=no
```

Then download `rest-ca.crt` from the router (WinBox: *Files*, drag it to your computer; or `scp admin@192.168.88.1:rest-ca.crt .`). Keep it somewhere stable, for example `~/mikrotik/rest-ca.crt`. You will tell the MCP to trust it, so the connection is checked and not just encrypted.

The certificate above lasts one year. Make a new one before it expires.

## Step 2. Make a read-only user for the MCP

Do **not** give the AI your `admin` account. Make a user that can only read:

```routeros
/user/group/add name=mcp-read policy=read,api,rest-api
/user/add name=mcp group=mcp-read password="a-long-random-password"
```

The group needs **both** `api` and `rest-api`. It must **not** have `write`, `sensitive`, `reboot` or `policy`.

Limit who can use it (replace with the address of the computer running the AI app, or your LAN):

```routeros
/ip/service/set www-ssl available-from=192.168.88.0/24
/user/set mcp address=192.168.88.0/24
```

Keep the router's web service **off the internet**. If you manage a remote router, reach it through a VPN (for example WireGuard), not by opening port 443 to the world.

## Step 3. Test the connection

On your computer:

```bash
# macOS / Linux
MIKROTIK_HOST=192.168.88.1 MIKROTIK_USER=mcp MIKROTIK_PASSWORD='a-long-random-password' \
MIKROTIK_CA_CERT=$HOME/mikrotik/rest-ca.crt \
npx -y @mcpserversir/mikrotik-mcp --check
```

```powershell
# Windows PowerShell
$env:MIKROTIK_HOST="192.168.88.1"; $env:MIKROTIK_USER="mcp"; $env:MIKROTIK_PASSWORD="a-long-random-password"
$env:MIKROTIK_CA_CERT="C:\mikrotik\rest-ca.crt"
npx -y @mcpserversir/mikrotik-mcp --check
```

A good result looks like this:

```
OK    Settings read: https://192.168.88.1:443, user "mcp"
OK    Connected and logged in. Router: hAP ax3, RouterOS 7.15, uptime 3d4h
OK    Can read interfaces
OK    Can read IP addresses
...
Everything works.
```

If a line says `FAIL`, it tells you what to fix. See [If something goes wrong](#if-something-goes-wrong). **Do not go on to step 4 until the check passes.**

## Step 4. Add it to your AI app

The settings are environment variables in the app's MCP configuration. The password stays on your computer.

**Claude Desktop** — open *Settings > Developer > Edit Config* (file `claude_desktop_config.json`) and add:

```json
{
  "mcpServers": {
    "mikrotik": {
      "command": "npx",
      "args": ["-y", "@mcpserversir/mikrotik-mcp"],
      "env": {
        "MIKROTIK_HOST": "192.168.88.1",
        "MIKROTIK_USER": "mcp",
        "MIKROTIK_PASSWORD": "a-long-random-password",
        "MIKROTIK_CA_CERT": "/Users/you/mikrotik/rest-ca.crt"
      }
    }
  }
}
```

Restart Claude Desktop completely (quit it, not just close the window).

**Claude Code:**

```bash
claude mcp add mikrotik \
  -e MIKROTIK_HOST=192.168.88.1 -e MIKROTIK_USER=mcp \
  -e MIKROTIK_PASSWORD='a-long-random-password' \
  -e MIKROTIK_CA_CERT=$HOME/mikrotik/rest-ca.crt \
  -- npx -y @mcpserversir/mikrotik-mcp
```

**Cursor** and other apps use the same `command` / `args` / `env` block in their MCP settings.

Then ask: *"Use the mikrotik tool to show the router status."*

## Settings

| Variable | Needed | Meaning |
|---|---|---|
| `MIKROTIK_HOST` | yes | Router address, e.g. `192.168.88.1` (or `192.168.88.1:8443`) |
| `MIKROTIK_USER` | yes | The read-only user from step 2 |
| `MIKROTIK_PASSWORD` | yes | Its password |
| `MIKROTIK_CA_CERT` | recommended | Path of `rest-ca.crt`, so the router's certificate is verified |
| `MIKROTIK_PORT` | no | Default `443` (`80` for http) |
| `MIKROTIK_PROTOCOL` | no | `https` (default) or `http`. Plain HTTP sends the password unencrypted: only on a network you fully trust |
| `MIKROTIK_INSECURE_TLS` | no | `true` skips certificate checking. For a quick test only |
| `MIKROTIK_TIMEOUT_MS` | no | Default `15000` |

## If something goes wrong

First run the check (step 3). It says what is wrong in plain words. The table lists the common problems.

| What you see | Likely cause | What to check |
|---|---|---|
| `Missing environment variable…` | A setting is not given | In the app's config, the `env` block must hold `MIKROTIK_HOST`, `MIKROTIK_USER`, `MIKROTIK_PASSWORD`. |
| `Connection refused` | `www-ssl` is off, or another port | Router terminal: `/ip/service/print`. `www-ssl` must not be marked `X`. Note its port and set `MIKROTIK_PORT` if it is not 443. |
| `No answer … in time` / timeout | No route, a firewall drops it, or `available-from` blocks you | `ping` the router. Look at `/ip/firewall/filter` for a rule dropping port 443. Check `/ip/service print` column *available-from* includes your computer's address. |
| `cannot be reached … no route` | Wrong network | You are not on the router's LAN or VPN. |
| `The router closed the connection at once` | `available-from` does not include you, or http/https mix-up | `/ip/service/print detail where name=www-ssl`. Check `MIKROTIK_PORT` and `MIKROTIK_PROTOCOL`. |
| `TLS handshake failed` | `www-ssl` has no certificate, or the port is not an HTTPS port | `/ip/service/print detail where name=www-ssl` must show `certificate=rest-https` (not `none`). Redo step 1. |
| `certificate is not trusted` | Self-signed certificate | Set `MIKROTIK_CA_CERT` to the path of `rest-ca.crt` (step 1). For a test only: `MIKROTIK_INSECURE_TLS=true`. |
| `certificate was issued for a different name` | `MIKROTIK_HOST` is not what the certificate names | Use the same IP or name you gave as `common-name` / `subject-alt-name` in step 1. |
| `certificate has expired` | The 1-year certificate ran out | Create a new `rest-https` certificate (step 1) and assign it to `www-ssl`. |
| `401 Unauthorized` | Wrong user or password, group lacks `rest-api`, or the user's `address=` excludes your computer | `/user/print detail`, `/user/group/print`. The group needs `read,api,rest-api`. Check the user's `address`. Log in with the same user in WebFig to test the password. |
| `group has rest-api but not api` | Group has no `api` policy | `/user/group/set mcp-read policy=read,api,rest-api` |
| `lacks a policy this command needs` | Group is missing `read` | `/user/group/print`: the group needs `read`. |
| `403 Forbidden` | REST over HTTPS is off | `/ip/service/webserver/print` and check `rest-secure=yes`. |
| `This router does not have that menu` | Older RouterOS or no such package | `/system/package/print`. Wi-Fi tools need the `wifi` or `wireless` package. |
| `RouterOS … older than 7.1` | No REST API in this version | Update RouterOS (*System > Packages*, check for updates). |
| `The router closed the session` | A command ran 60 s, or another request of the same user was slow | Wait and retry. Don't use the same user for other tools at the same time. |
| `This computer blocked the connection` | A local firewall, VPN client or (macOS) Local Network permission | macOS: *System Settings > Privacy & Security > Local Network*, allow your terminal or AI app. Check antivirus and VPN. |
| Tools don't show up in the app | App not restarted, or JSON error in the config | Quit the app completely and open again. Validate the config JSON. Look at the app's MCP log. |
| `npx: command not found` / old Node | Node.js missing or old | `node -v` must show 20 or higher. In GUI apps (Claude Desktop) the app may not see your shell's PATH: use the full path of `npx` as `command`. |
| A change you made on the router has no effect | RouterOS caches a login for 10 minutes | Group or password changes apply within 10 minutes (or at the next login). |

### Checking by hand (without the MCP)

If the check fails and you want to know whether the problem is the router or this tool, try the REST API with `curl`:

```bash
curl --cacert ~/mikrotik/rest-ca.crt -u mcp https://192.168.88.1/rest/system/resource
```

If curl also fails, the problem is on the router or the network (steps 1–2). If curl works but the MCP does not, check the environment variables and open an issue.

### Look at the router's own log

On the router: `/log/print where topics~"account"` shows each REST login (`user mcp logged in from … via rest-api`) and failed logins. `/user/active/print` shows who is logged in.

### Report a problem

Open an issue at <https://github.com/mcpserversir/Mikrotik-MCP/issues> with the output of `--check` and your RouterOS version. **Remove the password** from anything you paste.

## Safety

- The MCP only sends read requests (GET) to your router.
- Use a dedicated read-only user (step 2). The AI never needs `admin`.
- Never put the web service on the public internet.
- Log lines and firewall comments can contain names and addresses of your network: they are shown to the AI app you use. Think about that before using a cloud AI with a sensitive network.
- Prefer `MIKROTIK_CA_CERT` over `MIKROTIK_INSECURE_TLS`.
- Do not put the password in a file you commit to git.

## Development

```bash
git clone https://github.com/mcpserversir/Mikrotik-MCP.git
cd Mikrotik-MCP
npm ci && npm run build && npm test
```

## License

MIT. Not affiliated with MikroTik. MikroTik and RouterOS are trademarks of MikroTikls SIA.
