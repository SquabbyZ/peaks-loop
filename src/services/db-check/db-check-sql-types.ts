/** Parsed DDL shapes produced by the `peaks db check` SQL reader. */

export type ParsedReference = {
  table: string;
  columns: string[];
  onDelete: string | null;
};

export type ParsedColumn = {
  name: string;
  typeText: string;
  baseType: string;
  declaredLength: number | null;
  notNull: boolean;
  primaryKey: boolean;
  unique: boolean;
  checkExpressions: string[];
  reference: ParsedReference | null;
  nullableReason: boolean;
};

export type ParsedForeignKey = {
  name: string | null;
  columns: string[];
  reference: ParsedReference;
};

export type ParsedTable = {
  name: string;
  columns: ParsedColumn[];
  foreignKeys: ParsedForeignKey[];
  primaryKeyColumns: string[];
  uniqueConstraints: Array<{ name: string | null; columns: string[] }>;
  checkConstraints: Array<{ name: string | null; expression: string }>;
};

export type ParsedIndex = {
  name: string;
  table: string;
  unique: boolean;
  columns: string[];
  where: string | null;
};

export type ParsedStatement =
  | { kind: 'create-table'; table: ParsedTable; text: string }
  | { kind: 'create-index'; index: ParsedIndex; text: string }
  /**
   * `ALTER TABLE <table> ADD [COLUMN] <definition>`. Expand-contract — the
   * evolution path the database standard mandates — adds columns exactly this
   * way, so the column rules must see the added column, not an opaque `other`.
   */
  | { kind: 'add-column'; table: string; column: ParsedColumn; text: string }
  | { kind: 'other'; text: string };
