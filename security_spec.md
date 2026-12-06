# Apotheca Intelligence — Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **Default-Deny Catch-All**: All unspecified Firestore paths are denied by default (`match /{document=**} { allow read, write: if false; }`).
2. **Verified Identity & Ownership**: Every read/write requires an authenticated user with `request.auth.token.email_verified == true` and strict UID ownership (`request.auth.uid == userId` and `data.ownerId == request.auth.uid`).
3. **PII Isolation**: User profiles (`/users/{userId}`) allow `get`, `create`, and `update` only for the owning user (`request.auth.uid == userId`). Blanket `list` queries on `/users` are forbidden.
4. **Master Gate Consistency**: Child subcollections (`preferences`, `projects`, `monitors`, `reports`) verify parent `/users/{userId}` document existence via `exists(...)` on `create`, and validate `resource.data.ownerId == request.auth.uid` on `list`.
5. **Path & Value Hardening**: All path IDs (`userId`, `prefId`, `projectId`, `monitorId`, `reportId`) match `^[a-zA-Z0-9_\-]+$` with length `1..128`. All strings, arrays, and numbers enforce bounded sizes and allowed enum values.
6. **Temporal & Immutability Integrity**: `createdAt == request.time` on `create`; `updatedAt == request.time` on `create` and `update`; `uid`, `ownerId`, `id`, and `createdAt` are immutable after creation. Every `update` enumerates allowed changed keys via `affectedKeys().hasOnly(...)`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Profile Read**: Unauthenticated client requests `GET /users/uid_1` -> `PERMISSION_DENIED`.
2. **Cross-User Profile Read (PII Leak)**: Authenticated user `uid_2` requests `GET /users/uid_1` -> `PERMISSION_DENIED`.
3. **Blanket User List Scraping**: Authenticated user `uid_1` executes `LIST /users` -> `PERMISSION_DENIED`.
4. **Unverified Email Write**: Authenticated user with `email_verified: false` attempts `CREATE /users/uid_1` -> `PERMISSION_DENIED`.
5. **Identity Spoofing on Create**: User `uid_1` attempts `CREATE /users/uid_1/projects/proj_1` with `ownerId: "uid_2"` -> `PERMISSION_DENIED`.
6. **Shadow Field Injection**: User `uid_1` attempts `CREATE /users/uid_1` with extra key `isAdmin: true` -> `PERMISSION_DENIED`.
7. **Privilege Role Escalation**: User `uid_1` attempts `CREATE /users/uid_1` with `role: "admin"` -> `PERMISSION_DENIED`.
8. **ID Poisoning Attack**: User `uid_1` attempts `CREATE /users/uid_1/projects/../../etc/passwd` or 500-char ID -> `PERMISSION_DENIED`.
9. **Client Timestamp Forgery**: User `uid_1` attempts `CREATE /users/uid_1/projects/proj_1` with backdated `createdAt` (`!= request.time`) -> `PERMISSION_DENIED`.
10. **Immutable Owner Tampering on Update**: User `uid_1` attempts `UPDATE /users/uid_1/projects/proj_1` changing `ownerId` -> `PERMISSION_DENIED`.
11. **Value Type / Size Poisoning**: User `uid_1` attempts `UPDATE /users/uid_1/projects/proj_1` with `query` > 2000 chars or `version: -5` -> `PERMISSION_DENIED`.
12. **Unbounded Array Poisoning**: User `uid_1` attempts `CREATE /users/uid_1/reports/rep_1` with 50-element `keywords` array or non-string element -> `PERMISSION_DENIED`.
