const apiVersion = "2026-01-01";
const endpoints = {
  sandbox: "https://sandbox.cashfree.com/pg",
  production: "https://api.cashfree.com/pg",
};

export function cashfreeProvider(payment, fetcher = fetch) {
  const baseUrl = endpoints[payment.environment];
  if (!baseUrl) throw Error("Invalid Cashfree environment.");

  async function request(path, { method = "GET", body, idempotencyKey } = {}) {
    const headers = {
      accept: "application/json",
      "content-type": "application/json",
      "x-api-version": apiVersion,
      "x-client-id": payment.appId,
      "x-client-secret": payment.secretKey,
    };
    if (idempotencyKey) headers["x-idempotency-key"] = idempotencyKey;
    const response = await fetcher(baseUrl + path, {
      method,
      headers,
      signal: AbortSignal.timeout(12000),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok) throw Error("Cashfree API request failed.");
    return response.json();
  }

  return {
    orders: {
      create: (body, idempotencyKey) =>
        request("/orders", { method: "POST", body, idempotencyKey }),
      fetch: (orderId) => request("/orders/" + encodeURIComponent(orderId)),
      fetchPayments: (orderId) =>
        request("/orders/" + encodeURIComponent(orderId) + "/payments"),
    },
  };
}
