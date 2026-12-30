import { API_BASE_URL } from "./api-url.js";

export const el = (id) => document.getElementById(id);
export const set = (id, value) => (el(id).textContent = value);
export const click = (id, fn) => (el(id).onclick = fn);
export const money = (n) => "₹" + n.toLocaleString("en-IN");
export async function api(path, body) {
  const res = await fetch(
    API_BASE_URL + "/api/" + path,
    body && {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  const result = await res.json();
  if (!res.ok) throw Error(result.error || "Please try again.");
  return result;
}
let active, previous;
export function close() {
  if (!active || active.dataset.busy) return;
  active.hidden = true;
  active = null;
  document.body.style.overflow = "";
  previous?.focus({ preventScroll: true });
}
export function open(id) {
  close();
  previous = document.activeElement;
  active = el(id);
  active.hidden = false;
  active.scrollTop = 0;
  document.body.style.overflow = "hidden";
  active.onclick = (e) => {
    if (e.target === active) close();
  };
  active.querySelector("button,input")?.focus({ preventScroll: true });
}
document.addEventListener("keydown", (e) => {
  if (!active) return;
  if (e.key === "Escape") close();
  if (e.key !== "Tab" || !active) return;
  const nodes = [...active.querySelectorAll("button,input,a,textarea")].filter(
    (n) => n.offsetWidth && !n.disabled,
  );
  if (!nodes.length) return;
  const edge = e.shiftKey ? nodes[0] : nodes.at(-1);
  if (
    document.activeElement === edge ||
    !active.contains(document.activeElement)
  ) {
    e.preventDefault();
    nodes[e.shiftKey ? nodes.length - 1 : 0].focus();
  }
});
let timer;
export function toast(msg) {
  clearTimeout(timer);
  set("cart-toast-msg", msg);
  el("cart-toast").hidden = false;
  timer = setTimeout(() => (el("cart-toast").hidden = true), 1800);
}
