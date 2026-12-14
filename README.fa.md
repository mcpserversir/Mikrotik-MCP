<div dir="rtl">

# MikroTik MCP (میکروتیک)

فارسی · [English](README.md)

یک سرور [MCP](https://modelcontextprotocol.io) **فقط‌خواندنی** برای **MikroTik RouterOS 7**. با آن، یک برنامهٔ هوش مصنوعی (Claude Desktop، Claude Code، Cursor و …) می‌تواند روتر شما را ببیند: وضعیت، اینترفیس‌ها، آدرس‌های IP، DHCP، قوانین فایروال، کلاینت‌های وای‌فای و لاگ‌ها.

- **روی کامپیوتر خودتان اجرا می‌شود.** برنامهٔ هوش مصنوعی آن را اجرا می‌کند و از داخل شبکهٔ خودتان با روتر حرف می‌زند. رمز روتر هیچ‌وقت به سرور ما نمی‌رسد.
- **هیچ چیز را تغییر نمی‌دهد.** همهٔ ابزارها فقط می‌خوانند. ابزاری برای ویرایش فایروال، ریبوت یا خاموش‌کردن اینترفیس وجود ندارد.
- ساختهٔ [MCPServers](https://mcpservers.ir).

## ابزارها

| ابزار | چه چیزی نشان می‌دهد |
|---|---|
| `mikrotik_system_resource` | نام، مدل، نسخهٔ RouterOS، آپ‌تایم، بار CPU، حافظهٔ آزاد (اولین تماس خوب) |
| `mikrotik_interfaces` | اینترفیس‌ها، وضعیت لینک، MAC، MTU، شمارندهٔ ترافیک |
| `mikrotik_ip_addresses` | آدرس‌های IP روی اینترفیس‌ها |
| `mikrotik_ip_routes` | جدول مسیریابی |
| `mikrotik_dhcp_leases` | دستگاه‌هایی که از DHCP روتر آدرس گرفته‌اند |
| `mikrotik_arp_table` | هر MAC الان کدام IP را دارد |
| `mikrotik_firewall_rules` | قوانین filter / nat / mangle / raw همراه شمارندهٔ بسته‌ها |
| `mikrotik_wireless_clients` | دستگاه‌های وصل به وای‌فای با قدرت سیگنال و سرعت |
| `mikrotik_logs` | تازه‌ترین خط‌های لاگ، در صورت نیاز فقط یک موضوع (`error`، `dhcp` و …) |

نمونه سؤال: «الان چه دستگاه‌هایی وصل‌اند؟»، «روتر سالم است؟»، «چرا فایروال پورت ۲۲ را می‌بندد؟»، «خطاهای لاگ را نشان بده.»

## پیش از شروع (فهرست بررسی)

- [ ] روتر **RouterOS نسخهٔ ۷٫۱ یا بالاتر** دارد (نسخه‌های قدیمی مثل 6.x REST API ندارند). در WinBox: *System > Resources*.
- [ ] روی کامپیوتری که برنامهٔ هوش مصنوعی را اجرا می‌کند **Node.js نسخهٔ ۲۰ یا بالاتر** نصب است: `node -v`. از <https://nodejs.org> بگیرید.
- [ ] این کامپیوتر به روتر دسترسی دارد (هم‌شبکه یا با VPN): `ping 192.168.88.1`.
- [ ] می‌توانید ترمینال روتر را باز کنید (WinBox > *New Terminal* یا SSH) تا چند دستور را یک بار اجرا کنید.

## گام ۱. روشن‌کردن HTTPS روی روتر

REST API از سرویس وب HTTPS روتر (`www-ssl`) استفاده می‌کند. این سرویس گواهی (certificate) لازم دارد و RouterOS به‌طور پیش‌فرض ندارد. در ترمینال روتر (آدرس `192.168.88.1` را با آدرس روتر خودتان عوض کنید):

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

سپس فایل `rest-ca.crt` را از روتر بردارید (WinBox: بخش *Files* و کشیدن فایل روی کامپیوتر؛ یا `scp admin@192.168.88.1:rest-ca.crt .`). آن را جای ثابتی بگذارید، مثلاً `~/mikrotik/rest-ca.crt`. به MCP می‌گویید به آن اعتماد کند تا اتصال فقط رمزنگاری نشود، بلکه راستی‌آزمایی هم بشود.

گواهی بالا یک سال اعتبار دارد. پیش از پایان آن، گواهی تازه بسازید.

## گام ۲. ساخت کاربر فقط‌خواندنی برای MCP

حساب `admin` را **ندهید** به هوش مصنوعی. کاربری بسازید که فقط بخواند:

```routeros
/user/group/add name=mcp-read policy=read,api,rest-api
/user/add name=mcp group=mcp-read password="یک-رمز-بلند-و-تصادفی"
```

گروه باید **هم** `api` و **هم** `rest-api` داشته باشد. نباید `write`، `sensitive`، `reboot` یا `policy` داشته باشد.

محدود کنید چه کسی می‌تواند وصل شود (آدرس کامپیوتری که برنامهٔ هوش مصنوعی روی آن است، یا شبکهٔ LAN):

```routeros
/ip/service/set www-ssl available-from=192.168.88.0/24
/user/set mcp address=192.168.88.0/24
```

سرویس وب روتر را **روی اینترنت باز نگذارید**. برای روتر راه‌دور از VPN (مثلاً WireGuard) استفاده کنید، نه باز‌کردن پورت ۴۴۳ به دنیا.

## گام ۳. آزمایش اتصال

روی کامپیوتر خودتان:

```bash
# macOS / Linux
MIKROTIK_HOST=192.168.88.1 MIKROTIK_USER=mcp MIKROTIK_PASSWORD='یک-رمز-بلند' \
MIKROTIK_CA_CERT=$HOME/mikrotik/rest-ca.crt \
npx -y @mcpserversir/mikrotik-mcp --check
```

```powershell
# Windows PowerShell
$env:MIKROTIK_HOST="192.168.88.1"; $env:MIKROTIK_USER="mcp"; $env:MIKROTIK_PASSWORD="your-long-password"
$env:MIKROTIK_CA_CERT="C:\mikrotik\rest-ca.crt"
npx -y @mcpserversir/mikrotik-mcp --check
```

نتیجهٔ درست شبیه این است:

```
OK    Settings read: https://192.168.88.1:443, user "mcp"
OK    Connected and logged in. Router: hAP ax3, RouterOS 7.15, uptime 3d4h
OK    Can read interfaces
...
Everything works.
```

اگر خطی `FAIL` داشت، همان خط می‌گوید چه چیزی را درست کنید؛ به بخش [اگر مشکلی پیش آمد](#اگر-مشکلی-پیش-آمد) نگاه کنید. **تا وقتی بررسی موفق نشده، سراغ گام ۴ نروید.**

## گام ۴. افزودن به برنامهٔ هوش مصنوعی

تنظیمات، متغیرهای محیطی در پیکربندی MCP برنامه هستند. رمز روی کامپیوتر خودتان می‌ماند.

**Claude Desktop** — *Settings > Developer > Edit Config* (فایل `claude_desktop_config.json`) را باز کنید و اضافه کنید:

```json
{
  "mcpServers": {
    "mikrotik": {
      "command": "npx",
      "args": ["-y", "@mcpserversir/mikrotik-mcp"],
      "env": {
        "MIKROTIK_HOST": "192.168.88.1",
        "MIKROTIK_USER": "mcp",
        "MIKROTIK_PASSWORD": "your-long-password",
        "MIKROTIK_CA_CERT": "/Users/you/mikrotik/rest-ca.crt"
      }
    }
  }
}
```

Claude Desktop را کامل ببندید (Quit، نه فقط بستن پنجره) و دوباره باز کنید.

**Claude Code:**

```bash
claude mcp add mikrotik \
  -e MIKROTIK_HOST=192.168.88.1 -e MIKROTIK_USER=mcp \
  -e MIKROTIK_PASSWORD='your-long-password' \
  -e MIKROTIK_CA_CERT=$HOME/mikrotik/rest-ca.crt \
  -- npx -y @mcpserversir/mikrotik-mcp
```

**Cursor** و برنامه‌های دیگر همین بلوک `command` / `args` / `env` را در تنظیمات MCP خود می‌گیرند.

بعد بپرسید: «با ابزار mikrotik وضعیت روتر را نشان بده.»

## تنظیمات

| متغیر | لازم؟ | معنی |
|---|---|---|
| `MIKROTIK_HOST` | بله | آدرس روتر، مثلاً `192.168.88.1` (یا `192.168.88.1:8443`) |
| `MIKROTIK_USER` | بله | کاربر فقط‌خواندنی گام ۲ |
| `MIKROTIK_PASSWORD` | بله | رمز آن |
| `MIKROTIK_CA_CERT` | پیشنهادی | مسیر `rest-ca.crt` تا گواهی روتر راستی‌آزمایی شود |
| `MIKROTIK_PORT` | خیر | پیش‌فرض `443` (برای http: `80`) |
| `MIKROTIK_PROTOCOL` | خیر | `https` (پیش‌فرض) یا `http`. HTTP ساده رمز را بدون رمزنگاری می‌فرستد: فقط روی شبکه‌ای که کاملاً به آن اعتماد دارید |
| `MIKROTIK_INSECURE_TLS` | خیر | مقدار `true` بررسی گواهی را رد می‌کند. فقط برای آزمایش سریع |
| `MIKROTIK_TIMEOUT_MS` | خیر | پیش‌فرض `15000` |

## اگر مشکلی پیش آمد

اول بررسی (`--check`) گام ۳ را اجرا کنید؛ مشکل را ساده می‌گوید. جدول زیر مشکل‌های رایج را دارد.

| چه می‌بینید | علت محتمل | چه چیزی را بررسی کنید |
|---|---|---|
| `Missing environment variable…` | یک تنظیم داده نشده | در پیکربندی برنامه، بلوک `env` باید `MIKROTIK_HOST`، `MIKROTIK_USER` و `MIKROTIK_PASSWORD` داشته باشد. |
| `Connection refused` | `www-ssl` خاموش است یا پورت دیگری دارد | ترمینال روتر: `/ip/service/print`. جلوی `www-ssl` نباید `X` باشد. پورت آن را ببینید و اگر ۴۴۳ نیست `MIKROTIK_PORT` را بگذارید. |
| `No answer … in time` (پاسخ نمی‌آید) | مسیر نیست، فایروال می‌بندد یا `available-from` شما را رد می‌کند | روتر را `ping` کنید. در `/ip/firewall/filter` دنبال قانونی بگردید که پورت ۴۴۳ را drop می‌کند. ستون *available-from* در `/ip/service/print` باید آدرس کامپیوتر شما را شامل شود. |
| `cannot be reached … no route` | شبکهٔ اشتباه | در شبکهٔ روتر یا VPN نیستید. |
| `The router closed the connection at once` | `available-from` شما را شامل نمی‌شود، یا http/https قاطی شده | `/ip/service/print detail where name=www-ssl`. `MIKROTIK_PORT` و `MIKROTIK_PROTOCOL` را ببینید. |
| `TLS handshake failed` | `www-ssl` گواهی ندارد یا پورت HTTPS نیست | `/ip/service/print detail where name=www-ssl` باید `certificate=rest-https` نشان دهد (نه `none`). گام ۱ را دوباره انجام دهید. |
| `certificate is not trusted` | گواهی خودامضا | `MIKROTIK_CA_CERT` را روی مسیر `rest-ca.crt` بگذارید (گام ۱). فقط برای آزمایش: `MIKROTIK_INSECURE_TLS=true`. |
| `certificate was issued for a different name` | `MIKROTIK_HOST` با نام روی گواهی یکی نیست | همان IP یا نامی را بگذارید که در گام ۱ به‌عنوان `common-name` / `subject-alt-name` دادید. |
| `certificate has expired` | گواهی یک‌ساله تمام شده | گواهی `rest-https` تازه بسازید (گام ۱) و به `www-ssl` بدهید. |
| `401 Unauthorized` | کاربر یا رمز اشتباه، گروه `rest-api` ندارد، یا `address=` کاربر کامپیوتر شما را شامل نمی‌شود | `/user/print detail` و `/user/group/print`. گروه باید `read,api,rest-api` داشته باشد. `address` کاربر را ببینید. با همان کاربر در WebFig وارد شوید تا رمز را آزمایش کنید. |
| `group has rest-api but not api` | گروه policy به نام `api` ندارد | `/user/group/set mcp-read policy=read,api,rest-api` |
| `lacks a policy this command needs` | گروه `read` ندارد | `/user/group/print`: گروه باید `read` داشته باشد. |
| `403 Forbidden` | REST روی HTTPS خاموش است | `/ip/service/webserver/print` و `rest-secure=yes` را ببینید. |
| `This router does not have that menu` | RouterOS قدیمی‌تر یا بسته‌ای نصب نیست | `/system/package/print`. ابزار وای‌فای به بستهٔ `wifi` یا `wireless` نیاز دارد. |
| `RouterOS … older than 7.1` | این نسخه REST API ندارد | RouterOS را به‌روز کنید (*System > Packages*). |
| `The router closed the session` | فرمانی ۶۰ ثانیه طول کشید یا درخواست دیگری از همان کاربر کند بود | کمی صبر و دوباره تلاش کنید. همان کاربر را هم‌زمان برای ابزار دیگر استفاده نکنید. |
| `This computer blocked the connection` | فایروال محلی، VPN یا (در macOS) مجوز Local Network | macOS: *System Settings > Privacy & Security > Local Network* و اجازه به ترمینال یا برنامهٔ هوش مصنوعی. آنتی‌ویروس و VPN را ببینید. |
| ابزارها در برنامه دیده نمی‌شوند | برنامه دوباره اجرا نشده یا JSON پیکربندی خطا دارد | برنامه را کامل ببندید و باز کنید. JSON پیکربندی را بررسی کنید. لاگ MCP برنامه را ببینید. |
| `npx: command not found` / Node قدیمی | Node.js نصب نیست یا قدیمی است | `node -v` باید ۲۰ یا بالاتر باشد. برنامه‌های گرافیکی (مثل Claude Desktop) ممکن است PATH ترمینال شما را نبینند: مسیر کامل `npx` را در `command` بنویسید. |
| تغییری که روی روتر دادید اثر ندارد | RouterOS ورود را ۱۰ دقیقه نگه می‌دارد | تغییر گروه یا رمز تا ۱۰ دقیقه (یا ورود بعدی) اعمال می‌شود. |

### بررسی دستی (بدون MCP)

اگر بررسی ناموفق است و می‌خواهید بدانید مشکل از روتر است یا از این ابزار، REST API را با `curl` امتحان کنید:

```bash
curl --cacert ~/mikrotik/rest-ca.crt -u mcp https://192.168.88.1/rest/system/resource
```

اگر curl هم جواب نداد، مشکل از روتر یا شبکه است (گام‌های ۱ و ۲). اگر curl جواب داد ولی MCP نه، متغیرهای محیطی را بررسی کنید و یک issue باز کنید.

### لاگ خود روتر را ببینید

روی روتر: `/log/print where topics~"account"` هر ورود REST (`user mcp logged in from … via rest-api`) و ورودهای ناموفق را نشان می‌دهد. `/user/active/print` نشان می‌دهد چه کسی وارد شده است.

### گزارش مشکل

در <https://github.com/mcpserversir/Mikrotik-MCP/issues> یک issue با خروجی `--check` و نسخهٔ RouterOS باز کنید. **رمز را از هر چیزی که می‌چسبانید پاک کنید.**

## ایمنی

- MCP فقط درخواست‌های خواندن (GET) به روتر می‌فرستد.
- از کاربر فقط‌خواندنیِ مخصوص استفاده کنید (گام ۲). هوش مصنوعی هیچ‌وقت به `admin` نیاز ندارد.
- سرویس وب را هرگز روی اینترنت عمومی باز نکنید.
- خط‌های لاگ و توضیح قوانین فایروال ممکن است نام و آدرس‌های شبکهٔ شما را داشته باشند و به برنامهٔ هوش مصنوعی‌ای که استفاده می‌کنید نشان داده می‌شوند. برای شبکهٔ حساس، این را در نظر بگیرید.
- `MIKROTIK_CA_CERT` را به `MIKROTIK_INSECURE_TLS` ترجیح دهید.
- رمز را در فایلی که در git commit می‌کنید نگذارید.

## توسعه

```bash
git clone https://github.com/mcpserversir/Mikrotik-MCP.git
cd Mikrotik-MCP
npm ci && npm run build && npm test
```

## مجوز

MIT. وابسته به MikroTik نیست. MikroTik و RouterOS علامت تجاری MikroTikls SIA هستند.

</div>
