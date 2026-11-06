# Production host checklist — Oracle + Cloudflare

One sitting. Do these in order. Target: `https://agent.sinmisola.nl`.

1. **VCN first** — OCI → Networking → Start VCN Wizard → Create VCN with Internet Connectivity (public subnet + internet gateway).
2. **VM** — Create Always Free instance on that **public** subnet; public IPv4 ON; SSH key saved; security list allows **TCP 22**.
3. **SSH** — `ssh -i ~/.ssh/<key> ubuntu@<PUBLIC_IP>`.
4. **App** — install Node 22; clone into `/opt/agent-sdlc`; `npm install`; production `.env` (no `INNGEST_DEV`; set `INNGEST_EVENT_KEY` + `INNGEST_SIGNING_KEY` from Inngest Cloud; include `GITHUB_TOKEN` for the GitHub Issues tracker, or `gh auth login` on the host); `mkdir -p .data`.
   - **Bind:** default `HOST=127.0.0.1` (loopback only). Cloudflare Tunnel hits `http://127.0.0.1:3000` — do not set `HOST=0.0.0.0` unless you mean to expose the port on the VM NIC.
   - **Operator auth:** set `OPERATOR_API_TOKEN` (or `OPERATOR_TOKEN`) before the tunnel is public. Clients send `Authorization: Bearer <token>` or `X-Operator-Token: <token>` on operator UI/API routes. `GET /api/operator/status` stays open for health checks. Without a token on a non-loopback bind, the app logs a loud warning at boot.
5. **systemd** — `sudo cp deploy/agent-sdlc.service /etc/systemd/system/` → `daemon-reload` → `enable --now agent-sdlc` → `curl -sS -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3000/` (expect `200`; add `-H "Authorization: Bearer $OPERATOR_API_TOKEN"` when the token is set).
6. **Cloudflare DNS** — Free plan; add `sinmisola.nl`; **copy existing records first**: 4× A (GitHub Pages, proxied), `www` CNAME (proxied), 5× MX Google (DNS only), TXT verification (DNS only).
7. **Nameservers** — at registrar (Squarespace): set Cloudflare NS; **DNSSEC off**; wait **1–2 h** until dashboard **Pending → Active**.
8. **Tunnel** — Zero Trust → Tunnels → create **`agent-sdlc`** → Cloudflared → **Debian/Ubuntu amd64** (not Windows) → run **all three** install commands in order on the VM.
9. **Hostname** — public hostname subdomain **`agent`**, domain **`sinmisola.nl`**, service **`http://127.0.0.1:3000`** (HTTP); Cloudflare creates the DNS record.
10. **Wire later** — Inngest sync + GitHub webhook → `https://agent.sinmisola.nl/api/...`; `git pull` + `systemctl restart agent-sdlc` for updates.
