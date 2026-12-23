.PHONY: build-backend package-backend terraform-init terraform-apply terraform-apply-ci deploy deploy-ci frontend-install frontend-build frontend-deploy frontend-publish accounting-preflight

LAMBDA_BIN=backend/dist/bootstrap
LAMBDA_ZIP=backend/dist/lambda.zip
TF_BACKEND_KEY ?= eigernordvan/terraform.tfstate
TF_BACKEND_REGION ?= $(if $(AWS_REGION),$(AWS_REGION),eu-central-1)

build-backend:
	cd backend && GOOS=linux GOARCH=amd64 go build -o dist/bootstrap

package-backend: build-backend
	node --test backend/receipts/service.test.mjs
	cd backend/receipts && zip -q -j ../dist/receipts.zip index.mjs service.mjs
	cd backend/dist && zip -q -j lambda.zip bootstrap

terraform-init:
	@test -n "$(TF_BACKEND_BUCKET)" || (echo "TF_BACKEND_BUCKET is required. Set it to the S3 bucket that stores Terraform state." >&2; exit 1)
	cd infra && terraform init -upgrade -reconfigure \
		-backend-config="bucket=$(TF_BACKEND_BUCKET)" \
		-backend-config="key=$(TF_BACKEND_KEY)" \
		-backend-config="region=$(TF_BACKEND_REGION)" \
		-backend-config="encrypt=true"

terraform-apply:
	cd infra && terraform apply

terraform-apply-ci:
	cd infra && terraform plan -out=deploy.tfplan
	cd infra && terraform show -json deploy.tfplan | jq -e 'all(.resource_changes[]; (.address | startswith("aws_s3_object.frontend_files[")) or (.change.actions | index("delete") == null))'
	cd infra && terraform apply deploy.tfplan

deploy: package-backend terraform-init terraform-apply frontend-deploy

# Terraform enumerates frontend/dist. Build the production bundle before planning
# so a clean CI checkout never looks like a request to delete the website.
deploy-ci: package-backend terraform-init frontend-install
	cd backend && go test ./...
	cd frontend && npm test
	cd frontend && VITE_API_URL=$$(cd ../infra && terraform output -raw api_url) npm run build
	test -s frontend/dist/index.html
	$(MAKE) terraform-apply-ci
	$(MAKE) frontend-publish

frontend-install:
	cd frontend && if [ -f package-lock.json ]; then npm ci; else npm install; fi

frontend-build: frontend-install
	cd frontend && npm run build

frontend-deploy: frontend-install
	cd frontend && VITE_API_URL=$$(cd ../infra && terraform output -raw api_url) npm run build
	$(MAKE) frontend-publish

frontend-publish:
	aws s3 sync frontend/dist s3://$$(cd infra && terraform output -raw frontend_bucket_name) --delete
	aws cloudfront create-invalidation --distribution-id $$(cd infra && terraform output -raw frontend_distribution_id) --paths "/*"

accounting-preflight:
	./scripts/accounting-preflight.sh
