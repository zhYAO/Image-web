// Only emit status, public catalog names, or fixed transport error classes.
// Do not print request headers, server messages or user-provided endpoint URLs.
const expected = [
  "gpt-6.1-sol",
  "gpt-image-2.6-flare",
  "gpt-image-2.6-sunburst",
];
const key = process.env.OPENAI_API_KEY?.trim();
if (!key || /^replace_/i.test(key)) throw Error("API key unavailable");
try {
  const result = await fetch("https://api.openai.com/v1/models", {
    headers: { Authorization: "Bearer " + key },
    signal: AbortSignal.timeout(12000),
    redirect: "error",
  });
  const body = await result.json().catch(() => ({}));
  const allowed = new Set([
    "unsupported_country_region_territory",
    "invalid_api_key",
    "expired_secret_key",
    "insufficient_permissions",
    "insufficient_quota",
    "account_deactivated",
    "rate_limit_exceeded",
  ]);
  const models = Array.isArray(body.data)
    ? body.data.map((row) => row.id).filter((id) => typeof id === "string")
    : [];
  console.log(
    JSON.stringify({
      status: result.status,
      error: allowed.has(body.error?.code) ? body.error.code : undefined,
      count: models.length,
      expected: expected.filter((id) => models.includes(id)),
      image: models
        .filter((id) => /^gpt-image-[a-z\d.-]+$/.test(id))
        .slice(0, 12),
      text: models
        .filter((id) =>
          /^gpt-[56](?:\.\d+)?(?:-(?:mini|nano|pro|sol|astra))?$/.test(id),
        )
        .slice(0, 16),
    }),
  );
  if (!result.ok) process.exitCode = 2;
} catch (error) {
  const classes = [
    "ECONNRESET",
    "ECONNREFUSED",
    "ENOTFOUND",
    "EAI_AGAIN",
    "UND_ERR_CONNECT_TIMEOUT",
    "ETIMEDOUT",
    "ERR_TLS_CERT_ALTNAME_INVALID",
    "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  ];
  const code = error.cause?.code;
  console.log(
    JSON.stringify({
      status: 0,
      error: classes.includes(code)
        ? code
        : error.name === "TimeoutError"
          ? "timeout"
          : "transport_error",
    }),
  );
  process.exitCode = 3;
}
