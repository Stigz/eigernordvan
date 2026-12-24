terraform {
  required_version = ">= 1.5.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = ">= 5.0"
    }
    random = {
      source  = "hashicorp/random"
      version = ">= 3.5"
    }
  }
}

provider "aws" {
  region = var.aws_region
}

# CloudFront only accepts certificates from us-east-1.
provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"
}

locals {
  frontend_content_types = {
    html = "text/html"
    css  = "text/css"
    js   = "application/javascript"
    json = "application/json"
    svg  = "image/svg+xml"
    png  = "image/png"
    jpg  = "image/jpeg"
    jpeg = "image/jpeg"
    ico  = "image/x-icon"
  }
}

resource "aws_dynamodb_table" "trip_ledger" {
  name         = var.dynamodb_table_name
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"

  attribute {
    name = "id"
    type = "S"
  }

  tags = {
    Project = var.project_name
  }

  point_in_time_recovery {
    enabled = true
  }
}

resource "aws_dynamodb_table" "bookings" {
  name         = var.bookings_table_name
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"

  attribute {
    name = "id"
    type = "S"
  }

  attribute {
    name = "month_key"
    type = "S"
  }

  attribute {
    name = "start_date"
    type = "S"
  }

  global_secondary_index {
    name            = "month-key-start-date-index"
    hash_key        = "month_key"
    range_key       = "start_date"
    projection_type = "ALL"
  }

  tags = {
    Project = var.project_name
  }

  point_in_time_recovery {
    enabled = true
  }
}

resource "aws_dynamodb_table" "work_planner" {
  name         = var.work_table_name
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"

  attribute {
    name = "id"
    type = "S"
  }

  tags = {
    Project = var.project_name
  }

  point_in_time_recovery {
    enabled = true
  }
}

resource "aws_dynamodb_table" "costs" {
  name         = var.costs_table_name
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"

  attribute {
    name = "id"
    type = "S"
  }

  tags = {
    Project = var.project_name
  }

  point_in_time_recovery {
    enabled = true
  }
}

resource "aws_iam_role" "lambda_role" {
  name = "${var.project_name}-lambda-role"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Action = "sts:AssumeRole"
        Effect = "Allow"
        Principal = {
          Service = "lambda.amazonaws.com"
        }
      }
    ]
  })
}

resource "aws_iam_role_policy" "lambda_policy" {
  name = "${var.project_name}-lambda-policy"
  role = aws_iam_role.lambda_role.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Action = [
          "dynamodb:PutItem",
          "dynamodb:DeleteItem",
          "dynamodb:Scan",
          "dynamodb:GetItem",
          "dynamodb:Query"
        ]
        Effect = "Allow"
        Resource = [
          aws_dynamodb_table.trip_ledger.arn,
          aws_dynamodb_table.bookings.arn,
          aws_dynamodb_table.work_planner.arn,
          aws_dynamodb_table.costs.arn,
          "${aws_dynamodb_table.bookings.arn}/index/*"
        ]
      },
      {
        Action = [
          "logs:CreateLogGroup",
          "logs:CreateLogStream",
          "logs:PutLogEvents"
        ]
        Effect   = "Allow"
        Resource = "*"
      }
    ]
  })
}

resource "aws_lambda_function" "trip_logger" {
  function_name = "${var.project_name}-trip-logger"
  role          = aws_iam_role.lambda_role.arn
  handler       = "bootstrap"
  runtime       = "provided.al2023"
  timeout       = 30
  memory_size   = 256

  filename         = var.lambda_zip_path
  source_code_hash = filebase64sha256(var.lambda_zip_path)

  environment {
    variables = {
      TABLE_NAME         = aws_dynamodb_table.trip_ledger.name
      BOOKING_TABLE_NAME = aws_dynamodb_table.bookings.name
      WORK_TABLE_NAME    = aws_dynamodb_table.work_planner.name
      COST_TABLE_NAME    = aws_dynamodb_table.costs.name
      TELEGRAM_BOT_TOKEN = var.telegram_bot_token
      TELEGRAM_CHAT_ID   = var.telegram_chat_id
    }
  }

  tags = {
    Project = var.project_name
  }
}

resource "aws_apigatewayv2_api" "trip_api" {
  name          = "${var.project_name}-api"
  protocol_type = "HTTP"

  cors_configuration {
    allow_headers = ["content-type", "authorization"]
    allow_methods = ["GET", "POST", "PUT", "DELETE", "OPTIONS"]
    allow_origins = ["*"]
    max_age       = 3600
  }
}

resource "aws_apigatewayv2_integration" "trip_integration" {
  api_id                 = aws_apigatewayv2_api.trip_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.trip_logger.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "trip_route" {
  api_id    = aws_apigatewayv2_api.trip_api.id
  route_key = "POST /trip"
  target    = "integrations/${aws_apigatewayv2_integration.trip_integration.id}"
}

resource "aws_apigatewayv2_route" "trips_route" {
  api_id    = aws_apigatewayv2_api.trip_api.id
  route_key = "GET /trips"
  target    = "integrations/${aws_apigatewayv2_integration.trip_integration.id}"
}

resource "aws_apigatewayv2_route" "trip_open_route" {
  api_id    = aws_apigatewayv2_api.trip_api.id
  route_key = "GET /trip/open"
  target    = "integrations/${aws_apigatewayv2_integration.trip_integration.id}"
}

resource "aws_apigatewayv2_route" "trip_update_route" {
  api_id    = aws_apigatewayv2_api.trip_api.id
  route_key = "PUT /trip/{id}"
  target    = "integrations/${aws_apigatewayv2_integration.trip_integration.id}"
}

resource "aws_apigatewayv2_route" "trip_delete_route" {
  api_id    = aws_apigatewayv2_api.trip_api.id
  route_key = "DELETE /trip/{id}"
  target    = "integrations/${aws_apigatewayv2_integration.trip_integration.id}"
}

resource "aws_apigatewayv2_route" "bookings_create_route" {
  api_id    = aws_apigatewayv2_api.trip_api.id
  route_key = "POST /bookings"
  target    = "integrations/${aws_apigatewayv2_integration.trip_integration.id}"
}

resource "aws_apigatewayv2_route" "bookings_list_route" {
  api_id    = aws_apigatewayv2_api.trip_api.id
  route_key = "GET /bookings"
  target    = "integrations/${aws_apigatewayv2_integration.trip_integration.id}"
}

resource "aws_apigatewayv2_route" "bookings_get_route" {
  api_id    = aws_apigatewayv2_api.trip_api.id
  route_key = "GET /bookings/{id}"
  target    = "integrations/${aws_apigatewayv2_integration.trip_integration.id}"
}

resource "aws_apigatewayv2_route" "bookings_update_route" {
  api_id    = aws_apigatewayv2_api.trip_api.id
  route_key = "PUT /bookings/{id}"
  target    = "integrations/${aws_apigatewayv2_integration.trip_integration.id}"
}

resource "aws_apigatewayv2_route" "bookings_delete_route" {
  api_id    = aws_apigatewayv2_api.trip_api.id
  route_key = "DELETE /bookings/{id}"
  target    = "integrations/${aws_apigatewayv2_integration.trip_integration.id}"
}

resource "aws_apigatewayv2_route" "fuel_create_route" {
  api_id    = aws_apigatewayv2_api.trip_api.id
  route_key = "POST /fuel"
  target    = "integrations/${aws_apigatewayv2_integration.trip_integration.id}"
}

resource "aws_apigatewayv2_route" "fuel_list_route" {
  api_id    = aws_apigatewayv2_api.trip_api.id
  route_key = "GET /fuel"
  target    = "integrations/${aws_apigatewayv2_integration.trip_integration.id}"
}

resource "aws_apigatewayv2_route" "fuel_update_route" {
  api_id    = aws_apigatewayv2_api.trip_api.id
  route_key = "PUT /fuel/{id}"
  target    = "integrations/${aws_apigatewayv2_integration.trip_integration.id}"
}

resource "aws_apigatewayv2_route" "work_get_route" {
  api_id    = aws_apigatewayv2_api.trip_api.id
  route_key = "GET /work"
  target    = "integrations/${aws_apigatewayv2_integration.trip_integration.id}"
}

resource "aws_apigatewayv2_route" "work_put_route" {
  api_id    = aws_apigatewayv2_api.trip_api.id
  route_key = "PUT /work"
  target    = "integrations/${aws_apigatewayv2_integration.trip_integration.id}"
}

resource "aws_apigatewayv2_route" "maintenance_get_route" {
  api_id    = aws_apigatewayv2_api.trip_api.id
  route_key = "GET /maintenance"
  target    = "integrations/${aws_apigatewayv2_integration.trip_integration.id}"
}

resource "aws_apigatewayv2_route" "maintenance_put_route" {
  api_id    = aws_apigatewayv2_api.trip_api.id
  route_key = "PUT /maintenance"
  target    = "integrations/${aws_apigatewayv2_integration.trip_integration.id}"
}

resource "aws_apigatewayv2_route" "costs_get_route" {
  api_id    = aws_apigatewayv2_api.trip_api.id
  route_key = "GET /costs"
  target    = "integrations/${aws_apigatewayv2_integration.trip_integration.id}"
}

resource "aws_apigatewayv2_route" "costs_create_route" {
  api_id    = aws_apigatewayv2_api.trip_api.id
  route_key = "POST /costs"
  target    = "integrations/${aws_apigatewayv2_integration.trip_integration.id}"
}

resource "aws_apigatewayv2_route" "costs_put_route" {
  api_id    = aws_apigatewayv2_api.trip_api.id
  route_key = "PUT /costs"
  target    = "integrations/${aws_apigatewayv2_integration.trip_integration.id}"
}

resource "aws_apigatewayv2_route" "costs_update_route" {
  api_id    = aws_apigatewayv2_api.trip_api.id
  route_key = "PUT /costs/{id}"
  target    = "integrations/${aws_apigatewayv2_integration.trip_integration.id}"
}

resource "aws_apigatewayv2_route" "costs_delete_route" {
  api_id    = aws_apigatewayv2_api.trip_api.id
  route_key = "DELETE /costs/{id}"
  target    = "integrations/${aws_apigatewayv2_integration.trip_integration.id}"
}

resource "aws_apigatewayv2_route" "accounting_settings_get_route" {
  api_id    = aws_apigatewayv2_api.trip_api.id
  route_key = "GET /accounting/settings"
  target    = "integrations/${aws_apigatewayv2_integration.trip_integration.id}"
}

resource "aws_apigatewayv2_route" "accounting_settings_put_route" {
  api_id    = aws_apigatewayv2_api.trip_api.id
  route_key = "PUT /accounting/settings"
  target    = "integrations/${aws_apigatewayv2_integration.trip_integration.id}"
}

resource "aws_apigatewayv2_route" "accounting_preview_get_route" {
  api_id    = aws_apigatewayv2_api.trip_api.id
  route_key = "GET /accounting/preview"
  target    = "integrations/${aws_apigatewayv2_integration.trip_integration.id}"
}

resource "aws_apigatewayv2_route" "accounting_historical_import_route" {
  api_id    = aws_apigatewayv2_api.trip_api.id
  route_key = "POST /accounting/import/historical"
  target    = "integrations/${aws_apigatewayv2_integration.trip_integration.id}"
}

resource "aws_apigatewayv2_route" "accounting_monthly_closes_get_route" {
  api_id    = aws_apigatewayv2_api.trip_api.id
  route_key = "GET /accounting/monthly-closes"
  target    = "integrations/${aws_apigatewayv2_integration.trip_integration.id}"
}

resource "aws_apigatewayv2_route" "accounting_monthly_closes_post_route" {
  api_id    = aws_apigatewayv2_api.trip_api.id
  route_key = "POST /accounting/monthly-closes"
  target    = "integrations/${aws_apigatewayv2_integration.trip_integration.id}"
}

resource "aws_apigatewayv2_route" "backup_export_route" {
  api_id    = aws_apigatewayv2_api.trip_api.id
  route_key = "GET /backup/export"
  target    = "integrations/${aws_apigatewayv2_integration.trip_integration.id}"
}

resource "aws_apigatewayv2_stage" "trip_stage" {
  api_id      = aws_apigatewayv2_api.trip_api.id
  name        = "$default"
  auto_deploy = true

  route_settings {
    route_key              = aws_apigatewayv2_route.receipts["POST /receipts/session"].route_key
    throttling_burst_limit = 5
    throttling_rate_limit  = 1
  }
}

resource "aws_lambda_permission" "allow_apigw" {
  statement_id  = "AllowAPIGatewayInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.trip_logger.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.trip_api.execution_arn}/*/*"
}

resource "random_id" "frontend_suffix" {
  byte_length = 4
}

resource "random_id" "backup_suffix" {
  byte_length = 4
}

resource "aws_s3_bucket" "frontend_bucket" {
  bucket        = "${var.project_name}-frontend-${random_id.frontend_suffix.hex}"
  force_destroy = true

  tags = {
    Project = var.project_name
  }
}

resource "aws_s3_bucket" "backup_bucket" {
  bucket        = "${var.project_name}-backups-${random_id.backup_suffix.hex}"
  force_destroy = false

  tags = {
    Project = var.project_name
    Purpose = "monthly-backups"
  }
}

resource "aws_s3_bucket_versioning" "backup_bucket_versioning" {
  bucket = aws_s3_bucket.backup_bucket.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "backup_lifecycle" {
  bucket = aws_s3_bucket.backup_bucket.id

  rule {
    id     = "retain-backups"
    status = "Enabled"

    expiration {
      days = 3650
    }

    noncurrent_version_expiration {
      noncurrent_days = 3650
    }
  }
}

resource "aws_s3_bucket_public_access_block" "frontend_public_access" {
  bucket = aws_s3_bucket.frontend_bucket.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_cloudfront_origin_access_control" "frontend" {
  name                              = "${var.project_name}-frontend-oac"
  description                       = "Origin access control for the frontend S3 bucket."
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# DNS is managed at Infomaniak: www is a CNAME to CloudFront, the bare domain
# redirects to www, and the two certificate validation CNAMEs must stay in place
# so that the certificate can renew automatically.
import {
  to = aws_acm_certificate.site
  id = "arn:aws:acm:us-east-1:816620072181:certificate/da16cd36-2f08-49e3-baae-add0be32f607"
}

resource "aws_acm_certificate" "site" {
  provider                  = aws.us_east_1
  domain_name               = var.site_domain
  subject_alternative_names = ["www.${var.site_domain}"]
  validation_method         = "DNS"

  tags = {
    Project = var.project_name
  }

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_cloudfront_distribution" "frontend" {
  enabled             = true
  aliases             = ["www.${var.site_domain}"]
  default_root_object = "index.html"

  origin {
    domain_name              = aws_s3_bucket.frontend_bucket.bucket_regional_domain_name
    origin_id                = "frontend-s3-origin"
    origin_access_control_id = aws_cloudfront_origin_access_control.frontend.id
  }

  default_cache_behavior {
    allowed_methods  = ["GET", "HEAD", "OPTIONS"]
    cached_methods   = ["GET", "HEAD", "OPTIONS"]
    target_origin_id = "frontend-s3-origin"

    viewer_protocol_policy = "redirect-to-https"
    compress               = true

    forwarded_values {
      query_string = false

      cookies {
        forward = "none"
      }
    }
  }

  custom_error_response {
    error_code            = 403
    response_code         = 200
    response_page_path    = "/index.html"
    error_caching_min_ttl = 0
  }

  custom_error_response {
    error_code            = 404
    response_code         = 200
    response_page_path    = "/index.html"
    error_caching_min_ttl = 0
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    acm_certificate_arn      = aws_acm_certificate.site.arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }
}

resource "aws_s3_bucket_policy" "frontend_cloudfront_read" {
  bucket = aws_s3_bucket.frontend_bucket.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "AllowCloudFrontRead"
        Effect = "Allow"
        Principal = {
          Service = "cloudfront.amazonaws.com"
        }
        Action   = ["s3:GetObject"]
        Resource = ["${aws_s3_bucket.frontend_bucket.arn}/*"]
        Condition = {
          StringEquals = {
            "AWS:SourceArn" = aws_cloudfront_distribution.frontend.arn
          }
        }
      }
    ]
  })
}

resource "aws_s3_object" "frontend_files" {
  for_each = fileset(var.frontend_build_path, "**/*")

  bucket = aws_s3_bucket.frontend_bucket.id
  key    = each.value
  source = "${var.frontend_build_path}/${each.value}"
  etag   = filemd5("${var.frontend_build_path}/${each.value}")
  content_type = lookup(
    local.frontend_content_types,
    lower(element(split(".", each.value), length(split(".", each.value)) - 1)),
    "application/octet-stream"
  )
}
