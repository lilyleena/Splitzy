import { z } from "zod";

export const CURRENCIES = {
  USD: { name: "US Dollar", symbol: "$", decimals: 2 },
  KHR: { name: "Cambodian Riel", symbol: "៛", decimals: 0 },
  THB: { name: "Thai Baht", symbol: "฿", decimals: 2 },
  EUR: { name: "Euro", symbol: "€", decimals: 2 },
} as const;
export type CurrencyCode = keyof typeof CURRENCIES;
export const currencyCode = z.enum(["USD", "KHR", "THB", "EUR"]);

export const GROUP_CATEGORIES = {
  TRIP: "Trip",
  ROOMMATES: "Roommates",
  FRIENDS: "Friends",
  FOOD_DINING: "Food & Dining",
  EVENTS: "Events",
  OTHER: "Other",
} as const;
export type GroupCategory = keyof typeof GROUP_CATEGORIES;
export const groupCategory = z.enum(["TRIP", "ROOMMATES", "FRIENDS", "FOOD_DINING", "EVENTS", "OTHER"]);

export const EXPENSE_CATEGORIES = {
  FOOD_DRINKS: "Food & Drinks",
  TRANSPORTATION: "Transportation",
  ACCOMMODATION: "Accommodation",
  SHOPPING: "Shopping",
  ENTERTAINMENT: "Entertainment",
  UTILITIES: "Utilities",
  GROCERIES: "Groceries",
  OTHER: "Other",
} as const;
export type ExpenseCategory = keyof typeof EXPENSE_CATEGORIES;
export const expenseCategory = z.enum([
  "FOOD_DRINKS", "TRANSPORTATION", "ACCOMMODATION", "SHOPPING",
  "ENTERTAINMENT", "UTILITIES", "GROCERIES", "OTHER",
]);

export type Role = "OWNER" | "ADMIN" | "MEMBER";
export type SplitMethod = "EQUAL" | "UNEQUAL" | "PERCENTAGE";
export type Theme = "SYSTEM" | "LIGHT" | "DARK";
export type SettlementStatus = "PENDING" | "AWAITING_CONFIRMATION" | "CONFIRMED" | "REJECTED" | "CANCELLED";

// ---------- request schemas ----------

/** Non-negative decimal string. Precision per currency is checked server-side. */
export const amountString = z.string().regex(/^\d{1,12}(\.\d{1,4})?$/, "Enter a valid amount");
const rateString = z
  .string()
  .regex(/^\d{1,10}(\.\d{1,10})?$/, "Enter a valid rate")
  .refine((v) => /[1-9]/.test(v), "Rate must be greater than 0");
const uuid = z.uuid();
const dateString = z.iso.date();

export const telegramAuthBody = z.object({ initData: z.string().min(1).max(8192) });
export const mockAuthBody = z.object({
  telegramId: z.number().int().positive(),
  firstName: z.string().trim().min(1).max(64),
  username: z.string().max(64).optional(),
});

export const updateMeBody = z.object({
  displayName: z.string().trim().min(1).max(64).nullable().optional(),
  preferredCurrency: currencyCode.optional(),
  theme: z.enum(["SYSTEM", "LIGHT", "DARK"]).optional(),
});

export const createGroupBody = z.object({
  name: z.string().trim().min(1, "Give the group a name").max(80),
  description: z.string().trim().max(500).default(""),
  category: groupCategory,
  baseCurrency: currencyCode,
});
export const updateGroupBody = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  description: z.string().trim().max(500).optional(),
  category: groupCategory.optional(),
  baseCurrency: currencyCode.optional(),
});
export const listGroupsQuery = z.object({
  search: z.string().trim().max(80).optional(),
  category: groupCategory.optional(),
  archived: z.enum(["true", "false"]).default("false"),
  sort: z.enum(["recent", "name"]).default("recent"),
  cursor: uuid.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export const changeRoleBody = z.object({ role: z.enum(["OWNER", "ADMIN", "MEMBER"]) });
export const invitationTokenBody = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{32}$/) });

const memberAmount = z.object({ memberId: uuid, amount: amountString });
const splitInput = z.discriminatedUnion("method", [
  z.object({ method: z.literal("EQUAL"), memberIds: z.array(uuid).min(1).max(200) }),
  z.object({ method: z.literal("UNEQUAL"), shares: z.array(memberAmount).min(1).max(200) }),
  z.object({
    method: z.literal("PERCENTAGE"),
    shares: z
      .array(z.object({ memberId: uuid, percentage: z.string().regex(/^\d{1,3}(\.\d{1,2})?$/, "Enter a valid percentage") }))
      .min(1)
      .max(200),
  }),
]);
export type SplitInput = z.infer<typeof splitInput>;

export const expenseBody = z.object({
  title: z.string().trim().min(1, "Give the expense a title").max(120),
  description: z.string().trim().max(1000).default(""),
  amount: amountString,
  currency: currencyCode,
  category: expenseCategory,
  expenseDate: dateString,
  /** Base-currency units per 1 unit of `currency`. Omit to use the provider (or keep the saved rate on edit). */
  exchangeRate: rateString.optional(),
  payers: z.array(memberAmount).min(1).max(200),
  split: splitInput,
});
export type ExpenseBody = z.input<typeof expenseBody>;

const page = {
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
};
export const listExpensesQuery = z.object({
  ...page,
  cursor: uuid.optional(),
  category: expenseCategory.optional(),
  search: z.string().trim().max(120).optional(),
  from: dateString.optional(),
  to: dateString.optional(),
  sort: z.enum(["newest", "oldest"]).default("newest"),
});
export const listSettlementsQuery = z.object({
  ...page,
  cursor: uuid.optional(),
  status: z.enum(["PENDING", "AWAITING_CONFIRMATION", "CONFIRMED", "REJECTED", "CANCELLED"]).optional(),
});
export const createSettlementBody = z.object({
  fromMemberId: uuid,
  toMemberId: uuid,
  amount: amountString,
  note: z.string().trim().max(300).default(""),
  markPaid: z.boolean().default(false),
});
export const activityQuery = z.object({
  ...page,
  type: z.enum(["expense", "settlement"]).optional(),
  groupId: uuid.optional(),
  category: expenseCategory.optional(),
  from: dateString.optional(),
  to: dateString.optional(),
});
export const rateQuery = z.object({ from: currencyCode, to: currencyCode });

export const notificationPrefsBody = z.object({
  INVITATIONS: z.boolean().optional(),
  EXPENSE_CREATED: z.boolean().optional(),
  EXPENSE_CHANGED: z.boolean().optional(),
  SETTLEMENT_REQUESTED: z.boolean().optional(),
  SETTLEMENT_RESOLVED: z.boolean().optional(),
  MEMBERSHIP: z.boolean().optional(),
});

// ---------- response shapes ----------

export type UserDto = {
  id: string;
  username: string | null;
  firstName: string;
  lastName: string | null;
  photoUrl: string | null;
  displayName: string | null;
  name: string;
  preferredCurrency: CurrencyCode;
  theme: Theme;
};

export type MemberDto = {
  id: string;
  userId: string;
  name: string;
  username: string | null;
  photoUrl: string | null;
  role: Role;
  active: boolean;
};

export type GroupSummaryDto = {
  id: string;
  name: string;
  description: string;
  category: GroupCategory;
  baseCurrency: CurrencyCode;
  hasCover: boolean;
  archived: boolean;
  updatedAt: string;
  memberCount: number;
  myNet: string;
};

export type GroupDto = GroupSummaryDto & {
  myMemberId: string;
  myRole: Role;
  members: MemberDto[];
  totalSpent: string;
  hasExpenses: boolean;
};

export type ExpenseDto = {
  id: string;
  groupId: string;
  groupName: string;
  title: string;
  description: string;
  category: ExpenseCategory;
  splitMethod: SplitMethod;
  expenseDate: string;
  amount: string;
  currency: CurrencyCode;
  exchangeRate: string;
  rateSource: "IDENTITY" | "PROVIDER" | "MANUAL";
  baseAmount: string;
  baseCurrency: CurrencyCode;
  hasReceipt: boolean;
  canEdit: boolean;
  updatedAt: string;
  payers: { memberId: string; name: string; amount: string; baseAmount: string }[];
  splits: { memberId: string; name: string; amount: string; baseAmount: string; percentage: string | null }[];
};

export type TransferDto = { fromMemberId: string; toMemberId: string; amount: string };

export type GroupBalancesDto = {
  currency: CurrencyCode;
  members: {
    memberId: string;
    name: string;
    photoUrl: string | null;
    active: boolean;
    paid: string;
    share: string;
    net: string;
    owes: string;
    owed: string;
  }[];
  plan: TransferDto[];
};

export type SettlementDto = {
  id: string;
  groupId: string;
  groupName: string;
  from: { memberId: string; name: string };
  to: { memberId: string; name: string };
  amount: string;
  currency: CurrencyCode;
  status: SettlementStatus;
  note: string;
  createdAt: string;
  actions: ("mark-paid" | "confirm" | "reject" | "cancel")[];
};

export type MyBalancesDto = {
  totals: { currency: CurrencyCode; net: string; owe: string; owed: string }[];
  suggestions: {
    groupId: string;
    groupName: string;
    currency: CurrencyCode;
    amount: string;
    from: { memberId: string; name: string };
    to: { memberId: string; name: string };
  }[];
  pending: SettlementDto[];
};

export type ActivityItemDto =
  | { type: "expense"; date: string; expense: ExpenseDto }
  | { type: "settlement"; date: string; settlement: SettlementDto };

export type AnalyticsDto = {
  currency: CurrencyCode;
  total: string;
  expenseCount: number;
  byCategory: { category: ExpenseCategory; amount: string }[];
  byMember: { memberId: string; name: string; paid: string; share: string }[];
  byMonth: { month: string; amount: string }[];
};

export type ExpenseHistoryDto = {
  id: string;
  action: string;
  actor: string;
  createdAt: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}[];

export type NotificationPrefsDto = Required<z.infer<typeof notificationPrefsBody>>;

export * from "./money";
export * from "./expense";
