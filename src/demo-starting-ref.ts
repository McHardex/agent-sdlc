/**
 * Prove Cloud Agents starting ref: env, GitHub default branch, else main.
 * Run: npx tsx src/demo-starting-ref.ts
 */
import { resolveStartingRef } from "./cloudAgentsCoder.ts";

const repo = "https://github.com/acme/widgets";
const originalFetch = globalThis.fetch;

async function main() {
  const results: Array<{ name: string; got: string; want: string }> = [];

  process.env.CODER_STARTING_REF = "release";
  results.push({
    name: "env override",
    got: await resolveStartingRef(repo),
    want: "release",
  });

  delete process.env.CODER_STARTING_REF;
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ default_branch: "develop" }), {
      status: 200,
    });
  results.push({
    name: "github default branch",
    got: await resolveStartingRef(repo),
    want: "develop",
  });

  globalThis.fetch = async () => new Response("missing", { status: 404 });
  results.push({
    name: "api miss falls back to main",
    got: await resolveStartingRef(repo),
    want: "main",
  });

  globalThis.fetch = async () => {
    throw new Error("offline");
  };
  results.push({
    name: "network error falls back to main",
    got: await resolveStartingRef(repo),
    want: "main",
  });

  globalThis.fetch = async () =>
    new Response(JSON.stringify({}), { status: 200 });
  results.push({
    name: "empty payload falls back to main",
    got: await resolveStartingRef(repo),
    want: "main",
  });

  globalThis.fetch = originalFetch;
  delete process.env.CODER_STARTING_REF;

  let failed = 0;
  for (const row of results) {
    const ok = row.got === row.want;
    if (!ok) failed += 1;
    console.log(
      `${ok ? "PASS" : "FAIL"} ${row.name}: got=${row.got} want=${row.want}`,
    );
  }
  console.log(failed === 0 ? "all passed" : `${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

await main();
