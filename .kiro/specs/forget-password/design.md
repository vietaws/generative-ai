# Design Document

## Overview

This feature adds two views to the existing Web_App auth card: **Forgot_View** (enter email) and **Reset_View** (enter code and new password). They follow the same pattern as the existing `register` → `verify` pair: one `<form>` per view, toggled by `showAuthView(view)`, with the email carried in `state.pendingEmail`.

The implementation has three parts:

1. **Auth module** (`frontend/public/js/auth.js`): add `forgotPassword(email)`, `confirmForgotPassword(email, code, password)` and move the existing `validPassword` check here so it can be unit tested.
2. **UI** (`frontend/public/index.html`, `js/app.js`, `js/i18n.js`): add the two forms, the **Quên mật khẩu?** link, Vietnamese text and the submit/resend handlers.
3. **Documentation** (root `README.md`): walkthrough step and read-only prerequisite check.

No infrastructure, backend or Cognito change is needed.

Key decisions:

| Decision | Choice | Reason |
|---|---|---|
| Screen layout | Two views (`forgot`, `reset`) | Matches `register` → `verify`; each form has a single purpose and simple state |
| After reset | Return to login with success message and email prefilled | Matches `confirmSignUp` behavior; no extra `signIn` call or password kept in memory |
| Account enumeration | Same message and same next view for every email; treat `UserNotFoundException` as success | Web_Client already has `PreventUserExistenceErrors: ENABLED`; the client-side rule keeps the UI neutral even if that setting changes |
| Masked destination | Do not show `CodeDeliveryDetails.Destination` | Cognito returns a simulated destination for unknown users; showing it adds nothing and could confuse users |
| Password check | Reuse the existing `validPassword` rule before calling Cognito | Same Password_Policy as registration; avoids a round trip for weak passwords |
| `validPassword` location | Move from `app.js` to `auth.js` and export it | `app.js` runs DOM code on import and cannot be imported in `node --test`; `auth.js` can |
| Infra | No change | `AccountRecoverySetting: verified_email` and `GenerateSecret: false` already exist in `infra/template.yaml` |

Verified references:

- `ForgotPassword` request, `CodeDeliveryDetails` response and errors; it requires a self-service `AccountRecoverySetting` and a verified email or phone: https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_ForgotPassword.html
- `ConfirmForgotPassword` request (`ClientId`, `Username`, `ConfirmationCode`, `Password`), empty 200 response and errors (`CodeMismatchException`, `ExpiredCodeException`, `InvalidPasswordException`, `LimitExceededException`, ...): https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_ConfirmForgotPassword.html
- With `PreventUserExistenceErrors` enabled, `ForgotPassword` returns simulated `CodeDeliveryDetails` for unknown, disabled or unverified users, and `ConfirmForgotPassword` returns `CodeMismatchException` for unknown users: https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pool-managing-errors.html

## Architecture

```mermaid
stateDiagram-v2
  [*] --> login
  login --> forgot: "Quên mật khẩu?"
  forgot --> reset: ForgotPassword ok / UserNotFoundException
  forgot --> forgot: other error (message)
  reset --> reset: CodeMismatch / ExpiredCode / InvalidPassword / LimitExceeded
  reset --> reset: "Gửi lại mã" (ForgotPassword)
  reset --> login: ConfirmForgotPassword ok (email prefilled, success message)
  forgot --> login: "Đăng nhập"
  reset --> login: "Đăng nhập"
```

### Sequence: request code and reset

```mermaid
sequenceDiagram
  actor U as User
  participant W as Web_App (app.js)
  participant A as auth.js
  participant C as Cognito (ap-southeast-1)
  U->>W: Quên mật khẩu? → email
  W->>A: forgotPassword(email)
  A->>C: ForgotPassword { ClientId, Username }
  C-->>A: 200 CodeDeliveryDetails (real or simulated)
  A-->>W: resolved
  W-->>U: Reset_View + Neutral_Request_Message
  U->>W: code + new password
  W->>A: validPassword(password)
  alt fails policy
    W-->>U: InvalidPasswordException message (no network call)
  else passes
    W->>A: confirmForgotPassword(email, code, password)
    A->>C: ConfirmForgotPassword { ClientId, Username, ConfirmationCode, Password }
    C-->>A: 200 {} or error
    A-->>W: resolved / { code }
    W-->>U: login view (email prefilled) or Reset_View error
  end
```

## Components and Interfaces

### `frontend/public/js/auth.js` (changed)

```js
// Unchanged helper: cognito(action, payload) -> data | throws { code }

export function validPassword(password)            // moved from app.js, same rule
export async function forgotPassword(email)        // ForgotPassword { ClientId, Username: email }
                                                   // resolves {} on success or UserNotFoundException; rethrows others
export async function confirmForgotPassword(email, code, password)
                                                   // ConfirmForgotPassword { ClientId, Username: email,
                                                   //   ConfirmationCode: code, Password: password }
```

- `forgotPassword` returns nothing derived from the response, so no masked destination can reach the UI.
- Neither function reads or writes `sessionStorage`.

### `frontend/public/index.html` (changed)

Inside `.auth-card`, after `verify-form`:

```html
<form id="forgot-form" class="stack-form" hidden>
  <p id="forgot-help" class="muted"></p>
  <div class="field">
    <label id="label-forgot-email" for="forgot-email"></label>
    <input id="forgot-email" name="email" type="email" autocomplete="username" required>
  </div>
  <button id="forgot-submit" class="button primary" type="submit"></button>
</form>

<form id="reset-form" class="stack-form" hidden>
  <p id="reset-help" class="muted"></p>
  <div class="field">
    <label id="label-reset-code" for="reset-code"></label>
    <input id="reset-code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" required>
  </div>
  <div class="field">
    <label id="label-reset-password" for="reset-password"></label>
    <input id="reset-password" name="password" type="password" autocomplete="new-password" minlength="8" required>
  </div>
  <button id="reset-submit" class="button primary" type="submit"></button>
  <button id="reset-resend" class="button secondary" type="button"></button>
</form>
```

Inside `login-form`, after the submit button: `<button id="forgot-open" class="link-button" type="button"></button>`.

### `frontend/public/js/app.js` (changed)

- `initializeText`: add the new IDs to `textById`.
- `showAuthView(view)`: toggle `forgot-form` and `reset-form`; set `auth-title` to `forgotTitle` / `resetTitle`; for `forgot` and `reset`, use `haveAccount` + `login` in the switch row; for `reset`, set `reset-help` to `TEXT.auth.resetHelp(state.pendingEmail)`.
- `onSwitchAuth`: unchanged. It already returns every non-login view to login.
- New handlers:
  - `onForgotOpen()`: copy `login-email` value into `forgot-email`, then `showAuthView('forgot')`.
  - `onForgot(event)`: trim email; `state.pendingEmail = email`; `setBusy`; `await auth.forgotPassword(email)`; on success `showAuthView('reset', { message: TEXT.auth.resetCodeSent, type: 'success' })`; on error `showAuthView('forgot', { message: authErrorMessage(error.code) })`.
  - `onResetPassword(event)`: if `!auth.validPassword(password)` show `InvalidPasswordException` message and return; `setBusy`; `await auth.confirmForgotPassword(state.pendingEmail, code.trim(), password)`; on success reset `reset-form`, set `login-email` to `state.pendingEmail`, `showAuthView('login', { message: TEXT.auth.resetSuccess, type: 'success' })`; on error `showAuthView('reset', { message })`.
  - `onResetResend()`: same pattern as `onResend`, calling `auth.forgotPassword(state.pendingEmail)` and showing `resetResendSuccess`.
- `onRegister`: call `auth.validPassword` instead of the local function, which is removed.
- `bindEvents`: register the four handlers.

### `frontend/public/js/i18n.js` (changed)

New `TEXT.auth` keys:

| Key | Vietnamese text |
|---|---|
| `forgotLink` | Quên mật khẩu? |
| `forgotTitle` | Quên mật khẩu |
| `forgotHelp` | Nhập email đã đăng ký. Chúng tôi sẽ gửi mã để đặt lại mật khẩu. |
| `sendCode` | Gửi mã |
| `resetTitle` | Đặt lại mật khẩu |
| `resetHelp(email)` | `` `Nhập mã đã gửi đến ${email} và mật khẩu mới.` `` |
| `newPassword` | Mật khẩu mới |
| `resetSubmit` | Đặt lại mật khẩu |
| `resetCodeSent` | Nếu email đã đăng ký, mã đặt lại mật khẩu đã được gửi. Vui lòng kiểm tra hộp thư. |
| `resetResendSuccess` | Đã gửi lại mã đặt lại mật khẩu. |
| `resetSuccess` | Đặt lại mật khẩu thành công. Vui lòng đăng nhập bằng mật khẩu mới. |

The labels for the code field and the resend button reuse `TEXT.auth.code` and `TEXT.auth.resend`.

New `AUTH_ERRORS` entry: `CodeDeliveryFailureException: 'Không thể gửi mã. Vui lòng thử lại sau.'`

### Root `README.md` (changed)

- **Demo walkthrough**: one step describing forgot password.
- New subsection **Forgot password prerequisites** with the read-only check in Data Models below.

## Data Models

### Cognito requests

```json
// X-Amz-Target: AWSCognitoIdentityProviderService.ForgotPassword
{ "ClientId": "<userPoolClientId>", "Username": "<email>" }

// X-Amz-Target: AWSCognitoIdentityProviderService.ConfirmForgotPassword
{ "ClientId": "<userPoolClientId>", "Username": "<email>", "ConfirmationCode": "<code>", "Password": "<newPassword>" }
```

Both use `POST https://cognito-idp.ap-southeast-1.amazonaws.com/` with `Content-Type: application/x-amz-json-1.1`, which is the existing `cognito()` helper.

### UI state

Only `state.authView` (new values `forgot`, `reset`) and the existing `state.pendingEmail` are used. The code and new password stay in the form inputs and are cleared after success.

### Prerequisite check (README)

```sh
aws cognito-idp describe-user-pool \
  --user-pool-id <UserPoolId> --region ap-southeast-1 \
  --query 'UserPool.AccountRecoverySetting'
# Expected: RecoveryMechanisms contains { "Name": "verified_email", "Priority": 1 }

aws cognito-idp describe-user-pool-client \
  --user-pool-id <UserPoolId> --client-id <UserPoolClientId> --region ap-southeast-1 \
  --query 'UserPoolClient.PreventUserExistenceErrors'
# Expected: "ENABLED"
```

`<UserPoolId>` and `<UserPoolClientId>` are the values in `frontend/public/config.js`.

## Error Handling

| Situation | Cognito result | Web_App behavior |
|---|---|---|
| Registered, verified email | `ForgotPassword` 200 | Reset_View + Neutral_Request_Message |
| Unknown, disabled or unverified email | 200 with simulated delivery (existence errors prevented) or `UserNotFoundException` | Same as above |
| Too many requests | `LimitExceededException` / `TooManyRequestsException` | Stay on current view; existing "thao tác quá nhiều lần" message |
| Email delivery failed | `CodeDeliveryFailureException` | Stay on Forgot_View; new specific message |
| Recovery not configured or no verified email | `InvalidParameterException` | Stay on Forgot_View; existing "Thông tin không hợp lệ" message |
| Wrong code, or unknown user at confirm | `CodeMismatchException` | Stay on Reset_View; "Mã xác minh không đúng." |
| Code expired or never requested | `ExpiredCodeException` | Stay on Reset_View; "Mã xác minh đã hết hạn..." (user can press **Gửi lại mã**) |
| Weak password | Blocked by `validPassword`; `InvalidPasswordException` if it reaches Cognito | Policy message; no call when blocked locally |
| Network failure | `NETWORK_ERROR` from `cognito()` | Existing network message |
| Any other code | Unknown | Existing generic fallback |

## Security Model

- The flow uses only public, unauthenticated Cognito actions that do not accept IAM credentials, through the existing public Web_Client with no secret.
- UI responses do not reveal whether an email is registered (Requirement 5). Cognito's `PreventUserExistenceErrors: ENABLED` gives the same protection at the API.
- The new password and code live only in form inputs and function arguments. They are not stored, logged or put in URLs.
- All new text is set with `textContent`; the existing static security test enforces no HTML-injection APIs.
- Cognito enforces the real Password_Policy and rate limits; the client check is a convenience only.

## Testing Strategy

- **Unit tests** (`frontend/test/auth.test.mjs`, new): use the `replaceGlobal` / `recordFetch` / `jsonResponse` pattern from `api.test.mjs`.
  - Exact endpoint, method, headers and body for `forgotPassword` and `confirmForgotPassword`.
  - `{ "__type": "com.amazonaws...#CodeMismatchException" }` with status 400 rejects with `{ code: 'CodeMismatchException' }`.
  - `UserNotFoundException` on `forgotPassword` resolves; `LimitExceededException` rejects.
  - `validPassword` accepts and rejects known examples.
  - No `sessionStorage` writes during either call.
- **i18n tests** (`frontend/test/i18n.test.mjs`, extended): new keys non-empty, `resetHelp(email)` contains the email, `CodeDeliveryFailureException` maps to a specific message. Existing Property 16 still applies.
- **Static security test** (`frontend/test/security.test.mjs`): unchanged, must pass.
- **Manual checkpoint**: local browser against the deployed pool with a test user.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system. These properties bridge the requirements and the implementation tests. All property tests use fast-check with at least 100 runs.*

### Property 1: Reset requests are exact

*For any* email, code and password strings, `forgotPassword(email)` sends exactly one request whose body deep-equals `{ ClientId, Username: email }`, and `confirmForgotPassword(email, code, password)` sends exactly one request whose body deep-equals `{ ClientId, Username: email, ConfirmationCode: code, Password: password }`. Both use the Cognito endpoint for `CONFIG.region`, the matching `X-Amz-Target`, and contain no `SecretHash` or token.

**Validates: Requirements 2.1, 2.6, 3.2, 8.1**

### Property 2: Reset request outcome does not reveal account existence

*For any* email, `forgotPassword(email)` resolves to the same value whether Cognito returns 200 with any `CodeDeliveryDetails` or returns `UserNotFoundException`, and the resolved value contains no part of the response.

**Validates: Requirements 2.2, 2.3, 4.3, 5.1, 5.2, 8.2**

### Property 3: Password policy gate matches the user pool policy

*For any* string, `validPassword` returns true exactly when the string has length ≥ 8 and contains at least one of `A–Z`, one of `a–z` and one of `0–9` (the existing `validPassword` regexes, unchanged).

**Validates: Requirements 3.1, 8.3**

### Property 4: Error messages are never empty (extends `ticket-management-demo` Property 16)

*For any* string code, including every error code listed for `ForgotPassword` and `ConfirmForgotPassword`, `authErrorMessage(code)` returns a non-empty Vietnamese string, and `CodeDeliveryFailureException` does not return the generic fallback.

**Validates: Requirements 6.2, 8.4**
