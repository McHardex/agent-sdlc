# Production host — Oracle Always Free (UC1)

**Why not Vercel / Netlify / Firebase:** those go idle or are request-scoped. We need a process that is **on 24/7** so GitHub (and later Jira/Slack) webhooks always reach us.

**Why Oracle:** Always Free Ampere VM is a real always-on Linux box with disk for `.data/`. No charge if you stay on Always Free shapes.

This guide runs the **same app** as local (`npx tsx src/index.ts`), on a cloud VM you do not shut down.

## 0. What you will have when done

- Public HTTPS URL, e.g. `https://agent.sinmisola.nl` (or a Cloudflare tunnel hostname)
- App + operator UI on that URL
- Inngest Cloud driving jobs (no `inngest-cli dev` on the server)
- GitHub webhook → `https://<host>/api/github/webhook`

## 1. Create the free VM (you do this in the browser)

1. Sign up: [https://www.oracle.com/cloud/free/](https://www.oracle.com/cloud/free/) (card verify is normal; Always Free should stay $0 if you only use free shapes).
2. In OCI Console → **Compute → Instances → Create instance**.
3. Shape: **VM.Standard.A1.Flex** (Ampere), Always Free eligible — e.g. **1 OCPU / 6 GB RAM** (or smaller).
4. Image: **Ubuntu 22.04** or **24.04** (aarch64).
5. Networking: assign a public IP. Note SSH key — download/save the private key.
6. If create fails with “out of capacity”, try another **home region** or retry later (common on free Ampere).

SSH from your laptop:

```bash
ssh -i /path/to/ssh-key.pem ubuntu@<PUBLIC_IP>
```

(User may be `ubuntu` or `opc` depending on image.)

## 2. Install Node + app on the VM

```bash
sudo apt-get update
sudo apt-get install -y git curl ca-certificates

# Node 22 (NodeSource) — ARM works on Ampere
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs

sudo mkdir -p /opt/agent-sdlc
sudo chown "$USER":"$USER" /opt/agent-sdlc
cd /opt/agent-sdlc
git clone <YOUR_REPO_URL> .
npm install

cp .env.example .env
nano .env   # see section 3
mkdir -p .data
```

Use a **deploy key** or HTTPS token if the repo is private.

## 3. Production `.env` (on the VM)

Copy the same secrets you use locally, with these differences:

| Var | Production |
|---|---|
| `INNGEST_DEV` | **Unset / remove** (do not use local Dev mode) |
| `INNGEST_EVENT_KEY` | From [Inngest Cloud](https://app.inngest.com) → your app → Keys |
| `INNGEST_SIGNING_KEY` | Same place (signing key for `/api/inngest`) |
| `PORT` | `3000` (Caddy/tunnel fronts it) |
| `CURSOR_API_KEY`, `JEV_API_KEY`, GitHub, Telegram, `GITHUB_WEBHOOK_SECRET` | Same as local |

Create an Inngest Cloud app named like `agent-sdlc-control-plane` (must match [src/client.ts](../src/client.ts) id), add the sync URL later: `https://<host>/api/inngest`.

## 4. systemd (survive reboot)

Copy the unit from the repo:

```bash
sudo cp /opt/agent-sdlc/deploy/agent-sdlc.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now agent-sdlc
sudo systemctl status agent-sdlc
journalctl -u agent-sdlc -f
```

Edit `WorkingDirectory` / `User` in the unit if your paths differ.

## 5. HTTPS — pick one (both free)

### A. Cloudflare named tunnel (recommended)

Runs **on the VM** (not your laptop). Stable hostname; no open 80/443 required.

1. Cloudflare Zero Trust → Networks → Tunnels → Create.
2. Install `cloudflared` on the VM (follow Cloudflare’s Linux ARM instructions).
3. Route `https://agent.YOURDOMAIN` (or a tunnel hostname) → `http://127.0.0.1:3000`.
4. Enable the tunnel as a service so it survives reboot.

### B. Caddy + public IP

1. Point DNS `A` record at the VM public IP.
2. OCI **Security List / NSG**: allow TCP **80** and **443** inbound.
3. Install Caddy; reverse-proxy to `localhost:3000` with automatic HTTPS.

## 6. Wire Inngest + GitHub

1. Inngest Cloud → Apps → sync / put URL `https://<host>/api/inngest`.
2. GitHub repo → Webhooks → Payload URL `https://<host>/api/github/webhook` (same secret as `GITHUB_WEBHOOK_SECRET`).
3. Open `https://<host>/` → operator UI → Start.
4. Label a test issue `agent` → confirm Recent Deliveries **200** and a job runs.

## 7. Updates

```bash
cd /opt/agent-sdlc
git pull
npm install
sudo systemctl restart agent-sdlc
```

## Cost / safety notes

- Stay on **Always Free** shapes and boot volumes; watch the OCI billing page once after signup.
- Do not commit `.env`. Restrict SSH to your IP if you can.
- Laptop + `trycloudflare.com` remains **dev only** — URL changes every run.

## When this is done

UC1 “stable host” is done. Next (separate): Slack OAuth notify, Jira Automation push intake — both need this URL.
