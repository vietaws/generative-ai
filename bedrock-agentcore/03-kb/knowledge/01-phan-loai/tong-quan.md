# Hướng dẫn phân loại ticket — Tổng quan

Áp dụng cho công ty nông nghiệp và chế biến thực phẩm. Chỉ có 5 giá trị category hợp lệ: `technical` (Kỹ thuật), `business` (Kinh doanh), `account` (Tài khoản), `leave` (Nghỉ phép) và `device` (Yêu cầu thiết bị).

- Chọn đúng một category theo công việc chính được yêu cầu hoặc nguyên nhân gốc có khả năng nhất. Không phân loại chỉ theo sản phẩm, địa điểm hay phòng ban.
- Ticket an toàn thực phẩm và chuỗi lạnh thường vẫn là `technical` khi nguyên nhân là thiết bị hoặc hệ thống giám sát, nhưng phải áp dụng thêm quy tắc leo thang (tài liệu 04-leo-thang).
- Category độc lập với độ ưu tiên và trạng thái. Độ ưu tiên là `high`, `medium`, `low` (SLA 4, 24, 72 giờ). Trạng thái là `open`, `in-progress`, `done`.
