import { api, el, set, open, money } from "./ui";
import { load } from "@cashfreepayments/cashfree-js";

let sdk;
let pending;
const pendingKey = "rtth-cashfree-checkout";

async function openPayment(order, mode) {
  sdk ??= load({ mode });
  const cashfree = await sdk;
  if (!cashfree) throw Error("Unable to load Cashfree Checkout. Please retry.");
  return cashfree.checkout({
    paymentSessionId: order.paymentSessionId,
    redirectTarget: "_modal",
  });
}

async function pay(data, mode, existing) {
  const order = existing ?? (await api("payments/order", data));
  pending = { data, ...order, mode, status: "PENDING" };
  try {
    sessionStorage.setItem(pendingKey, JSON.stringify(pending));
  } catch {}
  let result;
  try {
    result = await openPayment(order, mode);
  } catch (error) {
    pending.status = "RETRY";
    try {
      sessionStorage.setItem(pendingKey, JSON.stringify(pending));
    } catch {}
    throw error;
  }
  const verified = await api("payments/verify", { orderId: order.orderId });
  if (verified.status === "PENDING" && (result?.error || result?.redirect))
    return { ...verified, status: "RETRY" };
  return verified;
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
      status.textContent =
        "If the download didn’t start, use the button above.";
    } catch {
      status.textContent =
        "Your order is confirmed. Please retry the PDF download.";
    } finally {
      button.disabled = false;
    }
  }
  button.onclick = download;
  void download();
}

function showOrder(order, delivery, clear) {
  pending = null;
  try {
    sessionStorage.removeItem(pendingKey);
  } catch {}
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
    .forEach((node) => (node.value = ""));
  step("success");
  offerReceipt(order, delivery);
}

function paymentMessage(status) {
  if (status === "RETRY")
    return "Checkout closed before payment was confirmed. You can retry without creating another order.";
  if (status === "FAILED")
    return "Payment failed. You can retry with another payment method.";
  if (status === "CANCELLED")
    return "Payment was cancelled. You can try again when you’re ready.";
  return "Payment is still pending. Check again shortly; do not pay again while it is processing.";
}

export async function checkout(cart, clear, resume) {
  if (!cart.length) return;
  const advanceAmount = 180;
  const total = cart.reduce((sum, p) => sum + p.qty * p.price, 0);
  const items = cart.map(({ id, qty }) => ({ id, qty }));
  const submit = el("checkout-pay-btn");
  let mode = resume?.data.mode ?? "full",
    data = resume?.data;
  let paymentMode = "sandbox";
  if (resume) pending = resume;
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
      : "Pay ₹180 advance online via Cashfree to confirm your order. Pay remaining ",
  );
  el("checkout-cod-balance").hidden = fullAdvanceOnly;
  el("checkout-advance-suffix").hidden = fullAdvanceOnly;
  set("checkout-cod-balance", money(total - advancePaid));
  function update() {
    if (submit.disabled) return;
    const amount = money(mode === "full" ? total : advancePaid);
    submit.textContent = pending
      ? pending.status === "PENDING"
        ? "Check payment status"
        : "Retry payment"
      : "Pay " + amount + " via Cashfree";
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
    paymentMode = health.paymentMode ?? "sandbox";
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
      const result = pending
        ? pending.status === "PENDING"
          ? await api("payments/verify", { orderId: pending.orderId })
          : await pay(pending.data, paymentMode, pending)
        : await pay(data, paymentMode);
      if (result.status !== "SUCCESS") {
        pending.status = result.status;
        try {
          sessionStorage.setItem(pendingKey, JSON.stringify(pending));
        } catch {}
        update();
        return fail(paymentMessage(result.status));
      }
      const delivery = pending?.data ?? data;
      showOrder(result.order, delivery, clear);
    } catch (e) {
      fail(e.message);
      update();
    } finally {
      delete modal.dataset.busy;
    }
  }
  submit.onclick = () => {
    if (pending?.status === "PENDING") return confirm();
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

export async function resumeCheckout(cart, clear) {
  const url = new URL(window.location.href);
  const orderId = url.searchParams.get("cashfree_order_id");
  if (!orderId) return;
  url.searchParams.delete("cashfree_order_id");
  history.replaceState(history.state, "", url);
  let saved;
  try {
    saved = JSON.parse(sessionStorage.getItem(pendingKey));
  } catch {}
  if (!saved || saved.orderId !== orderId || !cart.length) {
    open("checkout-modal");
    step("details");
    return fail(
      "We couldn’t restore this payment attempt. Check your order status before trying again.",
    );
  }
  await checkout(cart, clear, saved);
  try {
    const result = await api("payments/verify", { orderId });
    if (result.status === "SUCCESS") {
      showOrder(result.order, saved.data, clear);
      return;
    }
    pending.status = result.status;
    try {
      sessionStorage.setItem(pendingKey, JSON.stringify(pending));
    } catch {}
    el("checkout-pay-btn").textContent =
      result.status === "PENDING" ? "Check payment status" : "Retry payment";
    fail(paymentMessage(result.status));
  } catch (error) {
    fail(error.message);
  }
}
