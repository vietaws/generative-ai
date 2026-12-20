# Hướng dẫn phân loại ticket — technical (Kỹ thuật)

**Định nghĩa.** Sự cố, báo động, lỗi tích hợp hoặc yêu cầu thay đổi liên quan đến thiết bị sản xuất cố định, hệ thống điều khiển công nghiệp, cảm biến lắp cố định, mạng hoặc phần mềm nghiệp vụ. Dùng khi công việc chính là chẩn đoán hoặc sửa chữa một hệ thống.

**Trường hợp điển hình.**
- Băng chuyền đóng gói dừng, báo lỗi biến tần hoặc không giữ được tốc độ.
- Cảm biến hoặc bộ điều khiển kho lạnh báo vượt ngưỡng nhiệt độ; máy nén, máy sấy, bơm, hệ thống chân không, máy chiết rót hoặc servo bị lỗi.
- Bơm tưới mất áp; cảm biến độ ẩm cố định lệch so với thiết bị chuẩn.
- ERP, WMS, QC hoặc phần mềm truy xuất nguồn gốc không truy cập được, báo lỗi hoặc không đồng bộ dữ liệu (không do quyền của người dùng).

**Từ khóa:** băng chuyền dừng, báo lỗi biến tần, lỗi servo, cảm biến nhiệt độ vượt ngưỡng, kho lạnh mất nhiệt độ, báo động kho lạnh, máy sấy rung, mất áp, máy chiết rót báo lỗi, mất kết nối, phần mềm không truy cập được, lỗi đồng bộ dữ liệu.

**Không phải technical.**
- Tạo tài khoản ERP hoặc đổi vai trò là `account`.
- Máy đo độ ẩm cầm tay đến hạn hiệu chuẩn, nhiệt kế cầm tay, máy tính bảng, máy in nhãn, đồ bảo hộ là `device`.
- Nhà cung cấp giao chậm mà không có lỗi thiết bị là `business`.
- Cảm biến kho lạnh cố định báo động: vẫn là `technical` và áp dụng quy tắc leo thang chuỗi lạnh; không chuyển sang `business` chỉ vì việc xuất hàng bị ảnh hưởng.
