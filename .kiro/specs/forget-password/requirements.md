# Requirements Document

## Introduction

This feature adds a self-service **forgot password** flow to the existing Ticket_System Web_App. A registered user who cannot sign in requests a reset code by email, enters the code with a new password, and returns to the login view with the email already filled in.

The flow is frontend-only. The deployed Cognito user pool already has `AccountRecoverySetting` with `verified_email` at priority 1, and the Web_Client already has `GenerateSecret: false` and `PreventUserExistenceErrors: ENABLED` (`infra/template.yaml`). The Web_App calls the public Cognito `ForgotPassword` and `ConfirmForgotPassword` actions through the existing `cognito()` helper in `frontend/public/js/auth.js`. No infrastructure, backend, IAM or API change is required.

This feature extends `ticket-management-demo` Requirements 1 and 2 (registration and sign-in). It does not change registration, verification, sign-in, token storage or any ticket behavior.

## Glossary

- **Ticket_System**, **Web_App** and **Auth_Service**: As defined in the `ticket-management-demo` spec.
- **Web_Client**: The existing public Cognito app client used by the Web_App (`UserPoolClient` in `infra/template.yaml`).
- **Forgot_View**: The auth-card view where the user enters an email to request a reset code.
- **Reset_View**: The auth-card view where the user enters the Reset_Code and a new password.
- **Reset_Code**: The one-time code that Cognito emails after a successful `ForgotPassword` request.
- **Pending_Email**: The trimmed email the user entered in the Forgot_View, kept in memory as `state.pendingEmail`.
- **Neutral_Request_Message**: The Vietnamese message shown after a reset request. It is identical whether or not the email belongs to an account.
- **Password_Policy**: At least 8 characters with at least one uppercase letter, one lowercase letter and one digit, matching the user pool policy and the existing `validPassword` check.

## Requirements

### Requirement 1: Entry point from the login view

**User Story:** As a registered user who forgot my password, I want a clear link on the login view, so that I can start recovery without contacting the demo owner.

#### Acceptance Criteria

1. WHILE the login view is shown, THE Web_App SHALL show a **Quên mật khẩu?** action in the auth card.
2. WHEN the user activates **Quên mật khẩu?**, THE Web_App SHALL show the Forgot_View and hide the login, register, verify and Reset_View forms.
3. WHEN the Forgot_View opens and the login email field contains a value, THE Web_App SHALL prefill the Forgot_View email field with that value.
4. WHILE the Forgot_View or Reset_View is shown, THE Web_App SHALL show the **Đã có tài khoản? Đăng nhập** switch, and activating it SHALL return to the login view.
5. WHILE a Web_Session is active, THE Web_App SHALL NOT show the Forgot_View or Reset_View.

### Requirement 2: Request a reset code

**User Story:** As a user, I want to request a reset code for my email, so that I can prove I own the account.

#### Acceptance Criteria

1. WHEN the user submits the Forgot_View with a non-empty email, THE Web_App SHALL store the trimmed email as Pending_Email and call the Cognito `ForgotPassword` action with exactly `ClientId` set to the Web_Client ID and `Username` set to Pending_Email.
2. WHEN `ForgotPassword` succeeds, THE Web_App SHALL show the Reset_View with the Neutral_Request_Message and a help text that names Pending_Email.
3. IF `ForgotPassword` returns `UserNotFoundException`, THEN THE Web_App SHALL behave exactly as in criterion 2.
4. IF `ForgotPassword` returns any other error, THEN THE Web_App SHALL stay on the Forgot_View and show the mapped Vietnamese error message.
5. WHILE a `ForgotPassword` request is in progress, THE Web_App SHALL disable the submit button and show the existing working label.
6. THE Web_App SHALL NOT send a `SecretHash`, a password or any token in the `ForgotPassword` request.

### Requirement 3: Set a new password

**User Story:** As a user with a Reset_Code, I want to set a new password, so that I can sign in again.

#### Acceptance Criteria

1. WHEN the user submits the Reset_View with a new password that does not meet the Password_Policy, THE Web_App SHALL show the existing `InvalidPasswordException` message and SHALL NOT call Cognito.
2. WHEN the user submits the Reset_View with a Reset_Code and a new password that meets the Password_Policy, THE Web_App SHALL call the Cognito `ConfirmForgotPassword` action with exactly `ClientId`, `Username` (Pending_Email), `ConfirmationCode` (the trimmed code) and `Password` (the new password, untrimmed).
3. WHEN `ConfirmForgotPassword` succeeds, THE Web_App SHALL show the login view with a Vietnamese success message, set the login email field to Pending_Email and clear the Reset_View code and password fields.
4. IF `ConfirmForgotPassword` returns `CodeMismatchException`, `ExpiredCodeException`, `InvalidPasswordException` or `LimitExceededException`, THEN THE Web_App SHALL stay on the Reset_View and show the mapped Vietnamese error message.
5. WHILE a `ConfirmForgotPassword` request is in progress, THE Web_App SHALL disable the submit button and show the existing working label.
6. THE Web_App SHALL NOT sign the user in automatically after a password reset.
7. THE Web_App SHALL NOT write the new password or the Reset_Code to `sessionStorage`, `localStorage`, cookies, a URL or logs.

### Requirement 4: Resend the reset code

**User Story:** As a user whose code expired or did not arrive, I want to request a new code from the Reset_View, so that I do not have to start over.

#### Acceptance Criteria

1. THE Reset_View SHALL provide a **Gửi lại mã** action.
2. WHEN the user activates **Gửi lại mã**, THE Web_App SHALL call `ForgotPassword` again for Pending_Email.
3. WHEN the resend succeeds or returns `UserNotFoundException`, THE Web_App SHALL stay on the Reset_View and show a Vietnamese resend success message.
4. IF the resend returns any other error, THEN THE Web_App SHALL stay on the Reset_View and show the mapped Vietnamese error message.

### Requirement 5: No account enumeration

**User Story:** As the system owner, I want the reset flow to hide which emails have accounts, so that the public page cannot be used to list users.

#### Acceptance Criteria

1. THE Web_App SHALL show the same Neutral_Request_Message and the same Reset_View for a registered email and an unregistered email.
2. THE Web_App SHALL NOT display the masked `CodeDeliveryDetails.Destination` returned by Cognito.
3. THE Web_Client SHALL keep `PreventUserExistenceErrors: ENABLED`; this feature SHALL NOT change any Cognito resource.

### Requirement 6: Vietnamese, accessible and safe UI

**User Story:** As a Vietnamese user, including keyboard and screen-reader users, I want the reset screens to match the rest of the app, so that I can complete them without confusion.

#### Acceptance Criteria

1. THE Web_App SHALL take all new labels, titles, help texts and messages from `frontend/public/js/i18n.js` in Vietnamese.
2. THE `authErrorMessage` mapping SHALL include `CodeDeliveryFailureException`, and every other unknown code SHALL fall back to the existing generic message.
3. EVERY new input SHALL have a `<label>`, and the inputs SHALL use `autocomplete="username"` (email), `autocomplete="one-time-code"` (code) and `autocomplete="new-password"` (new password).
4. New messages SHALL use the existing `auth-message` live region.
5. THE Web_App SHALL render Pending_Email and all messages with text properties and SHALL NOT use `innerHTML`, `outerHTML` or `insertAdjacentHTML`.

### Requirement 7: Documentation and prerequisite check

**User Story:** As the demo owner, I want to confirm that the deployed user pool supports email recovery, so that the flow works before users try it.

#### Acceptance Criteria

1. THE root `README.md` SHALL describe the forgot-password flow in the demo walkthrough without adding any new file at the repository root.
2. THE root `README.md` SHALL include read-only AWS CLI commands, in `ap-southeast-1`, that show the user pool `AccountRecoverySetting` and the Web_Client `PreventUserExistenceErrors` value, and the expected results (`verified_email` and `ENABLED`).
3. THE documentation SHALL state that only users with a verified email can receive a Reset_Code.

### Requirement 8: Verification and regression coverage

**User Story:** As a maintainer, I want automated checks for the reset flow, so that a later change cannot break recovery or leak account existence.

#### Acceptance Criteria

1. Frontend tests SHALL verify the exact Cognito endpoint, `X-Amz-Target` header and payload for `ForgotPassword` and `ConfirmForgotPassword`.
2. Frontend tests SHALL verify that a Cognito `__type` error is returned as `{ code }` and that `UserNotFoundException` on `ForgotPassword` is treated as success.
3. Frontend tests SHALL verify that a password failing the Password_Policy is rejected before any network call.
4. Frontend tests SHALL verify that every new i18n string is non-empty and that `CodeDeliveryFailureException` has a specific message.
5. THE existing frontend test suite, including the HTML-injection security test, SHALL pass unchanged.
6. A manual checkpoint SHALL verify the full flow against the deployed user pool with a test user and demo data only.

## Out of Scope

- Changing the Cognito user pool, app clients, password policy, email sender or message templates.
- SMS recovery, admin password reset (`AdminSetUserPassword`, `AdminResetUserPassword`) or a reset link instead of a code.
- Automatic sign-in after reset.
- Changing the password of a signed-in user (`ChangePassword`).
- The Cognito managed login (Hosted UI) forgot-password page.
- Rate limiting beyond Cognito's own `LimitExceededException`.
