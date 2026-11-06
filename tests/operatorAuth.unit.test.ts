import { describe, expect, it } from "vitest";
import { isLoopbackHost, resolveOperatorApiToken } from "../src/operatorAuth.ts";

describe("operatorAuth", () => {
  it("detects loopback hosts", () => {
    expect(isLoopbackHost("127.0.0.1")).toBe(true);
    expect(isLoopbackHost("localhost")).toBe(true);
    expect(isLoopbackHost("0.0.0.0")).toBe(false);
  });

  it("prefers OPERATOR_API_TOKEN over OPERATOR_TOKEN", () => {
    const prevApi = process.env.OPERATOR_API_TOKEN;
    const prevTok = process.env.OPERATOR_TOKEN;
    process.env.OPERATOR_API_TOKEN = "api";
    process.env.OPERATOR_TOKEN = "legacy";
    expect(resolveOperatorApiToken()).toBe("api");
    process.env.OPERATOR_API_TOKEN = prevApi;
    process.env.OPERATOR_TOKEN = prevTok;
  });
});
