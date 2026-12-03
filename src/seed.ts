import fs from "node:fs";
import path from "node:path";

import Database from "better-sqlite3";

const SCHEMA = `
CREATE TABLE customers (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  country TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE orders (
  id TEXT PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  status TEXT NOT NULL CHECK (status IN ('processing', 'shipped', 'delivered', 'cancelled')),
  total_usd REAL NOT NULL,
  placed_at TEXT NOT NULL,
  delivered_at TEXT
);
CREATE TABLE refunds (
  id INTEGER PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id),
  amount_usd REAL NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE tickets (
  id INTEGER PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  order_id TEXT REFERENCES orders(id),
  category TEXT NOT NULL,
  priority TEXT NOT NULL CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  status TEXT NOT NULL CHECK (status IN ('open', 'pending', 'solved')),
  subject TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`;

const CUSTOMERS: [string, string, string][] = [
  ["ana@example.com", "Ana Silva", "PT"],
  ["ben@example.com", "Ben Carter", "US"],
  ["chloe@example.com", "Chloe Martin", "FR"],
  ["dev@example.com", "Dev Patel", "GB"],
  ["emma@example.com", "Emma Schmidt", "DE"],
  ["felix@example.com", "Felix Novak", "US"],
];

const STATUSES = ["delivered", "delivered", "delivered", "shipped", "processing", "cancelled"] as const;
const CATEGORIES = ["billing", "shipping", "returns_refunds", "account_access", "technical", "product_question"];
const PRIORITIES = ["low", "normal", "normal", "high", "urgent"] as const;
const SUBJECTS: Record<string, string[]> = {
  billing: ["Charged twice for one order", "Promo code not applied", "Need an invoice with VAT number"],
  shipping: [
    "Tracking has not updated in 5 days",
    "Parcel marked delivered but not received",
    "Change delivery address",
  ],
  returns_refunds: ["Return label request", "Refund not received yet", "Item arrived damaged"],
  account_access: ["Locked out after password reset", "2FA codes rejected", "Change account email"],
  technical: ["App crashes at checkout", "Search returns no results", "Images do not load"],
  product_question: [
    "Is the kettle compatible with induction?",
    "Warranty on the blender",
    "When will size M restock?",
  ],
};

/** Small deterministic generator so the sample data is identical on every machine. */
function rng(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

function day(offset: number): string {
  const d = new Date(Date.UTC(2026, 9, 1) + offset * 86_400_000);
  return d.toISOString().slice(0, 10);
}

/** Create (or replace) the sample support database at `file`. */
export function seedDatabase(file: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.rmSync(file, { force: true });
  const db = new Database(file);
  db.exec(SCHEMA);
  const rand = rng(42);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];

  const insertCustomer = db.prepare("INSERT INTO customers (email, name, country, created_at) VALUES (?, ?, ?, ?)");
  const insertOrder = db.prepare(
    "INSERT INTO orders (id, customer_id, status, total_usd, placed_at, delivered_at) VALUES (?, ?, ?, ?, ?, ?)",
  );
  const insertRefund = db.prepare("INSERT INTO refunds (order_id, amount_usd, reason, created_at) VALUES (?, ?, ?, ?)");
  const insertTicket = db.prepare(
    "INSERT INTO tickets (customer_id, order_id, category, priority, status, subject, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  );

  db.transaction(() => {
    const orders: { id: string; customer: number; status: string; total: number; placed: number }[] = [];
    CUSTOMERS.forEach(([email, name, country], i) => {
      const customerId = Number(insertCustomer.run(email, name, country, day(-200 + i * 17)).lastInsertRowid);
      for (let n = 1; n <= 4; n++) {
        const id = `ORD-${customerId}000${n}`;
        const status = pick(STATUSES);
        const total = Math.round((15 + rand() * 300) * 100) / 100;
        const placed = Math.floor(rand() * 55);
        const delivered = status === "delivered" ? day(placed + 3 + Math.floor(rand() * 4)) : null;
        insertOrder.run(id, customerId, status, total, day(placed), delivered);
        orders.push({ id, customer: customerId, status, total, placed });
      }
    });
    for (const o of orders.filter((o) => o.status === "delivered" && rand() < 0.35)) {
      const amount = rand() < 0.5 ? o.total : Math.round(o.total * 40) / 100;
      insertRefund.run(
        o.id,
        amount,
        pick(["damaged", "not as described", "changed mind", "late delivery"]),
        day(o.placed + 9),
      );
    }
    for (let t = 0; t < 40; t++) {
      const order = pick(orders);
      const category = pick(CATEGORIES);
      const withOrder = category !== "account_access" && category !== "product_question";
      insertTicket.run(
        order.customer,
        withOrder ? order.id : null,
        category,
        pick(PRIORITIES),
        pick(["open", "open", "pending", "solved", "solved"]),
        pick(SUBJECTS[category]),
        day(20 + Math.floor(rand() * 40)),
      );
    }
  })();
  db.close();
}
