# Category Guide

Use this guide to classify tickets for the agriculture and food manufacturing demo company. The only valid category values are `technical`, `business`, `account`, `leave`, and `device`.

Choose exactly one category based on the primary work requested or the most likely underlying cause. Do not classify by product, site, or department alone. Food-safety and cold-chain tickets often remain `technical` when equipment or a monitoring system is the cause, but they must also follow `04-escalation-rules.md`.

Category is independent of priority and status. Priority is `high`, `medium`, or `low`; its SLA is 4, 24, or 72 elapsed hours respectively. Status is `open`, `in-progress`, or `done`. See `02-priority-sla-rules.md#sla-by-priority`.

For citations, use the file and the stable section anchor, for example `01-category-guide.md#technical` or `01-category-guide.md#device`.

## technical

**Definition.** A fault, alarm, integration problem, or requested change involving fixed production equipment, industrial control systems, sensors, networks, or business software. Use this category when diagnosis or repair of a system is the main work.

**Typical cases.**

- A packaging conveyor stops, reports a drive fault, or cannot maintain its normal operating speed.
- A cold-room temperature sensor or controller reports an excursion, or a compressor, dryer, pump, vacuum system, filling machine, or servo has a fault.
- An irrigation pump loses pressure, or a fixed moisture sensor disagrees with the reference instrument.
- ERP, WMS, QC, or traceability software is unavailable, returns an error, or fails to exchange data, and the issue is not caused by the user's permissions.

**Vietnamese signal keywords.**

- `băng chuyền dừng`, `báo lỗi biến tần`, `lỗi servo`
- `cảm biến nhiệt độ vượt ngưỡng`, `kho lạnh mất nhiệt độ`, `báo động kho lạnh`
- `máy sấy rung bất thường`, `mất áp`, `không đạt độ chân không`
- `máy chiết rót báo lỗi`, `cảm biến độ ẩm sai lệch`
- `mất kết nối`, `phần mềm không truy cập được`, `lỗi đồng bộ dữ liệu`

**Counterexamples.**

- A request to create an ERP login or change its role is `account`, not `technical`.
- A portable moisture meter due for calibration, a handheld thermometer, a tablet, a barcode printer, or protective clothing is `device`.
- A late supplier delivery with no equipment fault is `business`.
- If a fixed cold-room sensor raises a temperature alarm, use `technical` and also apply the cold-chain escalation rule; do not use `business` merely because product release is affected.

## business

**Definition.** Operational, commercial, planning, sourcing, export, documentation, or certification work where no system malfunction is the primary issue. Use this category for coordination, records, schedules, supplier commitments, and compliance evidence.

**Typical cases.**

- An order for rice, coffee, fruit, frozen shrimp, milk, cashew, fish sauce, or another product needs a delivery commitment.
- An export lot lacks a certificate, origin document, packing record, or other required paperwork.
- A supplier is late, a quotation needs comparison, or a production/receiving schedule needs coordination.
- VietGAP, HACCP, audit, traceability, or quality-management records need renewal, completion, or review.

**Vietnamese signal keywords.**

- `xác nhận tiến độ`, `lịch giao`, `điều phối xe`
- `thiếu bộ chứng từ`, `chứng nhận xuất xứ`, `mã HS`
- `nhà cung cấp giao chậm`, `so sánh báo giá`, `hợp đồng`
- `hồ sơ VietGAP sắp hết hạn`, `đánh giá HACCP`, `bổ sung nhật ký kiểm soát mối nguy`
- `kế hoạch sản xuất`, `xác nhận số lượng`, `ngày xuất xưởng`

**Counterexamples.**

- A traceability application outage is `technical`; a missing traceability record with a working application is `business`.
- A request to grant access to the export documentation system is `account`.
- A product hold caused by a temperature alarm is not completed by updating delivery documents. Keep the originating equipment issue in `technical` and escalate the product-safety assessment.
- An employee absence that affects a shipment is `leave` when the requested work is leave approval or shift coverage.

## account

**Definition.** User identity, authentication, authorization, and access administration for ERP, WMS, QC, traceability, or another application. Use this category when the main work is granting, changing, reviewing, recovering, or removing access.

**Typical cases.**

- A new employee needs an application account and a role matching the approved job function.
- A departing employee's account must be disabled, or a transferred employee's role must change.
- A user needs a password reset or account unlock after identity and approval checks.
- A department needs a least-privilege access review, especially for approval rights.

**Vietnamese signal keywords.**

- `cấp quyền`, `cấp tài khoản`, `tài khoản mới`
- `khóa tài khoản`, `thu hồi quyền truy cập`, `nhân viên nghỉ việc`
- `phân quyền`, `thay đổi vai trò`, `rà soát quyền truy cập`
- `đặt lại mật khẩu`, `mở khóa tài khoản`, `nhập sai mật khẩu`
- `quyền phê duyệt`, `không được phê duyệt kết quả`

**Counterexamples.**

- An application error that affects every user is `technical`, not an account reset.
- A broken tablet used to sign in is `device`; an active account with the wrong role is `account`.
- Never request or copy a password, token, or secret into the ticket. A security concern about suspicious account activity also requires the account-security escalation rule.
- Leave dates or shift coverage without an access change belong in `leave`.

## leave

**Definition.** An employee absence, leave entitlement, attendance adjustment, or shift-coverage request. Use this category for annual leave, sickness, maternity leave, harvest leave, and the workforce coordination needed for an approved absence.

**Typical cases.**

- An employee requests annual leave and the manager must approve it and arrange handover.
- Sick leave or maternity leave requires an attendance update through the authorized HR process.
- Harvest-season leave creates a production or warehouse staffing gap.
- A manager needs a replacement for a shift while an employee is absent.

**Vietnamese signal keywords.**

- `nghỉ phép năm`, `số dư phép`, `đăng ký nghỉ phép`
- `nghỉ ốm`, `giấy khám`, `gia hạn nghỉ ốm`
- `nghỉ thai sản`, `hồ sơ thai sản`
- `nghỉ mùa thu hoạch`, `bố trí người thay`, `thiếu nhân sự`
- `điều chỉnh lịch ca`, `cập nhật công`, `bàn giao công việc`

**Counterexamples.**

- Disabling system access for a departing employee is `account`; recording that employee's final attendance entry is `leave` when it is part of the requested work.
- A production-machine fault is not `leave` merely because the usual operator is absent.
- Do not copy medical diagnoses or unnecessary personal details into `resolverNote`; record only the approval state and workforce action through the authorized process.
- A request for temporary staff without an associated absence may be `business` workforce planning rather than `leave`.

## device

**Definition.** A portable, end-user, measuring, labeling, safety, or support device needs issue, calibration, maintenance, replacement, or retrieval. This category covers the physical asset and its readiness for use, not the industrial system it supports.

**Typical cases.**

- A handheld moisture meter, thermometer, sampling tool, or other measuring device needs calibration or battery replacement.
- A field tablet is cracked, must be collected, or must be replaced so staff can record farm or traceability data.
- A barcode label printer is jammed or prints unreadable labels.
- Protective clothing or another personal safety item is damaged and needs replacement before the next shift.

**Vietnamese signal keywords.**

- `hiệu chuẩn máy đo độ ẩm`, `đến hạn hiệu chuẩn`, `thiết bị chuẩn`
- `nhiệt kế cầm tay`, `dụng cụ lấy mẫu`, `kẹp đo`
- `máy tính bảng ghi nhật ký`, `vỡ màn hình`, `thu hồi máy tính bảng`
- `máy in nhãn mã vạch`, `in nhòe`, `kẹt giấy`
- `bộ đồ bảo hộ`, `thay pin`, `cấp thiết bị thay thế`

**Counterexamples.**

- A fixed conveyor, cold-room controller, industrial pump, or permanently installed sensor is `technical`.
- A request to add a software role to a working tablet is `account`; replacement of the damaged tablet is `device`.
- A calibration label or certificate request with no physical device work may be `business` documentation.
- A measuring device whose suspect readings may have affected released product also requires escalation; replacing the device alone does not establish product disposition.