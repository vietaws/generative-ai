# Quy tắc độ ưu tiên và SLA — Không đổi độ ưu tiên qua API

**Không thể thay đổi độ ưu tiên qua Ticket API.** Yêu cầu PATCH có trường `priority` bị từ chối với lỗi `UNKNOWN_FIELD`. `dueAt`, `createdAt` và `isOverdue` cũng không sửa được.

API chỉ nhận các trường cập nhật sau:
- `status`: `open`, `in-progress` hoặc `done`
- `category`: `technical`, `business`, `account`, `leave` hoặc `device`
- `resolver`: email hợp lệ hoặc chuỗi rỗng
- `resolverNote`: tối đa 2000 ký tự, viết bằng tiếng Việt, ghi sự thật đã kiểm tra, đã làm, trạng thái, người phụ trách và bước tiếp theo
- `aiSuggestion`: tối đa 4000 ký tự, gồm category đề xuất, mức tin cậy, lý do ngắn gọn và trích dẫn quy tắc dạng `file#section`

Đề xuất độ ưu tiên chỉ được ghi vào `aiSuggestion` để người có thẩm quyền xem xét. Việc đổi độ ưu tiên thật phải qua quy trình được phê duyệt bên ngoài API, và API không tính lại `dueAt`. Không dùng hai trường ghi chú để khẳng định một việc chưa làm hoặc một thay đổi độ ưu tiên chưa được duyệt.
