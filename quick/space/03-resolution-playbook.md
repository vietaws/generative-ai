# Resolution Playbooks

Use the playbook for the selected category: `technical`, `business`, `account`, `leave`, or `device`. These procedures are for the agriculture and food manufacturing demo and must be applied together with approved site, QA/QC, HR, security, and safety procedures.

Each category playbook has four steps. Do not invent readings, approvals, parts, actions, or completion evidence. Replace bracketed Vietnamese template text with verified facts and delete any statement that did not happen.

For citations, use `03-resolution-playbook.md#technical`, `03-resolution-playbook.md#business`, `03-resolution-playbook.md#account`, `03-resolution-playbook.md#leave`, or `03-resolution-playbook.md#device`.

## Status and note contract

Use only `open`, `in-progress`, and `done`:

- `open`: the ticket has been received but work or ownership has not started.
- `in-progress`: diagnosis, approval, containment, coordination, or verification is underway, including work waiting on another team. Escalation does not create another status.
- `done`: the requested work is complete, an authorized person has verified the result, and required records or handover are complete.

Do not use `done` merely because a note was written, an escalation was sent, a replacement was requested, or a temporary workaround exists. If new evidence reopens a completed issue, use a reviewed update to return it to `in-progress` and apply the escalation rules.

The API accepts `status`, `category`, `resolver`, `resolverNote`, and `aiSuggestion`. It does not accept `priority`; see `02-priority-sla-rules.md#api-priority-immutability`. Keep `resolverNote` in Vietnamese and within 2000 characters. Keep `aiSuggestion` within 4000 characters.

For every suggestion, preserve the existing SLA: `high` is 4 hours, `medium` is 24 hours, and `low` is 72 hours. Use `02-priority-sla-rules.md#overdue-rule` for overdue decisions.

## technical

Use for a fixed equipment, industrial control, sensor, network, or software malfunction.

1. **Capture and contain.** Record the system or asset, site, alarm or error, product and lot where relevant, first observed time, recent readings, and effect on production or product. Preserve the original evidence. Follow approved operating procedures for safe isolation or changeover; never bypass a safety interlock or instruct unqualified staff to intervene.
2. **Diagnose with approved checks.** Compare current readings with the approved setpoint or reference, inspect recent events, and check the most likely standard causes. Distinguish an equipment fault from missing access, a business-document gap, or a handheld device issue. Apply `04-escalation-rules.md` immediately when food safety, cold chain, or another serious risk is present.
3. **Resolve or hand over.** Use only an authorized standard repair, controlled restart, configuration correction, or documented workaround. Record parts or specialist support still required. Set `in-progress` while diagnosis, containment, repair, or product assessment continues; use `open` only if work has not started.
4. **Verify and document.** Have the authorized operator confirm stable operation against the normal acceptance check and verify any affected product or records separately. Set `done` only after successful verification and handover. Save the actual result, remaining risk, owner, and next checkpoint in the Vietnamese note.

**Vietnamese `resolverNote` template:**

```text
Đã kiểm tra [thiết bị/hệ thống] tại [vị trí], mã tài sản [mã nếu có].
Dấu hiệu/lỗi: [nội dung báo lỗi, thông số và thời điểm ghi nhận].
Sản phẩm/lô bị ảnh hưởng: [mã lô hoặc “chưa xác định”].
Đã thực hiện: [kiểm tra, cô lập, chuyển kho/dây chuyền hoặc xử lý được phê duyệt].
Kết quả: [thông số sau xử lý và người xác nhận].
Trạng thái hiện tại: [chọn một giá trị: open, in-progress hoặc done].
Còn lại/rủi ro: [vật tư, đánh giá chất lượng hoặc xác minh còn thiếu].
Người/bộ phận phụ trách tiếp theo: [tên/bộ phận]; mốc kiểm tra: [thời điểm].
```

Use `in-progress`, not the Vietnamese words in the template, as the actual `status` value.

## business

Use for orders, suppliers, planning, export documents, certification, and operational coordination without a primary system fault.

1. **Identify the commitment.** Record the order, product, lot, market, supplier or department, requested date, contractual or certification deadline, and affected quantity. Distinguish the requested business outcome from any related equipment alarm.
2. **Check evidence and gaps.** Compare the request with the available order, delivery, quality, origin, audit, or planning records. Name each missing document or decision and its authorized owner. Do not treat an unverified promise or draft document as approval.
3. **Coordinate and track.** Obtain the required review or approval, update the controlled record, and coordinate production, warehouse, QA/QC, or logistics as applicable. Set `in-progress` while another party must confirm, approve, or deliver; keep the original SLA visible.
4. **Confirm and close.** Verify that the final document, schedule, quantity, or decision is approved and stored in the correct controlled location, then confirm with the requester. Set `done` only when no requested business action remains and record the evidence and owner in Vietnamese.

**Vietnamese `resolverNote` template:**

```text
Yêu cầu liên quan đến [đơn hàng/lô/sản phẩm/thị trường/nhà cung cấp].
Mốc cần hoàn thành: [thời điểm]; số lượng/phạm vi: [thông tin đã xác minh].
Hồ sơ/quyết định còn thiếu: [nội dung và bộ phận phụ trách].
Đã đối chiếu/điều phối: [hồ sơ, lịch giao, chứng từ hoặc phê duyệt thực tế].
Kết quả hiện tại: [đã xác nhận/đang chờ phản hồi; nêu rõ bên xác nhận].
Trạng thái hiện tại: [chọn một giá trị: open, in-progress hoặc done].
Việc tiếp theo và người phụ trách: [hành động, bộ phận, mốc kiểm tra].
```

## account

Use for account creation, role changes, access removal, password recovery, unlock, and access review.

1. **Verify identity and authorization.** Confirm the user, application, environment, requested role or action, effective date, manager/data-owner approval, and ticket reference through the approved identity process. Never ask for or record a password, token, recovery answer, or client secret.
2. **Check least privilege.** Compare the requested role with the approved job function and separation-of-duties rules. For QC or approval rights, verify that the user is not receiving an incompatible permission. For departure or transfer, identify all affected sessions and access that the authorized administrator must review.
3. **Execute through the authorized administrator.** Make only the approved change in the relevant system and retain its audit reference. Use an approved recovery method rather than viewing or setting a user's password. Set `in-progress` while approval, administrator action, or access verification remains.
4. **Verify and close safely.** Confirm that the intended access works or the old access is removed, without sharing credentials in the ticket. Record the application, role or access outcome, approver, administrator, audit reference, and verification time. Set `done` only after the access review is complete.

**Vietnamese `resolverNote` template:**

```text
Tài khoản/ứng dụng: [mã người dùng đã được phép ghi và tên hệ thống].
Yêu cầu: [cấp/đổi/thu hồi/mở khóa/rà soát quyền], hiệu lực từ [thời điểm].
Người phê duyệt và căn cứ: [người phê duyệt, vai trò/chức danh được duyệt].
Đã thực hiện bởi quản trị viên: [thay đổi thực tế và mã audit nếu có].
Kết quả kiểm tra: [đăng nhập/quyền truy cập đã xác minh hoặc quyền cũ đã bị thu hồi].
Trạng thái hiện tại: [chọn một giá trị: open, in-progress hoặc done].
Việc còn lại/người phụ trách: [nếu có].
Lưu ý: không ghi mật khẩu, mã xác thực hoặc thông tin bí mật vào phiếu.
```

Apply `04-escalation-rules.md#account-security-or-privacy-exposure` when the request reveals suspicious activity, unauthorized access, or exposed personal information.

## leave

Use for annual, sick, maternity, harvest, or other approved absence and for associated shift coverage.

1. **Verify the request.** Record the employee, department, leave type, dates, handover needs, and required supporting evidence. Use the authorized HR channel for sensitive evidence and keep medical details out of the ticket.
2. **Check entitlement and approval.** Confirm the leave balance or applicable policy and obtain the manager's decision. Do not state that leave is approved before the authorized decision. Set `in-progress` while approval or required evidence is outstanding.
3. **Arrange coverage and handover.** Identify affected shifts, food-safety or quality responsibilities, and a qualified replacement where required. Confirm the work handover and update the schedule only after the necessary approval; do not assign unqualified staff to a controlled task.
4. **Complete the record.** Update the authorized attendance or HR record, confirm the schedule and handover with the employee and manager, and protect any supporting documents. Set `done` only when approval, coverage, and records are complete; otherwise retain `in-progress` and name the next owner.

**Vietnamese `resolverNote` template:**

```text
Nhân viên/bộ phận: [thông tin được phép ghi]; loại nghỉ: [loại theo yêu cầu].
Thời gian: [từ ngày/đến ngày]; ca hoặc công việc bị ảnh hưởng: [phạm vi].
Đã xác minh số dư/chính sách và người phê duyệt: [kết quả, không ghi chi tiết y tế].
Phương án bàn giao/người thay: [người hoặc bộ phận đã xác nhận].
Đã cập nhật lịch ca/công: [hệ thống hoặc sổ theo dõi, thời điểm cập nhật].
Trạng thái hiện tại: [chọn một giá trị: open, in-progress hoặc done].
Việc còn lại/người phụ trách: [phê duyệt, hồ sơ hoặc điều phối còn thiếu].
```

## device

Use for handheld, measuring, labeling, field, safety, or support devices that need calibration, maintenance, issue, replacement, or retrieval.

1. **Identify the asset and effect.** Record asset ID, device type, location, symptoms, product and lot where relevant, calibration due date, and last known valid check. Ask whether suspect measurements were used for process control, quality release, or traceability.
2. **Control unreliable equipment.** If a measuring device may be unreliable, remove it from service under the site procedure, label its state, and provide a suitable checked replacement. Preserve affected readings and identify the period since the last valid calibration or check. Escalate when product disposition may be affected.
3. **Service or replace.** Have authorized personnel calibrate, repair, maintain, issue, or retrieve the asset using the approved procedure. Record calibration certificate, asset movement, replacement ID, and any required data sanitization. Set `in-progress` while assessment, service, or replacement remains open.
4. **Verify fitness and hand over.** Confirm the calibration or functional check, required label or record, and user acceptance. For measuring devices, ensure affected historical results have been reviewed separately. Set `done` only when the device is fit for use or properly retired and all records and handover are complete.

**Vietnamese `resolverNote` template:**

```text
Thiết bị/mã tài sản: [tên, mã, vị trí]; tình trạng/lỗi: [mô tả đã xác minh].
Hạn hiệu chuẩn/lần kiểm tra hợp lệ gần nhất: [thời điểm].
Sản phẩm/lô hoặc số liệu có thể bị ảnh hưởng: [phạm vi hoặc “đang đánh giá”].
Đã cô lập/cấp thay thế/hiệu chuẩn/sửa chữa: [hành động thực tế, chứng chỉ nếu có].
Kết quả kiểm tra sau xử lý và người xác nhận: [kết quả].
Trạng thái hiện tại: [chọn một giá trị: open, in-progress hoặc done].
Việc còn lại/người phụ trách: [đánh giá số liệu, bàn giao hoặc thu hồi].
```

## AI suggestion format

Keep `aiSuggestion` factual and within 4000 characters. Cite the section that most directly supports the recommendation:

```text
Category: <value> (was <old>) | Confidence: high|medium|low
Reasoning: <1-3 sentences>
Rule: <file#section or built-in guide>
```

The angle-bracket placeholders must be replaced with valid values; do not write the angle brackets into the final suggestion. Use exactly these three lines, with no heading, bullets, code fence, or additional lines. `Category` must be one of `technical`, `business`, `account`, `leave`, or `device`; confidence must be exactly one of `high`, `medium`, or `low`. Preserve the existing SLA: `high` is 4 hours, `medium` is 24 hours, and `low` is 72 hours. `priority` and `dueAt` cannot be changed through the API; see `02-priority-sla-rules.md#api-priority-immutability`.