# Xây dựng hệ thống Ticket thông minh với AWS Quick và Amazon Bedrock AgentCore

## Phụ đề

Triển khai ứng dụng Ticket serverless, rồi thêm trợ lý AI bằng AWS Quick và Bedrock AgentCore có kiểm soát chính sách.

## Mô tả

Khóa học hướng dẫn bạn xây dựng một hệ thống quản lý ticket nội bộ cho công ty sản xuất nông nghiệp và thực phẩm, sau đó nâng cấp hệ thống bằng các tác nhân AI. Bạn đi theo một câu chuyện liền mạch: Viet Tran, kỹ sư đám mây mới vào nghề, muốn hỏi bằng tiếng Việt thay vì phải bấm qua từng màn hình của website.

Phần đầu, bạn triển khai ứng dụng Ticket hoàn chỉnh trên AWS bằng CloudFormation. Ứng dụng gồm giao diện web tiếng Việt trên AWS Amplify Hosting, Amazon Cognito để đăng ký và đăng nhập, API Gateway với Lambda ở phía sau, và DynamoDB để lưu ticket cùng mã ticket tăng dần. Bạn cũng viết kiểm thử đơn vị và kiểm thử dựa trên thuộc tính, rồi chạy kiểm tra nhanh trên API đã triển khai.

Phần hai, bạn kết nối Ticket API với AWS Quick qua connector OpenAPI và OAuth. Bạn tạo flow phân loại ticket, routine chạy hằng ngày để chuẩn bị tối đa 10 ticket mở, và một trợ lý dựa trên Space chứa các quy tắc xử lý. Mỗi thao tác ghi đều cần một người xem, chỉnh sửa và phê duyệt hoặc từ chối.

Phần ba, bạn xây dựng OneX Agent bằng Amazon Bedrock AgentCore, từng mô-đun một. Bạn bắt đầu với một tác nhân Strands chạy cục bộ, rồi đưa lên Runtime được quản lý và quan sát bằng Observability. Tiếp theo, bạn bổ sung Knowledge Base để trả lời kèm trích dẫn, Gateway để đọc và ghi ticket thật, Memory để nhớ ngữ cảnh giữa các phiên, và Identity để mỗi người dùng đăng nhập bằng tài khoản của chính mình. Bạn đặt các quy tắc cứng bằng Cedar Policy, ví dụ không đóng ticket khi chưa có ghi chú. Cuối cùng, bạn dùng Browser để tác nhân thao tác trên website cũ trong khi bạn theo dõi trực tiếp.

Khóa học phù hợp với kỹ sư đám mây, lập trình viên backend và kiến trúc sư giải pháp đã có kiến thức AWS cơ bản. Bạn cần AWS CLI, Node.js, Python và một tài khoản AWS có quyền tạo tài nguyên. Mặc định các bài thực hành chạy ở vùng Singapore (ap-southeast-1) và có hướng dẫn dọn dẹp tài nguyên để tránh phát sinh chi phí.

## Mục tiêu

1. Triển khai ứng dụng Ticket serverless gồm Amplify, Cognito, API Gateway, Lambda và DynamoDB bằng CloudFormation, kèm kiểm thử tự động.
2. Kết nối Ticket API với AWS Quick để tạo flow, routine và trợ lý phân loại ticket có bước phê duyệt của con người.
3. Xây dựng OneX Agent trên Amazon Bedrock AgentCore với Runtime, Knowledge Base, Gateway, Memory và Browser để xử lý ticket thật bằng tiếng Việt.
4. Bảo mật tác nhân AI bằng AgentCore Identity và Cedar Policy, để mỗi thao tác chạy dưới danh tính người dùng và tuân theo quy tắc không thể vượt qua.
