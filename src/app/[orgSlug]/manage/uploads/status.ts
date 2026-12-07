export const UPLOAD_STATUS_LABELS = {
  uploaded: "Reading",
  parsed: "Needs mapping",
  mapped: "Checking",
  validated: "Ready to review",
  importing: "Importing",
  imported: "Imported",
  failed: "Could not be read",
  cancelled: "Cancelled",
} as const;
