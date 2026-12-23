export const buildKmModeOptions = (hasOpenTrip) => {
  if (hasOpenTrip) {
    return [
      { id: "end", label: "End open drive", description: "Enter the current odometer to finish the drive already started." },
      { id: "both", label: "Log a completed drive", description: "Enter the odometer before and after your drive." },
    ];
  }

  return [
    { id: "start", label: "Start new drive", description: "Enter the odometer before leaving. Add the end reading after your drive." },
    { id: "both", label: "Log a completed drive", description: "Enter the odometer before and after your drive." },
  ];
};

export const namePresets = ["Nic", "Luki", "Kayla", "Jeanne", "Vermietung"];
