import { useState, useEffect } from "react";
import { Camera, Plus, LockKeyhole, UserRound } from "lucide-react";
import { Dialog, Heading, request } from "./shared";

function IdentityFields({ user = {} }) {
  return (
    <>
      <label>
        Name
        <input required name="name" defaultValue={user.name} maxLength={80} />
      </label>
      <label>
        Username or email
        <input
          required
          name="username"
          defaultValue={user.username}
          maxLength={254}
          autoCapitalize="none"
          spellCheck={false}
          autoComplete="username"
        />
        <small>
          Use an email address or a 3–40 character username starting with a
          letter or number.
        </small>
      </label>
    </>
  );
}
function NewPassword({ optional = false }) {
  return (
    <label>
      {optional ? "Reset password (optional)" : "New password"}
      <input
        name="password"
        type="password"
        autoComplete="new-password"
        required={!optional}
      />
    </label>
  );
}
function PasswordForm({ notify }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function submit(e) {
    e.preventDefault();
    const form = e.currentTarget;
    const { password, currentPassword, confirm } = Object.fromEntries(
      new FormData(form),
    );
    if (password !== confirm) return setError("Passwords do not match.");
    setBusy(true);
    setError("");
    try {
      await request("admin/password", "POST", { currentPassword, password });
      form.reset();
      notify("Password changed. Other sessions signed out.");
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="panel fields" onSubmit={submit} method="post">
      <h2>Change password</h2>
      <label>
        Current password
        <input
          name="currentPassword"
          type="password"
          required
          autoComplete="current-password"
        />
      </label>
      <NewPassword />
      <label>
        Confirm new password
        <input
          name="confirm"
          type="password"
          required
          autoComplete="new-password"
        />
      </label>
      {error && <p role="alert">{error}</p>}
      <button disabled={busy}>
        <LockKeyhole />
        Change password
      </button>
    </form>
  );
}
export function Profile({ user, update, notify }) {
  const [photo, setPhoto] = useState(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const src = photo ?? user.photo;
  function choose(e) {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    if (
      file.size > 2097152 ||
      !["image/jpeg", "image/webp", "image/png"].includes(file.type)
    )
      return setError("Choose a JPG, PNG or WebP up to 2 MB.");
    const reader = new FileReader();
    setBusy(true);
    setError("");
    reader.onload = () => setPhoto(reader.result);
    reader.onerror = () => setError("Could not read this file.");
    reader.onloadend = () => setBusy(false);
    reader.readAsDataURL(file);
  }
  async function save(e) {
    e.preventDefault();
    setError("");
    setBusy(true);
    const data = Object.fromEntries(new FormData(e.currentTarget));
    try {
      const result = await request("admin/profile", "PATCH", {
        ...data,
        photo,
      });
      update(result.user);
      setPhoto(undefined);
      notify("Profile saved.");
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Heading title="My Profile" />
      <div className="profileGrid">
        <form className="panel fields" onSubmit={save}>
          <div className="accountRow">
            {src ? (
              <img className="avatar" src={src} alt="Profile" />
            ) : (
              <span className="avatar">
                <UserRound />
              </span>
            )}
            <div>
              <h2>{user.name}</h2>
              <small>{user.superAdmin ? "Super Admin" : "Admin"}</small>
            </div>
          </div>
          <div className="photoActions">
            <label className="uploadButton">
              <Camera />
              Choose photo
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                disabled={busy}
                onChange={choose}
              />
            </label>
            {src && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setPhoto("")}
              >
                Remove
              </button>
            )}
          </div>
          <IdentityFields user={user} />
          <div className="pair">
            <label>
              Contact email
              <input
                type="email"
                name="email"
                maxLength={254}
                defaultValue={user.email}
              />
            </label>
            <label>
              Mobile number
              <input
                type="tel"
                name="mobile"
                maxLength={22}
                defaultValue={user.mobile}
              />
            </label>
          </div>
          {error && <p role="alert">{error}</p>}
          <button className="primary" disabled={busy}>
            Save profile
          </button>
        </form>
        <PasswordForm notify={notify} />
      </div>
    </>
  );
}

const labels = {
  products: "Products",
  inventory: "Inventory",
  orders: "Orders",
};
function AdminEditor({ user, close, onSaved }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [removing, remove] = useState(false);
  const editing = !!user.id;
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const data = new FormData(e.currentTarget);
    const body = {
      permissions: data.getAll("permissions"),
      enabled: data.has("enabled"),
      password: data.get("password") || undefined,
    };
    if (!editing)
      Object.assign(body, {
        name: data.get("name"),
        username: data.get("username"),
      });
    try {
      const result = await request(
        "admin/accounts" + (editing ? "/" + user.id : ""),
        removing ? "DELETE" : editing ? "PATCH" : "POST",
        removing ? undefined : body,
      );
      onSaved(result?.user, user.id);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      title={
        removing ? "Delete admin?" : editing ? "Manage access" : "Add admin"
      }
      close={close}
      busy={busy}
    >
      <form onSubmit={save} method="post">
        <div className="fields">
          {removing ? (
            <p>
              Delete {user.username} permanently? This will end their access
              immediately.
            </p>
          ) : (
            <>
              {editing ? (
                <div>
                  <h3>{user.name}</h3>
                  {user.username}
                </div>
              ) : (
                <IdentityFields />
              )}
              <NewPassword optional={editing} />
              <fieldset className="access">
                <legend>Permissions</legend>
                {Object.entries(labels).map(([key, label]) => (
                  <label key={key}>
                    <input
                      type="checkbox"
                      name="permissions"
                      value={key}
                      defaultChecked={user.permissions?.includes(key)}
                    />
                    {label}
                  </label>
                ))}
                <small>
                  Products allows adding, editing and deleting items. Inventory
                  controls availability. Orders includes customer details.
                </small>
              </fieldset>
              {editing && (
                <>
                  <label className="accessToggle">
                    <input
                      type="checkbox"
                      name="enabled"
                      defaultChecked={user.enabled}
                    />
                    Account enabled
                  </label>
                  <small>Saving signs this admin out on all devices.</small>
                  <button
                    type="button"
                    className="danger"
                    disabled={busy}
                    onClick={() => remove(true)}
                  >
                    Delete admin
                  </button>
                </>
              )}
            </>
          )}
        </div>
        <div className="dialogActions">
          {error && <p role="alert">{error}</p>}
          <button disabled={busy} type="button" onClick={close}>
            Cancel
          </button>
          <button className={removing ? "remove" : "primary"} disabled={busy}>
            {removing
              ? "Confirm delete"
              : editing
                ? "Save access"
                : "Create admin"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
function BlockedIPs({ notify }) {
  const [page, setPage] = useState(1);
  const [revision, refresh] = useState(0);
  const [data, setData] = useState();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let active = true;
    setError("");
    setData();
    request(`admin/accounts/blocked-ips?page=${page}`)
      .then((result) => {
        if (!active) return;
        if (!result.rows.length && page > 1) return setPage(page - 1);
        setNow(Date.now());
        setData({ ...result, offset: result.now - Date.now() });
      })
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [page, revision]);
  useEffect(() => {
    if (!data?.rows.length) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [data]);
  const reload = () => refresh((n) => n + 1);
  async function unblock(ip) {
    setBusy(ip);
    setError("");
    try {
      await request("admin/accounts/reset-login-limit", "POST", { ip });
      notify(`Unblocked ${ip}.`);
      reload();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy("");
    }
  }
  const rows = data?.rows.filter((row) => row.resetAt > now + data.offset);
  return (
    <section className="panel fields" aria-label="Blocked IPs">
      <div className="spread accountRow">
        <h2>Blocked IPs</h2>
        <button onClick={reload} disabled={!!busy}>
          Refresh
        </button>
      </div>
      <p className="muted">
        The last username entered is unverified. Unblocking clears the limit for
        everyone on that IP address or IPv6 /56 network.
      </p>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p>Loading blocked IPs…</p>}
      {rows?.length === 0 && <p>No active login blocks.</p>}
      {rows?.map(({ ip, username, attempts, resetAt }) => {
        const seconds = Math.ceil((resetAt - now - data.offset) / 1000);
        return (
          <div className="accountRow member blockedRow" key={ip}>
            <div>
              <strong>{ip}</strong>
              <small>
                Last username or email · <bdi>{username || "Unknown"}</bdi>
              </small>
            </div>
            <div>
              {attempts} failed {attempts === 1 ? "attempt" : "attempts"}
              <small>
                {Math.floor(seconds / 60)}m {seconds % 60}s remaining
              </small>
            </div>
            <button disabled={!!busy} onClick={() => unblock(ip)}>
              {busy === ip ? "Unblocking…" : "Unblock"}
            </button>
          </div>
        );
      })}
      {(page > 1 || data?.more) && (
        <div className="accountRow">
          <button
            disabled={page === 1 || !!busy}
            onClick={() => setPage(page - 1)}
          >
            Previous
          </button>
          Page {page}
          <button
            disabled={!data?.more || !!busy}
            onClick={() => setPage(page + 1)}
          >
            Next
          </button>
        </div>
      )}
      <details>
        <summary>Reset login limit manually</summary>
        <LoginLimitReset notify={notify} reload={reload} />
      </details>
    </section>
  );
}

function LoginLimitReset({ notify, reload }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function reset(e) {
    e.preventDefault();
    const form = e.currentTarget;
    const ip = form.elements.ip.value.trim();
    setBusy(true);
    setError("");
    try {
      await request("admin/accounts/reset-login-limit", "POST", { ip });
      form.reset();
      reload();
      notify(`Login limit reset for ${ip}.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="fields" onSubmit={reset}>
      <label>
        IP address
        <input
          name="ip"
          required
          maxLength={45}
          placeholder="203.0.113.10"
          autoComplete="off"
          disabled={busy}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      <div>
        <button className="primary" disabled={busy}>
          {busy ? "Resetting…" : "Reset login limit"}
        </button>
      </div>
    </form>
  );
}

export function Accounts({ notify }) {
  const [rows, setRows] = useState(),
    [selected, select] = useState(),
    [error, setError] = useState("");
  useEffect(() => {
    request("admin/accounts")
      .then(setRows)
      .catch((e) => setError(e.message));
  }, []);
  function saved(user, id) {
    setRows((old) =>
      user
        ? id
          ? old.map((row) => (row.id === id ? user : row))
          : [...old, user]
        : old.filter((row) => row.id !== id),
    );
    select();
    notify(
      user ? (id ? "Access updated." : "Admin created.") : "Admin deleted.",
    );
  }
  return (
    <div className="accounts">
      <Heading title="Manage Admins">
        <button className="primary" onClick={() => select({})} disabled={!rows}>
          <Plus />
          Add admin
        </button>
      </Heading>
      <section className="panel">
        {error ? (
          <p role="alert">{error}</p>
        ) : !rows ? (
          <p className="empty">Loading admins…</p>
        ) : (
          rows.map((row) => (
            <div key={row.id} className="accountRow member">
              <div>
                <strong>{row.name}</strong>
                <small>
                  {row.username} ·{" "}
                  {row.superAdmin
                    ? "Super Admin"
                    : row.enabled
                      ? "Active"
                      : "Disabled"}
                </small>
              </div>
              <span className="muted">
                {row.permissions.map((p) => labels[p]).join(", ") ||
                  "Profile only"}
              </span>
              {row.superAdmin ? (
                <a href="#profile">Edit profile</a>
              ) : (
                <button onClick={() => select(row)}>Manage access</button>
              )}
            </div>
          ))
        )}
      </section>
      {rows && <BlockedIPs notify={notify} />}
      {selected && (
        <AdminEditor user={selected} close={() => select()} onSaved={saved} />
      )}
    </div>
  );
}
