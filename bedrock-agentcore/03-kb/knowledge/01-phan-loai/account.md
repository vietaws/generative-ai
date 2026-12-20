# Hướng dẫn phân loại ticket — account (Tài khoản)

**Định nghĩa.** Định danh, xác thực, phân quyền và quản trị truy cập cho ERP, WMS, QC, truy xuất nguồn gốc hoặc ứng dụng khác. Dùng khi việc chính là cấp, đổi, rà soát, khôi phục hoặc thu hồi quyền truy cập.

**Trường hợp điển hình.**
- Nhân viên mới cần tài khoản và vai trò đúng chức danh đã duyệt.
- Nhân viên nghỉ việc cần khóa tài khoản; nhân viên chuyển bộ phận cần đổi vai trò.
- Đặt lại mật khẩu hoặc mở khóa tài khoản sau khi xác minh danh tính và phê duyệt.
- Phòng ban cần rà soát quyền theo nguyên tắc tối thiểu, nhất là quyền phê duyệt.

**Từ khóa:** cấp quyền, cấp tài khoản, tài khoản mới, khóa tài khoản, thu hồi quyền truy cập, nhân viên nghỉ việc, phân quyền, thay đổi vai trò, rà soát quyền, đặt lại mật khẩu, mở khóa tài khoản, quyền phê duyệt.

**Không phải account.**
- Lỗi ứng dụng ảnh hưởng mọi người dùng là `technical`.
- Máy tính bảng bị hỏng là `device`; tài khoản đang hoạt động nhưng sai vai trò là `account`.
- Không bao giờ yêu cầu hoặc ghi mật khẩu, token, bí mật vào ticket. Dấu hiệu truy cập đáng ngờ phải áp dụng quy tắc leo thang bảo mật tài khoản.
