import { describe, expect, it } from "vitest";
import type { ExecutionContext } from "@nestjs/common";
import { JsonBodyGuard } from "../json-body.guard";

function context(contentType: string | undefined): ExecutionContext {
  const req = {
    headers: contentType ? { "content-type": contentType, "transfer-encoding": "chunked" } : {},
    is(type: string) {
      return contentType?.split(";")[0].trim() === type ? type : false;
    },
  };
  return { switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext;
}

describe("JsonBodyGuard", () => {
  it("allows JSON requests", () => {
    expect(new JsonBodyGuard().canActivate(context("application/json; charset=utf-8"))).toBe(true);
  });

  it.each(["application/x-www-form-urlencoded", "multipart/form-data; boundary=x", "text/plain", undefined])(
    "rejects %s, which a cross-site form could send",
    (type) => {
      expect(() => new JsonBodyGuard().canActivate(context(type))).toThrow(/JSON/);
    },
  );
});
