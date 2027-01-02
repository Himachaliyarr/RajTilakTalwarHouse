import { randomUUID } from "node:crypto";

export function paymentFixture() {
  const secretKey = randomUUID();
  const records = new Map();
  const payment = {
    appId: "fixture_app_id",
    secretKey,
    environment: "sandbox",
    provider: {
      orders: {
        async create(request) {
          const order = {
            order_id: request.order_id,
            cf_order_id: "cf_" + randomUUID(),
            order_amount: request.order_amount,
            order_currency: request.order_currency,
            order_status: "PAID",
          };
          const transaction = {
            cf_payment_id: String(Math.floor(Math.random() * 1_000_000_000)),
            order_id: order.order_id,
            payment_amount: request.order_amount,
            payment_currency: request.order_currency,
            payment_group: "credit_card",
            payment_status: "SUCCESS",
            payment_time: new Date().toISOString(),
            payment_completion_time: new Date().toISOString(),
          };
          records.set(order.order_id, { order, payments: [transaction] });
          return {
            ...order,
            order_status: "ACTIVE",
            payment_session_id: "session_" + randomUUID(),
          };
        },
        async fetch(orderId) {
          return records.get(orderId)?.order;
        },
        async fetchPayments(orderId) {
          return records.get(orderId)?.payments ?? [];
        },
      },
    },
  };
  async function attach(page) {
    await page.addInitScript(() => {
      window.Cashfree = () => ({
        checkout: async () => ({
          paymentDetails: { paymentMessage: "Success" },
        }),
      });
    });
  }
  return { payment, records, attach };
}
