# Requirements Document

## Introduction

This feature delivers a demo ticket management system for an agriculture and food manufacturing company. The user interface is in Vietnamese. Users register and sign in with their email address, create tickets, take tickets as resolvers, update ticket status and write resolver notes.

The backend uses Amazon API Gateway (HTTP API), AWS Lambda, Amazon DynamoDB and Amazon Cognito. All backend resources and the Amplify Hosting app are deployed with one AWS CloudFormation template through `scripts/deploy-infra.sh`. The frontend is vanilla HTML, CSS and JavaScript hosted on AWS Amplify Hosting with manual (zip) deployment. A local Node.js script adds 30 random Vietnamese tickets per run so the demo always has realistic data.

The default AWS Region is ap-southeast-1 (Singapore). The local Node.js version is 26 and the Lambda runtime is `nodejs26.x`. The repository root contains only `README.md`; all other files live in subfolders.

Note: The AWS Quick integration in `.kiro/specs/quick-ticket-triage` extends this spec. Requirements 3.4, 4.1 and 9.10 below reflect that extension; see that spec for the access-token identity rules, the triage fields and the list filters.

## Glossary

- **Ticket_System**: The whole demo application, covering backend, frontend and scripts.
- **Ticket_API**: The API Gateway HTTP API and its Lambda function that expose ticket operations.
- **Auth_Service**: The Amazon Cognito user pool and its public app client.
- **Web_App**: The vanilla HTML/CSS/JS frontend served by Amplify Hosting.
- **Seed_Script**: The local Node.js script (`scripts/seed-tickets.sh` wrapping `scripts/seed/seed.mjs`) that inserts random tickets.
- **Deploy_Script**: `scripts/deploy-infra.sh`, which packages and deploys the CloudFormation stack and writes the frontend configuration.
- **Frontend_Deploy_Script**: `scripts/deploy-frontend.sh`, which publishes the Web_App to Amplify Hosting.
- **Destroy_Script**: `scripts/destroy.sh`, which removes all deployed resources.
- **Smoke_Test**: `scripts/smoke-test.sh`, which verifies the deployed backend end to end.
- **Ticket**: A work item with the fields defined in Requirement 4.
- **Ticket_ID**: A human-readable identifier in the format `TK-` followed by a zero-padded number of at least 6 digits, for example `TK-000123`.
- **Counter**: A DynamoDB item that stores the last issued ticket sequence number.
- **SLA_Hours**: The resolution time allowed per priority: high = 4 hours, medium = 24 hours, low = 72 hours, measured in calendar hours.
- **Due_Time**: `createdAt` plus the SLA_Hours of the ticket priority (stored as `dueAt`).
- **Overdue**: A computed flag (`isOverdue`) that is true when the ticket status is not `done` and the current time is later than Due_Time.
- **Resolver**: The email address of the user who handles a ticket. Empty string when nobody has taken the ticket.
- **Category**: One of `technical`, `business`, `account`, `leave`, `device`.
- **Priority**: One of `low`, `medium`, `high`.
- **Status**: One of `open`, `in-progress`, `done`.
- **ID_Token**: The Cognito ID token (JWT) that contains the `email` claim and has `aud` equal to the app client ID.

## Requirements

### Requirement 1: User registration with email

**User Story:** As a new user, I want to register with my email address and verify it with a code, so that I can access the ticket system.

#### Acceptance Criteria

1. THE Auth_Service SHALL use the email address as the username for sign-up and sign-in.
2. WHEN a user submits the registration form with a valid email and a password that meets the policy, THE Web_App SHALL call the Cognito `SignUp` action and show the verification code screen.
3. THE Auth_Service SHALL enforce a password policy of at least 8 characters containing uppercase letters, lowercase letters and numbers.
4. WHEN a user submits a correct verification code, THE Web_App SHALL call the Cognito `ConfirmSignUp` action and show the login screen with a success message in Vietnamese.
5. WHEN a user requests a new verification code, THE Web_App SHALL call the Cognito `ResendConfirmationCode` action and show a confirmation message in Vietnamese.
6. IF the Auth_Service returns an error during registration or verification, THEN THE Web_App SHALL show a Vietnamese error message mapped from the Cognito error code.
7. IF the Auth_Service returns an error code that has no specific mapping, THEN THE Web_App SHALL show a generic Vietnamese error message.

### Requirement 2: Sign-in, session and sign-out

**User Story:** As a registered user, I want to sign in with my email and password and stay signed in while I work, so that I can use the system without repeated logins.

#### Acceptance Criteria

1. WHEN a user submits valid credentials, THE Web_App SHALL call the Cognito `InitiateAuth` action with the `USER_PASSWORD_AUTH` flow and store the returned ID token, access token and refresh token in `sessionStorage`.
2. WHILE a user is signed in, THE Web_App SHALL show the user's email address in the page header.
3. IF a user signs in with an unconfirmed account, THEN THE Web_App SHALL show the verification code screen for that email.
4. IF the Ticket_API returns HTTP 401, THEN THE Web_App SHALL refresh the tokens once with the `REFRESH_TOKEN_AUTH` flow and retry the request.
5. IF the token refresh fails, THEN THE Web_App SHALL clear the stored tokens and show the login screen.
6. WHEN a user chooses "Đăng xuất" (sign out), THE Web_App SHALL clear the stored tokens and show the login screen.
7. THE Auth_Service app client SHALL have no client secret and SHALL enable only the `ALLOW_USER_PASSWORD_AUTH` and `ALLOW_REFRESH_TOKEN_AUTH` flows.
8. THE Auth_Service app client SHALL enable prevention of user existence errors.

### Requirement 3: API authorization

**User Story:** As the system owner, I want every ticket API call to require a valid sign-in, so that only registered users can read or change tickets.

#### Acceptance Criteria

1. THE Ticket_API SHALL protect every ticket route with a JWT authorizer whose issuer is the Auth_Service user pool and whose audience is the Auth_Service app client ID.
2. WHEN the Web_App calls the Ticket_API, THE Web_App SHALL send the ID_Token in the `Authorization` header as `Bearer <token>`.
3. IF a request has no token, an expired token or an invalid token, THEN THE Ticket_API SHALL reject the request with HTTP 401.
4. IF a request passes the authorizer but has neither a non-empty `email` claim nor a non-empty `username` claim, THEN THE Ticket_API SHALL return HTTP 401.
5. THE Ticket_API SHALL treat all signed-in users as equal, so every signed-in user can list, read, create and update any ticket.
6. IF a `POST /tickets` request passes the authorizer but has no non-empty `email` claim, THEN THE Ticket_API SHALL return HTTP 401 `{ "error": "UNAUTHORIZED" }` and SHALL NOT reserve a Ticket_ID.

### Requirement 4: Ticket data model

**User Story:** As a user, I want each ticket to carry consistent, well-defined fields, so that tickets are easy to read, filter and track.

#### Acceptance Criteria

1. THE Ticket_System SHALL store each Ticket with these fields: `ticketId`, `title`, `description`, `category`, `priority`, `status`, `createdAt`, `updatedAt`, `dueAt`, `resolvedAt`, `createdBy`, `resolver`, `resolverNote`, `source`, `aiSuggestion`.
2. THE Ticket_System SHALL store `category`, `priority` and `status` as English enum values and SHALL show them only as Vietnamese labels in the Web_App.
3. THE Ticket_System SHALL store all timestamps as ISO 8601 strings in UTC.
4. THE Ticket_System SHALL set `source` to `manual` for tickets created through the Ticket_API and to `seed` for tickets created by the Seed_Script.
5. THE Ticket_System SHALL store `resolver` as an empty string when no resolver is assigned.
6. THE Ticket_System SHALL store `resolvedAt` only while the ticket status is `done`.

### Requirement 5: Ticket ID generation

**User Story:** As a user, I want short, sequential ticket IDs, so that I can refer to a ticket easily in conversation.

#### Acceptance Criteria

1. THE Ticket_System SHALL generate each Ticket_ID from a single atomic Counter stored in a dedicated DynamoDB table.
2. THE Ticket_System SHALL format the Ticket_ID as `TK-` followed by the sequence number padded with leading zeros to at least 6 digits.
3. WHEN the Ticket_API creates a ticket, THE Ticket_API SHALL reserve exactly one sequence number from the Counter.
4. WHEN the Seed_Script creates N tickets, THE Seed_Script SHALL reserve N consecutive sequence numbers from the Counter in one atomic operation.
5. THE Ticket_System SHALL never issue the same Ticket_ID twice, including when the Ticket_API and the Seed_Script run at the same time.
6. IF a ticket write finds an existing item with the same Ticket_ID, THEN THE Ticket_System SHALL fail the write instead of overwriting the existing ticket.

### Requirement 6: SLA and overdue calculation

**User Story:** As a resolver, I want to see each ticket's deadline and whether it is overdue, so that I can handle urgent tickets first.

#### Acceptance Criteria

1. WHEN a ticket is created, THE Ticket_System SHALL set `dueAt` to `createdAt` plus the SLA_Hours of the ticket priority.
2. WHEN the Ticket_API returns a ticket, THE Ticket_API SHALL include a computed `isOverdue` field that is true only when the status is not `done` and the current time is later than `dueAt`.
3. THE Ticket_System SHALL NOT store an `out-of-sla` status value.
4. WHILE a ticket is not `done`, THE Web_App SHALL show the remaining time before `dueAt` as "Còn X phút", "Còn X giờ" or "Còn X ngày", or the time past `dueAt` as "Quá hạn X phút", "Quá hạn X giờ" or "Quá hạn X ngày".
5. WHILE a ticket is Overdue, THE Web_App SHALL show a red "Quá hạn SLA" badge on the ticket.
6. THE Ticket_System SHALL define SLA_Hours in one shared module that both the Ticket_API and the Seed_Script use.

### Requirement 7: Manual ticket creation

**User Story:** As a user, I want to create a ticket from the web interface, so that I can report a problem or request.

#### Acceptance Criteria

1. WHEN a user submits the "Tạo ticket" form with a valid title, description, category and priority, THE Ticket_API SHALL create the ticket and return HTTP 201 with the created ticket.
2. WHEN the Ticket_API creates a ticket, THE Ticket_API SHALL set `status` to `open`, `source` to `manual`, `resolver` to an empty string, `resolverNote` to an empty string, `createdAt` and `updatedAt` to the current time, and `createdBy` to the email claim of the caller.
3. THE Ticket_API SHALL ignore any client-supplied values for `ticketId`, `status`, `createdAt`, `updatedAt`, `dueAt`, `resolvedAt`, `createdBy`, `resolver`, `resolverNote` and `source` on create.
4. THE Ticket_API SHALL require `title` to be 1 to 200 characters after trimming whitespace and `description` to be 1 to 5000 characters after trimming whitespace.
5. IF the create request has a missing or invalid field, or a `category` or `priority` outside its enum, THEN THE Ticket_API SHALL return HTTP 400 with a machine-readable error code and the name of the invalid field.
6. WHEN a ticket is created successfully, THE Web_App SHALL close the form and show the new ticket at the top of the list.

### Requirement 8: Ticket list and filtering

**User Story:** As a user, I want to see all tickets and filter them, so that I can find the tickets I need quickly.

#### Acceptance Criteria

1. WHEN a signed-in user opens the Web_App, THE Web_App SHALL request all tickets from the Ticket_API with `GET /tickets`.
2. THE Ticket_API SHALL return all tickets, reading every page of the DynamoDB table, sorted by `createdAt` from newest to oldest.
3. THE Web_App SHALL show for each ticket the Ticket_ID, title, Vietnamese category label, Vietnamese priority badge, Vietnamese status badge, created date, remaining or overdue time and resolver.
4. THE Web_App SHALL format dates with the `vi-VN` locale in the `Asia/Ho_Chi_Minh` time zone.
5. THE Web_App SHALL let the user filter tickets by category, status and priority, show only Overdue tickets, and search by text in the Ticket_ID, title and description.
6. WHEN the user changes a filter or the search text, THE Web_App SHALL update the list on the client without calling the Ticket_API again.
7. WHEN no ticket matches the filters, THE Web_App SHALL show a Vietnamese empty-state message.

### Requirement 9: Ticket detail and update

**User Story:** As a resolver, I want to take a ticket, change its status and write a note, so that progress is visible to everyone.

#### Acceptance Criteria

1. WHEN a user selects a ticket, THE Web_App SHALL request the ticket with `GET /tickets/{id}` and show all fields in a detail view.
2. IF the requested ticket does not exist, THEN THE Ticket_API SHALL return HTTP 404.
3. THE Ticket_API SHALL accept `PATCH /tickets/{id}` with only the fields `status`, `resolver` and `resolverNote`, and SHALL require at least one of them.
4. IF a PATCH request contains any other field, an invalid status, a `resolver` that is neither empty nor a valid email address, or a `resolverNote` longer than 2000 characters, THEN THE Ticket_API SHALL return HTTP 400.
5. WHEN a ticket is updated, THE Ticket_API SHALL set `updatedAt` to the current time and return HTTP 200 with the updated ticket.
6. WHEN a ticket status changes from a value other than `done` to `done`, THE Ticket_API SHALL set `resolvedAt` to the current time.
7. WHEN a ticket status changes from `done` to another value, THE Ticket_API SHALL remove `resolvedAt`.
8. WHEN a user chooses "Nhận xử lý" (take ticket), THE Web_App SHALL set `resolver` to the current user's email and `status` to `in-progress`.
9. WHEN a user chooses "Hoàn thành" (mark done), THE Web_App SHALL set `status` to `done` and save the current resolver note.
10. THE Ticket_API SHALL NOT change `ticketId`, `title`, `description`, `priority`, `createdAt`, `dueAt`, `createdBy` or `source` on update.

### Requirement 10: Vietnamese user interface

**User Story:** As a Vietnamese-speaking user, I want the whole interface in Vietnamese, so that I can use it comfortably.

#### Acceptance Criteria

1. THE Web_App SHALL show all labels, buttons, messages and errors in Vietnamese and SHALL set `lang="vi"` on the HTML document.
2. THE Web_App SHALL map categories to "Kỹ thuật" (technical), "Kinh doanh" (business), "Tài khoản" (account), "Nghỉ phép" (leave) and "Yêu cầu thiết bị" (device).
3. THE Web_App SHALL map priorities to "Thấp" (low), "Trung bình" (medium) and "Cao" (high).
4. THE Web_App SHALL map statuses to "Mở" (open), "Đang xử lý" (in-progress) and "Hoàn thành" (done).
5. THE Web_App SHALL keep all Vietnamese strings in one module (`i18n.js`).
6. THE Web_App SHALL map Ticket_API error codes to Vietnamese messages.

### Requirement 11: Random ticket seeding

**User Story:** As a demo presenter, I want to add 30 realistic random tickets with one command, as many times as I like, so that the demo always has fresh and varied data.

#### Acceptance Criteria

1. WHEN the presenter runs the Seed_Script without options, THE Seed_Script SHALL add exactly 30 new tickets to the system.
2. WHERE the `--count N` option is given, THE Seed_Script SHALL add N tickets, with N between 1 and 500.
3. WHEN the Seed_Script runs multiple times, THE Seed_Script SHALL add new tickets each time without changing or deleting existing tickets.
4. THE Seed_Script SHALL produce a different set of tickets on each run by using a random source that is not fixed between runs.
5. THE Seed_Script SHALL produce unique titles within a single run.
6. THE Seed_Script SHALL assign statuses `open`, `in-progress` and `done` with approximate weights of 35%, 35% and 30%.
7. THE Seed_Script SHALL set `createdAt` to a random time within the last 7 days, `dueAt` from the SLA rule, and `updatedAt` to a time between `createdAt` and the run time.
8. WHEN a seeded ticket has status `open`, THE Seed_Script SHALL set `resolver` and `resolverNote` to empty strings.
9. WHEN a seeded ticket has status `in-progress` or `done`, THE Seed_Script SHALL set `resolver` to an email from a fake resolver list and `resolverNote` to a Vietnamese note.
10. WHEN a seeded ticket has status `done`, THE Seed_Script SHALL set `resolvedAt` to a time between `createdAt` and the run time.
11. THE Seed_Script SHALL set `createdBy` to an email from a fake requester list using the `@demo.local` domain and `source` to `seed`.
12. THE Seed_Script SHALL write tickets directly to DynamoDB in batches of at most 25 items and SHALL retry unprocessed items with exponential backoff.
13. WHERE the `--dry-run` option is given, THE Seed_Script SHALL print the generated tickets without reserving IDs or writing to DynamoDB.
14. WHEN the Seed_Script finishes, THE Seed_Script SHALL print the number of tickets added, the range of Ticket_IDs, and counts by status and category.
15. IF the Seed_Script cannot find the stack outputs or write all items after retries, THEN THE Seed_Script SHALL exit with a non-zero code and a clear error message.

### Requirement 12: Seed content for agriculture and food manufacturing

**User Story:** As a demo presenter, I want seeded tickets to look like real requests in an agriculture and food manufacturing company, so that the demo is believable to the audience.

#### Acceptance Criteria

1. THE Seed_Script SHALL write all titles, descriptions and resolver notes in Vietnamese with correct diacritics.
2. THE Seed_Script SHALL use at least 8 templates for each Category.
3. THE Seed_Script SHALL fill template slots with values from the agriculture and food manufacturing domain, including products (for example gạo, cà phê, thanh long, tôm đông lạnh, sữa), locations (for example kho lạnh, nhà máy Long An, trang trại Đắk Lắk), equipment, export markets, suppliers and departments.
4. THE Seed_Script SHALL cover these themes per Category: `technical` for production line, cold chain, sensors and irrigation faults; `business` for orders, export shipments, suppliers and certifications such as VietGAP and HACCP; `account` for ERP, warehouse system and QC software access; `leave` for annual, sick, harvest-season and maternity leave; `device` for measuring instruments, tablets, protective equipment and tools.
5. WHEN the Seed_Script generates 30 tickets, THE Seed_Script SHALL include tickets from all five categories and all three statuses.

### Requirement 13: Infrastructure deployment

**User Story:** As a developer, I want to deploy the whole backend and hosting setup with one script, so that the demo environment is reproducible.

#### Acceptance Criteria

1. THE Deploy_Script SHALL deploy one CloudFormation stack containing the Tickets table, the Counters table, the Lambda function and its IAM role and log group, the HTTP API with routes, authorizer and stage, the Cognito user pool and app client, and the Amplify app and `main` branch.
2. THE Deploy_Script SHALL default to the stack name `ticket-demo` and the Region `ap-southeast-1`, and SHALL accept `--stack-name` and `--region` options.
3. THE Deploy_Script SHALL create a private S3 artifact bucket with all public access blocked for Lambda code if it does not exist, run `aws cloudformation package` and then run `aws cloudformation deploy`.
4. WHEN the deployment succeeds, THE Deploy_Script SHALL write `frontend/public/config.js` with the Region, API URL, user pool ID and app client ID from the stack outputs.
5. THE Deploy_Script SHALL stop at the first failed command and print the failure.
6. THE Ticket_System SHALL use DynamoDB on-demand capacity for both tables.
7. THE Ticket_System SHALL use the `nodejs26.x` runtime on the `arm64` architecture for the Lambda function.
8. THE Ticket_System SHALL set the Lambda log group retention to 7 days.
9. THE Ticket_API SHALL apply default stage throttling to limit cost and abuse during the demo.
10. WHEN the Smoke_Test runs against a deployed stack, THE Smoke_Test SHALL create a temporary confirmed user, obtain an ID_Token, create and read a ticket, verify that a request without a token returns HTTP 401, and delete the temporary user.

### Requirement 14: Frontend hosting deployment

**User Story:** As a developer, I want to publish the web app to Amplify Hosting with one script, so that the audience can open it from a public URL.

#### Acceptance Criteria

1. THE Frontend_Deploy_Script SHALL zip only the contents of `frontend/public`, including the generated `config.js`.
2. IF `frontend/public/config.js` does not exist, THEN THE Frontend_Deploy_Script SHALL exit with an error telling the developer to run the Deploy_Script first.
3. THE Frontend_Deploy_Script SHALL call `aws amplify create-deployment`, upload the zip to the returned `zipUploadUrl`, and call `aws amplify start-deployment`.
4. THE Frontend_Deploy_Script SHALL wait until the Amplify job finishes and SHALL print the public URL on success or exit with a non-zero code on failure.

### Requirement 15: Security baseline

**User Story:** As the system owner, I want the demo to follow basic security practices, so that it does not expose data or create risk in the AWS account.

#### Acceptance Criteria

1. THE Ticket_API SHALL allow CORS from any origin (`*`) for this demo, while every ticket route SHALL continue to require a valid JWT.
2. THE Ticket_System SHALL grant the Lambda role only `dynamodb:Scan`, `dynamodb:GetItem`, `dynamodb:PutItem` and `dynamodb:UpdateItem` on the Tickets table, `dynamodb:UpdateItem` on the Counters table, and permission to write to its own log group.
3. THE Web_App SHALL render all user-supplied text with `textContent` or equivalent safe DOM APIs and SHALL NOT insert user-supplied text with `innerHTML`.
4. THE Ticket_System SHALL keep no secrets, credentials or account IDs in source files.
5. THE Ticket_API SHALL NOT include stack traces or internal error details in responses and SHALL log them to CloudWatch Logs instead.
6. THE Ticket_API SHALL validate every request body against the rules in Requirements 7 and 9 before writing to DynamoDB.

### Requirement 16: Teardown and documentation

**User Story:** As a developer, I want to remove the demo safely and follow clear instructions, so that I can repeat the demo without leftover resources.

#### Acceptance Criteria

1. WHEN the developer runs the Destroy_Script, THE Destroy_Script SHALL ask the developer to type the stack name before deleting anything.
2. IF the typed name does not match the stack name, THEN THE Destroy_Script SHALL exit without deleting anything.
3. WHEN the confirmation matches, THE Destroy_Script SHALL delete the CloudFormation stack, wait for completion, and then empty and delete the artifact bucket.
4. THE Ticket_System SHALL provide a `README.md` at the repository root that lists prerequisites (AWS CLI v2, Node.js 26, jq, cfn-lint, zip, curl), the run order (deploy-infra, smoke-test, seed-tickets, deploy-frontend), local development steps and a short demo walkthrough.
5. THE Ticket_System SHALL keep only `README.md` at the repository root and place all other files in subfolders.
