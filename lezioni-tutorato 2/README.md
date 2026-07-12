# Prenotazione lezioni di tutorato

Web app per organizzare le lezioni settimanali: tu (tutor) dichiari le tue
fasce orarie disponibili e decidi — settimana per settimana — quanti
incontri fissare e quanto devono durare (in multipli di mezz'ora); la tua
studentessa prenota, dentro le fasce libere, solo gli orari che
rispettano quel numero e quella durata. Niente più conflitti avanti e
indietro su WhatsApp: ognuno vede in tempo reale cosa è ancora libero.

Due ruoli, ciascuno con il proprio account (username + password):

- **Tutor (admin)** — dichiara le disponibilità settimana per settimana,
  imposta il "piano della settimana" (numero di incontri e durata di
  ciascuno), vede tutte le prenotazioni, può annullarle, crea/gestisce gli
  account delle studentesse.
- **Studentessa (student)** — vede, settimana per settimana, gli orari di
  inizio prenotabili (già della durata fissata dal tutor) e ne sceglie
  fino al numero massimo consentito quella settimana; vede e può
  annullare le proprie prenotazioni.

Stile grafico minimale (stesso stile "Keynote" della web app dei quiz di
Analisi Matematica). Nessuna dipendenza esterna: è un unico server
Node.js (modulo `http` nativo), quindi non serve `npm install`.

## Avvio rapido (in locale)

```
node server.js
```

Il server parte sulla porta 3000 (o quella indicata da `PORT`).

- Pagina di accesso: `http://localhost:3000/`
- Al primo avvio viene creato automaticamente un account tutor:
  - username: `prof` (personalizzabile con la variabile d'ambiente `ADMIN_USERNAME`)
  - password: `tutorato2026` (personalizzabile con `ADMIN_PASSWORD`)
  - Esempio: `ADMIN_USERNAME=marco ADMIN_PASSWORD=nuovapassword node server.js`

L'account tutor viene creato **una sola volta**: se cambi le variabili
d'ambiente dopo il primo avvio, non ha più effetto (l'account esiste già
in `data/users.json`). Per cambiare la password del tutor in un secondo
momento, modifica direttamente `data/users.json` oppure cancella il file
(perderai anche gli account studentesse e tutte le prenotazioni) e
riavvia il server.

## Come si usa

1. Il tutor apre `/`, accede con le proprie credenziali e finisce sul
   pannello docente (`/admin.html`).
2. Nella sezione **"Account studentesse"** crea un account per la tua
   studentessa (nome, username, password) e comunicale le credenziali.
3. Nella sezione **"Le mie disponibilità"**, per la settimana che stai
   guardando (navigabile con "Settimana prec./succ."):
   - imposta il **"Piano della settimana"**: quanti incontri vuoi fissare
     e quanto deve durare ciascuno (in ore, a passi di mezz'ora: 0.5, 1,
     1.5, 2…). Puoi cambiarlo in qualsiasi momento; se lo rimuovi, la
     studentessa non potrà più prenotare nulla per quella settimana (le
     prenotazioni già fatte restano valide).
   - aggiungi le fasce orarie in cui sei libero (data + ora di inizio +
     ora di fine): sono il "contenitore" dentro cui verranno proposti gli
     orari di inizio prenotabili. Ogni fascia si può rimuovere con la ✕.
4. La studentessa apre `/`, accede con le sue credenziali e finisce sulla
   propria pagina (`/student.html`), dove vede — settimana per settimana —
   quanti incontri le restano da prenotare e gli orari di inizio
   disponibili (già delle durata giusta, calcolati automaticamente ogni
   mezz'ora dentro le tue fasce libere). Cliccando su uno di questi orari
   conferma la prenotazione in un click.
5. Il server ricalcola sempre gli orari liberi sottraendo le prenotazioni
   esistenti e verifica il numero massimo di incontri per quella
   settimana, quindi due richieste (anche quasi simultanee) non possono
   mai generare un doppio impegno o superare il numero di incontri
   fissato.
6. Entrambi i pannelli mostrano le prenotazioni (passate e future) e
   permettono di annullarle: il tutor può annullare qualsiasi
   prenotazione, la studentessa solo le proprie (annullare libera anche
   un posto nel conteggio settimanale). Le pagine si aggiornano
   automaticamente ogni 6 secondi, così se uno dei due prenota o annulla
   qualcosa l'altro se ne accorge senza dover ricaricare la pagina
   (a meno che non stia scrivendo in un campo in quel momento, per non
   perdere quello che sta digitando).
7. Il tutor può in qualsiasi momento reimpostare la password di una
   studentessa o eliminarne l'account (questo cancella anche tutte le
   sue prenotazioni).

Tutti i dati (account, disponibilità, piani settimanali, prenotazioni)
sono salvati su disco in `data/users.json`, `data/availability.json`,
`data/weekly_plans.json` e `data/bookings.json`, quindi sopravvivono a un
normale riavvio del processo Node in locale. Le sessioni di accesso (il
"sei loggato") invece **non** sono salvate su disco: se il server si
riavvia, tutti devono rifare il login (le prenotazioni e le disponibilità
restano comunque intatte). **Attenzione se usi il piano gratuito di
Render**: leggi la sezione dedicata più sotto.

## Come funziona il calcolo degli orari disponibili

Per ogni giorno, il server prende le fasce dichiarate dal tutor, le unisce
se si sovrappongono, e sottrae tutte le prenotazioni già esistenti in
quel giorno: il risultato sono gli intervalli effettivamente ancora
liberi. Dentro ciascuno di questi intervalli, il server genera gli orari
di inizio prenotabili facendo scorrere una finestra della durata fissata
dal piano della settimana a passi di 30 minuti (es. con fasce 15:00–18:00
e durata 1h30, gli orari proposti sono 15:00, 15:30, 16:00 e 16:30 — ogni
scelta occupa fino alla fine 1h30 dopo). Quando la studentessa invia una
richiesta di prenotazione, il server la accetta solo se l'orario scelto
rientra interamente in uno di questi intervalli liberi ricalcolati al
momento *e* se non ha già raggiunto il numero massimo di incontri per
quella settimana (non si fida di quello che il browser aveva mostrato
qualche secondo prima): questo evita sia doppie prenotazioni sia
sforamenti del numero di incontri concordato, anche in caso di richieste
quasi simultanee.

## Deploy

### Opzione A — solo in locale (più semplice)

1. Installa Node.js (se non ce l'hai già): [nodejs.org](https://nodejs.org).
2. Estrai questa cartella, apri un terminale al suo interno e lancia
   `node server.js`.
3. Sul tuo computer apri `http://localhost:3000`. Se la tua studentessa
   deve accedere da un altro dispositivo sulla stessa rete Wi-Fi, usa
   l'indirizzo IP locale del tuo computer al posto di `localhost` (es.
   `http://192.168.1.23:3000`).
4. Va benissimo per un uso saltuario; se invece volete accedere da reti
   diverse (es. lei da casa sua) serve pubblicare l'app online — vedi
   Opzione B.

### Opzione B — Render.com (URL stabile, raggiungibile da chiunque)

1. Crea un account gratuito su render.com (con GitHub, GitLab o Google,
   senza carta di credito).
2. Carica questa cartella su un repository GitHub (puoi usare "Add file
   → Upload files" direttamente dal sito di GitHub, senza riga di
   comando).
3. Su Render: "New +" → "Web Service" → collega il repository.
   - Build command: (lascialo vuoto, non serve)
   - Start command: `node server.js`
4. Facoltativo: aggiungi le variabili d'ambiente `ADMIN_USERNAME` e
   `ADMIN_PASSWORD` per scegliere tu le credenziali del tutor fin dal
   primo avvio (altrimenti restano quelle di default indicate sopra, e
   puoi comunque creare/gestire l'account studentessa dal pannello).
5. Deploy. Render ti darà un URL pubblico (es.
   `https://lezioni-tutorato.onrender.com`): condividilo con la tua
   studentessa, ognuno accede con le proprie credenziali dalla stessa
   pagina (`/`).

### Perdita dei dati su Render (piano free)

Il piano gratuito di Render ha il disco "effimero": non è garantito che
sopravviva quando il servizio si riaddormenta dopo 15 minuti di
inattività e poi riparte alla richiesta successiva. In quel momento il
processo Node riparte da zero e i file in `data/` potrebbero tornare
vuoti, perdendo account, disponibilità e prenotazioni create fino a quel
momento.

Se ti serve continuità nel tempo (più settimane), hai due strade:

1. **Piano gratuito + attenzione**: usa un servizio di "ping" gratuito
   (es. UptimeRobot, cron-job.org) che richiama il tuo URL ogni 10 minuti,
   evitando che si addormenti (non protegge comunque da un nuovo deploy,
   che azzera lo stato).
2. **Soluzione definitiva**: passa a un piano Render a pagamento (es.
   "Starter") e aggiungi un "Persistent Disk" montato sulla cartella
   `data/` del servizio — a quel punto lo stato sopravvive sia ai riavvii
   sia ai nuovi deploy. Per un uso continuativo settimanale è la scelta
   più tranquilla.
