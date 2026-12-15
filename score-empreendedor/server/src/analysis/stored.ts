// Statements as stored in uploads.parse_json (the helpers of backend/analysis/job.py the upload
// routes and the analysis job share).

import { Decimal } from "decimal.js";
import { newStatement, newTransaction, toSummary, transactionToDict, type ParsedStatement, type Status } from "../statements/model.ts";
import type { Row } from "../db/models.ts";
import { coverage, monthLabel, type YearMonth } from "../statements/merge.ts";

export const STATEMENT_FIELD = "bank_statement_files";

export interface StoredStatement extends ReturnType<typeof toSummary> {
  transactions: ReturnType<typeof transactionToDict>[];
  balances: [string, string][];
}

export function parseToJson(ps: ParsedStatement): StoredStatement {
  return {
    ...toSummary(ps),
    transactions: ps.transactions.map(transactionToDict),
    balances: ps.balances.map(([date, amount]) => [date, amount.toFixed(2)]),
  };
}

type Stored = Partial<Record<keyof StoredStatement, unknown>> & Record<string, unknown>;

export function parseFromJson(d: Stored, uploadId: string): ParsedStatement {
  const txs = ((d.transactions as Record<string, string | null>[] | undefined) ?? []).map((t) =>
    newTransaction({
      date: t.date!,
      amount: new Decimal(t.amount!),
      description: t.description || "",
      fitid: t.fitid ?? null,
      balance: t.balance != null ? new Decimal(t.balance) : null,
      counterpartyDoc: t.counterparty_doc ?? null,
      counterpartyName: t.counterparty_name ?? null,
      kind: t.kind ?? null,
      uploadId,
    }));
  return newStatement({
    format: (d.format as string) || "?",
    method: (d.method as string) || "none",
    status: ((d.status as Status) || "unreadable"),
    transactions: txs,
    bank: (d.bank as string) ?? null,
    account: (d.account as string) ?? null,
    periodStart: (d.period_start as string) || null,
    periodEnd: (d.period_end as string) || null,
    balances: ((d.balances as [string, string][] | undefined) ?? []).map(([a, b]) => [a, new Decimal(b)]),
    warnings: [...((d.warnings as string[] | undefined) ?? [])],
  });
}

/** The statement files among `uploads` (rows with a decoded `parse`): what each held, and the readable ones. */
export function statementFiles(uploads: Row[]): { files: Record<string, unknown>[]; parsed: ParsedStatement[] } {
  const files: Record<string, unknown>[] = [];
  const parsed: ParsedStatement[] = [];
  for (const up of uploads) {
    if (up.field_id !== STATEMENT_FIELD) continue;
    const p = (up.parse ?? {}) as Stored;
    const { transactions: _t, balances: _b, ...summary } = p;
    files.push({ upload_id: up.id, filename: up.filename, ...summary });
    if (p.status === "ok") parsed.push(parseFromJson(p, up.id as string));
  }
  return { files, parsed };
}

/** Which of `months` the files cover; with no readable file, every month uncovered. */
export function statementCoverage(parsed: ParsedStatement[], months: YearMonth[]) {
  return parsed.length ? coverage(parsed, months)
    : months.map(([y, m]) => ({ month: `${y}-${String(m).padStart(2, "0")}`, label: monthLabel(y, m), covered: false, n_transactions: 0 }));
}
