package main

import (
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
	"testing"
)

func TestRentalPaymentStorageAndValidation(t *testing.T) {
	amount, end := 15.0, 130.0
	payload := tripRequest{UserName: "Vermietung", EndKM: &end, RentalAmountCHF: &amount, RentalReceivedBy: "Nic", RentalNote: "Roman"}
	if err := validateRentalPayment(payload); err != nil {
		t.Fatal(err)
	}
	item := map[string]types.AttributeValue{
		"id":            &types.AttributeValueMemberS{Value: "r1"},
		"timestamp":     &types.AttributeValueMemberS{Value: "2026-10-20T12:00:00Z"},
		"user_name":     &types.AttributeValueMemberS{Value: "Vermietung"},
		"event_type":    &types.AttributeValueMemberS{Value: "trip_manual"},
		"start_km":      &types.AttributeValueMemberN{Value: "100"},
		"end_km":        &types.AttributeValueMemberN{Value: "130"},
		"delta_km":      &types.AttributeValueMemberN{Value: "30"},
		"trip_cost_chf": &types.AttributeValueMemberN{Value: "15"},
	}
	putRentalPayment(item, payload)
	event, err := parseEventRecord(item)
	if err != nil {
		t.Fatal(err)
	}
	trip, ok := event.asTrip()
	if !ok || trip.RentalAmountCHF == nil || *trip.RentalAmountCHF != 15 || trip.RentalReceivedBy != "Nic" || trip.RentalNote != "Roman" {
		t.Fatalf("lost payment: %+v", trip)
	}
	for _, invalid := range []tripRequest{
		{UserName: "Nic", EndKM: &end, RentalAmountCHF: &amount, RentalReceivedBy: "Nic"},
		{UserName: "Vermietung", EndKM: &end, RentalAmountCHF: &amount},
		{UserName: "Vermietung", EndKM: &end, RentalReceivedBy: "Nic"},
		{UserName: "Vermietung", RentalAmountCHF: &amount, RentalReceivedBy: "Nic"},
	} {
		if validateRentalPayment(invalid) == nil {
			t.Fatalf("accepted invalid payment: %+v", invalid)
		}
	}
	amount = -1
	if validateRentalPayment(payload) == nil {
		t.Fatal("accepted negative income")
	}
	amount = 0
	if err := validateRentalPayment(payload); err != nil {
		t.Fatal(err)
	}
}

func TestRentalAccountingProjection(t *testing.T) {
	amount := 15.0
	input := accountingProjectionInput{Period: "2026-10", Settings: defaultAccountingSettings()}
	baseline, err := buildAccountingProjection(input)
	if err != nil {
		t.Fatal(err)
	}
	input.Trips = []tripRecord{{ID: "r1", Timestamp: "2026-10-20T12:00:00Z", UserName: "Vermietung", DeltaKM: 30, RentalAmountCHF: &amount, RentalReceivedBy: "Nic"}}
	result, err := buildAccountingProjection(input)
	if err != nil {
		t.Fatal(err)
	}
	if result.SharedPot.ExternalIncomeCHF != 15 || result.SettlementBalances["Nic"]-baseline.SettlementBalances["Nic"] != -15 || result.SharedPot.UsageChargesCHF != 0 {
		t.Fatalf("incorrect rental accounting: %+v", result)
	}
	input.Trips[0].RentalAmountCHF = nil
	result, _ = buildAccountingProjection(input)
	if result.SharedPot.ExternalIncomeCHF != 0 {
		t.Fatal("open rental counted as income")
	}
	input.Trips[0].RentalAmountCHF = &amount
	input.Trips[0].RentalReceivedBy = sharedPotAccount
	result, _ = buildAccountingProjection(input)
	if result.SharedPot.ExternalIncomeCHF != 15 || result.SettlementBalances["Nic"] != baseline.SettlementBalances["Nic"] {
		t.Fatal("shared pot income charged to person")
	}
	input.Period = "2026-11"
	result, _ = buildAccountingProjection(input)
	if result.SharedPot.ExternalIncomeCHF != 0 {
		t.Fatal("rental in wrong accounting period")
	}
}
