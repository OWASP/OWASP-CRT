import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.js";

test("OAuth errors are HTML-escaped but preserved in the script payload", async () => {
  const originalFetch = globalThis.fetch;

  const originalMessage =
    "OAuth error: user's account <foo> & bar </script>";

  const csrfToken = "test-csrf-token";
  const state = btoa(
    unescape(
      encodeURIComponent(
        JSON.stringify({ csrf: csrfToken, name: null })
      )
    )
  );

  globalThis.fetch = async () => {
    throw new Error(originalMessage);
  };

  try {
    const request = new Request(
      `https://crt.owasp.org/?code=test-code&state=${encodeURIComponent(state)}`,
      {
        headers: {
          Cookie: `__Host-owasp_oauth_csrf=${csrfToken}`,
        },
      }
    );

    const response = await worker.fetch(request, {
      GITHUB_CLIENT_ID: "test-client",
      GITHUB_CLIENT_SECRET: "test-secret",
    });

    assert.equal(response.status, 200);

    const html = await response.text();

    // HTML must contain the escaped error message.
    assert.ok(
      html.includes(
        "OAuth error: user&#39;s account &lt;foo&gt; &amp; bar &lt;/script&gt;"
      )
    );

    // JavaScript must serialize the original, unescaped message.
    assert.ok(
      html.includes(
        String.raw`const errMsg = "OAuth error: user's account \u003cfoo> & bar \u003c/script>";`
      )
    );

    // Both delivery mechanisms must use the same original message.
    assert.ok(
      html.includes(
        "window.opener.postMessage({ status: 'error', message: errMsg }, targetOrigin)"
      )
    );

    assert.ok(
      html.includes(
        "encodeURIComponent(errMsg)"
      )
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

const certificateNames = [
  ["Vietnamese", "Trang Thanh Tú", "Trang Thanh Tu"],
  ["decomposed", "Trang Thanh Tu\u0301", "Trang Thanh Tu"],
  ["stroke and tones", "Đặng Đình", "Dang Dinh"],
  ["lowercase stroke", "đỗ", "do"],
  ["Latin accents", "José García", "Jose Garcia"],
  ["ASCII", "Trang Thanh Tu", "Trang Thanh Tu"],
  ["spaces and hyphen", "  Anne-Marie   Lee ", "Anne-Marie Lee"],
  ["length cap", "A".repeat(32), "A".repeat(30)],
  ["punctuation", "A.!B1", "AB"],
  ["invalid", "123", null],
  ["too short", "A", null],
];

for (const [label, input, expected] of certificateNames) {
  test(`Certificate name: ${label}`, async () => {
    const url = new URL("https://example.invalid/start");
    url.searchParams.set("name", input);
    const res = await worker.fetch(new Request(url), {
      GITHUB_CLIENT_ID: "local-test",
    });
    if (expected === null) {
      assert.equal(res.status, 400);
      return;
    }
    assert.equal(res.status, 302);
    const state = new URL(res.headers.get("location")).searchParams.get("state");
    const payload = JSON.parse(Buffer.from(state, "base64").toString("utf8"));
    assert.equal(payload.name, expected);
  });
}
