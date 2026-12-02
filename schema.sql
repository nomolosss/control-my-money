-- Expense Tracker Database Schema
-- Compatible with SQLite and Cloudflare D1

-- Credit cards
CREATE TABLE IF NOT EXISTS cards (
  id INTEGER PRIMARY KEY,
  last4 TEXT NOT NULL,
  name TEXT,                             -- name printed on the statement
  label TEXT,                            -- name you choose, import never writes this
  issuer TEXT,
  color TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

-- Projects
CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  color TEXT,
  icon TEXT,
  is_active INTEGER DEFAULT 1,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

-- Goals
CREATE TABLE IF NOT EXISTS goals (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL,                    -- 'project' | 'monthly'
  project_id INTEGER,
  target_amount REAL NOT NULL,
  period TEXT,                           -- 'monthly' | 'one_time'
  start_date TEXT,
  end_date TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (project_id) REFERENCES projects(id)
);

-- Transactions (credit card + bank)
CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY,

  -- Source
  source TEXT NOT NULL,                  -- 'credit' | 'bank'
  card_id INTEGER,

  -- Basic data
  date TEXT NOT NULL,                    -- YYYY-MM-DD
  amount REAL NOT NULL,                  -- positive = expense, negative = income
  currency TEXT DEFAULT 'ILS',
  description TEXT,
  notes TEXT,

  -- Classification
  category TEXT,
  project_id INTEGER,

  -- Bit / relationships
  is_bit INTEGER DEFAULT 0,
  payee_name TEXT,

  -- AI enrichment
  merchant_display_name TEXT,
  merchant_website TEXT,
  merchant_description TEXT,
  enrichment_confidence REAL,
  enriched_at TEXT,

  -- Metadata
  hash TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,

  -- SQLite requires table constraints after the columns
  FOREIGN KEY (card_id) REFERENCES cards(id),
  FOREIGN KEY (project_id) REFERENCES projects(id)
);

-- Relationship rules (for Bit and similar)
CREATE TABLE IF NOT EXISTS relationship_rules (
  id INTEGER PRIMARY KEY,
  payee_name TEXT NOT NULL,
  project_id INTEGER,
  category TEXT,
  match_exact_amount INTEGER DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (project_id) REFERENCES projects(id)
);

-- Import history (duplicate file detection)
CREATE TABLE IF NOT EXISTS imports (
  id INTEGER PRIMARY KEY,
  filename TEXT,
  file_hash TEXT UNIQUE,
  source TEXT,                           -- 'credit' | 'bank'
  transactions_count INTEGER,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions(date);
CREATE INDEX IF NOT EXISTS idx_transactions_card ON transactions(card_id);
CREATE INDEX IF NOT EXISTS idx_transactions_project ON transactions(project_id);
CREATE INDEX IF NOT EXISTS idx_transactions_payee ON transactions(payee_name);
CREATE INDEX IF NOT EXISTS idx_transactions_hash ON transactions(hash);
CREATE INDEX IF NOT EXISTS idx_transactions_source ON transactions(source);
CREATE INDEX IF NOT EXISTS idx_goals_project ON goals(project_id);
CREATE INDEX IF NOT EXISTS idx_rules_payee ON relationship_rules(payee_name);
