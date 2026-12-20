# Quy tắc leo thang (escalate) — Báo động nhiệt độ chuỗi lạnh

**Leo thang ngay khi** cảm biến, bộ điều khiển, nhiệt kế chuẩn cầm tay, hồ sơ vận chuyển hoặc kiểm tra cho thấy hàng ướp lạnh hoặc đông lạnh có thể đã vượt giới hạn nhiệt độ cho phép. Bao gồm cả báo động chưa rõ thời gian kéo dài hay ảnh hưởng đến sản phẩm.

**Phải làm.**
- Báo ngay cho đầu mối kho lạnh hoặc vận chuyển, kỹ thuật và QA/QC. Chuyển hàng sang kho dự phòng đạt chuẩn và can thiệp thiết bị theo quy trình; không chờ cập nhật ticket mới bảo vệ sản phẩm.
- Ghi địa điểm, thiết bị, sản phẩm và lô, nhiệt độ cài đặt, số đo thực tế, thời điểm bắt đầu báo động và số đo mới nhất, kết quả đối chiếu thiết bị chuẩn, việc chuyển kho hoặc cô lập đã làm. Lưu dữ liệu logger liên tục.
- Kỹ thuật viên có thẩm quyền chẩn đoán nguyên nhân: cảm biến, cửa, máy nén, nguồn điện, xếp hàng hoặc vận chuyển. Màn hình hiển thị ổn định không chứng minh sản phẩm vẫn an toàn.
- Giữ `in-progress` cho đến khi thiết bị ổn định và QA/QC đã ghi kết luận đánh giá và xử lý sản phẩm. Đề xuất mức Cao cho sự cố chưa được đánh giá; đề xuất này không đổi `priority` hay `dueAt`.

**Đầu mối liên hệ.**
- Chính: Trưởng kho lạnh Bình Dương — Trần Thị Bình (tran.thi.binh@demo.local).
- Đồng thời báo: Trưởng phòng QA/QC — Phạm Thu Hà (pham.thu.ha@demo.local).
- Kênh: nhóm Teams "Sự cố khẩn cấp" và gọi điện trực tiếp cho đầu mối chính.
- Cập nhật lần cuối: 17/12/2026.
