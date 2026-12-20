# Implementation Plan: Forgot Password

## Overview

Add a two-view forgot-password flow (Forgot_View → Reset_View → login) to the Web_App auth card. The flow calls the public Cognito `ForgotPassword` and `ConfirmForgotPassword` actions through the existing `cognito()` helper. No infrastructure, backend or Cognito change is needed; `infra/template.yaml` already has `AccountRecoverySetting: verified_email` and `PreventUserExistenceErrors: ENABLED`.

Build order:

1. Auth module functions and tests.
2. i18n text and tests.
3. Markup and view switching.
4. Submit and resend handlers.
5. README documentation.
6. Local regression checkpoint.
7. Manual checkpoint against the deployed user pool (requires user confirmation).

All code is JavaScript ES modules on Node.js 26. Tests use `node --test` and `fast-check`. Only `README.md` remains at the repository root.

## Tasks

- [ ] 1. Add reset functions to the auth module
  - [ ] 1.1 Extend `frontend/public/js/auth.js`
    - Move `validPassword(password)` from `app.js` to `auth.js` unchanged and export it.
    - Export `forgotPassword(email)`: call `cognito('ForgotPassword', { ClientId: CONFIG.userPoolClientId, Username: email })`; resolve `{}` on success or when the error code is `UserNotFoundException`; rethrow every other `{ code }`. Return nothing from the Cognito response.
    - Export `confirmForgotPassword(email, code, password)`: call `cognito('ConfirmForgotPassword', { ClientId, Username: email, ConfirmationCode: code, Password: password })`.
    - Do not read or write `sessionStorage` in either function.
    - _Requirements: 2.1, 2.3, 2.6, 3.1, 3.2, 3.7, 5.2_
  - [ ] 1.2 Update `frontend/public/js/app.js` to use `auth.validPassword`
    - Remove the local `validPassword` and call `auth.validPassword` in `onRegister`; registration behavior is unchanged.
    - _Requirements: 3.1_
  - [ ]* 1.3 Write property test for exact reset requests
    - **Property 1: Reset requests are exact**
    - Generate email, code and password strings; assert one request each, exact body, endpoint, method, `Content-Type` and `X-Amz-Target`, and no `SecretHash` or `Authorization`.
    - **Validates: Requirements 2.1, 2.6, 3.2, 8.1**
  - [ ]* 1.4 Write property test for neutral request outcome
    - **Property 2: Reset request outcome does not reveal account existence**
    - Generate emails and arbitrary `CodeDeliveryDetails`; assert the resolved value is identical (`{}`) for a 200 response and for `UserNotFoundException`.
    - **Validates: Requirements 2.2, 2.3, 4.3, 5.1, 5.2, 8.2**
  - [ ]* 1.5 Write property test for the password policy gate
    - **Property 3: Password policy gate matches the user pool policy**
    - Generate strings; compare `validPassword` with an independent oracle (length ≥ 8 and one each of `A–Z`, `a–z`, `0–9`).
    - **Validates: Requirements 3.1, 8.3**
  - [ ] 1.6 Write unit tests in `frontend/test/auth.test.mjs`
    - Reuse the `replaceGlobal`, `recordFetch`, `jsonResponse` and `mockSessionStorage` helpers from `api.test.mjs` (copy them locally; do not change `api.test.mjs`).
    - Cover: success of both calls; `__type` `...#CodeMismatchException` → `{ code: 'CodeMismatchException' }`; `ExpiredCodeException` and `LimitExceededException` rejected; `UserNotFoundException` on `forgotPassword` resolved; `fetch` throwing → `NETWORK_ERROR`; no `sessionStorage` writes; `validPassword` examples (`Abcdefg1` true, `abcdefg1`, `ABCDEFG1`, `Abcdefgh`, `Abc1` false).
    - _Requirements: 2.3, 3.1, 3.7, 8.1, 8.2, 8.3_

- [ ] 2. Add Vietnamese text
  - [ ] 2.1 Extend `frontend/public/js/i18n.js`
    - Add to `TEXT.auth`: `forgotLink`, `forgotTitle`, `forgotHelp`, `sendCode`, `resetTitle`, `resetHelp(email)`, `newPassword`, `resetSubmit`, `resetCodeSent`, `resetResendSuccess`, `resetSuccess`, using the texts in the design.
    - Add `CodeDeliveryFailureException` to `AUTH_ERRORS`.
    - _Requirements: 6.1, 6.2_
  - [ ]* 2.2 Write property test for error messages
    - **Property 4: Error messages are never empty**
    - Extend the existing Property 16 test with every `ForgotPassword` / `ConfirmForgotPassword` error code from the design's Error Handling table; assert `CodeDeliveryFailureException` is not the generic fallback.
    - **Validates: Requirements 6.2, 8.4**
  - [ ] 2.3 Write i18n unit tests
    - Extend `frontend/test/i18n.test.mjs`: every new key is a non-empty string; `resetHelp('a@b.vn')` contains `a@b.vn`; `resetCodeSent` does not depend on any argument.
    - _Requirements: 5.1, 6.1, 8.4_

- [ ] 3. Add markup and view switching
  - [ ] 3.1 Update `frontend/public/index.html`
    - Add `forgot-open` link button inside `login-form`; add `forgot-form` and `reset-form` after `verify-form` exactly as in the design, with labels and `autocomplete` values.
    - _Requirements: 1.1, 6.3, 6.4_
  - [ ] 3.2 Update `showAuthView` and `initializeText` in `frontend/public/js/app.js`
    - Fill the new IDs in `textById`.
    - Toggle `forgot-form` and `reset-form`; set titles; use `haveAccount` + `login` for the switch row on both new views; set `reset-help` with `TEXT.auth.resetHelp(state.pendingEmail)` via `setText`.
    - Add `onForgotOpen`: copy `login-email` into `forgot-email`, then `showAuthView('forgot')`. Bind it to `forgot-open`.
    - Confirm `onSwitchAuth` returns both new views to login without change.
    - _Requirements: 1.2, 1.3, 1.4, 1.5, 6.5_

- [ ] 4. Connect submit and resend handlers
  - [ ] 4.1 Implement `onForgot`, `onResetPassword` and `onResetResend` in `frontend/public/js/app.js`
    - `onForgot`: trim email, set `state.pendingEmail`, `setBusy`, call `auth.forgotPassword`; success → `reset` view with `resetCodeSent` (success style); error → stay on `forgot` with `authErrorMessage(error.code)`.
    - `onResetPassword`: if `!auth.validPassword(password)` show `authErrorMessage('InvalidPasswordException')` and return; otherwise `setBusy`, call `auth.confirmForgotPassword(state.pendingEmail, code.trim(), password)`; success → `reset-form.reset()`, set `login-email` to `state.pendingEmail`, `login` view with `resetSuccess`; error → stay on `reset` with the mapped message.
    - `onResetResend`: `setBusy`, call `auth.forgotPassword(state.pendingEmail)`; show `resetResendSuccess` or the mapped error in `auth-message`.
    - Register all handlers in `bindEvents`. Do not call `signIn` after reset.
    - _Requirements: 2.2, 2.4, 2.5, 3.1, 3.3, 3.4, 3.5, 3.6, 4.1, 4.2, 4.3, 4.4, 5.1_

- [ ] 5. Update documentation
  - [ ] 5.1 Update root `README.md`
    - Add a **Demo walkthrough** step for forgot password.
    - Add a **Forgot password prerequisites** subsection with the two read-only `aws cognito-idp describe-*` commands in `ap-southeast-1`, their expected results, and the note that only verified emails receive a code.
    - Add no new file at the repository root.
    - _Requirements: 7.1, 7.2, 7.3_

- [ ] 6. Checkpoint - Local regression suite
  - Run `npm --prefix frontend test` and confirm all tests pass, including `security.test.mjs` unchanged.
  - Confirm `git diff` touches only `frontend/public/index.html`, `frontend/public/js/{auth,app,i18n}.js`, `frontend/test/{auth,i18n}.test.mjs` and `README.md`.
  - Ask the user if questions arise.
  - _Requirements: 5.3, 8.5_

- [ ] 7. Checkpoint - Manual verification against the deployed user pool (requires user confirmation)
  - Run the read-only prerequisite commands from the README and confirm `verified_email` and `ENABLED`.
  - Serve `frontend/public` locally as described in the README **Local development** section, using a test user with a real inbox.
  - Verify: request a code → Reset_View; wrong code → "Mã xác minh không đúng."; weak password → blocked with no network request; correct code → login with email prefilled and success message; sign in with the new password; an unregistered email shows the same message and view; **Gửi lại mã** sends a new code.
  - Deploy the frontend with `scripts/deploy-frontend.sh --stack-name ticket-demo --region ap-southeast-1` only after separate explicit confirmation.
  - Use test users and demo data only.
  - _Requirements: 8.6_

## Notes

- Tasks marked with `*` are optional property-based tests and can be skipped for a faster MVP; the required unit tests still cover the main behavior.
- Each task references the requirements it satisfies for traceability.
- No Cognito, IAM, API or CloudFormation change is part of this feature. If the prerequisite check in task 7 fails, stop and ask the user before changing infrastructure.
- `app.js` runs DOM code on import, so UI handler behavior is covered by the manual checkpoint; testable logic lives in `auth.js` and `i18n.js`.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "2.1"] },
    { "id": 1, "tasks": ["1.2", "1.3", "1.4", "1.5", "1.6", "2.2", "2.3", "3.1"] },
    { "id": 2, "tasks": ["3.2"] },
    { "id": 3, "tasks": ["4.1", "5.1"] },
    { "id": 4, "tasks": ["6"] },
    { "id": 5, "tasks": ["7"] }
  ]
}
```
