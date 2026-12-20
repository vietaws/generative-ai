# Escalation Rules

Escalation means involving the responsible operational, QA/QC, technical, security, HR, or management owner with a clear risk, current action, and next checkpoint. It does not add a status, category, priority, or API field.

Use only `technical`, `business`, `account`, `leave`, and `device` for category; only `open`, `in-progress`, and `done` for status; and only `high`, `medium`, and `low` for priority. The SLA remains `high` 4 hours, `medium` 24 hours, and `low` 72 hours.

For citations, use stable section anchors such as `04-escalation-rules.md#food-safety-or-product-integrity`, `04-escalation-rules.md#cold-chain-temperature-alarm`, and `04-escalation-rules.md#overdue-high-priority-ticket`.

## Escalation contract

For every escalation:

1. State the affected product, lot, site, asset, account, or people; the first known time; and the evidence that triggered escalation. Do not invent scope or a root cause.
2. Record immediate containment already performed under approved procedures and the authorized person or team now responsible. Never use escalation as a substitute for required emergency action.
3. Set or keep `in-progress` while containment, investigation, approval, or verification is incomplete. Use `open` only when work has not started and no owner has accepted it; do not move a ticket back to `open` merely to make it look untouched.
4. Include the current owner, next checkpoint, and unresolved decision in the Vietnamese `resolverNote`. Keep `resolverNote` within 2000 characters and `aiSuggestion` within 4000 characters.
5. Do not set `done` until the risk is controlled, required specialist disposition is recorded, corrective work is verified, and handover is complete. If new risk appears on a `done` ticket, use a reviewed update to return it to `in-progress` and escalate.

**Priority cannot be changed through the Ticket_API.** When the evidence supports `high`, state that recommendation and its reason in `aiSuggestion`, but do not claim that priority or `dueAt` changed. A priority recommendation never delays urgent escalation.

## Food safety or product integrity

**Escalate immediately when** a ticket indicates or suggests foreign material, contamination, an undeclared allergen, incorrect safety labeling, an out-of-specification safety result, loss of traceability for affected product, or another condition that could make food unsafe or misbranded. A normal equipment symptom becomes this escalation when product exposure is plausible, even if the root cause is not yet known.

**Required action.**

- Notify the authorized QA/QC or food-safety owner and operations lead immediately, using the site's approved urgent channel. Follow the approved hold, stop-distribution, withdrawal, or recall procedure as applicable; do not wait for the Ticket_API SLA to expire.
- Identify and preserve the affected product, lot, production time, packaging, labels, test results, distribution status, and related equipment records. Separate confirmed scope from scope still under investigation.
- Record only containment actually performed by authorized staff. Do not release, rework, relabel, or dispose of product based only on an AI suggestion.
- Keep the ticket `in-progress` until authorized product disposition, required corrective action, traceability checks, and verification are complete. Recommend `high` when the evidence meets the high-priority rule, while recognizing that the API cannot apply that recommendation.
- Cite `04-escalation-rules.md#food-safety-or-product-integrity` and, when relevant, the originating category playbook such as `03-resolution-playbook.md#technical`.

**Vietnamese escalation note template:**

```text
CẢNH BÁO AN TOÀN THỰC PHẨM — cần QA/QC xử lý ngay.
Sản phẩm/lô/dây chuyền: [mã và phạm vi đã xác định].
Thời điểm phát hiện/dấu hiệu: [thời điểm, kết quả kiểm tra hoặc mô tả bằng chứng].
Phạm vi phân phối và truy xuất: [đã biết/chưa xác định].
Biện pháp cô lập đã thực hiện: [người thực hiện, thời điểm, vị trí giữ hàng].
Đã báo: [QA/QC, sản xuất, kho vận hoặc bộ phận liên quan; thời điểm].
Quyết định còn chờ: [đánh giá/xử lý lô hàng/nguyên nhân gốc].
Người phụ trách và mốc kiểm tra tiếp theo: [tên/bộ phận, thời điểm].
Trạng thái giữ in-progress cho đến khi có xác nhận hoàn tất bằng văn bản.
```

## Cold-chain temperature alarm

**Escalate immediately when** a sensor, controller, handheld reference thermometer, transport record, or inspection shows that chilled or frozen product may have exceeded its approved temperature limit. This includes an alarm whose duration or product effect is still unknown.

**Required action.**

- Notify the cold-store or transport owner, technical support, and QA/QC immediately. Follow approved procedures for safe transfer to qualified backup storage and equipment intervention; do not delay product protection while waiting for a ticket update.
- Record site, asset, product and lot, setpoint, actual readings, alarm start and latest reading, reference-device check, and any transfer or containment already performed. Preserve continuous logger data where available.
- Have authorized technical staff diagnose the sensor, door, compressor, power, loading, or transport cause. A stable display alone does not establish that product remained safe.
- Keep `in-progress` until the equipment is stable and QA/QC has recorded the product assessment and disposition. Recommend `high` for an unassessed excursion or meaningful product exposure; this recommendation does not change `priority` or `dueAt` through the API.
- If the alarm is later found to be a sensor-only fault, retain the readings and document the reference comparison and product-release decision before considering `done`.

**Vietnamese escalation note template:**

```text
CẢNH BÁO CHUỖI LẠNH — đã báo kho lạnh/vận chuyển và QA/QC.
Kho/khoang/xe/cảm biến: [mã tài sản và vị trí].
Sản phẩm/lô: [mã lô hoặc phạm vi đang kiểm tra].
Ngưỡng cài đặt/nhiệt độ ghi nhận: [giá trị, đơn vị, thời điểm].
Thời điểm bắt đầu báo động và số liệu mới nhất: [thời điểm và giá trị].
Đối chiếu thiết bị chuẩn: [kết quả hoặc “chưa thực hiện”].
Biện pháp đã thực hiện: [chuyển kho dự phòng/cô lập lô/kiểm tra thiết bị; người và thời điểm].
Tình trạng thiết bị hiện tại: [thông số và xác nhận của kỹ thuật].
Quyết định chất lượng còn chờ: [đánh giá và xử lý sản phẩm].
Người phụ trách/mốc kiểm tra tiếp theo: [tên/bộ phận, thời điểm]; giữ in-progress.
```

## Overdue high-priority ticket

**Escalate when** `priority` is `high`, `isOverdue` is true, and status is `open` or `in-progress`. The `high` SLA is 4 elapsed hours from `createdAt`; overdue begins strictly after the stored `dueAt`. A `done` ticket is not overdue.

**Required action.**

- Alert the current resolver and responsible team lead immediately, including `createdAt`, `dueAt`, current status, elapsed delay, business/product impact, and the last verified action.
- If an owner is actively containing or resolving the issue, keep `in-progress` and agree on the next checkpoint and help needed. If it is unowned, obtain an owner immediately rather than leaving the delay unexplained.
- Review whether the remaining work now affects food safety, cold chain, multiple sites, or a shipment. Apply the more specific escalation rule when any of those conditions is present.
- Do not alter `dueAt`, reset `createdAt`, invent a new SLA, or set `done` merely to clear overdue. The API cannot change priority or dueAt. Any later priority review must occur through an authorized process outside this API.
- State that the ticket is already beyond its original 4-hour SLA. A new owner or workaround does not erase the breach; record recovery actions and verification in the note.

**Vietnamese escalation note template:**

```text
PHIẾU high ĐÃ QUÁ SLA 4 GIỜ — cần trưởng bộ phận hỗ trợ ngay.
Thời điểm tạo/hạn SLA: [createdAt/dueAt nguyên bản].
Thời điểm kiểm tra và thời gian quá hạn: [thông tin đã xác minh].
Trạng thái/người xử lý hiện tại: [open hoặc in-progress; tên/bộ phận].
Tác động hiện tại: [sản phẩm, lô, khách hàng, ca sản xuất hoặc phạm vi].
Hành động đã thực hiện và kết quả gần nhất: [bằng chứng].
Việc còn lại/vướng mắc: [quyết định, vật tư, chuyên môn hoặc phê duyệt].
Hỗ trợ cần thiết và mốc kiểm tra tiếp theo: [nội dung, người phụ trách, thời điểm].
Không thay đổi dueAt hoặc đóng phiếu chỉ để loại khỏi danh sách quá hạn.
```

## Account security or privacy exposure

**Escalate immediately when** access appears unauthorized, a departed user retains access, privileged rights exceed approval, suspicious sign-in activity is reported, credentials may be exposed, or a ticket contains unnecessary sensitive personal information. This can accompany an `account` request or a `device` retrieval.

**Required action.**

- Notify the authorized system owner and security/privacy contact through the approved urgent channel. Use approved procedures for session revocation, access suspension, evidence preservation, and incident assessment rather than attempting unapproved investigation.
- Remove secrets and unnecessary personal data from any new note. Do not copy exposed passwords, tokens, medical records, or identity documents into `resolverNote` or `aiSuggestion`.
- Record the affected application, account reference, approval state, observed time, and containment performed without revealing sensitive values. Preserve audit references for authorized investigators.
- Keep `in-progress` until access is controlled, required review is complete, and the owner confirms the outcome. An ordinary password reset alone is not evidence that suspicious activity has been resolved.

**Vietnamese escalation note template:**

```text
CẢNH BÁO BẢO MẬT/QUYỀN TRUY CẬP — đã báo chủ hệ thống.
Ứng dụng/tài khoản liên quan: [mã tham chiếu, không ghi mật khẩu hoặc token].
Dấu hiệu và thời điểm phát hiện: [mô tả bằng chứng đã xác minh].
Quyền hoặc dữ liệu có thể bị ảnh hưởng: [phạm vi đã biết/chưa xác định].
Biện pháp cô lập đã thực hiện: [thu hồi phiên/tạm khóa/bảo toàn audit; người và thời điểm].
Người/bộ phận đang điều tra: [tên/bộ phận].
Việc còn lại và mốc kiểm tra: [rà soát quyền, xác minh truy cập, quyết định còn chờ].
Giữ in-progress cho đến khi chủ hệ thống xác nhận hoàn tất.
```

## Widespread operational impact

**Escalate when** one incident stops or threatens several lines or sites, interrupts a shared system such as ERP/WMS/QC/traceability, blocks a time-sensitive shipment, or creates a safety risk beyond a single routine work item. Use the category matching the primary work, often `technical` or `business`, rather than creating a new incident category.

**Required action.**

- Notify the affected site and service owners, establish one incident owner, and record all known affected locations, products, lots, orders, and workaround limits.
- Follow approved safety and continuity procedures. Do not use an unapproved manual process that bypasses quality, traceability, authorization, or safety controls.
- Set or keep `in-progress`, coordinate updates through the incident owner, and recommend `high` when the evidence shows broad or imminent impact. Do not represent the recommendation as an API priority change.
- Close only after service and required business controls are verified at affected sites and remaining follow-up work has a named owner.

**Vietnamese escalation note template:**

```text
SỰ CỐ ẢNH HƯỞNG NHIỀU BỘ PHẬN/NHIỀU VỊ TRÍ.
Dịch vụ/dây chuyền/vị trí bị ảnh hưởng: [phạm vi đã xác minh].
Thời điểm bắt đầu và tác động: [sản xuất, đơn hàng, sản phẩm/lô].
Người điều phối sự cố: [tên/bộ phận].
Biện pháp dự phòng đã được phê duyệt: [nội dung, giới hạn và người xác nhận].
Các bộ phận đã được thông báo: [danh sách và thời điểm].
Việc khôi phục còn lại: [hành động, phụ thuộc và mốc kiểm tra].
Giữ in-progress cho đến khi xác minh dịch vụ và bàn giao đầy đủ.
```

## Unverified resolution or repeated failure

**Escalate when** a standard playbook has been attempted but the fault returns, readings disagree, completion evidence is missing, a workaround creates additional risk, or the resolver cannot safely determine the next action. Uncertainty is not completion.

**Required action.**

- Stop repeating unapproved attempts. Preserve the original symptoms, timestamps, actions, results, and any changed operating conditions.
- Request the appropriate technical, QA/QC, HR, security, or business specialist and state the exact decision needed. Keep `in-progress` while the specialist review is pending.
- Review the original category and priority recommendation using the new evidence. Do not change category merely to route work away from the responsible team, and do not claim an API priority change.
- Consider `done` only after the revised action has been verified under normal acceptance criteria and all affected product, access, records, or people have been handed over.

**Vietnamese escalation note template:**

```text
CẦN CHUYÊN MÔN HỖ TRỢ — chưa đủ bằng chứng hoàn tất.
Vấn đề ban đầu và các bước đã thử: [tóm tắt hành động thực tế].
Kết quả/lỗi lặp lại: [thông số, thời điểm và bằng chứng].
Điều chưa xác định hoặc rủi ro của phương án tạm: [nội dung].
Chuyên môn/bộ phận được đề nghị hỗ trợ: [tên/bộ phận].
Quyết định cần có: [chẩn đoán, xử lý sản phẩm, phê duyệt hoặc xác minh].
Người phụ trách và mốc kiểm tra tiếp theo: [tên/bộ phận, thời điểm].
Giữ in-progress; chưa đánh dấu done khi chưa có kết quả xác minh.
```