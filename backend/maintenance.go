package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/aws/aws-lambda-go/events"
	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

type maintenanceEntry struct {
	ID               string            `json:"id"`
	Title            string            `json:"title"`
	Status           string            `json:"status"`
	PreviousStatus   string            `json:"previous_status,omitempty"`
	Date             string            `json:"date,omitempty"`
	OdometerKM       *float64          `json:"odometer_km,omitempty"`
	DueDate          string            `json:"due_date,omitempty"`
	DueKM            *float64          `json:"due_km,omitempty"`
	EstimatedCostCHF *float64          `json:"estimated_cost_chf,omitempty"`
	CostEntryID      string            `json:"cost_entry_id,omitempty"`
	Workshop         string            `json:"workshop,omitempty"`
	InvoiceReference string            `json:"invoice_reference,omitempty"`
	Parts            []maintenancePart `json:"parts,omitempty"`
	Notes            string            `json:"notes,omitempty"`
}

type maintenancePart struct {
	Name       string   `json:"name"`
	PartNumber string   `json:"part_number,omitempty"`
	Supplier   string   `json:"supplier,omitempty"`
	Quantity   float64  `json:"quantity"`
	UnitPrice  *float64 `json:"unit_price,omitempty"`
	Currency   string   `json:"currency"`
}

type vanFinancePlan struct {
	AnnualKM           string `json:"annualKm"`
	AnnualRentalNetCHF string `json:"annualRentalNetCHF"`
	ExtraReserveCHF    string `json:"extraReserveCHF"`
}
type maintenanceState struct {
	Revision    int64              `json:"revision"`
	Entries     []maintenanceEntry `json:"entries"`
	FinancePlan vanFinancePlan     `json:"finance_plan"`
}

func emptyMaintenanceState() maintenanceState {
	return maintenanceState{Entries: []maintenanceEntry{}, FinancePlan: vanFinancePlan{AnnualRentalNetCHF: "0", ExtraReserveCHF: "0"}}
}

func validateMaintenanceState(state *maintenanceState) error {
	if state.Revision < 0 || state.Entries == nil {
		return errors.New("revision and entries are required")
	}
	if len(state.Entries) > 500 {
		return errors.New("too many maintenance entries")
	}
	ids := map[string]bool{}
	linkedCosts := map[string]bool{}
	for i := range state.Entries {
		entry := &state.Entries[i]
		entry.ID = strings.TrimSpace(entry.ID)
		entry.Title = strings.TrimSpace(entry.Title)
		if entry.ID == "" || entry.Title == "" || len(entry.ID) > 128 || len(entry.Title) > 200 || ids[entry.ID] {
			return errors.New("each maintenance entry needs a unique id and title")
		}
		ids[entry.ID] = true
		if entry.Status != "planned" && entry.Status != "completed" && entry.Status != "archived" {
			return errors.New("invalid maintenance status")
		}
		if entry.PreviousStatus != "" && entry.PreviousStatus != "planned" && entry.PreviousStatus != "completed" {
			return errors.New("invalid previous maintenance status")
		}
		if entry.Status == "completed" && entry.Date == "" {
			return errors.New("completed services require a date")
		}
		for _, date := range []string{entry.Date, entry.DueDate} {
			if date != "" {
				if _, err := parseDate(date); err != nil {
					return errors.New("invalid maintenance date")
				}
			}
		}
		for _, value := range []*float64{entry.OdometerKM, entry.DueKM, entry.EstimatedCostCHF} {
			if value != nil && (math.IsNaN(*value) || math.IsInf(*value, 0) || *value < 0) {
				return errors.New("maintenance amounts and km must be non-negative")
			}
		}
		if len(entry.Notes) > 10000 || len(entry.Workshop) > 200 || len(entry.CostEntryID) > 128 || len(entry.InvoiceReference) > 200 || len(entry.Parts) > 100 {
			return errors.New("maintenance text or parts list is too long")
		}
		for j := range entry.Parts {
			part := &entry.Parts[j]
			part.Name = strings.TrimSpace(part.Name)
			if part.Name == "" || len(part.Name) > 200 || len(part.PartNumber) > 200 || len(part.Supplier) > 200 {
				return errors.New("each part requires a name")
			}
			if math.IsNaN(part.Quantity) || math.IsInf(part.Quantity, 0) || part.Quantity <= 0 || (part.UnitPrice != nil && (math.IsNaN(*part.UnitPrice) || math.IsInf(*part.UnitPrice, 0) || *part.UnitPrice < 0)) {
				return errors.New("invalid part quantity or price")
			}
			if part.Currency != "CHF" && part.Currency != "EUR" {
				return errors.New("part currency must be CHF or EUR")
			}
		}
		if entry.CostEntryID != "" {
			if linkedCosts[entry.CostEntryID] {
				return errors.New("an invoice can only be linked once")
			}
			linkedCosts[entry.CostEntryID] = true
		}
	}
	for _, field := range []*string{&state.FinancePlan.AnnualKM, &state.FinancePlan.AnnualRentalNetCHF, &state.FinancePlan.ExtraReserveCHF} {
		*field = strings.TrimSpace(*field)
		if *field == "" {
			continue
		}
		value, err := strconv.ParseFloat(*field, 64)
		if err != nil || math.IsNaN(value) || math.IsInf(value, 0) || value < 0 {
			return errors.New("finance plan values must be non-negative numbers")
		}
	}
	return nil
}

func (h *handler) getMaintenanceState(ctx context.Context) (maintenanceState, error) {
	result, err := h.db.GetItem(ctx, &dynamodb.GetItemInput{TableName: &h.costTableName, Key: map[string]types.AttributeValue{"id": &types.AttributeValueMemberS{Value: "maintenance-state"}}, ConsistentRead: aws.Bool(true)})
	if err != nil {
		return maintenanceState{}, err
	}
	if len(result.Item) == 0 {
		return emptyMaintenanceState(), nil
	}
	raw, ok := result.Item["payload"].(*types.AttributeValueMemberS)
	if !ok {
		return maintenanceState{}, errors.New("invalid stored maintenance state")
	}
	var state maintenanceState
	if err := json.Unmarshal([]byte(raw.Value), &state); err != nil {
		return maintenanceState{}, err
	}
	if err := validateMaintenanceState(&state); err != nil {
		return maintenanceState{}, err
	}
	return state, nil
}

func (h *handler) handleGetMaintenance(ctx context.Context) (events.APIGatewayV2HTTPResponse, error) {
	state, err := h.getMaintenanceState(ctx)
	if err != nil {
		log.Printf("get maintenance failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to load maintenance"), nil
	}
	return h.respond(http.StatusOK, state), nil
}

func (h *handler) handlePutMaintenance(ctx context.Context, request events.APIGatewayV2HTTPRequest) (events.APIGatewayV2HTTPResponse, error) {
	if len(request.Body) > 300000 {
		return h.respondError(http.StatusBadRequest, "maintenance data is too large"), nil
	}
	var state maintenanceState
	if err := json.Unmarshal([]byte(request.Body), &state); err != nil {
		return h.respondError(http.StatusBadRequest, "invalid maintenance payload"), nil
	}
	if err := validateMaintenanceState(&state); err != nil {
		return h.respondError(http.StatusBadRequest, err.Error()), nil
	}
	for _, entry := range state.Entries {
		if entry.CostEntryID == "" {
			continue
		}
		cost, err := h.getCostEntryByID(ctx, entry.CostEntryID)
		if errors.Is(err, errCostEntryNotFound) {
			return h.respondError(http.StatusBadRequest, "linked invoice does not exist"), nil
		}
		if err != nil {
			return h.respondError(http.StatusInternalServerError, "failed to check linked invoice"), nil
		}
		if cost.Type != "expense" {
			return h.respondError(http.StatusBadRequest, "linked invoice must be an expense"), nil
		}
		if cost.SourceType == "maintenance" && cost.SourceID != entry.ID {
			return h.respondError(http.StatusBadRequest, "invoice belongs to another service"), nil
		}
	}
	previousRevision := state.Revision
	state.Revision++
	raw, err := json.Marshal(state)
	if err != nil {
		return h.respondError(http.StatusBadRequest, "invalid maintenance payload"), nil
	}
	condition := "#revision = :previous"
	if previousRevision == 0 {
		condition = "attribute_not_exists(id) OR #revision = :previous"
	}
	_, err = h.db.PutItem(ctx, &dynamodb.PutItemInput{
		TableName:                 &h.costTableName,
		Item:                      map[string]types.AttributeValue{"id": &types.AttributeValueMemberS{Value: "maintenance-state"}, "item_type": &types.AttributeValueMemberS{Value: "maintenance_state"}, "payload": &types.AttributeValueMemberS{Value: string(raw)}, "revision": &types.AttributeValueMemberN{Value: strconv.FormatInt(state.Revision, 10)}, "updated_at": &types.AttributeValueMemberS{Value: time.Now().UTC().Format(time.RFC3339)}},
		ConditionExpression:       &condition,
		ExpressionAttributeNames:  map[string]string{"#revision": "revision"},
		ExpressionAttributeValues: map[string]types.AttributeValue{":previous": &types.AttributeValueMemberN{Value: fmt.Sprint(previousRevision)}},
	})
	if err != nil {
		var conflict *types.ConditionalCheckFailedException
		if errors.As(err, &conflict) {
			return h.respondError(http.StatusConflict, "maintenance changed; reload before saving"), nil
		}
		log.Printf("save maintenance failed: %v", err)
		return h.respondError(http.StatusInternalServerError, "failed to save maintenance"), nil
	}
	return h.respond(http.StatusOK, state), nil
}
