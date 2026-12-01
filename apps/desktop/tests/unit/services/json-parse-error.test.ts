import { describe, expect, it } from "vitest";
import {
  describeJsonFailure,
  describeJsonSyntaxError,
} from "../../../src/main/services/json-parse-error";

describe("JSON parse error descriptions", () => {
  it("keeps an engine-reported offset and drops the source excerpt", () => {
    const cause = new SyntaxError(
      'Expected \',\' or \']\' after array element in JSON at position 17 (line 1 column 18)',
    );
    expect(describeJsonSyntaxError(cause)).toBe("at byte 17 (line 1, column 18)");
  });

  it("classifies excerpt-only engine messages without echoing them", () => {
    const cause = new SyntaxError(
      'Unexpected token \'S\', ..."tags":SUPERSECRET_AT_"... is not valid JSON',
    );
    const description = describeJsonSyntaxError(cause);
    expect(description).toBe("unexpected token");
    expect(description).not.toContain("SUPERSECRET");
  });

  it("describes end-of-input and non-JSON failures", () => {
    expect(describeJsonSyntaxError(new SyntaxError("Unexpected end of JSON input"))).toBe(
      "unexpected end of input",
    );
    expect(describeJsonSyntaxError(new Error("boom"))).toBe("syntax error");
    expect(describeJsonFailure(new SyntaxError("Unexpected end of JSON input"))).toBe(
      "invalid JSON: unexpected end of input",
    );
    expect(describeJsonFailure(new Error("EACCES: permission denied"))).toBe(
      "EACCES: permission denied",
    );
  });
});
