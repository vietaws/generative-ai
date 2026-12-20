# Quy tắc leo thang (escalate) — Bảo mật tài khoản hoặc lộ dữ liệu cá nhân

**Leo thang ngay khi** có dấu hiệu truy cập trái phép, người đã nghỉ việc vẫn còn quyền, quyền đặc biệt vượt mức đã duyệt, có đăng nhập đáng ngờ, thông tin đăng nhập có thể bị lộ, hoặc ticket chứa dữ liệu cá nhân nhạy cảm không cần thiết. Có thể đi kèm ticket `account` hoặc ticket thu hồi `device`.

**Phải làm.**
- Báo cho chủ hệ thống và đầu mối bảo mật qua kênh khẩn cấp đã duyệt. Thu hồi phiên, tạm khóa quyền, lưu giữ bằng chứng theo quy trình; không tự điều tra ngoài quy trình.
- Không chép mật khẩu, token, hồ sơ y tế hoặc giấy tờ tùy thân vào `resolverNote` hay `aiSuggestion`.
- Ghi ứng dụng, mã tham chiếu tài khoản, tình trạng phê duyệt, thời điểm phát hiện và biện pháp cô lập mà không để lộ giá trị nhạy cảm.
- Giữ `in-progress` cho đến khi quyền đã được kiểm soát, rà soát xong và chủ hệ thống xác nhận. Chỉ đặt lại mật khẩu không chứng minh sự cố đã được giải quyết.

**Đầu mối liên hệ.**
- Chính: Trưởng nhóm Hệ thống và Cloud — Đỗ Thanh Mai (do.thanh.mai@demo.local).
- Dự phòng: Kỹ sư bảo mật — Nguyễn Quốc Bảo (nguyen.quoc.bao@demo.local).
