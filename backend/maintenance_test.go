package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/aws/aws-lambda-go/events"
	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
)

func TestMaintenancePersistenceAndStaleRevision(t *testing.T) {
	var stored map[string]any
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/x-amz-json-1.0")
		var input map[string]any
		if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
			t.Error(err)
			w.WriteHeader(500)
			return
		}
		if strings.HasSuffix(r.Header.Get("X-Amz-Target"), "GetItem") {
			json.NewEncoder(w).Encode(map[string]any{"Item": stored})
			return
		}
		if !strings.Contains(input["ConditionExpression"].(string), "#revision = :previous") {
			t.Error("missing revision guard")
		}
		previous := input["ExpressionAttributeValues"].(map[string]any)[":previous"].(map[string]any)["N"].(string)
		current := "0"
		if stored != nil {
			current = stored["revision"].(map[string]any)["N"].(string)
		}
		if previous != current {
			w.WriteHeader(400)
			json.NewEncoder(w).Encode(map[string]any{"__type": "ConditionalCheckFailedException", "message": "changed"})
			return
		}
		stored = input["Item"].(map[string]any)
		w.Write([]byte(`{}`))
	}))
	defer server.Close()
	cfg := aws.Config{Region: "eu-central-1", Credentials: aws.CredentialsProviderFunc(func(context.Context) (aws.Credentials, error) {
		return aws.Credentials{AccessKeyID: "test", SecretAccessKey: "test"}, nil
	})}
	h := handler{costTableName: "costs", db: dynamodb.NewFromConfig(cfg, func(o *dynamodb.Options) { o.BaseEndpoint = aws.String(server.URL) })}
	initial, err := h.getMaintenanceState(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	initial.Entries = append(initial.Entries, maintenanceEntry{ID: "job", Title: "Quote", Status: "planned"})
	raw, _ := json.Marshal(initial)
	first, err := h.handlePutMaintenance(context.Background(), events.APIGatewayV2HTTPRequest{Body: string(raw)})
	if err != nil || first.StatusCode != 200 {
		t.Fatalf("save: %+v %v", first, err)
	}
	recovered, err := h.getMaintenanceState(context.Background())
	if err != nil || recovered.Revision != 1 || recovered.Entries[0].Title != "Quote" {
		t.Fatalf("readback: %+v %v", recovered, err)
	}
	stale, err := h.handlePutMaintenance(context.Background(), events.APIGatewayV2HTTPRequest{Body: string(raw)})
	if err != nil || stale.StatusCode != 409 {
		t.Fatalf("stale save must conflict: %+v %v", stale, err)
	}
	after, _ := h.getMaintenanceState(context.Background())
	if after.Revision != 1 {
		t.Fatalf("stale update changed the stored state: %+v", after)
	}
}

func TestMaintenancePreservesPartAndInvoiceDetails(t *testing.T) {
	raw := []byte(`{"revision":2,"entries":[{"id":"s1","title":"Service","status":"completed","date":"2026-10-04","odometer_km":320575,"workshop":"Garage","invoice_reference":"R-123","parts":[{"name":"Filter","part_number":"A123","supplier":"Supplier","quantity":2,"unit_price":35.5,"currency":"EUR"}]}],"finance_plan":{"annualKm":"6000","annualRentalNetCHF":"1200","extraReserveCHF":"600"}}`)
	var state maintenanceState
	if err := json.Unmarshal(raw, &state); err != nil {
		t.Fatal(err)
	}
	if err := validateMaintenanceState(&state); err != nil {
		t.Fatal(err)
	}
	stored, err := json.Marshal(state)
	if err != nil {
		t.Fatal(err)
	}
	var recovered maintenanceState
	if err := json.Unmarshal(stored, &recovered); err != nil {
		t.Fatal(err)
	}
	part := recovered.Entries[0].Parts[0]
	if part.PartNumber != "A123" || part.Supplier != "Supplier" || part.Currency != "EUR" || *part.UnitPrice != 35.5 || recovered.FinancePlan.AnnualKM != "6000" {
		t.Fatalf("details lost: %+v", recovered)
	}
}

func TestMaintenanceValidationRejectsIncompleteHistoryAndBadValues(t *testing.T) {
	for _, raw := range []string{
		`{"entries":[{"id":"s","title":"Service","status":"completed"}]}`,
		`{"entries":[{"id":"s","title":"Job","status":"planned","due_date":"2026-02-30"}]}`,
		`{"entries":[{"id":"s","title":"Job","status":"planned","due_km":-1}]}`,
		`{"entries":[{"id":"s","title":"Job","status":"planned"},{"id":"s","title":"Job","status":"planned"}]}`,
		`{"entries":[{"id":"s","title":"Job","status":"planned","parts":[{"name":"Filter","quantity":0,"currency":"CHF"}]}]}`,
		`{"entries":[{"id":"s","title":"Job","status":"planned","parts":[{"name":"Filter","quantity":1,"currency":"USD"}]}]}`,
		`{"entries":[],"finance_plan":{"annualKm":"NaN"}}`,
		`{"entries":[],"finance_plan":{"annualRentalNetCHF":"-1"}}`,
		`{"entries":[{"id":"s1","title":"Job","status":"planned","cost_entry_id":"invoice"},{"id":"s2","title":"Job","status":"planned","cost_entry_id":"invoice"}]}`,
	} {
		var state maintenanceState
		if err := json.Unmarshal([]byte(raw), &state); err != nil {
			t.Fatal(err)
		}
		if err := validateMaintenanceState(&state); err == nil {
			t.Fatalf("accepted invalid payload: %s", raw)
		}
	}
}

func TestMaintenanceEmptyStateAndArchiveDoNotRequireInventedServiceDates(t *testing.T) {
	state := emptyMaintenanceState()
	if err := validateMaintenanceState(&state); err != nil {
		t.Fatal(err)
	}
	state.Entries = []maintenanceEntry{{ID: "planned", Title: "Bodywork quote", Status: "planned"}, {ID: "old", Title: "Service", Status: "archived", PreviousStatus: "completed", Date: "2021-01-04"}}
	if err := validateMaintenanceState(&state); err != nil {
		t.Fatal(err)
	}
}
