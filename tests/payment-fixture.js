import { createHmac, randomUUID } from "node:crypto";

// Test-only provider. Exercise the same order creation and capture checks as the store.
export function paymentFixture() {
  const keySecret = randomUUID();
  const captures = new Map();
  const payment = {
    keyId: "fixture",
    keySecret,
    provider: {
      orders: {
        async create({ amount, currency }) {
          const id = "order_" + randomUUID();
          captures.set(id, {
            id: "pay_" + randomUUID(),
            order_id: id,
            amount,
            currency,
            method: "card",
            status: "captured",
          });
          return { id, amount, currency };
        },
      },
      payments: {
        async fetch(id) {
          return [...captures.values()].find((p) => p.id === id);
        },
      },
    },
  };
  function proof(orderId) {
    const { id } = captures.get(orderId);
    const signature = createHmac("sha256", keySecret)
      .update(orderId + "|" + id)
      .digest("hex");
    return {
      razorpayOrderId: orderId,
      razorpayPaymentId: id,
      razorpaySignature: signature,
    };
  }
  async function attach(page) {
    await page.exposeFunction("fixtureCapture", proof);
    await page.addInitScript(() => {
      window.Razorpay = class {
        constructor(options) {
          this.options = options;
        }
        async open() {
          const data = await window.fixtureCapture(this.options.order_id);
          this.options.handler({
            razorpay_payment_id: data.razorpayPaymentId,
            razorpay_signature: data.razorpaySignature,
          });
        }
      };
    });
  }
  return { payment, proof, attach };
}
