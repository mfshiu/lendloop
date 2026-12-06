export const categories = ["Power tools", "Garden", "Kitchen", "Camping", "Hand tools", "Other"] as const;
export type Category = (typeof categories)[number];
export const conditions = ["Like new", "Good", "Well used"] as const;
export type Condition = (typeof conditions)[number];

export const loanStatuses = ["pending", "approved", "declined", "returned"] as const;
export type LoanStatus = (typeof loanStatuses)[number];

export function utcDate(timestamp = Date.now()) {
  return new Date(timestamp).toISOString().slice(0, 10);
}
