import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.js";

async function nameAfterStart(name) {
  const response = await worker.fetch(
    new Request(`https://crt.owasp.org/start?name=${encodeURIComponent(name)}`),
    { GITHUB_CLIENT_ID: "test-client" }
  );
  assert.equal(response.status, 302);

  const state = new URL(response.headers.get("Location")).searchParams.get("state");
  return JSON.parse(decodeURIComponent(escape(atob(state)))).name;
}

test("names keep the letters of every language", async () => {
  for (const name of ["Görkem Hayan", "Şule Çağrı Işık", "Łukasz Żółć", "Анна-Мария", "राहुल शर्मा", "王伟"]) {
    assert.equal(await nameAfterStart(name), name);
  }
});

test("a decomposed letter becomes one character", async () => {
  assert.equal(await nameAfterStart("Go\u0308rkem"), "Görkem");
});

test("symbols, digits and control characters are removed from names", async () => {
  assert.equal(await nameAfterStart("Ann<script>1;\u202E  Lee\u0000"), "Annscript Lee");
});

test("long names are cut to 30 characters and never inside a character", async () => {
  assert.equal(await nameAfterStart("𠮷".repeat(31)), "𠮷".repeat(30));
});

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
