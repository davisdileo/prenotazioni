// Helper condivisi: chiamate API autenticate, sessione in localStorage,
// formattazione date/orari in italiano.

const API = {
  token() { return localStorage.getItem("lt_token"); },
  role() { return localStorage.getItem("lt_role"); },
  name() { return localStorage.getItem("lt_name"); },
  username() { return localStorage.getItem("lt_username"); },
  setSession({ token, role, name, username }) {
    localStorage.setItem("lt_token", token);
    localStorage.setItem("lt_role", role);
    localStorage.setItem("lt_name", name);
    localStorage.setItem("lt_username", username);
  },
  clearSession() {
    localStorage.removeItem("lt_token");
    localStorage.removeItem("lt_role");
    localStorage.removeItem("lt_name");
    localStorage.removeItem("lt_username");
  },
  async call(method, path, body) {
    const headers = { "Content-Type": "application/json" };
    const t = this.token();
    if (t) headers["Authorization"] = "Bearer " + t;
    const res = await fetch(path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    let data = {};
    try { data = await res.json(); } catch (e) { /* risposta vuota */ }
    if (!res.ok) {
      const err = new Error(data.error || "Si è verificato un errore.");
      err.status = res.status;
      throw err;
    }
    return data;
  },
};

function requireRole(role) {
  if (!API.token() || API.role() !== role) {
    window.location.href = "/";
    throw new Error("redirect");
  }
}

async function logoutAndRedirect() {
  try { await API.call("POST", "/api/auth/logout"); } catch (e) { /* ignora */ }
  API.clearSession();
  window.location.href = "/";
}

// NOTA: usiamo sempre Date.UTC/getUTC*/setUTC* per l'aritmetica sulle date,
// mai il costruttore locale seguito da toISOString() — altrimenti in fusi
// orari diversi da UTC+0 la data si sposta di un giorno (stesso fix
// applicato lato server in server.js).
function todayStr() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
function addDaysStr(dateStr, n) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}
function mondayOfStr(dateStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay();
  const diff = (day === 0 ? -6 : 1) - day;
  dt.setUTCDate(dt.getUTCDate() + diff);
  return dt.toISOString().slice(0, 10);
}
function fmtDayLabel(dateStr) {
  const d = new Date(dateStr + "T00:00:00");
  const label = d.toLocaleDateString("it-IT", { weekday: "short" });
  return label.charAt(0).toUpperCase() + label.slice(1).replace(".", "");
}
function fmtDateLabel(dateStr) {
  const d = new Date(dateStr + "T00:00:00");
  return d.toLocaleDateString("it-IT", { day: "numeric", month: "short" });
}
function fmtDateFull(dateStr) {
  const d = new Date(dateStr + "T00:00:00");
  const label = d.toLocaleDateString("it-IT", { weekday: "long", day: "numeric", month: "long" });
  return label.charAt(0).toUpperCase() + label.slice(1);
}
function fmtWeekLabel(weekStart) {
  const start = new Date(weekStart + "T00:00:00");
  const end = new Date(start);
  end.setDate(end.getDate() + 6);
  const opts = { day: "numeric", month: "short" };
  return `${start.toLocaleDateString("it-IT", opts)} – ${end.toLocaleDateString("it-IT", opts)}`;
}
function fmtDuration(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h && m) return `${h}h${m}`;
  if (h) return `${h}h`;
  return `${m}min`;
}
function hoursToMinutes(hoursValue) {
  return Math.round(parseFloat(hoursValue) * 60);
}
function minutesToHoursValue(minutes) {
  return (minutes / 60).toString();
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
