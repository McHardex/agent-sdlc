import "dotenv/config";

async function main() {
  const key = process.env.CLOUD_AGENT_CODER_API_KEY?.trim();
  if (!key) throw new Error("no CLOUD_AGENT_CODER_API_KEY");
  const auth = `Basic ${Buffer.from(`${key}:`).toString("base64")}`;
  for (const path of ["/v1/me", "/auth/me", "/v0/me", "/teams/members"]) {
    const res = await fetch(`https://api.cursor.com${path}`, {
      headers: { Authorization: auth, Accept: "application/json" },
    });
    const text = await res.text();
    console.log(`\n=== ${path} ${res.status} ===`);
    console.log(text.slice(0, 800));
  }
}
main();
