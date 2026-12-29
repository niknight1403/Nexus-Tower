"""Bounded local evidence extraction. Never return matched text or execute imports."""
from pathlib import Path

# At least one literal per group must occur in the same file. These are indicators,
# not claims of correctness, performance, deployment, earnings or legal compliance.
RULES = {
    6: (("app.get(", "app.post(", "router.get(", "router.post(", "@getmapping", "@app.route("),),
    7: (("aria-label", "role=", "contentdescription", "@media", "prefers-color-scheme"),),
    8: (("create table ", "create index ", "alter table ", "pgtable(", "sqlitetable("),),
    11: (("codeql-action/", "npm audit", "pip-audit", "trivy ", "dependabot"),),
    12: (("consent", "einwilligung"), ("withdraw", "widerruf", "revoke", "ablehnen", "reject")),
    13: (('"license":', "spdx-license-identifier:", "permission is hereby granted", "apache license"),),
    14: (("cache-control", "staletime:", "memoize(", "redis.set(", "stale-while-revalidate"),),
    15: (("<manifest ", "com.android.application", '"start_url"'), ("<application", "compilesdk", '"icons"')),
    16: (("plan: free", '"plan": "free"', "free_tier", "free-tier", "instance_class: f1"),),
    17: (("runs-on:", "stages:"), ("run:", "uses:", "script:")),
    18: (("proxy_pass ", "reverse_proxy ", "ssl_certificate ", "tls.certresolver"),),
    19: (("logger.info(", "logger.error(", "opentelemetry", "prometheus_client", "gettracer("),),
    20: (("pg_dump ", "pg_restore ", "backupdatabase(", "insert into checkpoints", "vacuum into "),),
    21: (("budget", "quota", "cost_limit"), ("limit", "max_", "exceeded", "überschritten", "remaining")),
    22: (("secrets.", "secretkeyref:", "vault.read(", "getsecretvalue", "keyvault"),),
    24: (("<svg",), ("viewbox=", "xmlns=")),
    25: (("onboarding", "tutorial", "einführung"), ("step", "schritt", "überspringen", "skip")),
    26: (("i18next", "gettext(", "localizationsdelegates", "intl.numberformat", "formatmessage("),),
    27: (("npm ci", "npm install", "pip install", "pnpm install", "docker compose up", "./gradlew "),),
    28: (("experiment", "ab_test", "a/b"), ("variant", "control", "treatment", "kontrollgruppe")),
    29: (("steps to reproduce", "reproduktionsschritte", "schritte zum reproduzieren", "expected behavior"),),
    30: (("featureflag", "feature_flag", "featuretoggle", "launchdarkly", "isfeatureenabled("),),
    32: (("stripe.checkout", "stripe.webhooks", "checkout.session.completed", "digistore24"),),
    33: (("api.hubapi.com", "hubspot", "lead_score", "leadscore", "crm/v3/objects"),),
    34: (("sendmail(", "smtp.", "resend.emails.send(", "sendgrid", "smtplib"),),
    35: (("affiliate_id", "referral_code", "referralcode", "partner_id", "affiliate-link"),),
    36: (("upsell", "cross-sell", "cross_sell", "crosssell"), ("offer", "angebot", "product", "upgrade")),
    37: (("churn", "retention", "kündigung"), ("rate", "cancel", "cohort", "kohorte", "rückgewinnung")),
    39: (("competitor", "wettbewerber", "konkurrenz"), ("vergleich", "preis", "comparison", "price", "feature")),
    40: (("trend", "nische", "niche"), ("keyword", "suchvolumen", "volume", "nachfrage", "demand")),
    41: (('"workspaces":', "[submodule ", "workspace:*", "workspace:^", "includebuild("),),
    42: (("openapi:", '"openapi":', "swagger:"), ("paths:", '"paths":')),
    43: (("helpdesk", "zendesk", "support_ticket", "ticket_id", "faqpage", "support@"),),
    44: (("influencer", "presskit", "pressemappe"), ("campaign", "kampagne", "kontakt", "contact")),
    45: (("forecast", "prognose", "kpi"), ("target", "ziel", "actual", "umsatz", "revenue")),
    47: (("cashflow", "cash_flow", "liquidität", "runway", "risk_register", "risikoregister"),),
    48: (("<<<<<<< ",), ("=======",), (">>>>>>> ",)),
}
ALLOWED = set(".py .js .jsx .ts .tsx .mjs .cjs .go .php .rs .rb .kt .kts .java .swift .dart .sql .css .html .vue .svelte .json .xml .gradle .svg .md .txt .rst .toml .yml .yaml .sh .conf .webmanifest .properties".split())
SPECIAL = {"license", "copying", "readme", "caddyfile", "dockerfile", ".gitmodules", "jenkinsfile"}


class ContentChecks:
    def __init__(self):
        self.hits = {str(n): [] for n in RULES}
        self.checked = 0
        self.remaining = 4 * 1024 * 1024
        self.exhausted = False

    def inspect(self, name, path):
        if (name in {"packages/floor-engine/src/audit.ts","packages/floor-engine/src/floors.json","db/seed_floors.sql"} or path.name.startswith(".env") or path.name in ("package-lock.json", "content_checks.py")
                or path.name.endswith((".min.js", ".min.css"))
                or any(p in {"vendor", "node_modules", "dist", "build", "tests", "__tests__"} for p in Path(name).parts)
                or (path.suffix.lower() not in ALLOWED and path.name.lower() not in SPECIAL)):
            return
        if self.checked >= 2000 or path.stat().st_size > self.remaining:
            self.exhausted = True
            return
        raw = path.read_bytes()
        self.remaining -= len(raw)
        if b"\x00" in raw:
            return
        try:
            text = raw.decode("utf-8").lower()
        except UnicodeDecodeError:
            return
        self.checked += 1
        for floor, groups in RULES.items():
            hits = self.hits[str(floor)]
            if len(hits) >= 5:
                continue
            lines = []
            for group in groups:
                pos = next((p for marker in group if (p := text.find(marker)) >= 0), None)
                if pos is None:
                    break
                lines.append(1 + text.count("\n", 0, pos))
            else:
                hits.append({"path": name, "lines": sorted(set(lines))})

    def report(self):
        return {"version": 1, "checked": self.checked, "exhausted": self.exhausted, "hits": self.hits}
