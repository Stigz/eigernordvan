# Isolate private files from the website bucket, cost records and public exports.
resource "aws_s3_bucket_public_access_block" "backup_private" {
  bucket                  = aws_s3_bucket.backup_bucket.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "random_password" "receipt_signing_key" {
  length  = 64
  special = false
}

resource "aws_iam_role" "receipts" {
  name               = "${var.project_name}-receipts"
  assume_role_policy = aws_iam_role.lambda_role.assume_role_policy
}

resource "aws_iam_role_policy" "receipts" {
  role = aws_iam_role.receipts.id
  name = "expense-receipts"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:PutObject"]
        Resource = "${aws_s3_bucket.backup_bucket.arn}/receipts/*"
      },
      {
        Effect    = "Allow"
        Action    = "s3:ListBucket"
        Resource  = aws_s3_bucket.backup_bucket.arn
        Condition = { StringEquals = { "s3:prefix" = "receipts/" } }
      },
      {
        Effect    = "Allow"
        Action    = "dynamodb:GetItem"
        Resource  = aws_dynamodb_table.costs.arn
        Condition = { "ForAllValues:StringLike" = { "dynamodb:LeadingKeys" = ["cost-entry#*"] } }
      },
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "*"
      }
    ]
  })
}

resource "aws_lambda_function" "receipts" {
  function_name    = "${var.project_name}-receipts"
  role             = aws_iam_role.receipts.arn
  runtime          = "nodejs24.x"
  handler          = "index.handler"
  filename         = "../backend/dist/receipts.zip"
  source_code_hash = filebase64sha256("../backend/dist/receipts.zip")
  memory_size      = 512
  timeout          = 20
  environment {
    variables = {
      RECEIPT_SIGNING_KEY = random_password.receipt_signing_key.result
      RECEIPT_BUCKET      = aws_s3_bucket.backup_bucket.id
      COST_TABLE_NAME     = aws_dynamodb_table.costs.name
    }
  }
  depends_on = [aws_iam_role_policy.receipts]
}

resource "aws_apigatewayv2_integration" "receipts" {
  api_id                 = aws_apigatewayv2_api.trip_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.receipts.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "receipts" {
  for_each  = toset(["POST /receipts/session", "GET /receipts", "GET /receipts/{id}", "PUT /receipts/{id}"])
  api_id    = aws_apigatewayv2_api.trip_api.id
  route_key = each.key
  target    = "integrations/${aws_apigatewayv2_integration.receipts.id}"
}

resource "aws_lambda_permission" "receipts" {
  statement_id  = "AllowReceiptRequests"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.receipts.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.trip_api.execution_arn}/*/*/receipts*"
}
