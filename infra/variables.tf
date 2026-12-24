variable "aws_region" {
  type        = string
  description = "AWS region to deploy into."
  default     = "eu-central-1"
}

variable "project_name" {
  type        = string
  description = "Project name prefix for AWS resources."
  default     = "van-usage-mvp"
}

variable "dynamodb_table_name" {
  type        = string
  description = "DynamoDB table name for the append-only ledger."
  default     = "van_trip_ledger"
}

variable "bookings_table_name" {
  type        = string
  description = "DynamoDB table name for calendar bookings."
  default     = "van_bookings"
}

variable "work_table_name" {
  type        = string
  description = "DynamoDB table name for monthly work log state."
  default     = "van_work_planner"
}

variable "costs_table_name" {
  type        = string
  description = "DynamoDB table name for cost entries."
  default     = "van_costs"
}

variable "lambda_zip_path" {
  type        = string
  description = "Path to the Lambda deployment package zip."
  default     = "../backend/dist/lambda.zip"
}

variable "frontend_build_path" {
  type        = string
  description = "Path to the built frontend assets."
  default     = "../frontend/dist"
}

variable "enable_frontend_public_policy" {
  type        = bool
  description = "Whether to attach a public-read bucket policy for the frontend."
  default     = false
}

variable "site_domain" {
  type        = string
  description = "Custom domain for the website. The site is served from its www subdomain."
  default     = "eigernordvan.ch"
}

variable "telegram_bot_token" {
  type        = string
  description = "Telegram bot token for change notifications. Empty turns them off."
  default     = ""
  sensitive   = true
}

variable "telegram_chat_id" {
  type        = string
  description = "Telegram chat that receives change notifications."
  default     = ""
  sensitive   = true
}
