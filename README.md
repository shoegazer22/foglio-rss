# Foglio — Lettore RSS Personale Low-Noise

Lettore RSS personale pensato come **edizione quotidiana finita** (30–45 minuti al giorno), con PWA statica iPad-first in `public/` e aggiornamento automatico una volta al giorno tramite GitHub Actions + GitHub Pages.

## Struttura del progetto

- `feeds.json` — elenco delle fonti organizzate per categoria (`Saggi & Idee`, `Economia & News`, `Oggi - News`, `Podcast`, `Video`)
- `fetch_feeds.py` — scarica i feed, pulisce/sanifica l'HTML già presente nei feed, deduplica per link, applica il cap di categoria e genera `public/data.json` + `feeds.opml`
- `public/` — web app statica PWA (`index.html`, `styles.css`, `app.js`, `manifest.json`, `sw.js`, `icons/`, `data.json`)
- `.github/workflows/update-feeds.yml` — aggiornamento automatico giornaliero alle **06:00 UTC** (07:00 CET / 08:00 CEST) e deploy su GitHub Pages

## Uso in locale

```bash
pip install -r requirements.txt
python3 fetch_feeds.py
python3 -m http.server 8765 --directory public
```

Poi apri `http://127.0.0.1:8765/`.

---

## 1. Inizializzare Git e collegare un nuovo repository GitHub

1. Crea un nuovo repository vuoto su GitHub (senza README, `.gitignore` o licenza), ad esempio `foglio-rss`.
2. Nella cartella del progetto esegui:

```bash
git init
git add .
git commit -m "feat: lettore RSS low-noise e PWA iniziale"
git branch -M main
git remote add origin https://github.com/<TUO-USERNAME>/<NOME-REPO>.git
git push -u origin main
```

---

## 2. Attivare GitHub Pages e i permessi del workflow

1. **Attiva GitHub Pages tramite Actions**:
   - Apri il repository su GitHub → **Settings** → **Pages**.
   - In **Build and deployment → Source**, seleziona **GitHub Actions**.
2. **Abilita i permessi di scrittura per i workflow**:
   - Vai su **Settings** → **Actions** → **General**.
   - In **Workflow permissions**, seleziona **Read and write permissions** e clicca **Save**.
3. **Esegui il primo deploy manuale**:
   - Vai nella scheda **Actions** → seleziona **Aggiorna Feed e Deploy GitHub Pages** → clicca **Run workflow** → **Run workflow**.
   - Al termine troverai l'URL pubblico della PWA direttamente nello step di deploy (es. `https://<TUO-USERNAME>.github.io/<NOME-REPO>/`).
   - Da quel momento il workflow girerà in automatico ogni mattina alle **06:00 UTC**.

---

## 3. Aggiungere la PWA alla schermata Home

### iPad e iPhone (iPadOS / iOS)
1. Apri l'URL di GitHub Pages in **Safari** (richiesto su iOS/iPadOS per l'installazione PWA).
2. Tocca l'icona **Condividi** (il quadrato con la freccia verso l'alto).
3. Scorri e tocca **Aggiungi alla schermata Home**.
4. Conferma il nome (**Foglio**) e tocca **Aggiungi**: si aprirà a schermo intero senza barra del browser e manterrà in cache offline l'ultima copia di `data.json`.

### Android
1. Apri l'URL in **Chrome** (o altro browser compatibile).
2. Tocca il menu **⋮** in alto a destra.
3. Tocca **Installa app** oppure **Aggiungi a schermata Home** e conferma.

### PC (macOS / Linux / Windows)
1. Apri l'URL in **Chrome**, **Edge** o **Brave**.
2. Clicca sull'icona **Installa** nella parte destra della barra degli indirizzi (oppure menu **⋮** → **Trasmetti, salva e condividi** → **Installa pagina come app**).
