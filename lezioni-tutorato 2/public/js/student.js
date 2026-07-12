requireRole("student");

const app = document.getElementById("app");
document.getElementById("whoName").textContent = API.name() || "Studentessa";
document.getElementById("logoutBtn").addEventListener("click", logoutAndRedirect);

let weekStart = mondayOfStr(todayStr());
let weekData = null;
let myBookings = [];
let flashMessage = null;
let modalSlot = null; // {date, start, end} — slot scelto, apre il modale di conferma

function setFlash(type, text) {
  flashMessage = { type, text };
  render();
  setTimeout(() => {
    flashMessage = null;
    render();
  }, 3500);
}

async function loadAll() {
  const [w, b] = await Promise.all([
    API.call("GET", `/api/student/availability?weekStart=${weekStart}`),
    API.call("GET", "/api/student/bookings"),
  ]);
  weekData = w;
  myBookings = b.bookings;
  render();
}

function refreshQuiet() {
  const active = document.activeElement;
  if (active && app.contains(active) && (active.tagName === "INPUT" || active.tagName === "TEXTAREA")) {
    return;
  }
  if (modalSlot) return; // non chiudere il modale mentre l'utente sta confermando
  Promise.all([
    API.call("GET", `/api/student/availability?weekStart=${weekStart}`),
    API.call("GET", "/api/student/bookings"),
  ]).then(([w, b]) => {
    weekData = w;
    myBookings = b.bookings;
    render();
  }).catch(() => {});
}

function dayColHtml(day) {
  const isToday = day.date === todayStr();
  const chips = day.slots.length
    ? day.slots.map((slot) => `
        <button class="slot-chip bookable" data-action="pick-slot" data-date="${day.date}" data-start="${slot.start}" data-end="${slot.end}">
          ${slot.start}–${slot.end}
        </button>`).join("")
    : `<div class="slot-empty">Nessuno slot disponibile</div>`;
  return `
    <div class="day-col ${isToday ? "today" : ""}">
      <div class="day-label">${fmtDayLabel(day.date)}</div>
      <div class="day-date">${fmtDateLabel(day.date)}</div>
      ${chips}
    </div>`;
}

function modalHtml() {
  if (!modalSlot) return "";
  return `
    <div class="overlay" id="overlay">
      <div class="modal">
        <h3>Confermi la lezione?</h3>
        <p class="muted">${fmtDateFull(modalSlot.date)}</p>
        <p style="font-size:1.1rem;font-weight:600;margin:14px 0 0;">${modalSlot.start} – ${modalSlot.end}</p>
        <div id="modalError" class="error" style="display:none;"></div>
        <div class="actions">
          <button data-action="confirm-booking">Conferma prenotazione</button>
          <button class="secondary" data-action="close-modal">Annulla</button>
        </div>
      </div>
    </div>`;
}

function render() {
  if (!weekData) {
    app.innerHTML = `<div class="card"><p class="muted">Caricamento…</p></div>`;
    return;
  }

  const flashHtml = flashMessage
    ? `<div class="${flashMessage.type === "error" ? "error" : "success"}">${escapeHtml(flashMessage.text)}</div>`
    : "";

  const plan = weekData.plan;
  const planStatusHtml = plan
    ? `<p class="muted" style="margin-top:8px;">Questa settimana puoi prenotare <strong>${plan.count}</strong> lezion${plan.count === 1 ? "e" : "i"} da <strong>${fmtDuration(plan.durationMinutes)}</strong> ciascuna — te ne rest${weekData.remaining === 1 ? "a" : "ano"} <strong>${weekData.remaining}</strong>.</p>`
    : `<p class="muted" style="margin-top:8px;">Il tutor non ha ancora impostato quante lezioni prenotare questa settimana. Riprova più tardi o contattalo.</p>`;

  const weekGrid = weekData.days.map(dayColHtml).join("");

  const now = todayStr();
  const upcoming = myBookings.filter((b) => b.date >= now);
  const past = myBookings.filter((b) => b.date < now);

  const rowHtml = (b, cancellable) => `
    <div class="booking-row">
      <div class="info">
        <span class="d">${fmtDateFull(b.date)}</span> ·
        <span class="t">${b.start}–${b.end}</span>
      </div>
      ${cancellable ? `<button class="secondary small" data-action="cancel-booking" data-id="${b.id}">Annulla</button>` : `<span class="badge past">svolta</span>`}
    </div>`;

  const bookingsHtml = (upcoming.length + past.length)
    ? `${upcoming.map((b) => rowHtml(b, true)).join("")}${past.map((b) => rowHtml(b, false)).join("")}`
    : `<p class="muted">Non hai ancora prenotato nessuna lezione.</p>`;

  app.innerHTML = `
    ${flashHtml}

    <div class="card">
      <h2>Disponibilità</h2>
      <p class="muted">Clicca su uno degli orari proposti per prenotare quella lezione.</p>
      ${planStatusHtml}

      <div class="week-nav" style="margin-top:20px;">
        <button class="secondary small" data-action="prev-week">‹ Settimana prec.</button>
        <span class="label">${fmtWeekLabel(weekStart)}</span>
        <button class="secondary small" data-action="next-week">Settimana succ. ›</button>
      </div>
      <div class="week-grid">${weekGrid}</div>
    </div>

    <div class="card">
      <h2>Le mie prenotazioni</h2>
      ${bookingsHtml}
    </div>

    ${modalHtml()}
  `;
}

app.addEventListener("click", async (e) => {
  const el = e.target.closest("[data-action]");
  if (!el) return;
  const action = el.dataset.action;

  try {
    if (action === "prev-week") {
      weekStart = addDaysStr(weekStart, -7);
      await loadAll();
    } else if (action === "next-week") {
      weekStart = addDaysStr(weekStart, 7);
      await loadAll();
    } else if (action === "pick-slot") {
      modalSlot = { date: el.dataset.date, start: el.dataset.start, end: el.dataset.end };
      render();
    } else if (action === "close-modal") {
      modalSlot = null;
      render();
    } else if (action === "confirm-booking") {
      await API.call("POST", "/api/student/bookings", { date: modalSlot.date, start: modalSlot.start });
      modalSlot = null;
      await loadAll();
      setFlash("success", "Lezione prenotata!");
    } else if (action === "cancel-booking") {
      if (!confirm("Annullare questa prenotazione?")) return;
      await API.call("DELETE", `/api/student/bookings?id=${encodeURIComponent(el.dataset.id)}`);
      await loadAll();
      setFlash("success", "Prenotazione annullata.");
    }
  } catch (err) {
    const errEl = document.getElementById("modalError");
    if (errEl && modalSlot) {
      errEl.textContent = err.message || "Si è verificato un errore.";
      errEl.style.display = "block";
    } else {
      setFlash("error", err.message || "Si è verificato un errore.");
    }
  }
});

// chiudi il modale cliccando sullo sfondo
app.addEventListener("click", (e) => {
  if (e.target.id === "overlay") {
    modalSlot = null;
    render();
  }
});

loadAll();
setInterval(refreshQuiet, 6000);
