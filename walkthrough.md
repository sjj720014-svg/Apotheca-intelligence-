# Security Summary

## Authentication, Sessions, and Authorization
- **Password & Session Handling**: User accounts store PBKDF2-SHA512 salted hashes and issue 256-bit random session tokens hashed before persistence in SQLite (`sessions`). Auth and research routes enforce per-client rate limiting.
- **Client Token Propagation**: All frontend feature modules (`App.tsx`, `DashboardView`, `PharmacologyChatDrawer`, `MonitoringDashboardView`, `AcademicModeView`, `ReportGeneratorView`, `DrugStructureView`, `HumanizerStudioView`, and `DiseaseDiscoveryCenterView`) consistently pass `Authorization: Bearer <token>` on API calls and reset active project/report workspace state upon sign-in or sign-out.
- **Cross-User Ownership Isolation**: Projects, snapshots, reports, monitors, alerts, academic study packs, saved discovery dossiers, and pharmacology chat sessions enforce owner scoping (`user_id`) across list, read, update, delete, share, and export routes, returning `404` when an authenticated user accesses another user's resource.
- **Share-Link Scoping**: Report sharing issues cryptographic tokens via `POST /api/reports/:id/share`. Both `GET /api/shared/:token` and `GET /api/reports/:id/export?shareToken=...` validate that the supplied token is bound to the requested report before granting read or download access.

## Input Validation, XSS Mitigation, and Transport Hardening
- **URL & Media Validation**: `src/utils/safeUrl.ts` (`safeExternalHref`, `safeImageSrc`) restricts rendered external links to `http:` / `https:` and rendered images to `http:`, `https:`, `blob:`, or base64 `data:image/(png|jpeg|jpg|webp|gif)` URIs, blocking `javascript:`, `vbscript:`, and `data:text/html` payloads across clinical citations, PubMed/DOI tables, chemical analogues, targets, and 2D/3D fallbacks. All external anchor tags include `rel="noopener noreferrer"`.
- **HTML & Document Export Safety**: `server/reportExporter.ts` escapes all dynamic values, sanitizes hrefs and image data URLs, enforces a restrictive `<meta http-equiv="Content-Security-Policy">` header in HTML exports, uses embedded DejaVu TTF Unicode fonts for PDF exports, and verifies page stream layout without leaving blank trailing pages.
- **Allowlisted Updates & Error Handling**: `PUT /api/preferences` strictly allowlists recognized preference keys and ignores arbitrary properties. Express disables `x-powered-by`, sets `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, and `Permissions-Policy` headers, and normalizes malformed JSON request errors cleanly.
- **Redacted Diagnostics**: `server/diagnostics.ts` masks emails and strips Bearer tokens, API keys, and credential fields from all diagnostic telemetry exposed via `/api/diagnostics` and the **Developer Diagnostics** modal.
- **Transitive Dependency Note**: `exceljs@4.4.0` pulls `uuid@8.3.2` transitively; Apotheca AI generates workbooks directly via ExcelJS without invoking affected UUID overloads directly.

## PoC Verification

### 1. Automated Unit & HTTP Integration Suite
- Executed `npx tsx --test tests/apotheca.test.ts` against an isolated temporary SQLite database (`APOTHECA_DB_PATH` + `APOTHECA_NO_LISTEN=1`) so `/data/apotheca.db` remained untouched:
  - **URL Safety & Secret Redaction (`2/2` passed)**: Verified `safeExternalHref` and `safeImageSrc` reject `javascript:`, `data:text/html`, and `vbscript:` schemes while allowing valid `https://` and base64 PNG URIs; verified `redactSensitiveText` strips Bearer tokens, `AIza...` keys, JSON password secrets, and full email addresses.
  - **Multi-Format Exporters (`3/3` passed)**: Verified Unicode PDF export (`%PDF-`, valid `/Page` count, `Å²`, `µM`, `≥`, `→`, `α`), valid ZIP `PK` magic headers for DOCX and XLSX outputs, Markdown formatting, and CSP-protected HTML escaping (`<script>alert(1)</script>` escaped and `href="javascript:alert(1)"` stripped).
  - **Auth, Ownership Isolation & Diagnostics (`3/3` passed)**: Verified multi-user registration (`201`), invalid password rejection (`401`), `PUT /api/preferences` allowlisting, complete `404` isolation between User A and User B on projects, reports, shares, exports, monitors, academic packs, saved discovery items, and chat sessions, share-token export access (`200`) vs invalid share-token rejection (`404`), `400` validation errors on invalid research/chat payloads, and `/api/diagnostics` secret redaction.

### 2. Build, Static Analysis & Live Runtime Checks
- Co-executed `compile_applet` and `lint_applet` to verify TypeScript, Vite production bundling, and ESLint cleanliness across frontend and backend modules.
- Restarted the Express + Vite development server on port `3000` and verified live `/api/health`, `/api/diagnostics`, `/api/diagnostics/check`, `/api/databases/status`, live multi-turn `/api/chat` (`DELETE /api/chat` cleanup), and `/api/humanizer/rewrite` endpoints.
