// Pagina di login: se una sessione valida esiste già, reindirizza subito
// alla dashboard corretta; altrimenti gestisce l'invio del form.

(async function init() {
  if (API.token()) {
    try {
      const me = await API.call("GET", "/api/auth/me");
      window.location.href = me.role === "admin" ? "/admin.html" : "/student.html";
      return;
    } catch (e) {
      API.clearSession();
    }
  }
})();

const usernameEl = document.getElementById("username");
const passwordEl = document.getElementById("password");
const errorEl = document.getElementById("error");
const btn = document.getElementById("loginBtn");

function showError(msg) {
  errorEl.textContent = msg;
  errorEl.style.display = "block";
}

async function doLogin() {
  errorEl.style.display = "none";
  const username = usernameEl.value.trim();
  const password = passwordEl.value;
  if (!username || !password) {
    showError("Inserisci username e password.");
    return;
  }
  btn.disabled = true;
  try {
    const data = await API.call("POST", "/api/auth/login", { username, password });
    API.setSession(data);
    window.location.href = data.role === "admin" ? "/admin.html" : "/student.html";
  } catch (e) {
    showError(e.message || "Accesso non riuscito.");
    btn.disabled = false;
  }
}

btn.addEventListener("click", doLogin);
passwordEl.addEventListener("keydown", (e) => { if (e.key === "Enter") doLogin(); });
usernameEl.addEventListener("keydown", (e) => { if (e.key === "Enter") passwordEl.focus(); });
