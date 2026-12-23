package main

import (
	"errors"
	"fmt"
	"math"
	"strings"

	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

func isRental(name string) bool { return strings.EqualFold(strings.TrimSpace(name), "Vermietung") }

// A missing amount means open. Explicit zero can resolve a free rental.
func validateRentalPayment(payload tripRequest) error {
	if len([]rune(payload.RentalNote)) > 1000 {
		return errors.New("rental reference must be at most 1000 characters")
	}
	if payload.RentalNote != "" && !isRental(payload.UserName) {
		return errors.New("rental references require user_name Vermietung")
	}
	if payload.RentalAmountCHF == nil && payload.RentalReceivedBy == "" {
		return nil
	}
	if !isRental(payload.UserName) {
		return errors.New("rental payments require user_name Vermietung")
	}
	if payload.EndKM == nil {
		return errors.New("add the end odometer before recording rental income")
	}
	if payload.RentalAmountCHF == nil {
		return errors.New("rental amount is required")
	}
	amount := *payload.RentalAmountCHF
	if math.IsNaN(amount) || math.IsInf(amount, 0) || amount < 0 {
		return errors.New("rental amount must be a finite non-negative CHF amount")
	}
	if payload.RentalReceivedBy != sharedPotAccount && !containsString(defaultAccountingPeople, payload.RentalReceivedBy) {
		return errors.New("choose who received the rental payment")
	}
	return nil
}

func putRentalPayment(item map[string]types.AttributeValue, payload tripRequest) {
	if note := strings.TrimSpace(payload.RentalNote); note != "" {
		item["rental_note"] = &types.AttributeValueMemberS{Value: note}
	}
	if payload.RentalAmountCHF == nil {
		return
	}
	item["rental_amount_chf"] = &types.AttributeValueMemberN{Value: fmt.Sprintf("%.2f", *payload.RentalAmountCHF)}
	item["rental_received_by"] = &types.AttributeValueMemberS{Value: payload.RentalReceivedBy}
}

// Derive income from the trip so editing or deleting a rental cannot leave a duplicate payment behind.
func rentalIncomeEntries(trips []tripRecord) []costEntryPayload {
	entries := []costEntryPayload{}
	for _, trip := range trips {
		if !isRental(trip.UserName) || trip.RentalAmountCHF == nil || *trip.RentalAmountCHF <= 0 {
			continue
		}
		funding := "personal"
		if trip.RentalReceivedBy == sharedPotAccount {
			funding = sharedPotAccount
		} else if !containsString(defaultAccountingPeople, trip.RentalReceivedBy) {
			continue
		}
		entries = append(entries, costEntryPayload{ID: "rental:" + trip.ID, Date: trip.Timestamp, Type: "income", Category: "rental", Bucket: "income", FundingAccount: funding, PaidBy: trip.RentalReceivedBy, AmountCHF: *trip.RentalAmountCHF, AllocationBasis: "none", AffectsLiveBalance: true})
	}
	return entries
}
