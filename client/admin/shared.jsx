import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { API_BASE_URL } from "../src/api-url.js";
let sessionTimeout;
function resetSessionTimer(active) {
  clearTimeout(sessionTimeout);
  if (active)
    sessionTimeout = setTimeout(
      () => window.dispatchEvent(new Event("expired")),
      30 * 60 * 1000,
    );
}
async function request(path, method = "GET", body, revision) {
  const response = await fetch(API_BASE_URL + "/api/" + path, {
    method,
    credentials: "include",
    headers: {
      "X-Admin-Request": "1",
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(revision ? { "If-Match": revision } : {}),
    },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  const data =
    response.status === 204
      ? undefined
      : await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && path !== "admin/login")
      window.dispatchEvent(new Event("expired"));
    throw Error(data?.error || "Could not complete the request. Try again.");
  }
  if (path.startsWith("admin/"))
    resetSessionTimer(path !== "admin/logout" && data?.authenticated !== false);
  return data;
}
function Dialog({ title, children, close, busy, compact = false }) {
  const ref = useRef();
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      className={compact ? "confirm" : ""}
      ref={ref}
      aria-labelledby="dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <div className="dialogTitle">
        <h2 id="dialog-title">{title}</h2>
        <button
          className="icon"
          aria-label="Close"
          disabled={busy}
          onClick={close}
        >
          <X />
        </button>
      </div>
      {children}
    </dialog>
  );
}
function Heading({ title, children }) {
  return (
    <div className="heading spread">
      <div>
        <div className="eyebrow">Store admin</div>
        <h1>{title}</h1>
      </div>
      {children}
    </div>
  );
}
export { resetSessionTimer, request, Dialog, Heading };
