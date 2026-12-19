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
