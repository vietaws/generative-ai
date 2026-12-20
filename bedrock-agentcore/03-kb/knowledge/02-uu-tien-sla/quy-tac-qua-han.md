# Quy tắc độ ưu tiên và SLA — Quy tắc quá hạn

Một ticket quá hạn khi và chỉ khi cả hai điều kiện đều đúng:

1. Thời điểm hiện tại đã vượt `dueAt` (now > dueAt).
2. Trạng thái chưa phải `done` (Hoàn thành).

Hệ quả:
- Đúng thời điểm `dueAt` thì chưa quá hạn.
- Ticket `open` hoặc `in-progress` trở thành quá hạn ngay sau `dueAt`.
- Ticket `done` không bao giờ bị coi là quá hạn, kể cả khi `dueAt` đã qua.
- Ghi chú, leo thang hay đổi category không thay đổi `dueAt` và không xóa trạng thái quá hạn.
- Mở lại ticket từ `done` về `open` hoặc `in-progress` thì quy tắc quá hạn áp dụng lại.

`isOverdue` được tính khi đọc ticket, không phải là một trạng thái. Khi phân loại ưu tiên xử lý, dùng giá trị `dueAt` và `isOverdue` mà hệ thống trả về, không tự tính lại. Không đánh dấu `done` chỉ để ticket biến khỏi danh sách quá hạn.
