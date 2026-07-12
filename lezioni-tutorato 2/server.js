// Prenotazione lezioni di tutorato — server senza dipendenze esterne (solo Node core).
// Avvio: node server.js  (oppure: npm start)
//
// Modello: il tutor (admin) dichiara settimana per settimana le proprie
// fasce orarie disponibili; la studentessa (student) prenota, dentro
// quelle fasce, l'orario esatto di inizio/fine che preferisce. Il server
// ricalcola sempre gli intervalli liberi sottraendo le prenotazioni
// esistenti dalle fasce dichiarate, cosi' non si generano mai doppie
// prenotazioni anche in caso di richieste quasi simultanee.

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const url = require("url");

const PORT = process.env.PORT || 3000;
const ADMIN_USERNAME = (process.env.ADMIN_USERNAME || "prof").toLowerCase();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "tutorato2026";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 giorni

// La durata di una lezione è decisa dal tutor settimana per settimana (non
// più scelta liberamente dalla studentessa) e deve essere un multiplo di
// mezz'ora; il tutor stabilisce anche quanti incontri (n) prenotare quella
// settimana. La studentessa sceglie solo l'orario di inizio tra quelli
// disponibili su una griglia a passi di 30 minuti.
const SLOT_STEP_MINUTES = 30;
const MIN_DURATION_MINUTES = 30;
const MAX_DURATION_MINUTES = 8 * 60;
const MIN_WEEKLY_COUNT = 1;
const MAX_WEEKLY_COUNT = 20;

const PUBLIC_DIR = path.join(__dirname, "public");
const DATA_DIR = path.join(__dirname, "data");
const USERS_FILE = path.join(DATA_DIR, "users.json");
const AVAILABILITY_FILE = path.join(DATA_DIR, "availability.json");
const BOOKINGS_FILE = path.join(DATA_DIR, "bookings.json");
const WEEKLY_PLANS_FILE = path.join(DATA_DIR, "weekly_plans.json");

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

// ---------- Persistenza ----------
function loadJSON(file, fallback) {
  if (fs.existsSync(file)) {
    try {
      return JSON.parse(fs.readFileSync(file, "utf-8"));
    } catch (e) {
      console.error(`Errore nel caricamento di ${file}:`, e);
    }
  }
  return fallback;
}

let users = loadJSON(USERS_FILE, []);
let availability = loadJSON(AVAILABILITY_FILE, []);
let bookings = loadJSON(BOOKINGS_FILE, []);
let weeklyPlans = loadJSON(WEEKLY_PLANS_FILE, []); // [{id, weekStart, count, durationMinutes, createdAt}]

function saveUsers() {
  fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2));
}
function saveAvailability() {
  fs.writeFileSync(AVAILABILITY_FILE, JSON.stringify(availability, null, 2));
}
function saveBookings() {
  fs.writeFileSync(BOOKINGS_FILE, JSON.stringify(bookings, null, 2));
}
function saveWeeklyPlans() {
  fs.writeFileSync(WEEKLY_PLANS_FILE, JSON.stringify(weeklyPlans, null, 2));
}

// ---------- Password hashing (scrypt, nessuna dipendenza esterna) ----------
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}
function verifyPassword(password, stored) {
  const [salt, hash] = (stored || "").split(":");
  if (!salt || !hash) return false;
  const check = crypto.scryptSync(password, salt, 64).toString("hex");
  const a = Buffer.from(hash, "hex");
  const b = Buffer.from(check, "hex");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function findUser(username) {
  const u = (username || "").trim().toLowerCase();
  return users.find((x) => x.username === u);
}

function ensureAdminSeed() {
  if (!users.some((u) => u.role === "admin")) {
    users.push({
      id: crypto.randomUUID(),
      username: ADMIN_USERNAME,
      passwordHash: hashPassword(ADMIN_PASSWORD),
      role: "admin",
      name: "Tutor",
    });
    saveUsers();
    console.log(`Account admin creato: username="${ADMIN_USERNAME}" password="${ADMIN_PASSWORD}"`);
  }
}
ensureAdminSeed();

// ---------- Sessioni (in memoria) ----------
const sessions = new Map(); // token -> {username, role, name, expiresAt}

function createSession(user) {
  const token = crypto.randomBytes(24).toString("hex");
  sessions.set(token, {
    username: user.username,
    role: user.role,
    name: user.name,
    expiresAt: Date.now() + SESSION_TTL_MS,
  });
  return token;
}

function getSession(req) {
  const auth = req.headers["authorization"] || "";
  const m = /^Bearer\s+(.+)$/.exec(auth);
  if (!m) return null;
  const s = sessions.get(m[1]);
  if (!s) return null;
  if (s.expiresAt < Date.now()) {
    sessions.delete(m[1]);
    return null;
  }
  return { token: m[1], ...s };
}

function invalidateSessionsFor(username) {
  for (const [token, s] of sessions.entries()) {
    if (s.username === username) sessions.delete(token);
  }
}

// ---------- Date/ora ----------
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

function isValidDate(s) {
  return typeof s === "string" && DATE_RE.test(s) && !isNaN(Date.parse(s + "T00:00:00"));
}
function isValidTime(s) {
  return typeof s === "string" && TIME_RE.test(s);
}
function timeToMin(t) {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}
function minToTime(x) {
  const h = Math.floor(x / 60).toString().padStart(2, "0");
  const m = (x % 60).toString().padStart(2, "0");
  return `${h}:${m}`;
}
// NOTA: tutte le funzioni sotto usano SEMPRE Date.UTC / metodi getUTC*/setUTC*
// per costruire e manipolare le date, mai il costruttore "locale" di Date
// seguito da toISOString(). Mischiare i due (es. `new Date(str+"T00:00:00")`
// poi `.toISOString()`) sposta la data di un giorno ogni volta che il
// fuso orario del server non è UTC+0 (es. in Italia, UTC+1/+2) — bug reale
// riscontrato in test (una data di lunedì diventava domenica). Con
// Date.UTC ovunque il calcolo è deterministico indipendentemente dal fuso
// orario del server.
function todayStr() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}
function mondayOf(dateStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay(); // 0=dom .. 6=sab
  const diff = (day === 0 ? -6 : 1) - day;
  dt.setUTCDate(dt.getUTCDate() + diff);
  return dt.toISOString().slice(0, 10);
}
function weekDates(weekStartStr) {
  const out = [];
  for (let i = 0; i < 7; i++) out.push(addDays(weekStartStr, i));
  return out;
}

// ---------- Calcolo intervalli liberi ----------
function mergedAvailabilityForDate(dateStr) {
  const ranges = availability
    .filter((a) => a.date === dateStr)
    .map((a) => [timeToMin(a.start), timeToMin(a.end)])
    .sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const r of ranges) {
    if (merged.length && r[0] <= merged[merged.length - 1][1]) {
      merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], r[1]);
    } else {
      merged.push([r[0], r[1]]);
    }
  }
  return merged;
}

function freeIntervalsForDate(dateStr) {
  const merged = mergedAvailabilityForDate(dateStr);
  const booked = bookings
    .filter((b) => b.date === dateStr)
    .map((b) => [timeToMin(b.start), timeToMin(b.end)])
    .sort((a, b) => a[0] - b[0]);
  let free = merged;
  for (const [bs, be] of booked) {
    const next = [];
    for (const [fs, fe] of free) {
      if (be <= fs || bs >= fe) {
        next.push([fs, fe]);
        continue;
      }
      if (bs > fs) next.push([fs, bs]);
      if (be < fe) next.push([be, fe]);
    }
    free = next;
  }
  return free
    .filter(([s, e]) => e > s)
    .map(([s, e]) => ({ start: minToTime(s), end: minToTime(e) }));
}

function fitsInFreeInterval(dateStr, startStr, endStr) {
  const s = timeToMin(startStr);
  const e = timeToMin(endStr);
  const free = freeIntervalsForDate(dateStr);
  return free.some((f) => timeToMin(f.start) <= s && e <= timeToMin(f.end));
}

function studentNameFor(username) {
  const u = findUser(username);
  return u ? u.name : "(account eliminato)";
}

// ---------- Piano settimanale (numero di incontri + durata, deciso dal tutor) ----------
function findPlan(weekStartStr) {
  return weeklyPlans.find((p) => p.weekStart === weekStartStr) || null;
}

function upsertPlan(weekStartStr, count, durationMinutes) {
  const existing = findPlan(weekStartStr);
  if (existing) {
    existing.count = count;
    existing.durationMinutes = durationMinutes;
  } else {
    weeklyPlans.push({
      id: crypto.randomUUID(),
      weekStart: weekStartStr,
      count,
      durationMinutes,
      createdAt: new Date().toISOString(),
    });
  }
  saveWeeklyPlans();
  return findPlan(weekStartStr);
}

function countBookingsInWeek(weekStartStr) {
  const dates = new Set(weekDates(weekStartStr));
  return bookings.filter((b) => dates.has(b.date)).length;
}

// Genera le fasce prenotabili (durata fissa) all'interno degli intervalli
// liberi di un giorno, con orari di inizio su una griglia a passi di
// SLOT_STEP_MINUTES (30 minuti di default).
function bookableSlotsForDate(dateStr, durationMinutes) {
  const free = freeIntervalsForDate(dateStr);
  const slots = [];
  for (const f of free) {
    let s = timeToMin(f.start);
    const e = timeToMin(f.end);
    while (s + durationMinutes <= e) {
      slots.push({ start: minToTime(s), end: minToTime(s + durationMinutes) });
      s += SLOT_STEP_MINUTES;
    }
  }
  return slots;
}

// ---------- HTTP helpers ----------
function sendJSON(res, statusCode, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf-8")));
      } catch (e) {
        resolve({});
      }
    });
    req.on("error", reject);
  });
}

function requireAuth(req, res, role) {
  const s = getSession(req);
  if (!s) {
    sendJSON(res, 401, { error: "Devi effettuare l'accesso." });
    return null;
  }
  if (role && s.role !== role) {
    sendJSON(res, 403, { error: "Non sei autorizzato a questa operazione." });
    return null;
  }
  return s;
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
};

function serveStatic(req, res, pathname) {
  let filePath = pathname === "/" ? "/index.html" : pathname;
  filePath = path.normalize(filePath).replace(/^(\.\.[\/\\])+/, "");
  const fullPath = path.join(PUBLIC_DIR, filePath);
  if (!fullPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end("Forbidden");
  }
  fs.readFile(fullPath, (err, data) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      return res.end("Non trovato");
    }
    const ext = path.extname(fullPath);
    res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
    res.end(data);
  });
}

// ---------- Costruzione risposta settimanale ----------
function buildAdminWeek(weekStartStr) {
  const days = weekDates(weekStartStr).map((date) => {
    const dayAvail = availability
      .filter((a) => a.date === date)
      .sort((a, b) => (a.start > b.start ? 1 : -1))
      .map((a) => ({ id: a.id, start: a.start, end: a.end }));
    const dayBookings = bookings
      .filter((b) => b.date === date)
      .sort((a, b) => (a.start > b.start ? 1 : -1))
      .map((b) => ({
        id: b.id,
        start: b.start,
        end: b.end,
        studentUsername: b.studentUsername,
        studentName: studentNameFor(b.studentUsername),
      }));
    return {
      date,
      availability: dayAvail,
      free: freeIntervalsForDate(date),
      booked: dayBookings,
    };
  });
  const plan = findPlan(weekStartStr);
  const bookedCount = countBookingsInWeek(weekStartStr);
  return {
    weekStart: weekStartStr,
    plan: plan ? { count: plan.count, durationMinutes: plan.durationMinutes } : null,
    bookedCount,
    remaining: plan ? Math.max(0, plan.count - bookedCount) : 0,
    days,
  };
}

function buildStudentWeek(weekStartStr) {
  const plan = findPlan(weekStartStr);
  const bookedCount = countBookingsInWeek(weekStartStr);
  const remaining = plan ? Math.max(0, plan.count - bookedCount) : 0;
  const days = weekDates(weekStartStr).map((date) => ({
    date,
    slots: plan && remaining > 0 ? bookableSlotsForDate(date, plan.durationMinutes) : [],
  }));
  return {
    weekStart: weekStartStr,
    plan: plan ? { count: plan.count, durationMinutes: plan.durationMinutes } : null,
    bookedCount,
    remaining,
    days,
  };
}

// ---------- Server ----------
const server = http.createServer(async (req, res) => {
  const parsed = url.parse(req.url, true);
  const pathname = parsed.pathname;

  try {
    // ================= AUTH =================
    if (pathname === "/api/auth/login" && req.method === "POST") {
      const body = await readBody(req);
      const user = findUser(body.username);
      if (!user || !verifyPassword(body.password || "", user.passwordHash)) {
        return sendJSON(res, 401, { error: "Username o password non validi." });
      }
      const token = createSession(user);
      return sendJSON(res, 200, { token, username: user.username, role: user.role, name: user.name });
    }

    if (pathname === "/api/auth/me" && req.method === "GET") {
      const s = requireAuth(req, res);
      if (!s) return;
      return sendJSON(res, 200, { username: s.username, role: s.role, name: s.name });
    }

    if (pathname === "/api/auth/logout" && req.method === "POST") {
      const s = getSession(req);
      if (s) sessions.delete(s.token);
      return sendJSON(res, 200, { ok: true });
    }

    // ================= ADMIN =================
    if (pathname === "/api/admin/students" && req.method === "GET") {
      if (!requireAuth(req, res, "admin")) return;
      const list = users
        .filter((u) => u.role === "student")
        .map((u) => ({ username: u.username, name: u.name }));
      return sendJSON(res, 200, { students: list });
    }

    if (pathname === "/api/admin/students" && req.method === "POST") {
      if (!requireAuth(req, res, "admin")) return;
      const body = await readBody(req);
      const username = (body.username || "").trim().toLowerCase();
      const password = body.password || "";
      const name = (body.name || "").trim();
      if (!/^[a-z0-9_.]{3,32}$/.test(username)) {
        return sendJSON(res, 400, { error: "Username non valido (minimo 3 caratteri: lettere, numeri, punto o underscore)." });
      }
      if (password.length < 4) {
        return sendJSON(res, 400, { error: "La password deve avere almeno 4 caratteri." });
      }
      if (!name) {
        return sendJSON(res, 400, { error: "Inserisci un nome." });
      }
      if (findUser(username)) {
        return sendJSON(res, 409, { error: "Questo username è già in uso." });
      }
      const user = {
        id: crypto.randomUUID(),
        username,
        passwordHash: hashPassword(password),
        role: "student",
        name,
      };
      users.push(user);
      saveUsers();
      return sendJSON(res, 200, { username: user.username, name: user.name });
    }

    if (pathname === "/api/admin/students" && req.method === "DELETE") {
      if (!requireAuth(req, res, "admin")) return;
      const username = (parsed.query.username || "").toString().trim().toLowerCase();
      const idx = users.findIndex((u) => u.username === username && u.role === "student");
      if (idx === -1) return sendJSON(res, 404, { error: "Studente non trovato." });
      users.splice(idx, 1);
      saveUsers();
      bookings = bookings.filter((b) => b.studentUsername !== username);
      saveBookings();
      invalidateSessionsFor(username);
      return sendJSON(res, 200, { ok: true });
    }

    if (pathname === "/api/admin/students/reset-password" && req.method === "POST") {
      if (!requireAuth(req, res, "admin")) return;
      const body = await readBody(req);
      const username = (body.username || "").trim().toLowerCase();
      const password = body.password || "";
      const user = findUser(username);
      if (!user || user.role !== "student") return sendJSON(res, 404, { error: "Studente non trovato." });
      if (password.length < 4) return sendJSON(res, 400, { error: "La password deve avere almeno 4 caratteri." });
      user.passwordHash = hashPassword(password);
      saveUsers();
      invalidateSessionsFor(username);
      return sendJSON(res, 200, { ok: true });
    }

    if (pathname === "/api/admin/availability" && req.method === "GET") {
      if (!requireAuth(req, res, "admin")) return;
      const weekStart = isValidDate(parsed.query.weekStart) ? parsed.query.weekStart : mondayOf(todayStr());
      return sendJSON(res, 200, buildAdminWeek(weekStart));
    }

    if (pathname === "/api/admin/availability" && req.method === "POST") {
      if (!requireAuth(req, res, "admin")) return;
      const body = await readBody(req);
      const { date, start, end } = body;
      if (!isValidDate(date)) return sendJSON(res, 400, { error: "Data non valida." });
      if (!isValidTime(start) || !isValidTime(end)) return sendJSON(res, 400, { error: "Orario non valido." });
      if (timeToMin(start) >= timeToMin(end)) return sendJSON(res, 400, { error: "L'orario di inizio deve precedere quello di fine." });
      const entry = { id: crypto.randomUUID(), date, start, end, createdAt: new Date().toISOString() };
      availability.push(entry);
      saveAvailability();
      return sendJSON(res, 200, entry);
    }

    if (pathname === "/api/admin/availability" && req.method === "DELETE") {
      if (!requireAuth(req, res, "admin")) return;
      const id = (parsed.query.id || "").toString();
      const idx = availability.findIndex((a) => a.id === id);
      if (idx === -1) return sendJSON(res, 404, { error: "Fascia non trovata." });
      availability.splice(idx, 1);
      saveAvailability();
      return sendJSON(res, 200, { ok: true });
    }

    if (pathname === "/api/admin/weekly-plan" && req.method === "POST") {
      if (!requireAuth(req, res, "admin")) return;
      const body = await readBody(req);
      const weekStart = isValidDate(body.weekStart) ? mondayOf(body.weekStart) : null;
      const count = parseInt(body.count, 10);
      const durationMinutes = parseInt(body.durationMinutes, 10);
      if (!weekStart) return sendJSON(res, 400, { error: "Settimana non valida." });
      if (!Number.isInteger(count) || count < MIN_WEEKLY_COUNT || count > MAX_WEEKLY_COUNT) {
        return sendJSON(res, 400, { error: `Il numero di incontri deve essere tra ${MIN_WEEKLY_COUNT} e ${MAX_WEEKLY_COUNT}.` });
      }
      if (!Number.isInteger(durationMinutes) || durationMinutes % SLOT_STEP_MINUTES !== 0 ||
          durationMinutes < MIN_DURATION_MINUTES || durationMinutes > MAX_DURATION_MINUTES) {
        return sendJSON(res, 400, { error: "La durata di ciascun incontro deve essere un multiplo di 30 minuti (tra 30 minuti e 8 ore)." });
      }
      const plan = upsertPlan(weekStart, count, durationMinutes);
      return sendJSON(res, 200, plan);
    }

    if (pathname === "/api/admin/weekly-plan" && req.method === "DELETE") {
      if (!requireAuth(req, res, "admin")) return;
      const weekStart = isValidDate(parsed.query.weekStart) ? parsed.query.weekStart : null;
      if (!weekStart) return sendJSON(res, 400, { error: "Settimana non valida." });
      const idx = weeklyPlans.findIndex((p) => p.weekStart === weekStart);
      if (idx === -1) return sendJSON(res, 404, { error: "Nessun piano impostato per questa settimana." });
      weeklyPlans.splice(idx, 1);
      saveWeeklyPlans();
      return sendJSON(res, 200, { ok: true });
    }

    if (pathname === "/api/admin/bookings" && req.method === "GET") {
      if (!requireAuth(req, res, "admin")) return;
      const list = bookings
        .slice()
        .sort((a, b) => (a.date + a.start > b.date + b.start ? 1 : -1))
        .map((b) => ({
          id: b.id,
          date: b.date,
          start: b.start,
          end: b.end,
          studentUsername: b.studentUsername,
          studentName: studentNameFor(b.studentUsername),
          createdAt: b.createdAt,
        }));
      return sendJSON(res, 200, { bookings: list });
    }

    if (pathname === "/api/admin/bookings" && req.method === "DELETE") {
      if (!requireAuth(req, res, "admin")) return;
      const id = (parsed.query.id || "").toString();
      const idx = bookings.findIndex((b) => b.id === id);
      if (idx === -1) return sendJSON(res, 404, { error: "Prenotazione non trovata." });
      bookings.splice(idx, 1);
      saveBookings();
      return sendJSON(res, 200, { ok: true });
    }

    // ================= STUDENT =================
    if (pathname === "/api/student/availability" && req.method === "GET") {
      if (!requireAuth(req, res, "student")) return;
      const weekStart = isValidDate(parsed.query.weekStart) ? parsed.query.weekStart : mondayOf(todayStr());
      return sendJSON(res, 200, buildStudentWeek(weekStart));
    }

    if (pathname === "/api/student/bookings" && req.method === "GET") {
      if (!requireAuth(req, res, "student")) return;
      const s = getSession(req);
      const list = bookings
        .filter((b) => b.studentUsername === s.username)
        .slice()
        .sort((a, b) => (a.date + a.start > b.date + b.start ? 1 : -1))
        .map((b) => ({ id: b.id, date: b.date, start: b.start, end: b.end }));
      return sendJSON(res, 200, { bookings: list });
    }

    if (pathname === "/api/student/bookings" && req.method === "POST") {
      const s = requireAuth(req, res, "student");
      if (!s) return;
      const body = await readBody(req);
      const { date, start } = body;
      if (!isValidDate(date)) return sendJSON(res, 400, { error: "Data non valida." });
      if (!isValidTime(start)) return sendJSON(res, 400, { error: "Orario non valido." });
      if (date < todayStr()) return sendJSON(res, 400, { error: "Non puoi prenotare una data passata." });

      const weekStart = mondayOf(date);
      const plan = findPlan(weekStart);
      if (!plan) {
        return sendJSON(res, 400, { error: "Il tutor non ha ancora impostato quanti incontri prenotare per questa settimana." });
      }
      const bookedThisWeek = countBookingsInWeek(weekStart);
      if (bookedThisWeek >= plan.count) {
        return sendJSON(res, 409, { error: "Hai già raggiunto il numero massimo di incontri prenotabili per questa settimana." });
      }
      if (timeToMin(start) % SLOT_STEP_MINUTES !== 0) {
        return sendJSON(res, 400, { error: "L'orario di inizio deve essere allineato a intervalli di 30 minuti." });
      }
      const end = minToTime(timeToMin(start) + plan.durationMinutes);
      if (!fitsInFreeInterval(date, start, end)) {
        return sendJSON(res, 409, { error: "Questo orario non è (più) disponibile. Aggiorna la pagina e riprova." });
      }
      const entry = {
        id: crypto.randomUUID(),
        date,
        start,
        end,
        studentUsername: s.username,
        createdAt: new Date().toISOString(),
      };
      bookings.push(entry);
      saveBookings();
      return sendJSON(res, 200, { id: entry.id, date, start, end });
    }

    if (pathname === "/api/student/bookings" && req.method === "DELETE") {
      const s = requireAuth(req, res, "student");
      if (!s) return;
      const id = (parsed.query.id || "").toString();
      const idx = bookings.findIndex((b) => b.id === id);
      if (idx === -1) return sendJSON(res, 404, { error: "Prenotazione non trovata." });
      if (bookings[idx].studentUsername !== s.username) {
        return sendJSON(res, 403, { error: "Non puoi annullare una prenotazione che non è tua." });
      }
      bookings.splice(idx, 1);
      saveBookings();
      return sendJSON(res, 200, { ok: true });
    }

    // ----- Static files -----
    if (req.method === "GET") {
      return serveStatic(req, res, pathname);
    }

    sendJSON(res, 404, { error: "Non trovato." });
  } catch (e) {
    console.error(e);
    sendJSON(res, 500, { error: "Errore interno del server." });
  }
});

server.listen(PORT, () => {
  console.log(`Prenotazione lezioni in ascolto sulla porta ${PORT}`);
  console.log(`Login tutor: username="${ADMIN_USERNAME}"`);
});
