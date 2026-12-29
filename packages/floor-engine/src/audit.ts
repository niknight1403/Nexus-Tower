// File names are a fallback for mobile QuickCheck and older reports.
export const signals: Record<number, RegExp> = {
  6: /api|server|routes/i,
  7: /\.tsx$|\.css$|frontend/i,
  8: /migration|\.sql$|schema/i,
  11: /security|codeql|sast/i,
  12: /privacy|consent|datenschutz/i,
  13: /licen[cs]e|lock\.json/i,
  14: /cache|bench|performance/i,
  15: /androidmanifest|gradle|webmanifest/i,
  16: /render\.yaml|vercel\.json|railway/i,
  17: /workflows\/|gitlab-ci|jenkinsfile/i,
  18: /nginx|caddy|traefik/i,
  19: /telemetry|logger|metrics/i,
  20: /backup|restore|checkpoint/i,
  21: /budget|cost|quota/i,
  22: /vault|secrets?|\.env\.example/i,
  24: /\.(png|webp|svg|mp4)$/i,
  25: /onboard|welcome|tutorial/i,
  26: /i18n|locales?|l10n/i,
  27: /docs\/|readme|wiki/i,
  28: /experiment|ab-test/i,
  29: /issue_template|feedback|bug_report/i,
  30: /feature.?flag|toggles/i,
  32: /stripe|digistore/i,
  33: /hubspot|crm|lead/i,
  34: /email|mailer|resend/i,
  35: /affiliate|partner/i,
  36: /upsell|cross.?sell/i,
  37: /churn|retention/i,
  39: /competitor|competition/i,
  40: /trend|niche/i,
  41: /workspace|submodule|\.gitmodules/i,
  42: /openapi|swagger/i,
  43: /support|helpdesk|faq/i,
  44: /influencer|presskit/i,
  45: /forecast|kpi/i,
  47: /risk|finance/i,
  48: /conflict|codeowners|\.gitattributes/i,
};

const criteria: Record<number, string> = {
  6: "Routenregistrierung",
  7: "Barrierefreiheit oder responsive Darstellung",
  8: "Tabellen- oder Indexdefinition",
  11: "Statische Sicherheitsprüfung",
  12: "Einwilligung und Widerruf in derselben Datei",
  13: "Lizenzangabe",
  14: "Cache-Steuerung",
  15: "Manifest oder Build-Konfiguration",
  16: "Kostenloser Tarif in der Konfiguration",
  17: "Runner und Arbeitsschritt",
  18: "Proxy- oder TLS-Konfiguration",
  19: "Logging- oder Metrikaufruf",
  20: "Sicherung oder Checkpoint",
  21: "Kontingent und Grenzwert",
  22: "Referenz auf einen Secret-Speicher",
  24: "SVG mit Viewport oder Namensraum",
  25: "Einführung mit Schritten oder Überspringen",
  26: "Lokalisierungsaufruf",
  27: "Einrichtungsbefehl",
  28: "Experiment mit Variante oder Kontrollgruppe",
  29: "Reproduktions- oder Erwartungsfeld",
  30: "Feature-Schalter",
  32: "Zahlungsschnittstelle",
  33: "CRM- oder Lead-Integration",
  34: "Mailversand",
  35: "Partner- oder Empfehlungskennung",
  36: "Zusatzverkauf mit Angebot",
  37: "Bindungs- oder Abwanderungskennzahl",
  39: "Wettbewerbsvergleich",
  40: "Trend- oder Nischennachfrage",
  41: "Workspace oder Submodul",
  42: "API-Beschreibung mit Pfaden",
  43: "Supportkanal",
  44: "Kampagne oder Pressekontakt",
  45: "Kennzahl mit Ziel- oder Istwert",
  47: "Finanz- oder Risikoplanung",
  48: "Unaufgelöste Git-Konfliktmarker",
};
function record(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === "object" && !Array.isArray(x);
}
export function audit(id: number, source: unknown) {
  const re = signals[id];
  const paths = record(source) ? source.files : source;
  if (
    !re ||
    !Array.isArray(paths) ||
    !paths.every((p) => typeof p === "string")
  )
    return {
      blocked: true,
      message: "Kein gültiger Dateibaum für diese Prüfung.",
    };
  const checks = record(source) ? source.contentChecks : undefined;
  if (checks !== undefined) {
    const raw = record(checks) && record(checks.hits) ? checks.hits[id] : null;
    const invalid = {
      blocked: true,
      message: "Ungültige Inhaltsprüfung. Projekt erneut einlesen.",
    };
    if (
      !record(checks) ||
      checks.version !== 1 ||
      typeof checks.checked !== "number" ||
      !Number.isSafeInteger(checks.checked) ||
      checks.checked < 0 ||
      checks.checked > paths.length ||
      typeof checks.exhausted !== "boolean" ||
      !Array.isArray(raw) ||
      raw.length > 5 ||
      raw.length > checks.checked
    )
      return invalid;
    const evidence = [];
    for (const point of raw) {
      if (
        !record(point) ||
        typeof point.path !== "string" ||
        !paths.includes(point.path) ||
        !Array.isArray(point.lines) ||
        !point.lines.length ||
        point.lines.length > 3 ||
        !point.lines.every(
          (n) => Number.isSafeInteger(n) && n >= 1 && n <= 250001,
        )
      )
        return invalid;
      evidence.push({ path: point.path, lines: point.lines });
    }
    const incomplete = checks.exhausted || checks.checked < paths.length;
    return {
      message:
        criteria[id] +
        " · " +
        checks.checked +
        " von " +
        paths.length +
        " Dateien statisch geprüft. " +
        (checks.exhausted ? "Scanlimit erreicht. " : "") +
        (evidence.length
          ? id === 48
            ? "Konfliktmarker prüfen und auflösen. "
            : "Treffer manuell prüfen. "
          : "Kein Treffer im geprüften Teil. ") +
        "Keine Funktionsabnahme.",
      mode: "content",
      incomplete,
      evidence,
      blocked: !checks.checked || (id === 48 && evidence.length > 0),
    };
  }
  const hits = paths.filter((p) => re.test(p));
  return {
    message:
      hits.length +
      " passende Pfade in " +
      paths.length +
      " Dateien. Nur Namensprüfung, keine Funktionsabnahme.",
    mode: "paths",
    evidence: hits.slice(0, 8),
  };
}
