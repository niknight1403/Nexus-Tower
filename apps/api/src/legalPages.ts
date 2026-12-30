export interface LegalConfig {
  name: string;
  address: string;
  email: string;
  phone: string;
}

const MAX_LEGAL_FIELD = 300;

function readField(env: NodeJS.ProcessEnv, key: string): string {
  const raw = env[key];
  if (typeof raw !== "string") return "";
  return raw.trim().slice(0, MAX_LEGAL_FIELD);
}

export function readLegalConfig(env: NodeJS.ProcessEnv = process.env): LegalConfig {
  return {
    name: readField(env, "NEXUS_LEGAL_NAME"),
    address: readField(env, "NEXUS_LEGAL_ADDRESS"),
    email: readField(env, "NEXUS_LEGAL_EMAIL"),
    phone: readField(env, "NEXUS_LEGAL_PHONE"),
  };
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatMultiline(value: string): string {
  return escapeHtml(value).replace(/\r?\n/g, "<br>");
}

function missingFields(cfg: LegalConfig): string[] {
  const missing: string[] = [];
  if (!cfg.name) missing.push("NEXUS_LEGAL_NAME");
  if (!cfg.address) missing.push("NEXUS_LEGAL_ADDRESS");
  if (!cfg.email) missing.push("NEXUS_LEGAL_EMAIL");
  return missing;
}

function contactBlock(cfg: LegalConfig): string {
  const missing = missingFields(cfg);
  const rows: string[] = [];
  if (cfg.name) {
    rows.push(`<div class="row"><dt>Verantwortlich / Name</dt><dd>${escapeHtml(cfg.name)}</dd></div>`);
  }
  if (cfg.address) {
    rows.push(`<div class="row"><dt>Anschrift</dt><dd>${formatMultiline(cfg.address)}</dd></div>`);
  }
  if (cfg.email) {
    const safeEmail = escapeHtml(cfg.email);
    rows.push(`<div class="row"><dt>E-Mail</dt><dd>${safeEmail}</dd></div>`);
  }
  if (cfg.phone) {
    rows.push(`<div class="row"><dt>Telefon</dt><dd>${escapeHtml(cfg.phone)}</dd></div>`);
  }
  if (missing.length === 0) {
    return `<dl class="kv">${rows.join("")}</dl>`;
  }
  const missingList = missing.map((k) => `<code>${escapeHtml(k)}</code>`).join(", ");
  const existing = rows.length ? `<dl class="kv">${rows.join("")}</dl>` : "";
  return `${existing}<div class="notice" role="note"><strong>Hinweis zur Konfiguration:</strong> Folgende Pflichtangaben sind auf dieser Instanz noch nicht über Umgebungsvariablen hinterlegt: ${missingList}. Es werden bewusst keine Platzhalter- oder Fantasiedaten angezeigt.</div>`;
}

function layout(title: string, subtitle: string, appVersion: string, bodyHtml: string): string {
  const safeVersion = escapeHtml(appVersion);
  return `<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>NexusTower OS · ${escapeHtml(title)}</title>
<style>
*{box-sizing:border-box}
body{margin:0;min-height:100vh;background:radial-gradient(640px 420px at 15% 10%,rgba(45,212,191,.18),transparent 65%),radial-gradient(580px 420px at 88% 18%,rgba(139,92,246,.2),transparent 62%),radial-gradient(520px 380px at 50% 95%,rgba(56,189,248,.14),transparent 68%),#0b1020;color:#eef4ff;font-family:Inter,system-ui,-apple-system,sans-serif;padding:24px 16px 40px;line-height:1.58}
.shell{width:100%;max-width:780px;margin:0 auto;background:rgba(15,23,42,.68);backdrop-filter:blur(22px);-webkit-backdrop-filter:blur(22px);border:1px solid rgba(186,230,253,.18);border-radius:22px;padding:26px 24px;box-shadow:0 24px 60px rgba(3,8,20,.65),inset 0 1px 0 rgba(255,255,255,.1)}
.brand{display:flex;align-items:center;gap:12px;margin-bottom:18px;flex-wrap:wrap}
.spire{width:38px;height:38px;border-radius:12px;display:grid;place-items:center;background:linear-gradient(135deg,rgba(45,212,191,.2),rgba(139,92,246,.24));border:1px solid rgba(125,211,252,.32);flex-shrink:0}
h1{margin:0;font-size:22px;letter-spacing:-.02em;font-weight:700}
.ver{display:inline-flex;align-items:center;gap:5px;font-size:11px;font-weight:600;color:#7dd3fc;letter-spacing:.04em;text-transform:uppercase;margin-top:2px}
.ver::before{content:"";width:6px;height:6px;border-radius:99px;background:#2dd4bf;box-shadow:0 0 8px #2dd4bf}
.lead{margin:0 0 20px;font-size:14px;color:#b8c8df}
h2{margin:22px 0 8px;font-size:15px;font-weight:650;color:#7dd3fc;letter-spacing:-.01em}
p,li{margin:0 0 10px;font-size:14px;color:#d6e2f2}
ul{margin:0 0 12px;padding-left:20px}
code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.5px;background:rgba(8,14,28,.7);border:1px solid rgba(148,197,255,.18);padding:1px 6px;border-radius:6px;color:#a5f3fc}
.kv{margin:8px 0 14px;display:grid;gap:8px;background:rgba(8,14,28,.55);border:1px solid rgba(148,197,255,.18);border-radius:14px;padding:14px 16px}
.row{display:grid;gap:2px}
.row dt{font-size:11.5px;text-transform:uppercase;letter-spacing:.05em;color:#8fa6c6;font-weight:600}
.row dd{margin:0;font-size:14px;color:#eef4ff;overflow-wrap:anywhere}
.notice{margin:10px 0 14px;padding:12px 14px;border-radius:12px;background:rgba(56,189,248,.1);border:1px solid rgba(125,211,252,.28);color:#d8ecff;font-size:13px}
nav{display:flex;flex-wrap:wrap;gap:14px;margin-top:26px;padding-top:16px;border-top:1px solid rgba(148,197,255,.16);font-size:13px}
nav a{color:#7dd3fc;text-decoration:none;font-weight:500}
nav a:hover{text-decoration:underline}
@media (max-width:480px){.shell{padding:20px 16px;border-radius:18px}h1{font-size:19px}}
@media (prefers-reduced-motion:reduce){*{transition:none}}
</style></head><body><main class="shell">
<div class="brand"><div class="spire" aria-hidden="true"><svg width="20" height="22" viewBox="0 0 20 22" fill="none"><path d="M10 1L18 6V16L10 21L2 16V6L10 1Z" stroke="#5eead4" stroke-width="1.5" fill="rgba(56,189,248,0.16)"/><path d="M10 1V21M2 6L10 11L18 6" stroke="#c4b5fd" stroke-width="1.1"/></svg></div><div><h1>${escapeHtml(title)}</h1><span class="ver">NexusTower OS ${safeVersion} · ${escapeHtml(subtitle)}</span></div></div>
${bodyHtml}
<nav aria-label="Rechtliches und Navigation">
<a href="/">Zur Anmeldung</a>
<a href="/privacy">Datenschutz</a>
<a href="/impressum">Impressum</a>
</nav>
</main></body></html>`;
}

export function privacyPage(env: NodeJS.ProcessEnv = process.env, appVersion = "0.6.2"): string {
  const cfg = readLegalConfig(env);
  const body = `<p class="lead">Diese Datenschutzerklärung erläutert sachlich, welche personenbezogenen und technischen Daten beim Betrieb von NexusTower OS verarbeitet werden.</p>
<h2>1. Verantwortliche Stelle</h2>
${contactBlock(cfg)}
<h2>2. Verarbeitete Daten und Zweck</h2>
<ul>
<li><strong>Anmelde- und Kontodaten:</strong> E-Mail-Adresse (bzw. bei aktiviertem OIDC die verifizierte Kennung <code>issuer</code>/<code>subject</code>) sowie die zugewiesene Rolle (<code>owner</code>, <code>editor</code>, <code>viewer</code>) zur Zugriffskontrolle.</li>
<li><strong>Passwörter:</strong> Werden niemals im Klartext gespeichert, sondern ausschließlich als zufällig gesalzener <code>scrypt</code>-Hash (<code>N=16384</code>, <code>r=8</code>, <code>p=1</code>, 64 Bytes).</li>
<li><strong>Sitzungs-Cookie (<code>nexus_session</code>):</strong> Technisch notwendiges, HMAC-SHA-256-signiertes Cookie mit <code>HttpOnly</code>, <code>Path=/</code>, <code>SameSite=Lax</code> und einer Gültigkeit von 8 Stunden (<code>Max-Age=28800</code>); über HTTPS zusätzlich mit <code>Secure</code>.</li>
<li><strong>Schutz vor Fehlversuchen:</strong> Kurzzeitige Zählung fehlgeschlagener Anmeldeversuche im Arbeitsspeicher (Sperrfenster nach 5 Fehlversuchen für 15 Minuten).</li>
<li><strong>Betriebs- und Projektdaten:</strong> Vom Betreiber bzw. angemeldeten Konten ausgelöste Läufe, Checkpoints, Audit-Ereignisse und Konfigurationen in der angebundenen PostgreSQL-Datenbank (lokal alternativ PGlite).</li>
<li><strong>Server- und Sicherheitslogs:</strong> Beim Aufruf verarbeitet der Hosting-Anbieter technisch notwendige Verbindungsdaten (z. B. IP-Adresse, Zeitstempel, HTTP-Status) zur Auslieferung und Störungsanalyse.</li>
</ul>
<h2>3. Keine Werbe-Tracker oder Dritt-Analytics</h2>
<p>NexusTower OS setzt <strong>keine</strong> Werbe-Cookies, <strong>keine</strong> Reichweitenmessung und <strong>keine</strong> externen Tracking- oder Font-CDNs auf diesen Seiten ein. Die Android-App deaktiviert Cloud-Backups (<code>allowBackup="false"</code>) und unverschlüsselten Klartextverkehr (<code>usesCleartextTraffic="false"</code>).</p>
<h2>4. Hosting und Übermittlung</h2>
<p>In der gehosteten Standardkonfiguration läuft die Anwendung auf <strong>Render</strong> (Region Frankfurt, TLS-verschlüsselt). Dabei werden Daten auf Grundlage von Art. 6 Abs. 1 lit. b und lit. f DSGVO ausschließlich zum sicheren Betrieb der Plattform verarbeitet. Bitte beachten Sie, dass eine kostenlose PostgreSQL-Testinstanz zeitlich befristet sein kann (siehe Betriebsdokumentation).</p>
<h2>5. Speicherdauer</h2>
<ul>
<li>Sitzungen (<code>nexus_session</code>): maximal 8 Stunden bzw. bis zur Abmeldung (<code>/auth/logout</code>) oder einem Server-Neustart.</li>
<li>Konto- und Projektdaten: bis zur Löschung durch die verantwortliche Stelle.</li>
</ul>
<h2>6. Ihre Rechte</h2>
<p>Sie haben im Rahmen der DSGVO das Recht auf Auskunft (Art. 15), Berichtigung (Art. 16), Löschung (Art. 17), Einschränkung der Verarbeitung (Art. 18), Datenübertragbarkeit (Art. 20) sowie Widerspruch (Art. 21). Zudem besteht ein Beschwerderecht bei einer Datenschutz-Aufsichtsbehörde (Art. 77 DSGVO). Wenden Sie sich dafür an die unter Abschnitt 1 genannte Kontaktstelle.</p>`;
  return layout("Datenschutzerklärung", "DSGVO", appVersion, body);
}

export function impressumPage(env: NodeJS.ProcessEnv = process.env, appVersion = "0.6.2"): string {
  const cfg = readLegalConfig(env);
  const body = `<p class="lead">Angaben gemäß § 5 Digitale-Dienste-Gesetz (DDG).</p>
<h2>1. Anbieter / Betreiber</h2>
${contactBlock(cfg)}
<h2>2. Hinweis zur Kontaktaufnahme</h2>
<p>Elektronische Anfragen richten Sie bitte an die oben angegebene E-Mail-Adresse. Soweit Pflichtangaben noch nicht über die Laufzeit-Umgebungsvariablen (<code>NEXUS_LEGAL_NAME</code>, <code>NEXUS_LEGAL_ADDRESS</code>, <code>NEXUS_LEGAL_EMAIL</code>, optional <code>NEXUS_LEGAL_PHONE</code>) gepflegt wurden, gilt diese Seite als nicht abschließend befüllte Vorlage.</p>
<h2>3. Projekt- und Quellcode-Information</h2>
<p>NexusTower OS wird als privates/technisches Test- und Steuerungsprojekt betrieben. Es erfolgt kein kommerzielles Waren- oder Endkundenangebot über diese Anmelde-Instanz. Die Freigabesicherung <code>F46-Guard</code> bleibt im Quellcode unverändert gesperrt.</p>
<h2>4. Haftung für Inhalte und Links</h2>
<p>Als Diensteanbieter sind wir gemäß den allgemeinen Gesetzen für eigene Inhalte auf diesen Seiten verantwortlich. Für Inhalte externer Websites, auf die direkt oder indirekt verwiesen wird, sind ausschließlich deren jeweilige Betreiber verantwortlich.</p>`;
  return layout("Impressum", "§ 5 DDG", appVersion, body);
}
