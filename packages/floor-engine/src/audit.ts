// Path evidence only. Never infer deployment, compliance or revenue from filenames.
export const signals: Record<number,RegExp> = {
6:/api|server|routes/i,7:/\.tsx$|\.css$|frontend/i,8:/migration|\.sql$|schema/i,
11:/security|codeql|sast/i,12:/privacy|consent|datenschutz/i,13:/licen[cs]e|lock\.json/i,
14:/cache|bench|performance/i,15:/androidmanifest|gradle|webmanifest/i,
16:/render\.yaml|vercel\.json|railway/i,17:/workflows\/|gitlab-ci|jenkinsfile/i,
18:/nginx|caddy|traefik/i,19:/telemetry|logger|metrics/i,20:/backup|restore|checkpoint/i,
21:/budget|cost|quota/i,22:/vault|secrets?|\.env\.example/i,24:/\.(png|webp|svg|mp4)$/i,
25:/onboard|welcome|tutorial/i,26:/i18n|locales?|l10n/i,27:/docs\/|readme|wiki/i,
28:/experiment|ab-test/i,29:/issue_template|feedback|bug_report/i,30:/feature.?flag|toggles/i,
32:/stripe|digistore/i,33:/hubspot|crm|lead/i,34:/email|mailer|resend/i,35:/affiliate|partner/i,
36:/upsell|cross.?sell/i,37:/churn|retention/i,39:/competitor|competition/i,40:/trend|niche/i,
41:/workspace|submodule|\.gitmodules/i,42:/openapi|swagger/i,43:/support|helpdesk|faq/i,
44:/influencer|presskit/i,45:/forecast|kpi/i,47:/risk|finance/i,48:/conflict|codeowners|\.gitattributes/i
};
export function audit(id:number, paths:unknown){
 const re=signals[id];
 if(!re || !Array.isArray(paths)||!paths.every(p=>typeof p==="string"))
 return {blocked:true,message:"Kein gültiger Dateibaum für diese Prüfung."};
 const hits=paths.filter(p=>re.test(p));
 return {message:hits.length+" passende Pfade in "+paths.length+" Dateien. Nur Namensprüfung, keine Funktionsabnahme.",evidence:hits.slice(0,8)};
}
