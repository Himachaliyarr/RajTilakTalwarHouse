import { api, el, set, open, money } from "./ui";

async function pay(data) {
  if (!window.Razorpay)
    await new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://checkout.razorpay.com/v1/checkout.js";
      script.onload = resolve;
      script.onerror = () =>
        reject(Error("Unable to load Razorpay. Please retry."));
      document.head.append(script);
    });
  const order = await api("payments/order", data);
  return new Promise((resolve, reject) => {
    new window.Razorpay({
      key: order.keyId,
      amount: order.amount,
      currency: "INR",
      order_id: order.orderId,
      name: "Raj Tilak Talwar House",
      prefill: { name: data.name, contact: data.phone },
      modal: { ondismiss: () => reject(Error("Payment cancelled.")) },
      handler: (r) =>
        resolve({
          razorpayOrderId: order.orderId,
          razorpayPaymentId: r.razorpay_payment_id,
          razorpaySignature: r.razorpay_signature,
        }),
    }).open();
  });
}
const modal = el("checkout-modal");
function step(name) {
  for (const s of ["details", "success"])
    el("checkout-step-" + s).hidden = s !== name;
  modal.scrollTop = 0;
}
const error = el("payment-error");
function fail(message) {
  error.hidden = false;
  error.textContent = message;
  modal.scrollTop = 0;
}
let pending;
function offerReceipt(order, delivery) {
  const button = el("success-download");
  const status = el("success-download-status");
  let pdf;
  async function download() {
    button.disabled = true;
    status.textContent = "Preparing your order details…";
    try {
      if (!pdf) {
        const { orderPdf } = await import("./order-pdf");
        pdf = await orderPdf(order, delivery);
      }
      const link = document.createElement("a");
      const url = URL.createObjectURL(pdf);
      link.href = url;
      link.download = order.id + ".pdf";
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      status.textContent = "If the download didn’t start, use the button above.";
    } catch {
      status.textContent = "Your order is confirmed. Please retry the PDF download.";
    } finally {
      button.disabled = false;
    }
  }
  button.onclick = download;
  void download();
}

export async function checkout(cart, clear) {
  if (!cart.length) return;
  const advanceAmount = 180;
  const total = cart.reduce((sum, p) => sum + p.qty * p.price, 0);
  const items = cart.map(({ id, qty }) => ({ id, qty }));
  const submit = el("checkout-pay-btn");
  let mode = "full",
    data;
  step("details");
  error.hidden = el("checkout-form-error").hidden = true;
  set(
    "checkout-order-summary",
    cart.reduce((s, i) => s + i.qty, 0) +
      " piece(s) · Order Total " +
      money(total),
  );
  set("checkout-full-amount", money(total));
  const advancePaid = Math.min(total, advanceAmount);
  const fullAdvanceOnly = total <= advanceAmount;
  modal.querySelector('[data-mode="advance"]').hidden = fullAdvanceOnly;
  set(
    "checkout-advance-title",
    fullAdvanceOnly ? "Pay in Full Online" : "₹180 Advance + Cash on Delivery",
  );
  set("checkout-advance-amount", money(advancePaid) + " Now");
  set(
    "checkout-advance-description",
    fullAdvanceOnly
      ? "Order total is at or below ₹180, so pay the actual total online."
      : "Pay ₹180 advance online via Razorpay to confirm your order. Pay remaining ",
  );
  el("checkout-cod-balance").hidden = fullAdvanceOnly;
  el("checkout-advance-suffix").hidden = fullAdvanceOnly;
  set("checkout-cod-balance", money(total - advancePaid));
  function update() {
    if (submit.disabled) return;
    const amount = money(
      mode === "full" ? total : advancePaid,
    );
    submit.textContent = pending
      ? "Retry order confirmation"
      : "Pay " + amount + " via Razorpay";
  }
  for (const input of modal.querySelectorAll("input[type=radio]")) {
    input.checked = input.value === mode;
    input.onchange = () => {
      mode = input.value;
      update();
    };
  }
  submit.disabled = true;
  submit.textContent = "Checking payment availability…";
  open("checkout-modal");
  try {
    const health = await api("health");
    if (health.checkout !== "live") {
      submit.textContent = "Payment unavailable";
      return fail(
        "Online checkout is temporarily unavailable. Please try again later.",
      );
    }
  } catch {
    submit.textContent = "Payment unavailable";
    return fail("Checkout unavailable. Reopen checkout to retry.");
  }
  submit.disabled = false;
  update();
  async function confirm() {
    if (modal.dataset.busy) return;
    modal.dataset.busy = "true";
    error.hidden = true;
    try {
      if (!pending) pending = { ...data, ...(await pay(data)) };
      const order = await api("orders", pending);
      const { name, phone, address, pincode } = pending;
      pending = null;
      clear();
      set("success-order-id", order.id);
      set("success-payment-id", order.paymentId);
      set(
        "success-mode",
        order.paymentMode === "full" ? "Complete Online" : "Advance + COD",
      );
      set("success-paid-now", money(order.paidNow));
      set("success-cod-due", money(order.codDue));
      modal
        .querySelectorAll("input:not([type=radio])")
        .forEach((n) => (n.value = ""));
      step("success");
      offerReceipt(order, { name, phone, address, pincode });
    } catch (e) {
      fail(
        pending?.razorpayPaymentId
          ? "Payment reference " +
              pending.razorpayPaymentId +
              ". Retry confirmation without paying again. " +
              e.message
          : e.message,
      );
      update();
    } finally {
      delete modal.dataset.busy;
    }
  }
  submit.onclick = () => {
    if (pending) return confirm();
    const fields = Object.fromEntries(
      ["name", "phone", "address", "pincode"].map((k) => [
        k,
        el("chk-" + k).value.trim(),
      ]),
    );
    const { name, phone, address, pincode } = fields;
    const invalid =
      !name ||
      name.length > 150 ||
      !address ||
      address.length > 1000 ||
      !/^\d{10}$/.test(phone) ||
      !/^\d{6}$/.test(pincode);
    el("checkout-form-error").hidden = !invalid;
    if (invalid)
      return el("checkout-form-error").scrollIntoView({ block: "center" });
    // Keep the same server-side attempt when reopening the same payment window.
    if (
      !data ||
      data.mode !== mode ||
      Object.keys(fields).some((key) => fields[key] !== data[key])
    )
      data = { ...fields, mode, items, total, requestId: crypto.randomUUID() };
    confirm();
  };
}
