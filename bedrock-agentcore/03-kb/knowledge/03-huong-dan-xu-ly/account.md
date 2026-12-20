# Hướng dẫn xử lý ticket — account (Tài khoản)

1. **Xác minh danh tính và phê duyệt.** Xác nhận người dùng, ứng dụng, môi trường, vai trò hoặc thao tác yêu cầu, ngày hiệu lực, phê duyệt của quản lý/chủ dữ liệu qua quy trình định danh đã duyệt. Không bao giờ hỏi hoặc ghi mật khẩu, token, câu hỏi khôi phục hay client secret.
2. **Kiểm tra quyền tối thiểu.** So vai trò yêu cầu với chức danh đã duyệt và quy tắc phân tách nhiệm vụ. Với quyền QC hoặc quyền phê duyệt, kiểm tra không cấp quyền xung đột. Khi nghỉ việc hoặc chuyển bộ phận, liệt kê mọi phiên và quyền cần quản trị viên rà soát.
3. **Thực hiện qua quản trị viên có thẩm quyền.** Chỉ thực hiện thay đổi đã duyệt và lưu mã audit. Dùng phương thức khôi phục đã duyệt thay vì xem hoặc đặt mật khẩu cho người dùng. Giữ `in-progress` khi còn chờ phê duyệt, thao tác hoặc xác minh.
4. **Xác minh và đóng an toàn.** Xác nhận quyền mới hoạt động hoặc quyền cũ đã bị thu hồi, không chia sẻ thông tin đăng nhập trong ticket. Ghi ứng dụng, kết quả quyền, người duyệt, quản trị viên, mã audit và thời điểm xác minh. Chỉ đặt `done` khi rà soát quyền đã xong.

Nếu có dấu hiệu truy cập trái phép hoặc lộ thông tin cá nhân, áp dụng quy tắc leo thang bảo mật tài khoản.
