requireRole("admin");

const app = document.getElementById("app");
document.getElementById("whoName").textContent = API.name() || "Tutor";
document.getElementById("logoutBtn").addEventListener("click", logoutAndRedirect);

let weekStart = mondayOfStr(todayStr());
let weekData = null;
let bookingsList = [];
let studentsList = [];
let resetPasswordFor = null; // username per cui è aperto il campo "reimposta password"
let flashMessage = null; // {type:'error'|'success', text}

function setFlash(type, text) {
  flashMessage = { type, text };
  render();
  setTimeout(() => {
    flashMessage = null;
    render();
  }, 3500);
}

async function loadAll() {
  const [w, b, s] = await Promise.all([
    API.call("GET", `/api/admin/availability?weekStart=${weekStart}`),
    API.call("GET", "/api/admin/bookings"),
    API.call("GET", "/api/admin/students"),
  ]);
  weekData = w;
  bookingsList = b.bookings;
  studentsList = s.students;
  render();
}

function refreshQuiet() {
  // aggiornamento silenzioso (polling): se l'utente sta scrivendo in un
  // campo del form, non ridisegnare per non perdere ciò che sta digitando.
  const active = document.activeElement;
  if (active && app.contains(active) && (active.tagName === "INPUT" || active.tagName === "TEXTAREA")) {
    return;
  }
  Promise.all([
    API.call("GET", `/api/admin/availability?weekStart=${weekStart}`),
    API.call("GET", "/api/admin/bookings"),
    API.call("GET", "/api/admin/students"),
  ]).then(([w, b, s]) => {
    weekData = w;
    bookingsList = b.bookings;
    studentsList = s.students;
    render();
  }).catch(() => {});
}

function dayColHtml(day) {
  const isToday = day.date === todayStr();
  const availChips = day.availability.map((a) => `
    <div class="slot-chip bookable" style="display:flex;justify-content:space-between;align-items:center;cursor:default;">
      <span>${a.start}–${a.end}</span>
      <span class="x" data-action="delete-availability" data-id="${a.id}" title="Rimuovi fascia" style="color:var(--bad);cursor:pointer;font-weight:700;padding:0 4px;">✕</span>
    </div>`).join("");
  const bookedChips = day.booked.map((b) => `
    <div class="slot-chip booked">
      <span>${b.start}–${b.end} · ${escapeHtml(b.studentName)}</span>
      <span class="x" data-action="delete-booking" data-id="${b.id}" title="Annulla prenotazione">✕</span>
    </div>`).join("");
  const empty = (!day.availability.length) ? '<div class="slot-empty">Nessuna disponibilità</div>' : "";
  return `
    <div class="day-col ${isToday ? "today" : ""}">
      <div class="day-label">${fmtDayLabel(day.date)}</div>
      <div class="day-date">${fmtDateLabel(day.date)}</div>
      ${bookedChips}
      ${availChips}
      ${empty}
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

  const weekGrid = weekData.days.map(dayColHtml).join("");

  const now = todayStr();
  const bookingsRows = bookingsList.length
    ? bookingsList.map((b) => `
      <tr>
        <td>${fmtDateLabel(b.date)}</td>
        <td>${b.start}–${b.end}</td>
        <td>${escapeHtml(b.studentName)}</td>
        <td><span class="badge ${b.date < now ? "past" : "upcoming"}">${b.date < now ? "passata" : "in programma"}</span></td>
        <td><button class="secondary small" data-action="delete-booking" data-id="${b.id}">Annulla</button></td>
      </tr>`).join("")
    : `<tr><td colspan="5" class="muted">Nessuna prenotazione ancora.</td></tr>`;

  const studentsRows = studentsList.length
    ? studentsList.map((s) => {
        const isResetting = resetPasswordFor === s.username;
        return `
        <div class="row">
          <div>
            <strong>${escapeHtml(s.name)}</strong>
            <div class="muted" style="font-size:0.82rem;">${escapeHtml(s.username)}</div>
          </div>
          <div style="display:flex;gap:8px;align-items:center;">
            ${isResetting ? `
              <input type="password" id="resetPwInput" placeholder="Nuova password" style="width:160px;padding:9px 10px;margin:0;" />
              <button class="small" data-action="confirm-reset-password" data-username="${s.username}">Salva</button>
              <button class="secondary small" data-action="cancel-reset-password">Annulla</button>
            ` : `
              <button class="secondary small" data-action="reset-password" data-username="${s.username}">Reimposta password</button>
              <button class="danger small" data-action="delete-student" data-username="${s.username}">Elimina</button>
            `}
          </div>
        </div>`;
      }).join("")
    : `<p class="muted">Nessuna studentessa registrata ancora.</p>`;

  const plan = weekData.plan;
  const planStatus = plan
    ? `<p class="muted" style="margin-top:12px;">Impostati <strong>${plan.count}</strong> incontri da <strong>${fmtDuration(plan.durationMinutes)}</strong> per questa settimana — ${weekData.bookedCount} prenotat${weekData.bookedCount === 1 ? "o" : "i"}, ${weekData.remaining} ancora prenotabil${weekData.remaining === 1 ? "e" : "i"}.</p>
       <button class="secondary small" data-action="delete-plan" style="margin-top:10px;">Rimuovi piano di questa settimana</button>`
    : `<p class="muted" style="margin-top:12px;">Nessun piano impostato per questa settimana: la studentessa non potrà ancora prenotare nulla.</p>`;

  app.innerHTML = `
    ${flashHtml}

    <div class="card">
      <h2>Le mie disponibilità</h2>
      <p class="muted">Aggiungi le fasce orarie in cui sei libero, poi decidi quanti incontri e di che durata vuoi fissare questa settimana: la studentessa potrà prenotare solo entro quel numero e quella durata.</p>

      <div class="week-nav" style="margin-top:20px;">
        <button class="secondary small" data-action="prev-week">‹ Settimana prec.</button>
        <span class="label">${fmtWeekLabel(weekStart)}</span>
        <button class="secondary small" data-action="next-week">Settimana succ. ›</button>
      </div>

      <h3 style="margin-top:28px;">Piano della settimana</h3>
      <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:flex-end;margin-top:8px;">
        <div>
          <label for="planCount">Numero di incontri</label>
          <input type="number" id="planCount" min="1" max="20" step="1" value="${plan ? plan.count : 1}" style="width:110px;" />
        </div>
        <div>
          <label for="planDuration">Durata di ciascuno (ore)</label>
          <input type="number" id="planDuration" min="0.5" max="8" step="0.5" value="${plan ? minutesToHoursValue(plan.durationMinutes) : "1.5"}" style="width:110px;" />
        </div>
        <button data-action="save-plan">Salva piano</button>
      </div>
      ${planStatus}

      <h3 style="margin-top:28px;">Aggiungi fascia oraria libera</h3>
      <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:flex-end;margin-top:8px;">
        <div>
          <label for="availDate">Data</label>
          <input type="date" id="availDate" value="${weekData.days[0].date}" min="${todayStr()}" />
        </div>
        <div>
          <label for="availStart">Dalle</label>
          <input type="time" id="availStart" value="15:00" />
        </div>
        <div>
          <label for="availEnd">Alle</label>
          <input type="time" id="availEnd" value="18:00" />
        </div>
        <button data-action="add-availability">Aggiungi fascia</button>
      </div>

      <div class="week-grid" style="margin-top:24px;">${weekGrid}</div>
    </div>

    <div class="card">
      <h2>Prenotazioni</h2>
      <p class="muted">Tutte le lezioni prenotate, passate e future.</p>
      <table style="margin-top:20px;">
        <thead><tr><th>Data</th><th>Orario</th><th>Studentessa</th><th>Stato</th><th></th></tr></thead>
        <tbody>${bookingsRows}</tbody>
      </table>
    </div>

    <div class="card">
      <h2>Account studentesse</h2>
      <p class="muted">Crea le credenziali con cui la tua studentessa potrà accedere e prenotare.</p>

      <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:flex-end;margin-top:20px;">
        <div>
          <label for="stName">Nome</label>
          <input type="text" id="stName" placeholder="Es. Giulia" />
        </div>
        <div>
          <label for="stUsername">Username</label>
          <input type="text" id="stUsername" placeholder="Es. giulia" />
        </div>
        <div>
          <label for="stPassword">Password</label>
          <input type="password" id="stPassword" placeholder="Almeno 4 caratteri" />
        </div>
        <button data-action="add-student">Crea account</button>
      </div>

      <hr class="section-divider" />
      <div class="students-list">${studentsRows}</div>
    </div>
  `;

  if (resetPasswordFor) {
    const el = document.getElementById("resetPwInput");
    if (el) el.focus();
  }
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
    } else if (action === "save-plan") {
      const count = parseInt(document.getElementById("planCount").value, 10);
      const durationHours = document.getElementById("planDuration").value;
      const durationMinutes = hoursToMinutes(durationHours);
      if (!Number.isInteger(count) || count < 1) { setFlash("error", "Inserisci un numero di incontri valido."); return; }
      if (!durationMinutes || durationMinutes % 30 !== 0 || durationMinutes < 30) {
        setFlash("error", "La durata deve essere un multiplo di mezz'ora (es. 0.5, 1, 1.5, 2…)."); return;
      }
      await API.call("POST", "/api/admin/weekly-plan", { weekStart, count, durationMinutes });
      await loadAll();
      setFlash("success", "Piano della settimana salvato.");
    } else if (action === "delete-plan") {
      if (!confirm("Rimuovere il piano di questa settimana? Le prenotazioni già fatte restano valide, ma non se ne potranno aggiungere altre finché non imposti un nuovo piano.")) return;
      await API.call("DELETE", `/api/admin/weekly-plan?weekStart=${weekStart}`);
      await loadAll();
      setFlash("success", "Piano rimosso.");
    } else if (action === "add-availability") {
      const date = document.getElementById("availDate").value;
      const start = document.getElementById("availStart").value;
      const end = document.getElementById("availEnd").value;
      if (!date || !start || !end) { setFlash("error", "Compila data, ora di inizio e ora di fine."); return; }
      await API.call("POST", "/api/admin/availability", { date, start, end });
      await loadAll();
      setFlash("success", "Fascia oraria aggiunta.");
    } else if (action === "delete-availability") {
      await API.call("DELETE", `/api/admin/availability?id=${encodeURIComponent(el.dataset.id)}`);
      await loadAll();
    } else if (action === "delete-booking") {
      if (!confirm("Annullare questa prenotazione?")) return;
      await API.call("DELETE", `/api/admin/bookings?id=${encodeURIComponent(el.dataset.id)}`);
      await loadAll();
      setFlash("success", "Prenotazione annullata.");
    } else if (action === "add-student") {
      const name = document.getElementById("stName").value.trim();
      const username = document.getElementById("stUsername").value.trim();
      const password = document.getElementById("stPassword").value;
      if (!name || !username || !password) { setFlash("error", "Compila tutti i campi."); return; }
      await API.call("POST", "/api/admin/students", { name, username, password });
      await loadAll();
      setFlash("success", "Account creato. Comunica alla studentessa username e password.");
    } else if (action === "delete-student") {
      if (!confirm(`Eliminare l'account di ${el.dataset.username}? Verranno rimosse anche le sue prenotazioni.`)) return;
      await API.call("DELETE", `/api/admin/students?username=${encodeURIComponent(el.dataset.username)}`);
      await loadAll();
      setFlash("success", "Account eliminato.");
    } else if (action === "reset-password") {
      resetPasswordFor = el.dataset.username;
      render();
    } else if (action === "cancel-reset-password") {
      resetPasswordFor = null;
      render();
    } else if (action === "confirm-reset-password") {
      const pw = document.getElementById("resetPwInput").value;
      if (pw.length < 4) { setFlash("error", "La password deve avere almeno 4 caratteri."); return; }
      await API.call("POST", "/api/admin/students/reset-password", { username: el.dataset.username, password: pw });
      resetPasswordFor = null;
      setFlash("success", "Password aggiornata.");
    }
  } catch (err) {
    setFlash("error", err.message || "Si è verificato un errore.");
  }
});

loadAll();
setInterval(refreshQuiet, 6000);
