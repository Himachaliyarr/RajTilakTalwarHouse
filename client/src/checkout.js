import { api, el, click, set, open, money } from "./ui";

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
  const order = await api("payments/order", {
    items: data.items,
    mode: data.mode,
    total: data.total,
  });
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
  for (const s of ["details", "razorpay", "success"])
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
export async function checkout(cart, clear) {
  if (!cart.length) return;
  const total = cart.reduce((sum, p) => sum + p.qty * p.price, 0);
  const items = cart.map(({ id, qty }) => ({ id, qty }));
  const submit = el("checkout-pay-btn");
  let demo,
    mode = "full",
    method = "UPI / QR",
    data;
  step("details");
  error.hidden = el("checkout-form-error").hidden = el("demo").hidden = true;
  set(
    "checkout-order-summary",
    cart.reduce((s, i) => s + i.qty, 0) +
      " piece(s) · Order Total " +
      money(total),
  );
  set("checkout-full-amount", money(total));
  set("checkout-cod-balance", money(Math.max(0, total - 250)));
  function update() {
    const amount = money(mode === "full" ? total : Math.min(total, 250));
    submit.textContent = pending
      ? "Retry order confirmation"
      : demo
        ? "Continue to demo payment · " + amount
        : "Pay " + amount + " via Razorpay";
    set("rzp-pay-amount", amount);
    set(
      "rzp-mode-label",
      mode === "full"
        ? "Complete Payment Online"
        : "Advance + Cash on Delivery",
    );
  }
  for (const input of modal.querySelectorAll("input[type=radio]")) {
    input.checked = input.value === mode;
    input.onchange = () => {
      mode = input.value;
      update();
    };
  }
  const methods = modal.querySelectorAll("[data-method]");
  for (const btn of methods)
    btn.onclick = () => {
      method = btn.dataset.method;
      methods.forEach((b) => b.setAttribute("aria-pressed", b === btn));
    };
  methods[0].click();
  submit.disabled = true;
  open("checkout-modal");
  try {
    ({ demo } = await api("health"));
  } catch {
    return fail("Checkout unavailable. Reopen checkout to retry.");
  }
  el("demo").hidden = !demo;
  submit.disabled = false;
  update();
  async function confirm() {
    if (modal.dataset.busy) return;
    modal.dataset.busy = "true";
    error.hidden = true;
    try {
      if (!pending) {
        if (!demo) Object.assign(data, await pay(data));
        pending = { ...data, method };
      }
      const order = await api("orders", pending);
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
    } catch (e) {
      if (demo && /Prices changed|no longer available/.test(e.message))
        pending = null;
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
    data = { ...fields, mode, items, total, requestId: crypto.randomUUID() };
    if (demo) step("razorpay");
    else confirm();
  };
  click("rzp-back-btn", () => {
    if (!pending) step("details");
  });
  click("rzp-confirm-btn", confirm);
}
